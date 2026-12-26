#!/bin/sh
# ─────────────────────────────────────────────────────────────
# init-env.sh — create a production .env with freshly generated secrets
#
# Usage (from the repository root):
#   sh scripts/init-env.sh --frontend-url https://bi.example.com
#   sh scripts/init-env.sh --frontend-url https://bi.example.com --force
#
# Options:
#   --frontend-url URL   Origin users browse to (required, e.g. https://bi.example.com)
#   --output FILE        Where to write the file (default: ./.env)
#   --force              Replace an existing file (the old one is kept as FILE.bak.<time>.<pid>)
#   -h, --help           Show this help
#
# What it does:
#   • Generates POSTGRES_PASSWORD, JWT_SECRET, ENCRYPTION_KEY and BOOTSTRAP_TOKEN
#     with `openssl rand`. Nothing is printed to the terminal.
#   • Writes the file with mode 600.
#   • Refuses to overwrite an existing file unless --force is given.
#
# Important:
#   • Back up the file. Losing ENCRYPTION_KEY makes stored connection passwords
#     unrecoverable; changing JWT_SECRET signs every user out.
#   • BOOTSTRAP_TOKEN is only for claiming a fresh install. Remove it from the file
#     and recreate the backend after the first administrator exists.
# ─────────────────────────────────────────────────────────────
set -eu
umask 077

usage() {
  sed -n '3,/^# ─/p' "$0" | sed 's/^# \{0,1\}//' | sed '$d'
}

FRONTEND_URL=""
OUTPUT=".env"
FORCE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --frontend-url) [ $# -ge 2 ] || { echo "error: --frontend-url needs a value" >&2; exit 2; }
                    FRONTEND_URL="$2"; shift 2 ;;
    --output)       [ $# -ge 2 ] || { echo "error: --output needs a value" >&2; exit 2; }
                    OUTPUT="$2"; shift 2 ;;
    --force)        FORCE=1; shift ;;
    -h|--help)      usage; exit 0 ;;
    *)              echo "error: unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if ! command -v openssl >/dev/null 2>&1; then
  echo "error: openssl is required to generate secrets" >&2
  exit 1
fi

if [ -z "$FRONTEND_URL" ]; then
  echo "error: --frontend-url is required (the origin users browse to)" >&2
  exit 2
fi

# Origin only: scheme://host[:port], no path, query, fragment, credentials or spaces.
case "$FRONTEND_URL" in
  http://*|https://*) ;;
  *) echo "error: --frontend-url must start with http:// or https://" >&2; exit 2 ;;
esac
case "$FRONTEND_URL" in
  *[[:space:]]*|*\?*|*\#*|*@*) echo "error: --frontend-url must be a plain origin" >&2; exit 2 ;;
esac
SCHEME="${FRONTEND_URL%%://*}"
REST="${FRONTEND_URL#*://}"
case "$REST" in
  */) REST="${REST%/}" ;;
