param([switch]$Yes)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$StackDir = Join-Path $RepoRoot "deploy/supabase-stack"
$StackEnv = Join-Path $StackDir ".env"
$AppEnv = Join-Path $RepoRoot "deploy/.env.local-production"
$ComposeFile = Join-Path $StackDir "docker-compose.yml"
$OverrideFile = Join-Path $StackDir "docker-compose.local-production.override.yaml"
$SeedDirectory = Join-Path $RepoRoot "supabase/seeds/01_system"
$SystemSeeds = @(
    "01_modules.sql",
    "02_plans.sql",
    "03_chart_of_accounts.sql",
    "04_units.sql",
    "05_expense_categories.sql",
    "07_document_numbering.sql",
    "08_payment_methods.sql",
    "09_essential_partners.sql",
    "10_production_expense_defaults.sql",
    "11_accounting_periods.sql",
    "12_milling_reference.sql",
    "13_storage_buckets.sql"
)
$ComposeArgs = @(
    "compose", "--project-name", "supabase",
    "--env-file", $StackEnv,
    "-f", $ComposeFile,
    "-f", $OverrideFile
)

function Read-EnvValue([string]$Path, [string]$Name) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Required environment file is missing: $Path" }
    $prefix = "$Name="
    $rows = @(Get-Content -LiteralPath $Path | Where-Object { $_.StartsWith($prefix, [StringComparison]::Ordinal) })
    if ($rows.Count -ne 1) { throw "Expected exactly one $Name setting in $Path." }
    return $rows[0].Substring($prefix.Length).Trim()
}

function Invoke-Docker([string[]]$Arguments) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $raw = @(& docker @Arguments 2>&1)
        $exitCode = $LASTEXITCODE
    }
    finally { $ErrorActionPreference = $previous }
    $output = @($raw | ForEach-Object { [string]$_ })
    if ($exitCode -ne 0) { throw "Docker command failed (exit $exitCode): docker $($Arguments -join ' ')`n$($output -join "`n")" }
    return $output
}

foreach ($path in @($StackEnv, $AppEnv, $ComposeFile, $OverrideFile)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Customer Supabase setup is incomplete: $path" }
}
if ((Read-EnvValue $AppEnv "SUPABASE_TARGET") -ne "docker" -or
    (Read-EnvValue $AppEnv "VITE_SUPABASE_TARGET") -ne "docker" -or
    (Read-EnvValue $AppEnv "VITE_SUPABASE_URL") -ne "http://localhost:8000" -or
    (Read-EnvValue $AppEnv "SUPABASE_URL") -ne "http://api-gw:8000") {
    throw "Refusing customer seed: the app environment is not the isolated local Docker target."
}

$migrationPath = Join-Path $RepoRoot "supabase/migrations"
$migrations = @(Get-ChildItem -LiteralPath $migrationPath -Filter "*.sql" -File | Sort-Object Name)
if ($migrations.Count -eq 0) { throw "No release migration files were found." }
foreach ($name in $SystemSeeds) {
    if (-not (Test-Path -LiteralPath (Join-Path $SeedDirectory $name) -PathType Leaf)) {
        throw "A required customer system seed is missing: $name"
    }
}

$publishedPort = @(Invoke-Docker ($ComposeArgs + @("port", "db", "5432")))
if ($publishedPort.Count -ne 1 -or $publishedPort[0].Trim() -ne "127.0.0.1:5433") {
    throw "Refusing customer seed: PostgreSQL is not published only at 127.0.0.1:5433."
}
$ready = Invoke-Docker ($ComposeArgs + @("exec", "-T", "db", "pg_isready", "-U", "postgres", "-d", "postgres"))
$ledger = @(Invoke-Docker ($ComposeArgs + @(
    "exec", "-T", "db", "psql", "-U", "supabase_admin", "-d", "postgres", "-Atqc",
    "SELECT count(*)::text || '|' || coalesce(max(version), '') FROM supabase_migrations.schema_migrations"
)))
$latestMigration = $migrations[-1].BaseName -replace '_.*$', ''
$expectedLedger = "$($migrations.Count)|$latestMigration"
if ($ledger.Count -ne 1 -or $ledger[0].Trim() -ne $expectedLedger) {
    throw "Refusing customer seed: the schema ledger is not complete for this release. Expected $expectedLedger."
}

if (-not $Yes) {
    Write-Host "This seeds system reference data only. It excludes platform-admin accounts, sample products, and company/contact data."
    Write-Host "Files: $($SystemSeeds -join ', ')"
    $confirmation = (Read-Host "Type APPLY VORTEX CUSTOMER SYSTEM SEEDS to continue").Trim()
    if ($confirmation -cne "APPLY VORTEX CUSTOMER SYSTEM SEEDS") { throw "Cancelled; no system seeds were applied." }
}

$containerIds = @(Invoke-Docker ($ComposeArgs + @("ps", "-q", "db")))
if ($containerIds.Count -ne 1 -or -not $containerIds[0].Trim()) { throw "Could not identify the local Supabase database container." }
foreach ($name in $SystemSeeds) {
    $source = Join-Path $SeedDirectory $name
    $temporaryPath = Join-Path ([System.IO.Path]::GetTempPath()) "vortex-customer-seed-$([guid]::NewGuid().ToString('N')).sql"
    $containerPath = "/tmp/vortex-customer-seed-$([guid]::NewGuid().ToString('N')).sql"
    try {
        [System.IO.File]::Copy($source, $temporaryPath)
        Invoke-Docker @("cp", $temporaryPath, "$($containerIds[0].Trim()):$containerPath") | Out-Null
        Write-Host "Applying system reference seed: $name" -ForegroundColor Cyan
        Invoke-Docker ($ComposeArgs + @(
            "exec", "-T", "db", "psql", "-U", "supabase_admin", "-d", "postgres",
            "-v", "ON_ERROR_STOP=1", "-f", $containerPath
        )) | ForEach-Object { if ($_ -match "^(INSERT|UPDATE|CREATE|DO|BEGIN|COMMIT|NOTICE|WARNING|ERROR)") { Write-Host $_ } }
    }
    finally {
        Remove-Item -LiteralPath $temporaryPath -Force -ErrorAction SilentlyContinue
        Invoke-Docker ($ComposeArgs + @("exec", "-T", "db", "rm", "-f", $containerPath)) | Out-Null
    }
}

Write-Host "Customer system reference data was applied. No developer platform account or sample company/product data was inserted." -ForegroundColor Green
