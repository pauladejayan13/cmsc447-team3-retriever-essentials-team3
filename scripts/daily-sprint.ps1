param([switch]$DryRun)

$ErrorActionPreference = "Stop"
# Capture claude's full output (Unicode arrows, box glyphs) into the log file
# instead of the PS 5.x default UTF-16, which turns non-ASCII into mojibake.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$repo = "C:\Users\Paul Adejayan\cmsc447-team1-retriever-essentials-team3"
Set-Location $repo

Write-Host "[daily-sprint] $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') starting in $repo"

git checkout SCRUM-23-walking-skeleton
git pull origin SCRUM-23-walking-skeleton

New-Item -ItemType Directory -Force -Path (Join-Path $repo "logs") | Out-Null
$log = Join-Path $repo "logs\daily-$(Get-Date -Format 'yyyy-MM-dd').md"

$prompt = @'
Open docs/sprint3-plan.md. Do the section for today's date; if today has none, do the earliest section with unchecked tasks. Only work on tasks listed in that file. Never build or change work for other Jira tickets (Freeman: SCRUM-29, 243, 46, 47, 51, 49, 30, 236, 38; Joshua: SCRUM-36, 44, 50, 240, 254, 256, 37); if a task needs one of theirs, build around it and note it in the report. Read existing code first and build on it, follow existing style, add tests. Run the full backend test suite and frontend build after each task and fix failures. Commit each finished task separately with a message starting with its Jira key, authored as Paul Adejayan, no Claude co-author or 'Generated with' lines. Tick its box in docs/sprint3-plan.md. If a task can't be finished safely, leave it unchecked and explain why. Push the branch. End with a short report: tasks finished (Jira keys), tasks skipped and why, test count.
'@

if ($DryRun) {
    "echo claude -p `"$prompt`" --model opus --permission-mode acceptEdits --allowedTools `"Read,Edit,Write,Glob,Grep,Bash`"" |
        Tee-Object -FilePath $log -Encoding utf8
} else {
    claude -p $prompt --model opus --permission-mode acceptEdits --allowedTools "Read,Edit,Write,Glob,Grep,Bash" *>&1 |
        Tee-Object -FilePath $log -Encoding utf8
    # Belt and braces: the daily prompt asks claude to push, but if it didn't
    # (interrupted, retry, hit a block), make sure the commits it made still
    # reach origin.
    git push origin SCRUM-23-walking-skeleton
}

Write-Host "[daily-sprint] log: $log"
