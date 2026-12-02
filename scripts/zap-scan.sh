#!/usr/bin/env bash
# scripts/zap-scan.sh — SCRUM-51: OWASP ZAP baseline against the local e2e
# stack. Bash/MINGW counterpart to zap-scan.ps1.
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
            echo "zap-scan refuses: DATABASE_URL in .env is '$host'. Comment it out first." >&2
            exit 1
        fi
    fi
fi

files=(-f docker-compose.yml -f docker-compose.e2e.yml)

echo "[zap] bringing down any previous stack…"
docker compose "${files[@]}" down -v >/dev/null 2>&1 || true

echo "[zap] bringing up the e2e stack…"
docker compose "${files[@]}" up -d --build

echo "[zap] waiting for /health…"
for _ in $(seq 1 40); do
    if curl -sf http://localhost:8000/health >/dev/null; then healthy=1; break; fi
    sleep 2
done
if [[ -z "${healthy:-}" ]]; then
    echo "/health never came up." >&2
    docker compose "${files[@]}" logs backend --tail 50
    docker compose "${files[@]}" down -v
    exit 1
fi

echo "[zap] seeding the throwaway database…"
docker compose "${files[@]}" exec -T backend python -m app.seed >/dev/null

report_dir="$(pwd)/docs/security"
mkdir -p "$report_dir"

echo "[zap] running baseline scan…"
# -I = report issues only without failing on medium; we fail on exit 2 ourselves.
set +e
docker run --rm \
    --add-host=host.docker.internal:host-gateway \
    -v "${report_dir}:/zap/wrk/:rw" \
    -t zaproxy/zap-stable \
    zap-baseline.py -t http://host.docker.internal:5173 \
                    -r zap-baseline.html \
                    -I
zap_exit=$?
set -e
echo "[zap] report: $report_dir/zap-baseline.html"

echo "[zap] tearing down…"
docker compose "${files[@]}" down -v >/dev/null 2>&1 || true

# ZAP baseline exit codes: 0 pass, 1 warn (Low/Info), 2 fail (Medium/High).
if (( zap_exit >= 2 )); then
    echo "ZAP found Medium or High-severity findings. See docs/security/zap-baseline.html." >&2
    exit $zap_exit
fi
exit 0
