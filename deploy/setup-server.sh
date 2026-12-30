#!/usr/bin/env bash
# One-time setup of the Contabo VPS for TradeMall. Run as root (or with sudo):
#   sudo bash deploy/setup-server.sh
# Safe to re-run. Leaves your existing Caddy sites alone.
set -euo pipefail
cd "$(dirname "$0")"

echo "==> Node.js 22"
if ! command -v node >/dev/null || ! node -v | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

echo "==> Users: trademall (runs the app), deploy (GitHub Actions)"
id trademall >/dev/null 2>&1 || useradd --system --home /srv/trademall --shell /usr/sbin/nologin trademall
id deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash deploy
mkdir -p /home/deploy/.ssh && chmod 700 /home/deploy/.ssh && chown -R deploy:deploy /home/deploy/.ssh

echo "==> Folders"
mkdir -p /srv/trademall/releases /etc/trademall /etc/caddy/sites /etc/caddy/certs /var/log/caddy
chown -R deploy:trademall /srv/trademall
chmod 755 /srv/trademall /srv/trademall/releases

echo "==> Environment file"
if [ ! -f /etc/trademall/trademall.env ]; then
  cp trademall.env.example /etc/trademall/trademall.env
  sed -i "s/^CRON_SECRET=$/CRON_SECRET=$(openssl rand -hex 32)/" /etc/trademall/trademall.env
  echo "    Created /etc/trademall/trademall.env: fill in the secrets before the first deploy."
fi
chown root:trademall /etc/trademall/trademall.env
chmod 640 /etc/trademall/trademall.env

echo "==> systemd units"
install -m 644 trademall.service trademall-tick.service trademall-tick.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable trademall.service trademall-tick.timer

echo "==> Let the deploy user restart only this service"
cat > /etc/sudoers.d/trademall-deploy <<'SUDO'
deploy ALL=(root) NOPASSWD: /bin/systemctl restart trademall, /bin/journalctl -u trademall -n 60 --no-pager
SUDO
chmod 440 /etc/sudoers.d/trademall-deploy
visudo -cf /etc/sudoers.d/trademall-deploy

echo "==> Caddy site"
install -m 644 trademall.caddy /etc/caddy/sites/trademall.caddy
if ! grep -q 'import /etc/caddy/sites/\*' /etc/caddy/Caddyfile; then
  printf '\nimport /etc/caddy/sites/*\n' >> /etc/caddy/Caddyfile
  echo "    Added 'import /etc/caddy/sites/*' to /etc/caddy/Caddyfile."
fi
if [ -f /etc/caddy/certs/trademall-origin.pem ] && [ -f /etc/caddy/certs/trademall-origin.key ]; then
  chown root:caddy /etc/caddy/certs/trademall-origin.* && chmod 640 /etc/caddy/certs/trademall-origin.*
  caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
else
  echo "    Origin certificate missing: save it as /etc/caddy/certs/trademall-origin.pem/.key, then: systemctl reload caddy"
fi

echo
echo "Done. Next:"
echo "  1. Fill in /etc/trademall/trademall.env"
echo "  2. Add the GitHub Actions public key to /home/deploy/.ssh/authorized_keys"
echo "  3. Push to main (or run the 'Deploy to VPS' workflow) for the first release"
