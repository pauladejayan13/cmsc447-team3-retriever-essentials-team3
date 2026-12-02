#!/usr/bin/env bash
# scripts/reset-dev.sh — tear down the LOCAL docker stack, rebuild, seed.
# Refuses to run if DATABASE_URL points at a shared/remote host so we never
# wipe Neon by accident.
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ ! -f .env ]]; then
    echo "No .env — copying from .env.example."
    cp .env.example .env
fi

# Pull DATABASE_URL out of .env without echoing it. Any host outside the local
# allowlist means "someone else's database" — stop.
db_url="$(grep -E '^DATABASE_URL\s*=' .env | head -1 | sed 's/^DATABASE_URL\s*=\s*//')"
if [[ -n "$db_url" ]]; then
    # Extract the host between "://[user[:pw]@]" and the next ":" or "/".
    host="$(printf '%s' "$db_url" | sed -E 's|^[^:]+://([^@]*@)?([^:/?]+).*|\2|' | tr '[:upper:]' '[:lower:]')"
    case "$host" in
        ""|localhost|127.0.0.1|::1|db) ;;
        *)
            echo "DATABASE_URL points at '$host'. reset-dev.sh only wipes the LOCAL docker db. Unset DATABASE_URL in .env (or comment it out) and re-run." >&2
            exit 1
            ;;
    esac
fi

read -r -p "This deletes the local docker db volume and reseeds fake data. Type 'yes' to continue: " answer
if [[ "$answer" != "yes" ]]; then
    echo "Aborted."
    exit 0
fi

echo "Tearing down…"
docker compose down -v
echo "Rebuilding…"
docker compose up -d --build

echo "Waiting for /health…"
for _ in $(seq 1 30); do
    if curl -sf http://localhost:8000/health >/dev/null; then break; fi
    sleep 2
done

echo "Seeding fake data…"
docker compose exec -T backend python -m app.seed

echo ""
echo "Dashboard: http://localhost:5173"
echo "API docs:  http://localhost:8000/docs"
echo "Demo accounts: admin@bnid.test (admin) and contributor@bnid.test — password from DEMO_PASSWORD."
