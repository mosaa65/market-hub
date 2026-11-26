Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Apply ALL migrations in supabase/migrations (full current baseline) to the
# freshly emptied local Docker production database, then apply the guarded
# system seeds (01_system + platform admins + local production seeds).
$RepoRoot = Split-Path -Parent $PSScriptRoot
$StackEnvPath = Join-Path $RepoRoot "deploy/supabase-stack/.env"
$SupabaseCli = Join-Path $RepoRoot "node_modules/.bin/supabase.cmd"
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

$PostgresPassword = Read-EnvValue $StackEnvPath "POSTGRES_PASSWORD"
if ($PostgresPassword -notmatch '^[A-Fa-f0-9]{32}$') {
    throw "The generated Postgres password is missing or has an unexpected format."
}

$env:PGPASSWORD = $PostgresPassword
$env:SUPABASE_DB_URL = $DatabaseUrl
Push-Location $RepoRoot
try {
    Write-Host "Dry-run of all migrations..." -ForegroundColor Cyan
    & $SupabaseCli db push --dry-run --db-url $DatabaseUrl
    if ($LASTEXITCODE -ne 0) { throw "Dry-run failed." }

    Write-Host "Applying all migrations..." -ForegroundColor Cyan
    & $SupabaseCli db push --db-url $DatabaseUrl
    if ($LASTEXITCODE -ne 0) { throw "Migration push failed." }

    Write-Host "Applying system seeds (01_system + platform admins + local production)..." -ForegroundColor Cyan
    & node scripts/apply-selfhosted-seeds.mjs all
    if ($LASTEXITCODE -ne 0) { throw "Seed application failed." }

    $verifySql = "SELECT 'ledger' AS c, count(*)::text || ' rows, latest ' || coalesce(max(version),'none') FROM supabase_migrations.schema_migrations;"
    $rows = & docker exec vortex-erp-premium-db psql -U postgres -d postgres -Atqc $verifySql
    $rows | ForEach-Object { Write-Host "  $_" }
    Write-Host "[OK] Migrations and seeds applied." -ForegroundColor Green
}
finally {
    Pop-Location
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:SUPABASE_DB_URL -ErrorAction SilentlyContinue
}
