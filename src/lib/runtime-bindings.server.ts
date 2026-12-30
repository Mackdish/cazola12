import { readEnv } from "@/lib/runtime-env.server";

type R2PutOptions = { httpMetadata?: { contentType?: string } };
export type R2ObjectLike = {
  body: ReadableStream;
  httpEtag?: string;
  httpMetadata?: { contentType?: string };
};
type R2BucketLike = {
  put: (key: string, value: ArrayBuffer | Uint8Array, options?: R2PutOptions) => Promise<unknown>;
  get: (key: string) => Promise<R2ObjectLike | null>;
  delete: (key: string) => Promise<void>;
};

type WorkersAiLike = {
  run: (model: string, input: Record<string, unknown>) => Promise<unknown>;
};

type GlobalWithBindings = typeof globalThis & {
  __r2Bucket?: R2BucketLike;
  __workersAi?: WorkersAiLike;
};

const g = globalThis as GlobalWithBindings;

async function tryCloudflareWorkersEnv(): Promise<{
  r2?: R2BucketLike;
  ai?: WorkersAiLike;
}> {
  try {
    const mod = await import(/* @vite-ignore */ "cloudflare:workers" as string);
    const cfEnv = (mod as { env?: Record<string, unknown> }).env;
    if (!cfEnv) return {};

    const result: { r2?: R2BucketLike; ai?: WorkersAiLike } = {};
    const r2Name = readEnv("R2_BINDING_NAME") || "R2";
    const bucket = cfEnv[r2Name];
    if (bucket && typeof bucket === "object" && "put" in bucket) {
      result.r2 = bucket as R2BucketLike;
    }

    const ai = cfEnv["AI"];
    if (ai && typeof ai === "object" && "run" in ai) {
      result.ai = ai as WorkersAiLike;
    }

    return result;
  } catch {
    return {};
  }
}

export async function getR2Bucket(): Promise<R2BucketLike | undefined> {
  if (!g.__r2Bucket) {
    const bindings = await tryCloudflareWorkersEnv();
    // Off Cloudflare (the Node/VPS build) there is no binding: reach the same
    // bucket through R2's S3-compatible API instead.
    g.__r2Bucket = bindings.r2 ?? r2BucketOverS3();
  }
  return g.__r2Bucket;
}

export async function getWorkersAi(): Promise<WorkersAiLike | undefined> {
  if (!g.__workersAi) {
    const bindings = await tryCloudflareWorkersEnv();
    g.__workersAi = bindings.ai ?? workersAiOverRest();
  }
  return g.__workersAi;
}

/**
 * R2 through its S3 API, for runtimes without the Worker binding. Needs
 * R2_ACCOUNT_ID (or CLOUDFLARE_ACCOUNT_ID), R2_ACCESS_KEY_ID and
 * R2_SECRET_ACCESS_KEY (an R2 API token with Object Read & Write on the bucket).
 */
function r2BucketOverS3(): R2BucketLike | undefined {
  const accountId = readEnv("R2_ACCOUNT_ID", "CLOUDFLARE_ACCOUNT_ID");
  const accessKeyId = readEnv("R2_ACCESS_KEY_ID");
  const secretAccessKey = readEnv("R2_SECRET_ACCESS_KEY");
  if (!accountId || !accessKeyId || !secretAccessKey) return undefined;

  const bucketName = readEnv("R2_BUCKET_NAME") || "trademall";
  const base = `https://${accountId}.r2.cloudflarestorage.com/${bucketName}/`;
  let clientPromise: Promise<{
    fetch: (url: string, init?: RequestInit) => Promise<Response>;
  }> | null = null;
  const client = () =>
    (clientPromise ??= import("aws4fetch").then(
      ({ AwsClient }) =>
        new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" }),
    ));
  const objectUrl = (key: string) => base + key.split("/").map(encodeURIComponent).join("/");

  return {
    async put(key, value, options) {
      const body = value instanceof Uint8Array ? value : new Uint8Array(value);
      const response = await (
        await client()
      ).fetch(objectUrl(key), {
        method: "PUT",
        body: body as unknown as BodyInit,
        headers: options?.httpMetadata?.contentType
          ? { "Content-Type": options.httpMetadata.contentType }
          : {},
      });
      if (!response.ok) throw new Error(`R2 upload failed (${response.status})`);
      return { key };
    },
    async get(key) {
      const response = await (await client()).fetch(objectUrl(key));
      if (response.status === 404) return null;
      if (!response.ok || !response.body) throw new Error(`R2 read failed (${response.status})`);
      const etag = response.headers.get("etag");
      const contentType = response.headers.get("content-type");
      return {
        body: response.body,
        ...(etag ? { httpEtag: etag } : {}),
        httpMetadata: contentType ? { contentType } : {},
      };
    },
    async delete(key) {
      const response = await (await client()).fetch(objectUrl(key), { method: "DELETE" });
      if (!response.ok && response.status !== 404) {
        throw new Error(`R2 delete failed (${response.status})`);
      }
    },
  };
}

/**
 * Workers AI through Cloudflare's REST API, for runtimes without the binding.
 * Needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN (a token with Workers AI
 * read permission). Returns what the binding would: the `result` object for
 * JSON responses, or the raw stream for image models that return bytes.
 */
function workersAiOverRest(): WorkersAiLike | undefined {
  const accountId = readEnv("CLOUDFLARE_ACCOUNT_ID");
  const token = readEnv("CLOUDFLARE_AI_TOKEN");
  if (!accountId || !token) return undefined;
  return {
    async run(model, input) {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify(input),
        },
      );
      const type = response.headers.get("content-type") ?? "";
      if (type.includes("application/json")) {
        const json = (await response.json()) as {
          success?: boolean;
          result?: unknown;
          errors?: Array<{ message?: string }>;
        };
        if (!response.ok || json.success === false) {
          throw new Error(
            json.errors?.[0]?.message || `Workers AI request failed (${response.status})`,
          );
        }
        return json.result;
      }
      if (!response.ok || !response.body)
        throw new Error(`Workers AI request failed (${response.status})`);
      return response.body;
    },
  };
}

export function resetRuntimeBindings(): void {
  delete g.__r2Bucket;
  delete g.__workersAi;
}

export function captureRuntimeBindings(env: unknown): void {
  if (!env || typeof env !== "object") return;
  const bindings = env as Record<string, unknown>;

  const name = readEnv("R2_BINDING_NAME") || "R2";
  const bucket = bindings[name];
  if (bucket && typeof bucket === "object" && "put" in bucket) {
    g.__r2Bucket = bucket as R2BucketLike;
  }

  const ai = bindings["AI"];
  if (ai && typeof ai === "object" && "run" in ai) {
    g.__workersAi = ai as WorkersAiLike;
  }
}
