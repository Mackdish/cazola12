#!/usr/bin/env bash
# Activate an uploaded release on the VPS. Run by the GitHub Actions deploy
# (as the "deploy" user):   bash release.sh <release-id> <tarball>
#
# 1. unpack into /srv/trademall/releases/<release-id>
# 2. point /srv/trademall/current at it and restart the service
# 3. wait for /api/public/health; if it never comes up, switch back to the
#    previous release and restart again
# 4. keep the newest 5 releases
set -euo pipefail

RELEASE_ID="$1"
TARBALL="$2"
ROOT=/srv/trademall
RELEASES="$ROOT/releases"
TARGET="$RELEASES/$RELEASE_ID"
HEALTH=http://127.0.0.1:3001/api/public/health

mkdir -p "$TARGET"
tar -xzf "$TARBALL" -C "$TARGET"
rm -f "$TARBALL"

PREVIOUS="$(readlink -f "$ROOT/current" 2>/dev/null || true)"

ln -sfn "$TARGET" "$ROOT/current.new"
mv -Tf "$ROOT/current.new" "$ROOT/current"
sudo /bin/systemctl restart trademall

healthy() {
  for _ in $(seq 1 30); do
    if curl --fail --silent --max-time 3 "$HEALTH" >/dev/null; then return 0; fi
    sleep 2
  done
  return 1
}

if healthy; then
  echo "Release $RELEASE_ID is live."
else
  echo "Release $RELEASE_ID failed its health check." >&2
  sudo /bin/journalctl -u trademall -n 60 --no-pager >&2 || true
  if [ -n "$PREVIOUS" ] && [ -d "$PREVIOUS" ] && [ "$PREVIOUS" != "$TARGET" ]; then
    echo "Rolling back to $(basename "$PREVIOUS")." >&2
    ln -sfn "$PREVIOUS" "$ROOT/current.new"
    mv -Tf "$ROOT/current.new" "$ROOT/current"
    sudo /bin/systemctl restart trademall
    healthy && echo "Rolled back; the previous release is live." >&2
  fi
  exit 1
fi

# Keep the newest 5 releases (never the live one).
LIVE="$(readlink -f "$ROOT/current")"
ls -1dt "$RELEASES"/*/ 2>/dev/null | tail -n +6 | while read -r dir; do
  [ "$(readlink -f "$dir")" = "$LIVE" ] || rm -rf "$dir"
done
