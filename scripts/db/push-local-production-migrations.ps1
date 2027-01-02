Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
trap {
    $previousColor = [Console]::ForegroundColor
    try {
        [Console]::ForegroundColor = [ConsoleColor]::Red
        [Console]::Error.WriteLine("ERROR: $($_.Exception.Message)")
    }
    finally {
        [Console]::ForegroundColor = $previousColor
    }
    exit 1
}

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$StackDir = Join-Path $RepoRoot "deploy/supabase-stack"
$StackEnvPath = Join-Path $StackDir ".env"
$AppEnvPath = Join-Path $RepoRoot "deploy/.env.local-production"
$ComposePath = Join-Path $StackDir "docker-compose.yml"
$OverridePath = Join-Path $StackDir "docker-compose.local-production.override.yaml"
$AdminMigrationRunner = Join-Path $PSScriptRoot "push-local-admin-migrations.ps1"
$MigrationPath = Join-Path $RepoRoot "supabase/migrations"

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

function Confirm-Migration([string]$Message) {
    if ([Console]::IsInputRedirected -or [Console]::IsOutputRedirected) {
        throw "Interactive migration confirmation requires a terminal."
    }

    $selected = 1
    [Console]::WriteLine($Message)
    [Console]::WriteLine("Use the arrow keys to choose Yes or No, then press Enter. Esc cancels.")
    while ($true) {
        [Console]::Write("`r  ")
        if ($selected -eq 0) {
            Write-Host "[ Yes ]" -ForegroundColor Green -NoNewline
            [Console]::Write("    No       ")
        }
        else {
            [Console]::Write("  Yes       ")
            Write-Host "[ No ]" -ForegroundColor Yellow -NoNewline
            [Console]::Write("   ")
        }

        $key = [Console]::ReadKey($true).Key
        switch ($key) {
            { $_ -in @([ConsoleKey]::LeftArrow, [ConsoleKey]::UpArrow) } { $selected = 0 }
            { $_ -in @([ConsoleKey]::RightArrow, [ConsoleKey]::DownArrow) } { $selected = 1 }
            ([ConsoleKey]::Enter) {
                [Console]::WriteLine()
                return $selected -eq 0
            }
            ([ConsoleKey]::Escape) {
                [Console]::WriteLine()
                return $false
            }
        }
    }
}

foreach ($path in @($StackEnvPath, $AppEnvPath, $ComposePath, $OverridePath, $AdminMigrationRunner)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Local production setup is incomplete: $path"
    }
}

if ((Read-EnvValue $AppEnvPath "SUPABASE_TARGET") -ne "docker" -or
    (Read-EnvValue $AppEnvPath "VITE_SUPABASE_TARGET") -ne "docker" -or
    (Read-EnvValue $AppEnvPath "VITE_SUPABASE_URL") -ne "http://localhost:8000" -or
    (Read-EnvValue $AppEnvPath "SUPABASE_URL") -ne "http://api-gw:8000") {
    throw "Refusing migration: the app environment is not the isolated local Docker target."
}

$versions = @{}
$migrations = @(Get-ChildItem -LiteralPath $MigrationPath -Filter "*.sql" -File | Sort-Object Name)
$isBaselineOnly = $migrations.Count -eq 17
if (-not $isBaselineOnly) {
    Write-Host "Checking pending local Docker migrations..." -ForegroundColor Cyan
    Push-Location $RepoRoot
    try {
        $preview = @(& $AdminMigrationRunner -DryRun)
        $preview | ForEach-Object { Write-Host $_ }
        if (($preview -join "`n") -match "Local Docker database is up to date") {
            return
        }
        if (-not (Confirm-Migration "Apply the pending local Docker migrations?")) {
            throw "Cancelled; no migration was run."
        }
        & $AdminMigrationRunner -Yes -InitializeSystemSeedsOnFreshDatabase -ApplyLocalProductionSeedsOnFreshDatabase
    }
    finally {
        Pop-Location
    }
    return
}
foreach ($migration in $migrations) {
    if ($migration.Name -notmatch '^([0-9]{3})_[a-z0-9_]+\.sql$') {
        throw "Invalid active baseline filename: $($migration.Name)"
    }
    $version = $Matches[1]
    if ($versions.ContainsKey($version)) {
        throw "Duplicate migration version ${version}: $($versions[$version]) and $($migration.Name)"
    }
    $versions[$version] = $migration.Name
}
$actualVersions = ($versions.Keys | Sort-Object) -join ","
if ($actualVersions -ne "001,002,003,004,005,006,007,008,009,010,011,012,013,014,015,016,017") {
    throw "Active migration versions do not match the approved baseline sequence."
}

$PostgresPassword = Read-EnvValue $StackEnvPath "POSTGRES_PASSWORD"
if ($PostgresPassword -notmatch '^[A-Fa-f0-9]{32}$') {
    throw "The generated Postgres password is missing or has an unexpected format. No migration was run."
}

