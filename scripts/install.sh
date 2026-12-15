#!/usr/bin/env bash
#
# One-command Nurby installer.
#
#   curl -fsSL https://raw.githubusercontent.com/Eshpelin/nurby/main/scripts/install.sh | bash
#
# or, from a checkout:  ./scripts/install.sh
#
# What it does, in order. Each step is skipped if already done, so it is safe
# to re-run (re-running also works as a repair):
#   1. Checks git, curl, unzip and Docker (with the daemon running).
#   2. Gets the code (clones into $NURBY_DIR, default ~/nurby, unless you are
#      already inside a checkout).
#   3. Creates .env and generates a persistent JWT_SECRET. That secret also
#      encrypts camera passwords, so it must survive restarts.
#   4. Downloads the detection and face models (~430 MB, once).
#   5. Builds and starts the stack, waits until the API is healthy, and
#      opens the browser.
#
# Options (environment variables):
#   NURBY_DIR=path      where to install (default ~/nurby)
#   NURBY_NO_OPEN=1     do not open the browser
#   NURBY_DRY_RUN=1     print what would run, change nothing
set -euo pipefail

REPO_URL="${NURBY_REPO_URL:-https://github.com/Eshpelin/nurby.git}"
APP_URL="http://localhost:4747"
HEALTH_URL="http://localhost:4748/api/health"
DRY="${NURBY_DRY_RUN:-0}"

say()  { printf '\033[1;32m[nurby]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[nurby]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[nurby]\033[0m %s\n' "$*" >&2; exit 1; }
run()  { if [ "$DRY" = "1" ]; then echo "  (dry run) $*"; else "$@"; fi; }

# ── 1. Prerequisites ─────────────────────────────────────────────────────────
say "Checking your system."
missing=()
for tool in git curl unzip; do
  command -v "$tool" >/dev/null 2>&1 || missing+=("$tool")
done
if [ "${#missing[@]}" -gt 0 ]; then
  die "Missing: ${missing[*]}. Install them first (macOS: 'brew install ${missing[*]}', Debian/Ubuntu: 'sudo apt-get install ${missing[*]}'), then re-run."
fi

if ! command -v docker >/dev/null 2>&1; then
  die "Docker is not installed. Get Docker Desktop from https://www.docker.com/products/docker-desktop/ (Linux: https://docs.docker.com/engine/install/), open it once, then re-run this."
fi
if ! docker compose version >/dev/null 2>&1; then
  die "Docker is installed but 'docker compose' is not available. Update Docker Desktop, or install the Compose plugin: https://docs.docker.com/compose/install/"
fi
if [ "$DRY" != "1" ] && ! docker info >/dev/null 2>&1; then
  die "Docker is installed but not running. Open Docker Desktop and wait for the whale icon, then re-run."
fi

# ── 2. Code ──────────────────────────────────────────────────────────────────
if [ -f docker-compose.yml ] && [ -f VERSION ] && grep -q "nurby" docker-compose.yml 2>/dev/null; then
  ROOT="$(pwd)"
  say "Using the Nurby checkout in $ROOT."
else
  ROOT="${NURBY_DIR:-$HOME/nurby}"
  if [ -d "$ROOT/.git" ]; then
    say "Found an existing checkout at $ROOT. Leaving your code as is."
  else
    say "Downloading Nurby into $ROOT."
    run git clone --depth 1 "$REPO_URL" "$ROOT"
  fi
fi
[ "$DRY" = "1" ] && [ ! -d "$ROOT" ] && { say "Dry run finished. Nothing was changed."; exit 0; }
cd "$ROOT"

# ── 3. Settings ──────────────────────────────────────────────────────────────
if [ ! -f .env ]; then
  say "Creating .env."
  run cp .env.example .env
fi
if [ "$DRY" != "1" ] && grep -Eq '^JWT_SECRET=$' .env; then
  say "Generating a private signing key (JWT_SECRET)."
  if command -v openssl >/dev/null 2>&1; then
    secret="$(openssl rand -base64 48 | tr -d '\n=/+' | cut -c1-48)"
  else
    secret="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 48)"
  fi
  # Portable in-place edit (BSD and GNU sed differ on -i).
  tmp="$(mktemp)"
  sed "s|^JWT_SECRET=\$|JWT_SECRET=${secret}|" .env > "$tmp" && cat "$tmp" > .env && rm -f "$tmp"
fi

# ── 4. Models ────────────────────────────────────────────────────────────────
say "Fetching AI models (about 430 MB the first time, skipped after)."
run bash scripts/fetch-models.sh

# ── 5. Start ─────────────────────────────────────────────────────────────────
say "Building and starting Nurby. The first build takes 5 to 20 minutes."
run docker compose up -d --build

if [ "$DRY" = "1" ]; then
  say "Dry run finished. Nothing was changed."
  exit 0
fi

say "Waiting for Nurby to come up."
ready=0
for _ in $(seq 1 180); do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then ready=1; break; fi
  sleep 2
done
if [ "$ready" != "1" ]; then
  warn "Nurby is still starting (or hit a problem). Check progress with:  docker compose logs -f api"
  warn "When it is ready, open $APP_URL"
  exit 1
fi

say "Nurby is running at $APP_URL"
say "Open it and choose 'Show me some magic' to see it work with a demo camera."
say "Stop: 'docker compose down'   Update: './scripts/update.sh'   Logs: 'docker compose logs -f'"

if [ "${NURBY_NO_OPEN:-0}" != "1" ]; then
  if command -v open >/dev/null 2>&1; then open "$APP_URL" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$APP_URL" >/dev/null 2>&1 || true
  fi
fi
