# Deploying TradeMall to the Contabo VPS

The app runs as a Node server on `127.0.0.1:3001` and talks to its own
self-hosted Supabase (`/opt/supabase-trademall`, API on `127.0.0.1:8100`). Nothing
listens on a public port: visitors reach both through the **Cloudflare Tunnel**
`trademall`. Every push to `main` builds, tests and deploys the app through
GitHub Actions. Resend, Payza and the R2 bucket stay where they are.

```
visitor → Cloudflare (TLS, WAF, real IP + country) → tunnel → Node 127.0.0.1:3001
browser → api.trademall.co.ke → tunnel → Supabase 127.0.0.1:8100
Node server-side calls → Supabase 127.0.0.1:8100 directly (SUPABASE_INTERNAL_URL)
systemd timer → POST /api/worker/tick (every minute)
```

Other sites on the server (bati-index.com, its Caddy and its Supabase) are not touched.

## 1. Cloudflare

1. **Tunnel routes** (Zero Trust → Networks → Tunnels → `trademall` → Published application routes):
   - `api.trademall.co.ke` → `http://127.0.0.1:8100`
   - `vps.trademall.co.ke` → `http://127.0.0.1:3001` (for testing; the main domain is added at the switch)
2. **WAF custom rules** (Security → WAF → Custom rules, action *Block*):
   - `starts_with(http.request.uri.path, "/api/worker/")`
   - `http.host eq "api.trademall.co.ke" and not starts_with(http.request.uri.path, "/auth/") and not starts_with(http.request.uri.path, "/rest/")`
3. **R2 API token.** Go to R2 → *Manage R2 API Tokens* → Create, with *Object Read & Write* on
   bucket `trademall`. Note the Access Key ID, the Secret Access Key and your Account ID.
4. **Workers AI token** (optional, for the backup image model). Go to My Profile → API Tokens →
   Create, with permission *Workers AI: Read*.

## 2. Server setup (once)

```bash
git clone https://github.com/mackdish/cazola12.git /tmp/tm && cd /tmp/tm/deploy
sudo bash setup-server.sh
sudo nano /etc/trademall/trademall.env      # copy the values from the Cloudflare Worker's settings
```

`setup-server.sh` does the following:
- installs Node 22
- creates the `trademall` user (runs the app) and the `deploy` user (GitHub Actions)
- installs the systemd service and the per-minute timer
- lets `deploy` restart only this service
- checks that `cloudflared` is running (it changes no web server settings)

In the env file, use the **self-hosted** Supabase's values:
- `EXTERNAL_SUPABASE_SERVICE_ROLE_KEY` = `SERVICE_ROLE_KEY` from `/opt/supabase-trademall/.env`
- `SUPABASE_INTERNAL_URL=http://127.0.0.1:8100`

## Deploying by hand: `trademall-deploy`

`setup-server.sh` installs `deploy.sh` as `/usr/local/bin/trademall-deploy`. It builds
on the VPS itself, so no GitHub secrets are needed:

```bash
sudo trademall-deploy                 # latest main
sudo trademall-deploy --skip-tests    # faster
sudo trademall-deploy my-branch       # a branch or commit
```

It updates `/srv/trademall/src`, installs dependencies, runs the tests, builds with the
Supabase target from `/etc/trademall/build.env`, then releases with the same health
check and automatic rollback as the GitHub deploy. A build takes a few minutes and up
to ~3 GB of memory. After a change to `deploy.sh`, re-run `setup-server.sh` to refresh
the installed copy.

You can use this instead of GitHub Actions, or both. If you leave `VPS_HOST` unset,
GitHub only tests each push and never deploys.

## 3. GitHub: deploy key and secrets

On your computer:

```bash
ssh-keygen -t ed25519 -f trademall_deploy -N "" -C github-actions
ssh-copy-id -i trademall_deploy.pub deploy@<vps-ip>      # or append it to /home/deploy/.ssh/authorized_keys
ssh-keyscan <vps-ip>                                     # output → VPS_KNOWN_HOSTS
```

Repository → Settings → Secrets and variables → Actions:

| Secret | Value |
|---|---|
| `VPS_HOST` | the VPS IP |
| `VPS_SSH_KEY` | contents of `trademall_deploy` (the private key) |
| `VPS_KNOWN_HOSTS` | the `ssh-keyscan` output |
| `VPS_SSH_PORT` | only if SSH isn't on 22 |

And under the **Variables** tab (public values, not secrets):

| Variable | Value |
|---|---|
| `SUPABASE_TARGET_URL` | `https://api.trademall.co.ke` |
| `SUPABASE_TARGET_PUBLISHABLE_KEY` | `ANON_KEY` from `/opt/supabase-trademall/.env` |
| `SUPABASE_TARGET_PROJECT_ID` | `trademall` |

Without these, the VPS build would talk to Supabase Cloud.

Then go to Actions → **Deploy to VPS** → *Run workflow*. Each release goes into
`/srv/trademall/releases/<time-sha>`. If its health check fails, the previous release
is restored automatically.

## 4. Test on vps.trademall.co.ke

1. The tunnel route for `vps.trademall.co.ke` from step 1 is enough; no DNS record to add.
2. Temporarily add `vps.trademall.co.ke` to `TURNSTILE_HOSTNAMES` (in the env file and in the
   Turnstile widget settings), then `sudo systemctl restart trademall`.
3. Check each of these:
   - sign in
   - M-Pesa top-up (Payza callbacks still go to trademall.co.ke, which is fine)
   - creative upload (proves R2 over S3 works)
   - an ad on a test page, and its impression and click
   - a queued email being sent
   - `journalctl -u trademall-tick -n 20` showing a tick every minute

## 5. Switch the main domain

1. **Freeze and copy the data.** Pick a quiet time. Check that no M-Pesa payment is pending,
   take a fresh dump from Supabase Cloud and import it into `trademall-db`, exactly as in the
   practice run (empty the database first). Users will need to sign in again.
2. Cloudflare → Workers → `pixel-perfect-frame-34` → Settings → Domains & Routes: **remove**
   `trademall.co.ke` (and `www`, if it's listed).
3. Tunnel `trademall` → add routes **`trademall.co.ke`** and **`www.trademall.co.ke`** →
   `http://127.0.0.1:3001`. Cloudflare creates the DNS records.
4. Put `trademall.co.ke` back as the only `TURNSTILE_HOSTNAMES` entry needed, and restart.
5. Hard-refresh the site and check `https://trademall.co.ke/api/public/health`.

To go back, remove the two tunnel routes and re-add the custom domain to the Worker.
Anything written on the VPS after the switch would then be missing from Cloud, so decide
quickly. Keep the Worker for a week as your fallback, then turn off its Git builds so
`main` deploys only to the VPS.

## Day to day

```bash
journalctl -u trademall -f              # app logs
journalctl -u trademall-tick -n 50      # scheduled jobs
systemctl status trademall
cd /opt/supabase-trademall && docker compose ps   # Supabase
ls -1t /srv/trademall/releases          # roll back by pointing "current" at an older one:
sudo -u deploy ln -sfn /srv/trademall/releases/<id> /srv/trademall/current && sudo systemctl restart trademall
```

The Cloudflare build still works (`npm run build`), so either target can be deployed.
