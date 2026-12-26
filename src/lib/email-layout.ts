/**
 * TradeMall's branded email frame. Every email (templates, automations,
 * campaigns and admin test sends) is wrapped in it at send time, so a template
 * only holds its message and every email looks like TradeMall.
 *
 * Built for email clients: table layout, inline styles, a 600px column,
 * a PNG logo (no SVG), and solid colour fallbacks behind every gradient.
 * Pure function: also used by the admin preview in the browser.
 */

export const EMAIL_BRAND = {
  site: "https://trademall.co.ke",
  logoUrl: "https://trademall.co.ke/brand/email-logo.png",
  support: "support@trademall.co.ke",
  navy: "#0b1a3a",
  navyLight: "#13306b",
  green: "#15803d",
  accent: "#3ef08c",
  cyan: "#22d3ee",
  ink: "#1f2937",
  muted: "#64748b",
  page: "#eef2f7",
  font: "'Inter','Segoe UI',Roboto,Helvetica,Arial,sans-serif",
} as const;

export type BrandEmailInput = {
  /** The template's own HTML (already rendered with its values). */
  bodyHtml: string;
  /** Marketing emails carry an unsubscribe link in the footer. */
  unsubscribeUrl?: string | undefined;
  /** Hidden inbox preview line. Defaults to the start of the body text. */
  preheader?: string | undefined;
  /** Shown in the browser tab / some clients. */
  title?: string | undefined;
};

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

/** Plain text of an HTML fragment, for the inbox preview line. */
export function previewText(html: string, max = 110): string {
  const text = html
    .replace(/<(style|script|title)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
}

/** A complete HTML document was pasted (e.g. a designed campaign): send it as it is. */
export function isFullHtmlDocument(html: string): boolean {
  return /<html[\s>]/i.test(html) || /<!doctype/i.test(html);
}

export function brandEmail(input: BrandEmailInput): string {
  if (isFullHtmlDocument(input.bodyHtml)) return input.bodyHtml;
  const b = EMAIL_BRAND;
  const preheader = escapeHtml(input.preheader ?? previewText(input.bodyHtml));
  const title = escapeHtml(input.title ?? "TradeMall");
  const year = new Date().getFullYear();

  const footerReason = input.unsubscribeUrl
    ? `You're receiving this because you opted in to TradeMall updates. <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:${b.muted};text-decoration:underline">Unsubscribe</a>`
    : "You're receiving this because you have a TradeMall account.";

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${title}</title>
<style>
  body{margin:0;padding:0;background:${b.page}}
  .tm-body h1{font-size:26px;line-height:1.25;color:${b.navy};margin:0 0 16px;font-weight:800}
  .tm-body h2{font-size:22px;line-height:1.3;color:${b.navy};margin:0 0 14px;font-weight:800}
  .tm-body p{margin:0 0 16px}
  .tm-body a{color:${b.green};font-weight:600}
  @media (max-width:620px){
    .tm-wrap{width:100% !important}
    .tm-pad{padding:28px 22px !important}
    .tm-head{padding:20px 22px !important}
  }
</style>
</head>
<body style="margin:0;padding:0;background:${b.page};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all">${preheader}&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${b.page}">
<tr><td align="center" style="padding:28px 12px">
  <table role="presentation" class="tm-wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px">
    <tr><td class="tm-head" bgcolor="${b.navy}" style="background:${b.navy};background-image:linear-gradient(135deg,${b.navy},${b.navyLight});border-radius:14px 14px 0 0;padding:22px 32px">
      <a href="${b.site}" style="text-decoration:none"><img src="${b.logoUrl}" width="200" height="48" alt="TradeMall" style="display:block;border:0;width:200px;height:48px;color:#ffffff;font:800 24px ${b.font}"></a>
    </td></tr>
    <tr><td height="4" bgcolor="${b.accent}" style="height:4px;line-height:4px;font-size:0;background:${b.accent};background-image:linear-gradient(90deg,${b.accent},${b.cyan})">&nbsp;</td></tr>
    <tr><td class="tm-pad tm-body" bgcolor="#ffffff" style="background:#ffffff;padding:36px 40px;font-family:${b.font};font-size:16px;line-height:1.6;color:${b.ink}">
${input.bodyHtml}
    </td></tr>
    <tr><td bgcolor="#ffffff" style="background:#ffffff;border-radius:0 0 14px 14px;padding:0 40px 28px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid #e5e9f0;padding-top:18px;font-family:${b.font};font-size:13px;line-height:1.6;color:${b.muted}">
        Need help? Write to <a href="mailto:${b.support}" style="color:${b.green};font-weight:600;text-decoration:none">${b.support}</a> or visit the <a href="${b.site}/help" style="color:${b.green};font-weight:600;text-decoration:none">Help centre</a>.
      </td></tr></table>
    </td></tr>
    <tr><td align="center" style="padding:22px 24px 8px;font-family:${b.font};font-size:12px;line-height:1.7;color:${b.muted}">
      <strong style="color:${b.navy}">TradeMall</strong> · Advertising that reaches Kenya<br>
      <a href="${b.site}" style="color:${b.muted};text-decoration:none">trademall.co.ke</a> &nbsp;·&nbsp; <a href="${b.site}/blog" style="color:${b.muted};text-decoration:none">Blog</a> &nbsp;·&nbsp; <a href="${b.site}/privacy" style="color:${b.muted};text-decoration:none">Privacy</a> &nbsp;·&nbsp; <a href="${b.site}/terms" style="color:${b.muted};text-decoration:none">Terms</a><br>
      ${footerReason}<br>
      © ${year} TradeMall
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
}
