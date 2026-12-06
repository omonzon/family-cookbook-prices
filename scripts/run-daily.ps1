# Daily job for Windows (Task Scheduler): npm run build, then npm run publish.
# Appends a short log to logs/last-run.txt. Exits non-zero when every chain failed or when publish
# refuses (the new run has fewer than half of the published stores), so a broken run never
# overwrites good data. Windows PowerShell 5.1 compatible (no && / ||).
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run-daily.ps1 [-DryRun]
param([switch]$DryRun)

$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
New-Item -ItemType Directory -Force (Join-Path $repo 'logs') | Out-Null
$log = Join-Path $repo 'logs\last-run.txt'
$full = Join-Path $repo 'logs\last-build.txt'

function Write-Log([string]$line) {
    $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    Add-Content -Path $log -Value "$stamp $line" -Encoding utf8
}

Write-Log '--- run starts'
# cmd redirection keeps node's UTF-8 bytes (PowerShell 5.1's *> would re-encode them as UTF-16).
cmd /c "node src\build.mjs > logs\last-build.txt 2>&1"
$buildExit = $LASTEXITCODE
Get-Content $full -Encoding utf8 | Select-String -Pattern '^(shufersal|ramilevi|victory|yochananof|carrefour|osherad|tivtaam|geocode|files|valid|INVALID) ' | ForEach-Object { Write-Log $_.Line }
if ($buildExit -ne 0) {
    Write-Log "build failed (exit $buildExit): every chain failed or a file is invalid; nothing published"
    exit 1
}

$flag = ''
if ($DryRun) { $flag = ' --dry-run' }
cmd /c "node src\publish.mjs$flag >> logs\last-build.txt 2>&1"
$publishExit = $LASTEXITCODE
Get-Content $full -Encoding utf8 | Select-String -Pattern '^(published now|commit|author|dry run|pushed|refusing|cannot)' | ForEach-Object { Write-Log $_.Line }
if ($publishExit -ne 0) {
    Write-Log "publish refused or failed (exit $publishExit)"
    exit 2
}
Write-Log '--- run ok'
exit 0
