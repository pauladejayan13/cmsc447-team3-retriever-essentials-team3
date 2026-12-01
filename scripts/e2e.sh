#!/usr/bin/env bash
# scripts/e2e.sh — runs the Playwright e2e suite against a throwaway LOCAL
# docker stack. Refuses if .env's DATABASE_URL points at a non-local host.
set -euo pipefail

cd "$(dirname "$0")/.."

local_hosts=('' localhost 127.0.0.1 ::1 db)
is_local_host() {
    local h="$1"
    for allowed in "${local_hosts[@]}"; do
        [[ "$h" == "$allowed" ]] && return 0
    done
    return 1
}

if [[ -f .env ]]; then
    db_url="$(grep -E '^\s*DATABASE_URL\s*=' .env | head -1 | sed 's/^\s*DATABASE_URL\s*=\s*//' || true)"
    if [[ -n "${db_url:-}" ]]; then
        host="$(printf '%s' "$db_url" | sed -E 's|^[^:]+://([^@]*@)?([^:/?]+).*|\2|' | tr '[:upper:]' '[:lower:]')"
        if ! is_local_host "$host"; then
            echo "e2e refuses to run: DATABASE_URL in .env is '$host', not a local host. Comment it out first." >&2
            exit 1
        fi
    fi
fi

files=(-f docker-compose.yml -f docker-compose.e2e.yml)

echo "[e2e] bringing down any previous stack…"
docker compose "${files[@]}" down -v >/dev/null 2>&1 || true

echo "[e2e] bringing up the e2e stack…"
docker compose "${files[@]}" up -d --build

echo "[e2e] waiting for /health…"
for _ in $(seq 1 40); do
    if curl -sf http://localhost:8000/health >/dev/null; then
        healthy=1; break
    fi
    sleep 2
done
if [[ -z "${healthy:-}" ]]; then
    echo "/health never came up." >&2
    docker compose "${files[@]}" logs backend --tail 50
    docker compose "${files[@]}" down -v
    exit 1
fi

echo "[e2e] seeding the throwaway local database…"
docker compose "${files[@]}" exec -T backend python -m app.seed

echo "[e2e] running Playwright…"
cd frontend
set +e
npx playwright test
code=$?
set -e
cd ..

echo "[e2e] tearing down…"
docker compose "${files[@]}" down -v

exit "$code"
