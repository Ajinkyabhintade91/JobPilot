# Imports n8n/workflows/*.json into the running n8n container and activates
# them. Replaces the manual steps that already cost two nightly runs:
#  - `n8n import:workflow` silently sets active=false, so we re-activate;
#  - the error workflow must be active too, or failures are completely silent;
#  - activation only takes effect after a restart.
# The JSON files carry fixed ids, and nightly_crawl's settings.errorWorkflow
# points at error_handler's id, so the error link survives every re-import.
# Idempotent. Run from the repo root: powershell -File scripts/n8n-import.ps1
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

$ids = @()
Get-ChildItem .\n8n\workflows\*.json | ForEach-Object {
    $wf = Get-Content $_.FullName -Raw | ConvertFrom-Json
    if (-not $wf.id) { throw "$($_.Name) has no fixed id - add one before importing" }
    $ids += $wf.id
}

docker compose exec -T n8n mkdir -p /tmp/jp-workflows
if ($LASTEXITCODE -ne 0) { throw "n8n container is not running - docker compose up -d n8n first" }
docker compose cp .\n8n\workflows\. n8n:/tmp/jp-workflows/
if ($LASTEXITCODE -ne 0) { throw "copying workflows into the container failed" }

docker compose exec -T n8n n8n import:workflow --separate --input=/tmp/jp-workflows
if ($LASTEXITCODE -ne 0) { throw "n8n import:workflow failed" }

foreach ($id in $ids) {
    docker compose exec -T n8n n8n update:workflow --id=$id --active=true
    if ($LASTEXITCODE -ne 0) { throw "activating workflow $id failed" }
}

docker compose restart n8n | Out-Null
Start-Sleep -Seconds 8

# verify: every imported workflow must come back active
docker compose exec -T n8n n8n export:workflow --all --output=/tmp/jp-export.json | Out-Null
if ($LASTEXITCODE -ne 0) { throw "could not export workflows back from n8n" }
$exported = (docker compose exec -T n8n cat /tmp/jp-export.json | Out-String) | ConvertFrom-Json
$bad = 0
foreach ($id in $ids) {
    $wf = $exported | Where-Object { $_.id -eq $id }
    if (-not $wf) { Write-Output "MISSING  $id"; $bad++; continue }
    $state = if ($wf.active) { 'active' } else { 'INACTIVE' }
    if (-not $wf.active) { $bad++ }
    Write-Output ("{0,-9}{1} ({2})" -f $state, $wf.name, $id)
}
if ($bad) { throw "$bad workflow(s) not active - check 'docker compose logs n8n'" }
Write-Output "n8n workflows imported and active"
