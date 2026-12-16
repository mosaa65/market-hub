Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$AppEnv = Join-Path $RepoRoot "deploy/.env.local-production"
$AppCompose = Join-Path $RepoRoot "deploy/compose.production.yaml"
$AppLocalOverride = Join-Path $RepoRoot "deploy/compose.local-production.override.yaml"
$StackDir = Join-Path $RepoRoot "deploy/supabase-stack"
$StackEnv = Join-Path $StackDir ".env"
$StackCompose = Join-Path $StackDir "docker-compose.yml"
$StackLocalOverride = Join-Path $StackDir "docker-compose.local-production.override.yaml"

foreach ($path in @($AppEnv, $AppCompose, $AppLocalOverride, $StackEnv, $StackCompose, $StackLocalOverride)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Local production setup is incomplete: $path"
    }
}

& docker compose --project-name supabase --env-file $StackEnv -f $StackCompose -f $StackLocalOverride up -d api-gw
if ($LASTEXITCODE -ne 0) { throw "Could not restore loopback-only access for the Supabase gateway." }

Push-Location $RepoRoot
try {
    & docker compose --env-file $AppEnv -f $AppCompose -f $AppLocalOverride up -d app
    if ($LASTEXITCODE -ne 0) { throw "Could not restore loopback-only access for the local app." }
}
finally {
    Pop-Location
}

Write-Host "Mobile access is off. The app and API are bound to 127.0.0.1 again."