Write-Host "This installs the 17 baseline migrations in the empty local Docker database. It does not reset or delete data."
if (-not (Confirm-Migration "Install the baseline migrations and initial system seeds?")) {
    throw "Cancelled; no migration was run."
}

try {
    $publishedDbPort = @(& docker compose --project-name supabase --env-file $StackEnvPath -f $ComposePath -f $OverridePath port db 5432)
    if ($LASTEXITCODE -ne 0 -or $publishedDbPort.Count -ne 1 -or $publishedDbPort[0].Trim() -ne "127.0.0.1:5433") {
        throw "Refusing migration: this Compose project does not publish its database only at 127.0.0.1:5433."
    }

    & docker compose --project-name supabase --env-file $StackEnvPath -f $ComposePath -f $OverridePath exec -T db pg_isready -U postgres -d postgres | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Local production PostgreSQL is not healthy; no migration was run."
    }

    $publicObjectCheck = @'
SELECT
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S'))
  + (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public')
  + (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd'));
'@
    $publicObjectState = @(& docker compose --project-name supabase --env-file $StackEnvPath -f $ComposePath -f $OverridePath exec -T db psql -U supabase_admin -d postgres -Atqc $publicObjectCheck)
    if ($LASTEXITCODE -ne 0 -or $publicObjectState.Count -ne 1 -or $publicObjectState[0].Trim() -ne "0") {
        throw "Refusing baseline migration: the local database already has public objects. No migration was run."
    }
    $migrationLedgerExists = @(& docker compose --project-name supabase --env-file $StackEnvPath -f $ComposePath -f $OverridePath exec -T db psql -U supabase_admin -d postgres -Atqc "SELECT to_regclass('supabase_migrations.schema_migrations') IS NOT NULL")
    if ($LASTEXITCODE -ne 0 -or $migrationLedgerExists.Count -ne 1) {
        throw "Could not verify the local migration ledger. No migration was run."
    }
    if ($migrationLedgerExists[0].Trim() -eq "t") {
        $appliedMigrationCount = @(& docker compose --project-name supabase --env-file $StackEnvPath -f $ComposePath -f $OverridePath exec -T db psql -U supabase_admin -d postgres -Atqc "SELECT count(*) FROM supabase_migrations.schema_migrations")
        if ($LASTEXITCODE -ne 0 -or $appliedMigrationCount.Count -ne 1 -or $appliedMigrationCount[0].Trim() -ne "0") {
            throw "Refusing baseline migration: the local migration ledger already contains entries. No migration was run."
        }
    }

    Push-Location $RepoRoot
    try {
        & $AdminMigrationRunner -DryRun
        & $AdminMigrationRunner -Yes -InitializeSystemSeedsOnFreshDatabase -ApplyLocalProductionSeedsOnFreshDatabase

        # Verification after the build: the 17 files must be recorded in order,
        # no anon-executable function may remain, and every public function must
        # be executable by service_role (the invariant enforced by 017).
        $verifySql = @'
SELECT 'ledger' AS check, count(*)::text || ' rows, latest ' || coalesce(max(version), 'none') AS result
  FROM supabase_migrations.schema_migrations;
SELECT 'anon-executable' AS check, count(*)::text AS result
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.prokind = 'f'
   AND has_function_privilege('anon', p.oid, 'EXECUTE');
SELECT 'without-service-role' AS check, count(*)::text AS result
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.prokind = 'f'
   AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE');
SELECT 'tables' AS check, count(*)::text AS result
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'r';
'@
        Write-Host "Verifying the built schema..." -ForegroundColor Cyan
        $verifyRows = @(& docker compose --project-name supabase --env-file $StackEnvPath -f $ComposePath -f $OverridePath exec -T db psql -U supabase_admin -d postgres -Atqc $verifySql)
        if ($LASTEXITCODE -ne 0) {
            throw "Post-build verification query failed."
        }
        $ledgerRows = ($verifyRows | Where-Object { $_ -like 'ledger|*' })
        if ($ledgerRows -notmatch '^ledger\|17 rows, latest 017') {
            throw "Post-build verification failed: expected 17 applied migrations ending at 017. Got: $ledgerRows"
        }
        if (($verifyRows | Where-Object { $_ -like 'anon-executable|*' }) -notmatch '\|0$') {
            throw "Post-build verification failed: anon can still execute a public function."
        }
        if (($verifyRows | Where-Object { $_ -like 'without-service-role|*' }) -notmatch '\|0$') {
            throw "Post-build verification failed: a public function lacks service_role EXECUTE."
        }
        Write-Host "[OK] Schema verified: 17 migrations, anon sealed, service_role complete." -ForegroundColor Green
    }
    finally {
        Pop-Location
    }
}
finally {
    $PostgresPassword = $null
}
