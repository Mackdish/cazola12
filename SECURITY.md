# Security Configuration

## Cloudflare Workers secrets

Some server-side values must be set as **Cloudflare Secrets**, not plaintext `vars`.

### Why Secrets vs Variables

- **Variables** (`wrangler.jsonc` `vars` block, or dashboard "Variables"): plaintext, checked into git, visible to anyone with repo access. Use only for non-sensitive config.
- **Secrets** (`wrangler secret put` or dashboard "Secrets"): encrypted, never visible after creation, not in git. Use for API keys, tokens, peppers, passwords, and anything else sensitive.

### Setting a secret via CLI

```bash
npx wrangler secret put API_KEY_PEPPER
npx wrangler secret put AD_TOKEN_SECRET
npx wrangler secret put PAYZA_SECRET_KEY
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
```

### Verifying secrets are registered

```bash
npx wrangler secret list
```

This prints the names of registered secrets. It does **not** reveal their values.

### Common mistake

If you add a secret through the Cloudflare dashboard, make sure you create it as type **Secret**, not **Variable**. Dashboard "Variables" are plaintext and are not injected into the Workers `env` object the same way.

### Runtime env wiring in this project

This project uses `captureRuntimeEnv(env)` in the Workers `fetch` handler to cache Cloudflare `env` bindings into an in-memory map. Server code then reads them through `readEnv(...)`, which checks:

1. the runtime env cache,
2. `process.env`,
3. `import.meta.env`.

Do **not** read Cloudflare secrets directly from `process.env` in application code; always use `readEnv(...)` so the runtime cache is respected.

### Health check

After deploying, verify wiring with:

```bash
curl https://trademall.co.ke/api/_internal/config-check
```

It returns booleans for required secrets (`API_KEY_PEPPER`, `AD_TOKEN_SECRET`, `PAYZA_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) without echoing their values.

## Pen-test remediation (Dec 2026)

- `payments_select_public` is dropped (migration `20261209000001_lock_down_payments_rls.sql`); payment reads go through the service-role client or the org-member policy.
- New secret **`CONFIG_CHECK_SECRET`**: `/api/_internal/config-check` returns 404 without `Authorization: Bearer <secret>`.
- `IMPRESSION_FLUSH_SECRET` is now mandatory for both GET and POST on `/api/worker/impression-flush` (fail closed). Update any cron/QStash caller to send the bearer header.
- The payment callback no longer trusts its claimed status when the provider cannot be reached (returns 500 so the provider retries), and wallet credit requires a verified amount and currency.
