#requires -version 5.1
# scripts/reset-dev.ps1 — tear down the LOCAL docker stack, rebuild, seed.
# Refuses to run if DATABASE_URL points at a shared/remote host so we never
# wipe Neon by accident.
param()

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Repo = Split-Path -Parent $ScriptDir
Set-Location $Repo

if (-not (Test-Path .env)) {
    Write-Host "No .env — copying from .env.example."
    Copy-Item .env.example .env
}

# Read DATABASE_URL from .env without echoing it. Any host outside the local
# allowlist means "someone else's database" — stop.
$LocalHosts = @("", "localhost", "127.0.0.1", "::1", "db")
$DbUrl = (Get-Content .env | Where-Object { $_ -match "^DATABASE_URL\s*=" } | Select-Object -First 1) -replace "^DATABASE_URL\s*=\s*", ""
if ($DbUrl) {
    try {
        $uri = [System.Uri]::new($DbUrl.Replace("postgresql://", "https://"))
        $host_ = $uri.Host.ToLower()
    } catch {
        Write-Error "DATABASE_URL is set but not parseable; aborting to be safe."
        exit 1
    }
    if ($LocalHosts -notcontains $host_) {
        Write-Error "DATABASE_URL points at '$host_'. reset-dev.ps1 only wipes the LOCAL docker db. Unset DATABASE_URL in .env (or comment it out) and re-run."
        exit 1
    }
}

$answer = Read-Host "This deletes the local docker db volume and reseeds fake data. Type 'yes' to continue"
if ($answer -ne "yes") { Write-Host "Aborted."; exit 0 }

Write-Host "Tearing down…"
docker compose down -v
Write-Host "Rebuilding…"
docker compose up -d --build

Write-Host "Waiting for /health…"
for ($i = 0; $i -lt 30; $i++) {
    try {
        $r = Invoke-WebRequest -Uri http://localhost:8000/health -UseBasicParsing -TimeoutSec 2
        if ($r.StatusCode -eq 200) { break }
    } catch { Start-Sleep -Seconds 2 }
}

Write-Host "Seeding fake data…"
docker compose exec -T backend python -m app.seed

Write-Host ""
Write-Host "Dashboard: http://localhost:5173"
Write-Host "API docs:  http://localhost:8000/docs"
Write-Host "Demo accounts: admin@bnid.test (admin) and contributor@bnid.test — password from DEMO_PASSWORD."
