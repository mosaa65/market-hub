param([switch]$Yes)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$StackDir = Join-Path $RepoRoot "deploy/supabase-stack"
$StackEnvPath = Join-Path $StackDir ".env"
$ComposePath = Join-Path $StackDir "docker-compose.yml"
$OverridePath = Join-Path $StackDir "docker-compose.local-production.override.yaml"
$DatabaseUrl = "postgresql://supabase_admin@127.0.0.1:5433/postgres?sslmode=disable"

function Read-EnvValue([string]$Path, [string]$Name) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Required private environment file is missing: $Path"
    }
    $prefix = "$Name="
    $foundRows = @(Get-Content -LiteralPath $Path | Where-Object { $_.StartsWith($prefix, [StringComparison]::Ordinal) })
    if ($foundRows.Count -ne 1) {
        throw "Expected exactly one $Name entry in the private environment file."
    }
    return $foundRows[0].Substring($prefix.Length).Trim()
}

foreach ($path in @($StackEnvPath, $ComposePath, $OverridePath, (Join-Path $RepoRoot "node_modules/pg/package.json"))) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Local production setup is incomplete: $path"
    }
}

$PostgresPassword = Read-EnvValue $StackEnvPath "POSTGRES_PASSWORD"
if ($PostgresPassword -notmatch '^[A-Fa-f0-9]{32}$') {
    throw "The generated Postgres password is missing or has an unexpected format. No seed was applied."
}

Write-Host "This applies essential currency and document-numbering references, platform administrator, milling catalog, and company-default seeds to the existing local Docker database. It does not reset data or rerun migrations."
if (-not $Yes) {
    $confirmation = Read-Host "Type SEED LOCAL PRODUCTION ADDITIONS to continue"
    if ($confirmation -cne "SEED LOCAL PRODUCTION ADDITIONS") {
        throw "Cancelled; no local production seed was applied."
    }
}

$env:PGPASSWORD = $PostgresPassword
$env:SUPABASE_DB_URL = $DatabaseUrl
if ($Yes) { $env:SELFHOSTED_SEEDS_AUTO_CONFIRM = "SEED LOCAL PRODUCTION ADDITIONS" }
try {
    $publishedDbPort = @(& docker compose --project-name supabase --env-file $StackEnvPath -f $ComposePath -f $OverridePath port db 5432)
    if ($LASTEXITCODE -ne 0 -or $publishedDbPort.Count -ne 1 -or $publishedDbPort[0].Trim() -ne "127.0.0.1:5433") {
        throw "Refusing seed: this Compose project does not publish its database only at 127.0.0.1:5433."
    }

    & docker compose --project-name supabase --env-file $StackEnvPath -f $ComposePath -f $OverridePath exec -T db pg_isready -U postgres -d postgres | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Local production PostgreSQL is not healthy; no seed was applied."
    }

    $currencyCatalog = @(& docker compose --project-name supabase --env-file $StackEnvPath -f $ComposePath -f $OverridePath exec -T db psql -U postgres -d postgres -Atqc "SELECT to_regclass('public.currencies') IS NOT NULL")
    if ($LASTEXITCODE -ne 0 -or $currencyCatalog.Count -ne 1 -or $currencyCatalog[0].Trim() -ne "t") {
        throw "Refusing local seed: apply the migration that creates public.currencies before seeding system currency references."
    }

    Push-Location $RepoRoot
    try {
        & node scripts/db/apply-selfhosted-seeds.mjs local-additions
        if ($LASTEXITCODE -ne 0) {
            throw "Local production seed failed with exit code $LASTEXITCODE."
        }
    }
    finally {
        Pop-Location
    }
}
finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:SUPABASE_DB_URL -ErrorAction SilentlyContinue
    Remove-Item Env:SELFHOSTED_SEEDS_AUTO_CONFIRM -ErrorAction SilentlyContinue
    $PostgresPassword = $null
}
