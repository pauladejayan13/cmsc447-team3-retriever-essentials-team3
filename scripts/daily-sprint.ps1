param([switch]$DryRun)

$ErrorActionPreference = "Stop"
$repo = "C:\Users\Paul Adejayan\cmsc447-team1-retriever-essentials-team3"
Set-Location $repo

Write-Host "[daily-sprint] $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') starting in $repo"

git checkout SCRUM-23-walking-skeleton
git pull origin SCRUM-23-walking-skeleton

New-Item -ItemType Directory -Force -Path (Join-Path $repo "logs") | Out-Null
$log = Join-Path $repo "logs\daily-$(Get-Date -Format 'yyyy-MM-dd').md"

$prompt = @'
Open docs/sprint3-plan.md. Find today's date section (if today has none, take the earliest section with unchecked tasks). For each unchecked task: read the existing code first and build on it; do not change Freeman's role/authorization middleware (SCRUM-30/236) or Joshua's comparison chart (SCRUM-37); follow existing style; add tests. Run the full backend test suite and the frontend build after each task; fix failures. Commit each finished task separately with a message starting with its Jira key, authored as Paul Adejayan, no Claude co-author or 'Generated with' lines. Tick its box in docs/sprint3-plan.md. If a task can't be finished safely, leave it unchecked and explain why. Push the branch. End with a short report: tasks finished (with Jira keys), tasks skipped and why, test count.
'@

if ($DryRun) {
    "echo claude -p `"$prompt`" --model opus --allowedTools `"Read,Edit,Write,Glob,Grep,Bash`"" |
        Tee-Object -FilePath $log
} else {
    claude -p $prompt --model opus --allowedTools "Read,Edit,Write,Glob,Grep,Bash" *>&1 |
        Tee-Object -FilePath $log
}

Write-Host "[daily-sprint] log: $log"
