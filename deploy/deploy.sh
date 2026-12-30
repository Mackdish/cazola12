#!/usr/bin/env bash
# Build and release TradeMall on the VPS itself, without GitHub Actions.
#
#   sudo trademall-deploy                 # deploy the latest main
#   sudo trademall-deploy <branch|sha>    # deploy a branch or commit
#   sudo trademall-deploy --skip-tests    # skip the test run (faster)
#
# Steps: update the source checkout in /srv/trademall/src, install
# dependencies, run the tests, build the Node server with the Supabase target
# from /etc/trademall/build.env, then hand the bundle to release.sh, which
# switches releases, checks health and rolls back on failure.
#
# Everything runs inside main(), so bash has read the whole script before the
# git update can change this file on disk.
set -euo pipefail

main() {
  local REPO=https://github.com/mackdish/cazola12.git
  local SRC=/srv/trademall/src
  local BUILD_ENV=/etc/trademall/build.env
  local REF=main SKIP_TESTS=0 arg

  for arg in "$@"; do
    case "$arg" in
      --skip-tests) SKIP_TESTS=1 ;;
      -h|--help) sed -n '2,8p' "$0"; return 0 ;;
      *) REF="$arg" ;;
    esac
  done

  # Run as the deploy user (it owns /srv/trademall and may restart the service).
  if [ "$(id -un)" != deploy ]; then
    exec sudo -u deploy -H bash "$0" "$@"
  fi

  exec 9>/tmp/trademall-deploy.lock
  flock -n 9 || { echo "Another deploy is running." >&2; return 1; }

  if [ ! -r "$BUILD_ENV" ]; then
    echo "Missing $BUILD_ENV (run setup-server.sh)." >&2; return 1
  fi
  set -a; . "$BUILD_ENV"; set +a
  if [ -z "${SUPABASE_TARGET_URL:-}" ] || [ -z "${SUPABASE_TARGET_PUBLISHABLE_KEY:-}" ]; then
    echo "Fill in SUPABASE_TARGET_URL and SUPABASE_TARGET_PUBLISHABLE_KEY in $BUILD_ENV." >&2; return 1
  fi

  echo "==> Source ($REF)"
  if [ ! -d "$SRC/.git" ]; then git clone -q "$REPO" "$SRC"; fi
  cd "$SRC"
  git fetch -q --prune origin
  if git rev-parse -q --verify "origin/$REF^{commit}" >/dev/null; then
    git checkout -q --force -B deploy-build "origin/$REF"
  else
    git checkout -q --force --detach "$REF"
  fi
  git clean -qfdx -e node_modules
  local SHA; SHA="$(git rev-parse --short=7 HEAD)"
  echo "    $(git log -1 --format='%h %s')"

  echo "==> Dependencies"
  npx -y bun@1 install --frozen-lockfile

  if [ "$SKIP_TESTS" = 0 ]; then
    echo "==> Tests"
    npx vitest run
  fi

  echo "==> Build (Supabase: $SUPABASE_TARGET_URL)"
  rm -rf dist
  DEPLOY_TARGET=node NODE_OPTIONS="--max-old-space-size=3072" npx vite build

  echo "==> Release"
  local RELEASE_ID TARBALL
  RELEASE_ID="$(date -u +%Y%m%d%H%M%S)-$SHA"
  TARBALL="/tmp/trademall-$RELEASE_ID.tgz"
  tar -czf "$TARBALL" dist package.json
  rm -rf dist
  bash deploy/release.sh "$RELEASE_ID" "$TARBALL"
}

main "$@"
exit $?
