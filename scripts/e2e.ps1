#requires -version 5.1
# scripts/e2e.ps1 — runs the Playwright e2e suite against a throwaway LOCAL
# docker stack. Refuses to run if .env's DATABASE_URL points at a non-local
# host so an e2e run can NEVER wipe or test against the shared Neon database.
param()

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Repo = Split-Path -Parent $ScriptDir
Set-Location $Repo

# Refuse if DATABASE_URL in .env is non-local. We still won't use it (the
# override pins the DB), but the belt-and-suspenders check means a confused
# teammate who sets a Neon URL in .env can't accidentally start the e2e
# stack against their shared DB.
$LocalHosts = @("", "localhost", "127.0.0.1", "::1", "db")
if (Test-Path .env) {
    $dbLine = (Get-Content .env | Where-Object { $_ -match "^\s*DATABASE_URL\s*=" } | Select-Object -First 1)
    if ($dbLine) {
        $dbUrl = $dbLine -replace "^\s*DATABASE_URL\s*=\s*", ""
        if ($dbUrl) {
            try {
                $uri = [System.Uri]::new($dbUrl.Replace("postgresql://", "https://"))
                $host_ = $uri.Host.ToLower()
            } catch {
                Write-Error "DATABASE_URL in .env is unparseable; aborting."
                exit 1
            }
            if ($LocalHosts -notcontains $host_) {
                Write-Error "e2e refuses to run: DATABASE_URL in .env is '$host_', not a local host. Comment it out before running the e2e suite."
                exit 1
            }
        }
    }
}

$files = "-f", "docker-compose.yml", "-f", "docker-compose.e2e.yml"

Write-Host "[e2e] bringing down any previous stack…"
docker compose @files down -v 2>$null | Out-Null

Write-Host "[e2e] bringing up the e2e stack…"
docker compose @files up -d --build
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Host "[e2e] waiting for /health…"
$healthy = $false
for ($i = 0; $i -lt 40; $i++) {
    try {
        $r = Invoke-WebRequest http://localhost:8000/health -UseBasicParsing -TimeoutSec 2
        if ($r.StatusCode -eq 200) { $healthy = $true; break }
    } catch { Start-Sleep -Seconds 2 }
}
if (-not $healthy) {
    Write-Error "/health never came up."
    docker compose @files logs backend --tail 50
    docker compose @files down -v
    exit 1
}

Write-Host "[e2e] seeding the throwaway local database…"
docker compose @files exec -T backend python -m app.seed
if ($LASTEXITCODE -ne 0) {
    docker compose @files down -v
    exit 1
}

Write-Host "[e2e] running Playwright…"
Push-Location frontend
try {
    npx playwright test
    $code = $LASTEXITCODE
} finally {
    Pop-Location
    Write-Host "[e2e] tearing down…"
    docker compose @files down -v
}
exit $code
