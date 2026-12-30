# Deploying TradeMall to the Contabo VPS

The app runs as a Node server behind **Caddy**, with **Cloudflare** still in front
(DNS proxied, orange cloud). Every push to `main` builds, tests and deploys it
through GitHub Actions. Supabase, Upstash, Resend, Payza and the R2 bucket stay
exactly where they are.

```
visitor → Cloudflare (TLS, cache, real IP + country) → Caddy :443 → Node :3001
                                       systemd timer → POST /api/worker/tick (every minute)
```

## 1. Cloudflare: three credentials

1. **Origin certificate.** Go to SSL/TLS → Origin Server → *Create certificate*. Keep the defaults
   (`trademall.co.ke`, `*.trademall.co.ke`, 15 years). Save the two parts as
   `/etc/caddy/certs/trademall-origin.pem` and `.key` on the server. Then set
   SSL/TLS → Overview to **Full (strict)**.
2. **R2 API token.** Go to R2 → *Manage R2 API Tokens* → Create, with *Object Read & Write* on
   bucket `trademall`. Note the Access Key ID, the Secret Access Key and your Account ID.
3. **Workers AI token** (optional, for the backup image model). Go to My Profile → API Tokens →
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
- adds `import /etc/caddy/sites/*` to your Caddyfile, leaving your existing sites as they are

Its Caddy site only accepts connections from Cloudflare, because the app trusts
Cloudflare's IP and country headers. Your other sites are not affected.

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

Then go to Actions → **Deploy to VPS** → *Run workflow*. Each release goes into
`/srv/trademall/releases/<time-sha>`. If its health check fails, the previous release
is restored automatically.

## 4. Test on vps.trademall.co.ke

1. In Cloudflare DNS, add **A `vps` → VPS IP**, proxied.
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

1. Cloudflare → Workers → `pixel-perfect-frame-34` → Settings → Domains & Routes: **remove**
   `trademall.co.ke` (and `www`, if it's listed).
2. DNS: add **A `@` → VPS IP** and **CNAME `www` → `trademall.co.ke`**, both proxied.
3. Hard-refresh the site and check `https://trademall.co.ke/api/public/health`.

To go back, re-add the custom domain to the Worker. Keep the Worker for a week as
your fallback, then turn off its Git builds so `main` deploys only to the VPS.

## Day to day

```bash
journalctl -u trademall -f              # app logs
journalctl -u trademall-tick -n 50      # scheduled jobs
systemctl status trademall
ls -1t /srv/trademall/releases          # roll back by pointing "current" at an older one:
sudo -u deploy ln -sfn /srv/trademall/releases/<id> /srv/trademall/current && sudo systemctl restart trademall
```

The Cloudflare build still works (`npm run build`), so either target can be deployed.