esac
case "$REST" in
  */*) echo "error: --frontend-url must not include a path" >&2; exit 2 ;;
esac
HOST=""
PORT=""
HAS_PORT=0
case "$REST" in
  \[*\])
    HOST="$REST" ;;
  \[*\]:*)
    HOST="${REST%:*}"
    PORT="${REST##*:}"
    HAS_PORT=1 ;;
  *:*:*)
    echo "error: --frontend-url has an invalid host" >&2; exit 2 ;;
  *:*)
    HOST="${REST%:*}"
    PORT="${REST##*:}"
    HAS_PORT=1 ;;
  *)
    HOST="$REST" ;;
esac

case "$HOST" in
  \[*\])
    IPV6="${HOST#\[}"
    IPV6="${IPV6%\]}"
    case "$IPV6" in
      ''|*[!0-9A-Fa-f:.]*) echo "error: --frontend-url has an invalid IPv6 host" >&2; exit 2 ;;
    esac
    case "$IPV6" in
      *:*) ;;
      *) echo "error: --frontend-url has an invalid IPv6 host" >&2; exit 2 ;;
    esac ;;
  '')
    echo "error: --frontend-url must include a host" >&2; exit 2 ;;
  *[\[\]]*)
    echo "error: --frontend-url has an invalid host" >&2; exit 2 ;;
  *)
    if ! printf '%s\n' "$HOST" | awk '
      /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$/ && length($0) <= 253 { ok=1 }
      END { exit(ok ? 0 : 1) }'; then
      echo "error: --frontend-url has an invalid host" >&2; exit 2
    fi ;;
esac

if [ "$HAS_PORT" -eq 1 ]; then
  case "$PORT" in
    ''|0*|*[!0-9]*) echo "error: --frontend-url has an invalid port" >&2; exit 2 ;;
  esac
  if [ "$PORT" -gt 65535 ]; then
    echo "error: --frontend-url has an invalid port" >&2; exit 2
  fi
fi

HOST="$(printf '%s' "$HOST" | tr '[:upper:]' '[:lower:]')"
if [ "$HAS_PORT" -eq 1 ]; then
  FRONTEND_URL="$SCHEME://$HOST:$PORT"
else
  FRONTEND_URL="$SCHEME://$HOST"
fi

if [ "$SCHEME" = "http" ]; then
  case "$HOST" in
    localhost|127.0.0.1|'[::1]') ;;
    *) echo "warning: $FRONTEND_URL is not HTTPS. Put Litabase behind TLS before exposing it." >&2 ;;
  esac
fi

if [ -e "$OUTPUT" ]; then
  if [ "$FORCE" -ne 1 ]; then
    echo "error: $OUTPUT already exists. Re-run with --force to replace it (a backup is kept)." >&2
    exit 1
  fi
  BACKUP="$OUTPUT.bak.$(date +%Y%m%d%H%M%S).$$"
  n=1
  while [ -e "$BACKUP" ]; do
    BACKUP="$OUTPUT.bak.$(date +%Y%m%d%H%M%S).$$.$n"
    n=$((n + 1))
  done
  cp "$OUTPUT" "$BACKUP"
  chmod 600 "$BACKUP"
  echo "Existing file saved as $BACKUP"
fi

POSTGRES_PASSWORD="$(openssl rand -hex 24)"
JWT_SECRET="$(openssl rand -hex 32)"
ENCRYPTION_KEY="$(openssl rand -hex 32)"
BOOTSTRAP_TOKEN="$(openssl rand -hex 32)"

TMP="$OUTPUT.tmp.$$"
trap 'rm -f "$TMP"' EXIT INT TERM
cat > "$TMP" <<EOF
# Generated by scripts/init-env.sh. Keep this file private and back it up.
# Losing ENCRYPTION_KEY makes stored connection passwords unrecoverable.

FRONTEND_URL=$FRONTEND_URL

POSTGRES_PASSWORD=$POSTGRES_PASSWORD
JWT_SECRET=$JWT_SECRET
ENCRYPTION_KEY=$ENCRYPTION_KEY

# Fresh install only: enter this code on the registration page to claim the
# first administrator account, then delete this line and recreate the backend.
BOOTSTRAP_TOKEN=$BOOTSTRAP_TOKEN

# Optional: exact HTTPS origins allowed to frame signed dashboard embeds.
# Leave unset to keep embed routes non-frameable.
# EMBED_ALLOWED_ORIGINS=https://portal.example.com

# Optional: SMTP for scheduled reports and threshold alerts.
# SMTP_HOST=smtp.example.com
# SMTP_PORT=587
# SMTP_USER=reports@example.com
# SMTP_PASS=
# EMAIL_FROM=Litabase <reports@example.com>
EOF
chmod 600 "$TMP"
mv "$TMP" "$OUTPUT"
trap - EXIT INT TERM

cat <<EOF
Wrote $OUTPUT (mode 600) with new secrets.

Next steps:
  1. Back up $OUTPUT somewhere safe (a password manager or encrypted storage).
  2. Review the optional SMTP and embed settings in the file.
  3. Build and start:
       cd frontend && npm ci && npm run build && cd ..
       docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
  4. Open $FRONTEND_URL, register with the BOOTSTRAP_TOKEN from $OUTPUT, then remove
     that line from the file and recreate the backend:
       docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --force-recreate backend
EOF
