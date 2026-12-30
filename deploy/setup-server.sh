#!/usr/bin/env bash
# One-time setup of the Contabo VPS for TradeMall. Run as root (or with sudo):
#   sudo bash deploy/setup-server.sh
# Safe to re-run. Touches nothing outside TradeMall (no web server changes:
# public traffic arrives through the Cloudflare Tunnel).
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
mkdir -p /srv/trademall/releases /etc/trademall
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

echo "==> Build settings for deploy.sh"
if [ ! -f /etc/trademall/build.env ]; then
  cp build.env.example /etc/trademall/build.env
  ANON="$(grep -m1 '^ANON_KEY=' /opt/supabase-trademall/.env 2>/dev/null | cut -d= -f2- || true)"
  [ -n "$ANON" ] && sed -i "s|^SUPABASE_TARGET_PUBLISHABLE_KEY=$|SUPABASE_TARGET_PUBLISHABLE_KEY=$ANON|" /etc/trademall/build.env
  echo "    Created /etc/trademall/build.env."
fi
chown root:deploy /etc/trademall/build.env
chmod 640 /etc/trademall/build.env
install -m 755 deploy.sh /usr/local/bin/trademall-deploy

echo "==> systemd units"
install -m 644 trademall.service trademall-tick.service trademall-tick.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable trademall.service trademall-tick.timer

echo "==> Nightly backups"
command -v rclone >/dev/null || apt-get install -y rclone
install -m 755 backup.sh /usr/local/bin/trademall-backup
install -m 644 trademall-backup.service trademall-backup.timer /etc/systemd/system/
systemctl daemon-reload
if [ ! -f /etc/trademall/backup.env ]; then
  install -m 600 backup.env.example /etc/trademall/backup.env
  echo "    Created /etc/trademall/backup.env: fill in the R2 backup bucket, then:"
  echo "    sudo trademall-backup && sudo systemctl enable --now trademall-backup.timer"
fi
chmod 600 /etc/trademall/backup.env

echo "==> Let the deploy user restart only this service"
cat > /etc/sudoers.d/trademall-deploy <<'SUDO'
deploy ALL=(root) NOPASSWD: /bin/systemctl restart trademall, /bin/journalctl -u trademall -n 60 --no-pager
SUDO
chmod 440 /etc/sudoers.d/trademall-deploy
visudo -cf /etc/sudoers.d/trademall-deploy

echo "==> Public access"
echo "    TradeMall is published through the Cloudflare Tunnel 'trademall' (cloudflared),"
echo "    not a web server on this machine: routes vps./trademall.co.ke -> http://127.0.0.1:3001."
systemctl is-active --quiet cloudflared && echo "    cloudflared is running." || echo "    WARNING: cloudflared is not running (sudo systemctl status cloudflared)."

echo
echo "Done. Next:"
echo "  1. Fill in /etc/trademall/trademall.env"
echo "  2. Deploy:  sudo trademall-deploy"
echo "     (or use GitHub Actions: see deploy/README.md)"
