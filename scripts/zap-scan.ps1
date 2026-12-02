# scripts/zap-scan.ps1 — SCRUM-51: OWASP ZAP baseline against the local e2e
# stack. Mirrors scripts/e2e.ps1: brings the CI-only compose stack up, waits
# for /health, runs the ZAP baseline Docker image against the frontend, and
# writes the HTML report to docs/security/zap-baseline.html.
#
# Never points at Neon or any shared instance — the e2e override pins the DB.
# The script refuses if your .env's DATABASE_URL is a remote host (same guard
# as the e2e script, so you can't scan prod by mistake).

$ErrorActionPreference = "Stop"

Push-Location (Join-Path $PSScriptRoot "..")
try {
    $envFile = Join-Path (Get-Location) ".env"
    if (Test-Path $envFile) {
        $dbUrl = (Select-String -Path $envFile -Pattern '^\s*DATABASE_URL\s*=' -ErrorAction SilentlyContinue |
                  Select-Object -First 1).Line -replace '^\s*DATABASE_URL\s*=\s*', ''
        if ($dbUrl) {
            if ($dbUrl -match '^[^:]+://(?:[^@]*@)?([^:/?]+)') {
                $host = $Matches[1].ToLower()
                $local = @('', 'localhost', '127.0.0.1', '::1', 'db')
                if (-not ($local -contains $host)) {
                    Write-Error "zap-scan refuses to run: DATABASE_URL in .env is '$host'. Comment it out first, or pass the e2e override explicitly."
                    exit 1
                }
            }
        }
    }

    $files = @('-f', 'docker-compose.yml', '-f', 'docker-compose.e2e.yml')
    Write-Host "[zap] bringing down any previous stack..."
    docker compose @files down -v | Out-Null

    Write-Host "[zap] bringing up the e2e stack..."
    docker compose @files up -d --build

    Write-Host "[zap] waiting for /health..."
    $healthy = $false
    for ($i = 0; $i -lt 40; $i++) {
        try {
            $r = Invoke-WebRequest -Uri "http://localhost:8000/health" -UseBasicParsing -TimeoutSec 2
            if ($r.StatusCode -eq 200) { $healthy = $true; break }
        } catch { Start-Sleep -Seconds 2 }
    }
    if (-not $healthy) {
        docker compose @files logs backend --tail 50
        docker compose @files down -v
        Write-Error "/health never came up."
        exit 1
    }

    Write-Host "[zap] seeding the throwaway database..."
    docker compose @files exec -T backend python -m app.seed | Out-Null

    $reportDir = Join-Path (Get-Location) "docs/security"
    if (-not (Test-Path $reportDir)) { New-Item -ItemType Directory -Path $reportDir | Out-Null }
    $reportHost = Join-Path $reportDir "zap-baseline.html"

    Write-Host "[zap] running baseline scan..."
    # host.docker.internal lets the ZAP container reach the dev frontend on
    # the host; -I = report issues only without failing on medium. We fail
    # the script on exit 2 (FAIL-NEW) ourselves below so Medium+ blocks CI.
    docker run --rm `
        --add-host=host.docker.internal:host-gateway `
        -v "${reportDir}:/zap/wrk/:rw" `
        -t zaproxy/zap-stable `
        zap-baseline.py -t http://host.docker.internal:5173 `
                        -r zap-baseline.html `
                        -I
    $zapExit = $LASTEXITCODE
    Write-Host "[zap] report: $reportHost"

    Write-Host "[zap] tearing down..."
    docker compose @files down -v | Out-Null

    # ZAP baseline exit codes: 0 pass, 1 warn (Low/Info), 2 fail (Medium/High).
    # Fail CI only on Medium/High.
    if ($zapExit -ge 2) {
        Write-Error "ZAP found Medium or High-severity findings. See docs/security/zap-baseline.html."
        exit $zapExit
    }
    exit 0
}
finally {
    Pop-Location
}
