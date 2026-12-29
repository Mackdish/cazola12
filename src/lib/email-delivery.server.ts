import { Resend } from "resend";
import { createHmac } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { readEnv } from "@/lib/runtime-env.server";
import { brandEmail } from "@/lib/email-layout";

type EmailInput = {
  to: string; userId?: string | null; templateSlug: string;
  payload: Record<string, unknown>; category: "transactional" | "marketing";
  idempotencyKey: string; subjectOverride?: string; scheduledAt?: string;
};
const db = supabaseAdmin as any;
let client: Resend | null = null;
/** True when the server can actually send (Resend key present in this runtime). */
export function isEmailDeliveryConfigured(): boolean {
  return Boolean(readEnv("RESEND_API_KEY"));
}
function getResend(): Resend {
  if (!client) {
    const apiKey = readEnv("RESEND_API_KEY");
    if (!apiKey) throw new Error("RESEND_API_KEY is not configured.");
    client = new Resend(apiKey);
  }
  return client;
}
function fromAddress(): string {
  return readEnv("EMAIL_FROM") ?? "TradeMall <no-reply@trademall.co.ke>";
}
/** Plain-text body with the unsubscribe line on its own line (was a literal "\\n"). */
export function withTextUnsubscribe(text: string, unsubscribeUrl?: string): string {
  return unsubscribeUrl ? `${text}\n\nUnsubscribe: ${unsubscribeUrl}` : text;
}

// Immediate delivery. Emails used to wait for the every-minute scheduled job; if
// that job isn't running, nothing is ever sent. Now, right after an email is
// queued, the request that queued it delivers a small batch itself. The queue
// and the scheduled job remain as the retry path. Bounded by a timeout so a slow
// provider can never hold up a user's request; a job cut off mid-send is
// recovered by the lease check in processEmailQueue.
const IMMEDIATE_BATCH = 5;
const IMMEDIATE_TIMEOUT_MS = 8_000;
export async function deliverDueEmailsNow(reason: string): Promise<void> {
  if (!isEmailDeliveryConfigured()) {
    console.warn("[email] RESEND_API_KEY is not set; email queued but not sent", { reason });
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      processEmailQueue(IMMEDIATE_BATCH),
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), IMMEDIATE_TIMEOUT_MS);
      }),
    ]);
    if (result === "timeout") console.warn("[email] immediate delivery timed out; the queue will retry", { reason });
    else if (result.claimed > 0) console.info("[email] immediate delivery", { reason, ...result });
  } catch (error) {
    // Never fail the caller: the message stays queued for the scheduled job / next request.
    console.error("[email] immediate delivery failed; the queue will retry", { reason, error });
  } finally {
    if (timer) clearTimeout(timer);
  }
}
function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c] ?? c);
}
function render(source: string, values: Record<string, unknown>): string {
  return source.replace(/{{\s*([\w.]+)\s*}}/g, (_match, key: string) => {
    const value = key.split(".").reduce<unknown>((v, part) =>
      v && typeof v === "object" ? (v as Record<string, unknown>)[part] : undefined, values);
    return escapeHtml(value);
  });
}
function createUnsubscribeUrl(userId: string, email: string): string {
  const secret = readEnv("EMAIL_UNSUBSCRIBE_SECRET");
  if (!secret) throw new Error("EMAIL_UNSUBSCRIBE_SECRET is not configured.");
  const payload = Buffer.from(JSON.stringify({
    userId, email: email.toLowerCase(), exp: Date.now() + 90 * 24 * 60 * 60 * 1000,
  })).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("hex");
  const origin = readEnv("APP_BASE_URL") ?? "https://trademall.co.ke";
  return origin + "/api/email/unsubscribe?token=" + payload + "." + signature;
}

