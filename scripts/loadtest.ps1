#requires -version 5.1
# scripts/loadtest.ps1 — brings up the e2e local docker stack, seeds ~50k
# interactions, runs Locust against http://localhost:8000, and tears down.
# Refuses to run if DATABASE_URL in .env is non-local. Reuses the e2e
# override so it can NEVER touch the shared Neon database.
param(
    [int]$Users = 50,
    [int]$SpawnRate = 10,
    [string]$RunTime = "2m",
    [int]$Rows = 50000
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Repo = Split-Path -Parent $ScriptDir
Set-Location $Repo

$LocalHosts = @("", "localhost", "127.0.0.1", "::1", "db")
if (Test-Path .env) {
    $dbLine = (Get-Content .env | Where-Object { $_ -match "^\s*DATABASE_URL\s*=" } | Select-Object -First 1)
    if ($dbLine) {
        $dbUrl = $dbLine -replace "^\s*DATABASE_URL\s*=\s*", ""
        if ($dbUrl) {
            try {
                $host_ = ([System.Uri]::new($dbUrl.Replace("postgresql://", "https://"))).Host.ToLower()
            } catch {
                Write-Error "DATABASE_URL in .env is unparseable; aborting."
                exit 1
            }
            if ($LocalHosts -notcontains $host_) {
                Write-Error "loadtest refuses to run: DATABASE_URL in .env is '$host_', not a local host. Comment it out first."
                exit 1
            }
        }
    }
}

$files = "-f", "docker-compose.yml", "-f", "docker-compose.e2e.yml"

Write-Host "[loadtest] bringing down any previous stack…"
docker compose @files down -v 2>$null | Out-Null

Write-Host "[loadtest] bringing up the local e2e stack…"
docker compose @files up -d --build
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Host "[loadtest] waiting for /health…"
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

Write-Host "[loadtest] seeding $Rows interactions…"
docker compose @files exec -T backend python -m app.seed --rows=$Rows
if ($LASTEXITCODE -ne 0) {
    docker compose @files down -v
    exit 1
}

Write-Host "[loadtest] running Locust ($Users users, $SpawnRate/s, $RunTime)…"
# LOCUST_PASSWORD matches the fixed DEMO_PASSWORD in docker-compose.e2e.yml.
$env:LOCUST_PASSWORD = "e2e-demo-password-xyz"
New-Item -ItemType Directory -Force -Path (Join-Path $Repo "loadtest") | Out-Null
Push-Location loadtest
try {
    locust --headless -u $Users -r $SpawnRate -t $RunTime `
        --host http://localhost:8000 `
        --csv results `
        -f locustfile.py
    $code = $LASTEXITCODE
} finally {
    Pop-Location
    Write-Host "[loadtest] tearing down…"
    docker compose @files down -v
}
exit $code
