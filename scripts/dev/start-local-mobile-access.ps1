Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$AppEnv = Join-Path $RepoRoot "deploy/.env.local-production"
$AppCompose = Join-Path $RepoRoot "deploy/compose.production.yaml"
$AppLocalOverride = Join-Path $RepoRoot "deploy/compose.local-production.override.yaml"
$AppMobileOverride = Join-Path $RepoRoot "deploy/compose.mobile-access.override.yaml"
$StackDir = Join-Path $RepoRoot "deploy/supabase-stack"
$StackEnv = Join-Path $StackDir ".env"
$StackCompose = Join-Path $StackDir "docker-compose.yml"
$StackLocalOverride = Join-Path $StackDir "docker-compose.local-production.override.yaml"
$StackMobileOverride = Join-Path $StackDir "docker-compose.mobile-access.override.yaml"

foreach ($path in @($AppEnv, $AppCompose, $AppLocalOverride, $AppMobileOverride, $StackEnv, $StackCompose, $StackLocalOverride, $StackMobileOverride)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Local mobile access setup is incomplete: $path"
    }
}

$networkConfigs = @(Get-NetIPConfiguration | Where-Object {
    $_.NetAdapter.Status -eq "Up" -and
    $_.IPv4DefaultGateway -and
    $_.IPv4Address -and
    $_.IPv4Address.IPAddress -notmatch '^(127\.|169\.254\.)'
})
$wifiConfig = $networkConfigs | Where-Object { $_.NetAdapter.InterfaceDescription -match 'Wi-?Fi|Wireless' } | Select-Object -First 1
if (-not $wifiConfig) { $wifiConfig = $networkConfigs | Select-Object -First 1 }
if (-not $wifiConfig) {
    throw "No active IPv4 network with a default gateway was found. Connect this PC to Wi-Fi and retry."
}

$MobileHostIp = [string]$wifiConfig.IPv4Address[0].IPAddress
if ($MobileHostIp -notmatch '^\d{1,3}(\.\d{1,3}){3}$') {
    throw "Could not determine a valid Wi-Fi IPv4 address."
}

$appEnvRows = @(Get-Content -LiteralPath $AppEnv | Where-Object { $_ -match '^VITE_SUPABASE_TARGET=' })
$serverTargetRows = @(Get-Content -LiteralPath $AppEnv | Where-Object { $_ -match '^SUPABASE_TARGET=' })
if ($appEnvRows.Count -ne 1 -or $appEnvRows[0] -ne 'VITE_SUPABASE_TARGET=docker' -or
    $serverTargetRows.Count -ne 1 -or $serverTargetRows[0] -ne 'SUPABASE_TARGET=docker') {
    throw "Refusing mobile mode: deploy/.env.local-production must target the isolated local Docker stack."
}

Write-Host "Mobile access will use the current Wi-Fi address $MobileHostIp. The phone must be on this same Wi-Fi."
Write-Host "Starting the browser-facing Supabase gateway on port 8000..."
$env:MOBILE_HOST_IP = $MobileHostIp
try {
    & docker compose --project-name supabase --env-file $StackEnv -f $StackCompose -f $StackLocalOverride -f $StackMobileOverride up -d api-gw
    if ($LASTEXITCODE -ne 0) { throw "Could not expose the local Supabase gateway for mobile access." }

    Write-Host "Building and starting the local app (port 3001) and the account/API backend..."
    Push-Location $RepoRoot
    try {
        & docker compose --env-file $AppEnv -f $AppCompose -f $AppLocalOverride -f $AppMobileOverride up -d --build backend app
        if ($LASTEXITCODE -ne 0) { throw "Could not start the local app in mobile access mode." }
    }
    finally {
        Pop-Location
    }
}
finally {
    Remove-Item Env:MOBILE_HOST_IP -ErrorAction SilentlyContinue
}

Write-Host "Mobile URL: http://${MobileHostIp}:3001" -ForegroundColor Green
Write-Host "If the phone cannot connect, allow inbound TCP ports 3001 and 8000 on the Windows Private firewall profile."
Write-Host "To restore loopback-only access, run: npm run mobile:local:off"