async function suppressed(email: string): Promise<boolean> {
  const { data, error } = await db.from("email_suppressions").select("email")
    .eq("email", email.toLowerCase()).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
export async function enqueueEmail(input: EmailInput): Promise<void> {
  const { data: template, error: lookupError } = await db.from("email_templates")
    .select("id,category").eq("slug", input.templateSlug).eq("is_active", true).maybeSingle();
  if (lookupError) throw lookupError;
  if (!template) throw new Error("Email template is missing or inactive: " + input.templateSlug);
  if (template.category !== input.category) throw new Error("Email category does not match template.");
  const { error } = await db.from("email_queue").upsert({
    user_id: input.userId ?? null, recipient_email: input.to.trim().toLowerCase(),
    template_id: template.id, category: input.category, subject_override: input.subjectOverride ?? null,
    payload: input.payload, idempotency_key: input.idempotencyKey,
    scheduled_at: input.scheduledAt ?? new Date().toISOString(), status: "queued",
  }, { onConflict: "idempotency_key", ignoreDuplicates: true });
  if (error) throw error;
  const dueNow = !input.scheduledAt || new Date(input.scheduledAt).getTime() <= Date.now();
  if (dueNow) await deliverDueEmailsNow("enqueue:" + input.templateSlug);
}
async function syncCampaignRecipient(queueId: string, status: string): Promise<void> {
  const { data: rows } = await db.from("email_campaign_recipients")
    .select("campaign_id").eq("queue_id", queueId);
  const campaignIds = [...new Set((rows ?? []).map((row: any) => row.campaign_id))];
  if (campaignIds.length === 0) return;
  await db.from("email_campaign_recipients").update({ status, updated_at: new Date().toISOString() }).eq("queue_id", queueId);
  for (const campaignId of campaignIds) {
    const { count, error } = await db.from("email_campaign_recipients")
      .select("id", { count: "exact", head: true }).eq("campaign_id", campaignId)
      .in("status", ["pending", "queued"]);
    if (!error && count === 0) {
      await db.from("email_campaigns").update({
        status: "sent", completed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq("id", campaignId);
    }
  }
}

async function queueDueCampaigns(): Promise<void> {
  const { data, error } = await db.from("email_campaigns").select("id")
    .eq("status", "scheduled").lte("scheduled_at", new Date().toISOString()).limit(10);
  if (error) throw error;
  for (const campaign of data ?? []) await queueEmailCampaign(campaign.id);
}

export async function processEmailQueue(batchSize = 25) {
  // A sender that was cut off mid-send (timeout, worker restart) leaves its job in
  // "processing". Put it back in the queue after 10 minutes so it gets retried;
  // Resend's Idempotency-Key header stops a double send if the first one did go out.
  await db.from("email_queue").update({
    status: "queued", updated_at: new Date().toISOString(),
    last_error: "Previous delivery attempt did not finish; retrying.",
  }).eq("status", "processing").lt("attempts", 5).lt("claimed_at", new Date(Date.now() - 10 * 60_000).toISOString());
  await db.from("email_queue").update({
    status: "failed", last_error: "Worker lease expired after the maximum number of attempts.",
    updated_at: new Date().toISOString(),
  }).eq("status", "processing").gte("attempts", 5).lt("claimed_at", new Date(Date.now() - 10 * 60_000).toISOString());
  await queueDueCampaigns();
  const { data: jobs, error } = await db.rpc("claim_email_queue", { _limit: batchSize });
  if (error) throw error;
  const result = { claimed: (jobs ?? []).length, sent: 0, skipped: 0, failed: 0 };
  for (const job of jobs ?? []) {
    try {
      const campaignMatch = String(job.idempotency_key ?? "").match(/^campaign:([0-9a-f-]+):/i);
      if (campaignMatch) {
        const { data: campaign } = await db.from("email_campaigns").select("status,scheduled_at").eq("id", campaignMatch[1]).maybeSingle();
        if (campaign?.status === "paused") {
          await db.from("email_queue").update({
            status: "queued", scheduled_at: new Date(Date.now() + 5 * 60_000).toISOString(),
            updated_at: new Date().toISOString(),
          }).eq("id", job.id);
          continue;
        }
        if (campaign?.status === "scheduled" && campaign.scheduled_at && new Date(campaign.scheduled_at).getTime() > Date.now()) {
          await db.from("email_queue").update({
            status: "queued", scheduled_at: campaign.scheduled_at, updated_at: new Date().toISOString(),
          }).eq("id", job.id);
          continue;
        }
        if (campaign?.status === "cancelled") {
          await db.from("email_queue").update({ status: "cancelled", last_error: "Campaign cancelled." }).eq("id", job.id);
          await syncCampaignRecipient(job.id, "skipped");
          result.skipped++;
          continue;
        }
      }
      const email = String(job.recipient_email).trim().toLowerCase();
      if (await suppressed(email)) {
        await db.from("email_queue").update({ status: "cancelled", last_error: "Recipient suppressed." }).eq("id", job.id);
        await syncCampaignRecipient(job.id, "skipped");
        result.skipped++; continue;
      }
      if (job.category === "marketing") {
        if (!job.user_id) {
          await db.from("email_queue").update({ status: "cancelled", last_error: "Marketing requires a user consent record." }).eq("id", job.id);
          await syncCampaignRecipient(job.id, "skipped");
          result.skipped++; continue;
        }
        const { data: prefs, error: prefError } = await db.from("email_preferences")
          .select("marketing_enabled,unsubscribed_at").eq("user_id", job.user_id).maybeSingle();
        if (prefError) throw prefError;
        if (!prefs?.marketing_enabled || prefs.unsubscribed_at) {
          await db.from("email_queue").update({ status: "cancelled", last_error: "Recipient has not consented to marketing." }).eq("id", job.id);
          await syncCampaignRecipient(job.id, "skipped");
          result.skipped++; continue;
        }
      }
      const { data: template, error: templateError } = await db.from("email_templates")
        .select("subject,html_body,text_body").eq("id", job.template_id).maybeSingle();
      if (templateError) throw templateError;
      if (!template) throw new Error("Email template no longer exists.");
      const values = (job.payload ?? {}) as Record<string, unknown>;
      const unsubscribeUrl = job.category === "marketing" && job.user_id
        ? createUnsubscribeUrl(job.user_id, email) : undefined;
      const renderedHtml = render(template.html_body, { ...values, unsubscribeUrl });
      // Every email goes out in the TradeMall frame (logo, colours, footer,
      // and the unsubscribe link for marketing).
      const html = brandEmail({
        bodyHtml: renderedHtml,
        unsubscribeUrl,
        title: job.subject_override || render(template.subject, values),
      });
      const renderedText = template.text_body ? render(template.text_body, { ...values, unsubscribeUrl }) : undefined;
      const response = await getResend().emails.send({
        from: fromAddress(),
        to: [email], subject: job.subject_override || render(template.subject, values),
        html,
        ...(renderedText ? { text: withTextUnsubscribe(renderedText, unsubscribeUrl) } : {}),
        headers: {
          "Idempotency-Key": job.idempotency_key,
          ...(unsubscribeUrl ? { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {}),
        },
      });
      if (response.error) throw new Error(response.error.message);
      await db.from("email_queue").update({
        status: "sent", sent_at: new Date().toISOString(), resend_id: response.data?.id ?? null,
        last_error: null, updated_at: new Date().toISOString(),
      }).eq("id", job.id);
      await db.from("email_logs").insert({
        queue_id: job.id, user_id: job.user_id, recipient_email: email,
        category: job.category, provider: "resend", provider_message_id: response.data?.id ?? null,
        event_type: "sent",
      });
      await syncCampaignRecipient(job.id, "sent");
      result.sent++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const terminal = Number(job.attempts ?? 0) >= Number(job.max_attempts ?? 5);
      await db.from("email_queue").update({
        status: terminal ? "failed" : "queued", last_error: message.slice(0, 1000),
        scheduled_at: new Date(Date.now() + Math.min(60, 2 ** Number(job.attempts ?? 1)) * 60_000).toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("id", job.id);
      if (terminal) await syncCampaignRecipient(job.id, "failed");
      await db.from("email_logs").insert({
        queue_id: job.id, user_id: job.user_id, recipient_email: job.recipient_email,
        category: job.category, event_type: terminal ? "failed" : "retry_scheduled",
        event_payload: { error: message.slice(0, 1000), attempt: job.attempts },
      });
      result.failed++;
    }
  }
  return result;
}
export async function sendTemplateTestEmail(templateSlug: string, recipient: string): Promise<void> {
  const { data: template, error } = await db.from("email_templates")
    .select("subject,html_body,text_body").eq("slug", templateSlug).eq("is_active", true).maybeSingle();
  if (error) throw error;
  if (!template) throw new Error("Template not found or inactive.");
  const sample = {
    firstName: "TradeMall user", businessName: "Sample business", campaignName: "Sample campaign",
    websiteName: "Sample website", domain: "example.com", zoneName: "Sample ad zone",
    amount: "1,000", currency: "KES", balance: "5,000", payoutId: "TEST-PAYOUT",
    reason: "Sample reviewer feedback", paymentReference: "TEST-REF",
    dashboardUrl: "https://trademall.co.ke", websiteId: "sample",
    unsubscribeUrl: "https://trademall.co.ke",
  };
  const response = await getResend().emails.send({
    from: fromAddress(),
    to: [recipient], subject: "[TEST] " + render(template.subject, sample),
    html: brandEmail({
      bodyHtml: render(template.html_body, sample),
      title: render(template.subject, sample),
    }),
    ...(template.text_body ? { text: render(template.text_body, sample) } : {}),
  });
  if (response.error) throw new Error(response.error.message);
}

export async function dispatchEmailEvent(input: {
  eventKey: string; eventName: string; userId: string; audience: "advertiser" | "publisher" | "both";
  organizationId?: string; payload?: Record<string, unknown>;
}): Promise<{ queued: number; duplicate: boolean }> {
  const { data: insertedEvent, error: eventError } = await db.from("email_events").insert({
    event_key: input.eventKey, event_name: input.eventName, user_id: input.userId,
    organization_id: input.organizationId ?? null, audience: input.audience, payload: input.payload ?? {},
  }).select("id").single();
  let eventId = insertedEvent?.id as string | undefined;
  const duplicate = eventError?.code === "23505";
  if (duplicate) {
    const { data: existingEvent, error: existingError } = await db.from("email_events")
      .select("id").eq("event_key", input.eventKey).single();
    if (existingError) throw existingError;
    eventId = existingEvent.id;
  } else if (eventError) throw eventError;
  if (!eventId) throw new Error("Unable to persist email event.");
  const [{ data: userResult, error: userError }, { data: automations, error: automationError }] = await Promise.all([
    db.auth.admin.getUserById(input.userId),
    db.from("email_automations").select("id,category,audience,email_automation_steps(id,delay_minutes,template_id,is_enabled)")
      .eq("trigger_event", input.eventName).eq("is_enabled", true),
  ]);
  if (userError || automationError) throw new Error("Unable to evaluate email automations.");
  const recipient = userResult?.user?.email;
  if (!recipient) return { queued: 0, duplicate };
  let queued = 0;
  let dueNow = false;
  for (const automation of automations ?? []) {
    if (automation.audience !== "both" && automation.audience !== input.audience) continue;
    for (const step of (automation.email_automation_steps ?? []).filter((item: any) => item.is_enabled)) {
      const { error } = await db.from("email_queue").upsert({
        event_id: eventId, user_id: input.userId, recipient_email: recipient.toLowerCase(),
        template_id: step.template_id, category: automation.category,
        payload: input.payload ?? {},
        idempotency_key: input.eventKey + ":" + automation.id + ":" + step.id,
        scheduled_at: new Date(Date.now() + Number(step.delay_minutes ?? 0) * 60_000).toISOString(),
        status: "queued",
      }, { onConflict: "idempotency_key", ignoreDuplicates: true });
      if (error) throw error;
      queued++;
      if (Number(step.delay_minutes ?? 0) <= 0) dueNow = true;
    }
  }
  await db.from("email_events").update({ processed_at: new Date().toISOString() }).eq("id", eventId);
  if (dueNow && !duplicate) await deliverDueEmailsNow("event:" + input.eventName);
  return { queued, duplicate };
}

export async function queueEmailCampaign(campaignId: string): Promise<{ queued: number; skipped: number }> {
  const { data: campaign, error: campaignError } = await db.from("email_campaigns")
    .select("*").eq("id", campaignId).maybeSingle();
  if (campaignError) throw campaignError;
  if (!campaign || !["draft", "scheduled", "paused"].includes(campaign.status)) {
    throw new Error("Campaign is not in a sendable state.");
  }
  const allUsers: any[] = [];
  for (let page = 1; page <= 100; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const pageUsers = data?.users ?? [];
    allUsers.push(...pageUsers);
    if (pageUsers.length < 1000) break;
  }
  const userIds = allUsers.map((user: any) => user.id);
  if (userIds.length === 0) return { queued: 0, skipped: 0 };

  const [{ data: memberships, error: membershipError }, { data: preferences, error: preferencesError }, { data: suppressions, error: suppressionError }] = await Promise.all([
    db.from("organization_members").select("user_id, organizations!inner(type)").eq("status", "active").in("user_id", userIds),
    db.from("email_preferences").select("user_id,marketing_enabled,unsubscribed_at").in("user_id", userIds),
    db.from("email_suppressions").select("email"),
  ]);
  if (membershipError || preferencesError || suppressionError) throw new Error("Unable to resolve campaign audience.");
  const audienceIds = new Set((memberships ?? [])
    .filter((row: any) => campaign.audience === "both" || row.organizations?.type === campaign.audience)
    .map((row: any) => row.user_id));
  const optedIn = new Set((preferences ?? [])
    .filter((row: any) => row.marketing_enabled && !row.unsubscribed_at).map((row: any) => row.user_id));
  const suppressedEmails = new Set((suppressions ?? []).map((row: any) => String(row.email).toLowerCase()));
  const eligible = allUsers.filter((user: any) =>
    user.email && audienceIds.has(user.id) && optedIn.has(user.id) && !suppressedEmails.has(user.email.toLowerCase()));
  const { data: template, error: templateError } = await db.from("email_templates").upsert({
    slug: "campaign-" + campaign.id, name: campaign.name, category: "marketing",
    subject: campaign.subject, html_body: campaign.html_body, text_body: campaign.text_body ?? null,
    is_active: true, updated_at: new Date().toISOString(),
  }, { onConflict: "slug" }).select("id").single();
  if (templateError) throw templateError;

  const recipients = eligible.map((user: any) => ({
    campaign_id: campaign.id, user_id: user.id, recipient_email: user.email.toLowerCase(), status: "queued",
  }));
  if (recipients.length) {
    const { error: recipientError } = await db.from("email_campaign_recipients")
      .upsert(recipients, { onConflict: "campaign_id,recipient_email", ignoreDuplicates: true });
    if (recipientError) throw recipientError;
  }
  const queueRows = eligible.map((user: any) => ({
    user_id: user.id, recipient_email: user.email.toLowerCase(), template_id: template.id,
    category: "marketing", payload: { firstName: user.user_metadata?.first_name ?? user.user_metadata?.full_name ?? "there" },
    idempotency_key: "campaign:" + campaign.id + ":" + user.id, status: "queued",
  }));
  if (queueRows.length) {
    const { error: queueError } = await db.from("email_queue")
      .upsert(queueRows, { onConflict: "idempotency_key", ignoreDuplicates: true });
    if (queueError) throw queueError;
    const { data: queuedRows, error: queuedError } = await db.from("email_queue")
      .select("id,user_id").eq("category", "marketing").eq("status", "queued").like("idempotency_key", "campaign:" + campaign.id + ":%");
    if (queuedError) throw queuedError;
    for (const row of queuedRows ?? []) {
      await db.from("email_campaign_recipients").update({ queue_id: row.id, status: "queued" })
        .eq("campaign_id", campaign.id).eq("user_id", row.user_id);
    }
  }
  await db.from("email_campaigns").update({
    status: eligible.length ? "sending" : "sent",
    started_at: new Date().toISOString(),
    completed_at: eligible.length ? null : new Date().toISOString(),
  }).eq("id", campaign.id);
  return { queued: eligible.length, skipped: allUsers.length - eligible.length };
}

export async function recordResendWebhook(event: Record<string, any>): Promise<void> {
  const eventId = String(event.id ?? "");
  if (!eventId) throw new Error("Webhook event ID is missing.");
  const { error } = await db.from("email_webhook_events").insert({
    provider_event_id: eventId, event_type: String(event.type ?? "unknown"), payload: event,
  });
  if (error?.code === "23505") return;
  if (error) throw error;

  const data = event.data ?? {};
  const messageId = data.email_id ?? data.id;
  const email = String(data.to?.[0] ?? data.email ?? "").toLowerCase();
  const { data: queueRow } = messageId
    ? await db.from("email_queue").select("id,user_id,category,recipient_email").eq("resend_id", messageId).maybeSingle()
    : { data: null };

  if (messageId) await db.from("email_logs").insert({
    queue_id: queueRow?.id ?? null, user_id: queueRow?.user_id ?? null,
    recipient_email: email || queueRow?.recipient_email || "unknown",
    category: queueRow?.category ?? "transactional", provider: "resend",
    provider_message_id: messageId, event_type: String(event.type ?? "unknown"), event_payload: data,
  });

  const statusByEvent: Record<string, string> = {
    "email.delivered": "delivered", "email.bounced": "bounced",
    "email.complained": "complained", "email.failed": "failed",
  };
  const recipientStatus = statusByEvent[String(event.type ?? "")];
  if (queueRow && recipientStatus) {
    await db.from("email_campaign_recipients").update({
      status: recipientStatus, updated_at: new Date().toISOString(),
    }).eq("queue_id", queueRow.id);
  }
  if (email && ["email.bounced", "email.complained"].includes(String(event.type))) {
    await db.from("email_suppressions").upsert({
      email, reason: String(event.type), source: "resend_webhook", provider_event_id: eventId,
    }, { onConflict: "email" });
  }
}
