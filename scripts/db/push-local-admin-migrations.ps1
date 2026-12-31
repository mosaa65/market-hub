param(
    [switch]$DryRun,
    [switch]$InitializeSystemSeedsOnFreshDatabase,
    [switch]$ApplyLocalProductionSeedsOnFreshDatabase,
    # Non-interactive apply for automation/CI. Still runs every safety check
    # (Docker target, supabase_admin identity, duplicate/unknown version guard).
    [switch]$Yes
)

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

$ScriptFolderName = Split-Path -Leaf $PSScriptRoot
$RepoRoot = if ($ScriptFolderName -in @("db", "backup")) {
    Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
} else {
    Split-Path -Parent $PSScriptRoot
}
$StackDir = Join-Path $RepoRoot "deploy/supabase-stack"
$StackEnvPath = Join-Path $StackDir ".env"
$AppEnvPath = Join-Path $RepoRoot "deploy/.env.local-production"
$ComposePath = Join-Path $StackDir "docker-compose.yml"
$OverridePath = Join-Path $StackDir "docker-compose.local-production.override.yaml"
$MigrationPath = Join-Path $RepoRoot "supabase/migrations"
$SystemSeedDirectory = Join-Path $RepoRoot "supabase/seeds/01_system"
$EssentialSystemSeeds = @(
    "01_modules.sql",
    "02_plans.sql",
    "03_chart_of_accounts.sql",
    "04_units.sql",
    "05_expense_categories.sql",
    "06_platform_admins.sql",
    "07_document_numbering.sql",
    "08_payment_methods.sql",
    "09_essential_partners.sql",
    "10_production_expense_defaults.sql",
    "11_accounting_periods.sql",
    "12_milling_reference.sql",
    "13_storage_buckets.sql",
    "14_currencies.sql"
)
$LocalProductionSeedNames = @(
    "01_milling_catalog.sql",
    "02_company_defaults.sql"
)
$StackProjectName = if ([string]::IsNullOrWhiteSpace($env:VORTEX_SUPABASE_PROJECT_NAME)) { "supabase" } else { $env:VORTEX_SUPABASE_PROJECT_NAME }
$ApiPort = 8000
$DatabasePort = 5433
if (-not [string]::IsNullOrWhiteSpace($env:VORTEX_INSTALL_API_PORT)) {
    if ($env:VORTEX_INSTALL_API_PORT -notmatch '^\d{1,5}$' -or [int]$env:VORTEX_INSTALL_API_PORT -lt 1 -or [int]$env:VORTEX_INSTALL_API_PORT -gt 65535) {
        throw "VORTEX_INSTALL_API_PORT must be a valid TCP port."
    }
    $ApiPort = [int]$env:VORTEX_INSTALL_API_PORT
}
if (-not [string]::IsNullOrWhiteSpace($env:VORTEX_INSTALL_DATABASE_PORT)) {
    if ($env:VORTEX_INSTALL_DATABASE_PORT -notmatch '^\d{1,5}$' -or [int]$env:VORTEX_INSTALL_DATABASE_PORT -lt 1 -or [int]$env:VORTEX_INSTALL_DATABASE_PORT -gt 65535) {
        throw "VORTEX_INSTALL_DATABASE_PORT must be a valid TCP port."
    }
    $DatabasePort = [int]$env:VORTEX_INSTALL_DATABASE_PORT
}
if ($StackProjectName -notmatch '^[a-z0-9][a-z0-9_-]{0,62}$') { throw "VORTEX_SUPABASE_PROJECT_NAME is not a valid Docker Compose project name." }
$ComposeArgs = @(
    "compose", "--project-name", $StackProjectName,
    "--env-file", $StackEnvPath,
    "-f", $ComposePath,
    "-f", $OverridePath
)

function Read-EnvValue([string]$Path, [string]$Name) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Required private environment file is missing: $Path"
    }
    $prefix = "$Name="
    $matches = @(Get-Content -LiteralPath $Path | Where-Object { $_.StartsWith($prefix, [StringComparison]::Ordinal) })
    if ($matches.Count -ne 1) {
        throw "Expected exactly one $Name entry in $Path."
    }
    return $matches[0].Substring($prefix.Length).Trim().Trim('"').Trim("'")
}

function Invoke-Docker([string[]]$Arguments) {
    # Windows PowerShell 5.1: redirecting a native command's stderr with 2>&1
    # wraps each stderr line in a NativeCommandError record, and with
    # $ErrorActionPreference = 'Stop' that throws *before* we can inspect the
    # exit code. psql legitimately writes NOTICE/WARNING lines to stderr on a
    # fully successful run, so we must capture stderr as plain text instead
    # of letting it terminate the script.
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $raw = @(& docker @Arguments 2>&1)
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previous
    }

    # Normalize: ErrorRecord -> its message text; everything else -> string.
    $output = @($raw | ForEach-Object {
        if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.ToString() }
        else { [string]$_ }
    })

    if ($exitCode -ne 0) {
        throw "Docker command failed (exit $exitCode): docker $($Arguments -join ' ')`n$($output -join "`n")"
    }
    return $output
}

function Invoke-AdminPsql([string[]]$PsqlArguments) {
    $arguments = $script:ComposeArgs + @(
        "exec", "-T", "-e", "PGCLIENTENCODING=UTF8", "db", "psql", "-U", "supabase_admin", "-d", "postgres",
        "-q", "-v", "ON_ERROR_STOP=1"
    ) + $PsqlArguments
    return Invoke-Docker $arguments
}

function Confirm-Migration([string]$Message) {
    if ([Console]::IsInputRedirected -or [Console]::IsOutputRedirected) {
        throw "Interactive migration confirmation requires a terminal. Use -Yes only in an approved automation run."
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

function Read-Utf8Text([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "UTF-8 SQL file is missing: $Path"
    }
    try {
        return [System.IO.File]::ReadAllText($Path, [System.Text.UTF8Encoding]::new($false, $true))
    }
    catch {
        throw "SQL file is not valid UTF-8: $Path"
    }
}

function Invoke-AdminPsqlFile([string]$Path) {
    $sql = Read-Utf8Text $Path
    $tempPath = Join-Path ([System.IO.Path]::GetTempPath()) "vortex-sql-$([guid]::NewGuid().ToString('N')).sql"
    $containerPath = "/tmp/vortex-sql-$([guid]::NewGuid().ToString('N')).sql"
    $containerId = $null
    try {
        [System.IO.File]::WriteAllText($tempPath, $sql, [System.Text.UTF8Encoding]::new($false))
        $containerIds = @(Invoke-Docker ($script:ComposeArgs + @("ps", "-q", "db")))
        if ($containerIds.Count -ne 1 -or -not $containerIds[0].Trim()) {
            throw "Could not identify the local PostgreSQL container."
        }
        $containerId = $containerIds[0].Trim()
        Invoke-Docker @("cp", $tempPath, "${containerId}:$containerPath") | Out-Null
        Invoke-AdminPsql @("-f", $containerPath)
    }
    finally {
        Remove-Item -LiteralPath $tempPath -Force -ErrorAction SilentlyContinue
        if ($containerId) {
            try {
                Invoke-Docker ($script:ComposeArgs + @("exec", "-T", "db", "rm", "-f", $containerPath)) | Out-Null
            }
            catch {
                # Preserve the SQL error; the disposable file can be removed with the container.
            }
        }
    }
}

function Apply-EssentialSystemSeeds([string[]]$SkipNames = @()) {
    foreach ($name in $EssentialSystemSeeds) {
        if ($SkipNames -contains $name) { continue }
        $path = Join-Path $SystemSeedDirectory $name
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
            throw "Required essential system seed is missing: $path"
        }
        Invoke-AdminPsqlFile $path | Out-Null
    }
}

function Apply-LocalProductionSeeds {
    foreach ($name in $LocalProductionSeedNames) {
        $path = Join-Path $RepoRoot "supabase/seeds/05_local_production/$name"
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
            throw "Required local production seed is missing: $path"
        }
        Invoke-AdminPsqlFile $path | Out-Null
    }
}

function Complete-FreshDatabaseInitialization {
    if (-not $script:shouldInitializeSystemSeeds) { return }

    Write-Host "Installing initial system seeds." -ForegroundColor Cyan
    $bucketExists = @(Invoke-AdminPsql @("-Atqc", "SELECT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'tenant-backups')"))
    if ($bucketExists.Count -ne 1 -or $bucketExists[0].Trim() -notin @("t", "f")) {
        throw "Could not verify the tenant-backups bucket during first-install seed setup."
    }
    $skipSeedNames = if ($bucketExists[0].Trim() -eq "t") { @("13_storage_buckets.sql") } else { @() }
    Apply-EssentialSystemSeeds $skipSeedNames
    if ($ApplyLocalProductionSeedsOnFreshDatabase) {
        Apply-LocalProductionSeeds
    }
    Invoke-AdminPsql @(
        "-c",
        "UPDATE supabase_migrations.system_seed_bootstrap SET status = 'complete', updated_at = now() WHERE seed_key = 'system'"
    ) | Out-Null
}

if ($DryRun -and ($InitializeSystemSeedsOnFreshDatabase -or $ApplyLocalProductionSeedsOnFreshDatabase)) {
    throw "Fresh-database seed switches cannot be combined with -DryRun."
}

function Assert-LocalMigrationSecurity {
    $verificationSql = @'
SELECT 'anon-executable|' || count(*)::text
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.prokind = 'f'
   AND has_function_privilege('anon', p.oid, 'EXECUTE')
UNION ALL
SELECT 'service-role-missing|' || count(*)::text
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.prokind = 'f'
   AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
UNION ALL
SELECT 'default-anon-or-public-execute|' || count(*)::text
  FROM pg_default_acl d
  JOIN pg_namespace n ON n.oid = d.defaclnamespace
  CROSS JOIN LATERAL aclexplode(d.defaclacl) a
 WHERE n.nspname = 'public'
   AND d.defaclobjtype = 'f'
   AND a.privilege_type = 'EXECUTE'
   AND a.grantee IN (0, (SELECT oid FROM pg_roles WHERE rolname = 'anon'))
UNION ALL
SELECT 'default-anon-or-public-table-sequence|' || count(*)::text
  FROM pg_default_acl d
  JOIN pg_namespace n ON n.oid = d.defaclnamespace
  CROSS JOIN LATERAL aclexplode(d.defaclacl) a
 WHERE n.nspname = 'public'
   AND d.defaclobjtype IN ('r', 'S')
   AND a.grantee IN (0, (SELECT oid FROM pg_roles WHERE rolname = 'anon'))
UNION ALL
SELECT 'numbering-rpc-authenticated|' || count(*)::text
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN ('next_treasury_voucher_number', 'fn_next_treasury_transfer_number')
   AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
UNION ALL
SELECT 'anon-table-privileges|' || count(*)::text
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
   AND (
     has_table_privilege('anon', c.oid, 'SELECT')
     OR has_table_privilege('anon', c.oid, 'INSERT')
     OR has_table_privilege('anon', c.oid, 'UPDATE')
     OR has_table_privilege('anon', c.oid, 'DELETE')
     OR has_any_column_privilege('anon', c.oid, 'SELECT')
     OR has_any_column_privilege('anon', c.oid, 'INSERT')
     OR has_any_column_privilege('anon', c.oid, 'UPDATE')
     OR has_any_column_privilege('anon', c.oid, 'REFERENCES')
   )
UNION ALL
SELECT 'anon-sequence-privileges|' || count(*)::text
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relkind = 'S'
   AND (
     has_sequence_privilege('anon', c.oid, 'USAGE')
     OR has_sequence_privilege('anon', c.oid, 'SELECT')
     OR has_sequence_privilege('anon', c.oid, 'UPDATE')
   )
UNION ALL
SELECT 'public-table-rls-off|' || count(*)::text
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relkind IN ('r', 'p')
   AND NOT c.relrowsecurity;
'@
    $rows = @(Invoke-AdminPsql @("-Atqc", $verificationSql) | ForEach-Object { $_.Trim() })
    $expected = @(
        "anon-executable|0",
        "service-role-missing|0",
        "default-anon-or-public-execute|0",
        "default-anon-or-public-table-sequence|0",
        "numbering-rpc-authenticated|0",
        "anon-table-privileges|0",
        "anon-sequence-privileges|0",
        "public-table-rls-off|0"
    )
    $missing = @($expected | Where-Object { $rows -notcontains $_ })
    if ($missing.Count -gt 0) {
        $actual = if ($rows.Count -gt 0) { $rows -join "; " } else { "<no verification output>" }
        throw "Post-migration permission verification failed. Expected [$($expected -join '; ')]; got [$actual]."
    }
}

foreach ($path in @($StackEnvPath, $AppEnvPath, $ComposePath, $OverridePath, $MigrationPath)) {
    if (-not (Test-Path -LiteralPath $path)) {
        throw "Local Docker migration setup is incomplete: $path"
    }
}

if ((Read-EnvValue $AppEnvPath "SUPABASE_TARGET") -ne "docker" -or
    (Read-EnvValue $AppEnvPath "VITE_SUPABASE_TARGET") -ne "docker" -or
    (Read-EnvValue $AppEnvPath "VITE_SUPABASE_URL") -ne "http://localhost:$ApiPort" -or
    (Read-EnvValue $AppEnvPath "SUPABASE_URL") -ne "http://api-gw:8000") {
    throw "Refusing migration: the application environment is not the local Docker target."
}

$publishedPort = @(Invoke-Docker ($ComposeArgs + @("port", "db", "5432")))
if ($publishedPort.Count -ne 1 -or $publishedPort[0].Trim() -ne "127.0.0.1:$DatabasePort") {
    throw "Refusing migration: the selected Docker database is not isolated at 127.0.0.1:$DatabasePort."
}

$identity = @(Invoke-AdminPsql @("-Atqc", "SELECT current_user || '|' || rolsuper::text FROM pg_roles WHERE rolname = current_user"))
if ($identity.Count -ne 1 -or $identity[0].Trim() -ne "supabase_admin|true") {
    throw "Refusing migration: the effective database session is not the supabase_admin superuser."
}

$migrationFiles = @(Get-ChildItem -LiteralPath $MigrationPath -Filter "*.sql" -File | Sort-Object Name)
$migrations = foreach ($file in $migrationFiles) {
    if ($file.Name -notmatch '^([0-9]+)_(.+)\.sql$') {
        throw "Invalid migration filename: $($file.Name)"
    }
    [pscustomobject]@{
        Version = $Matches[1]
        Name = $Matches[2]
        File = $file
    }
}

$duplicateVersions = @($migrations | Group-Object Version | Where-Object Count -gt 1)
if ($duplicateVersions.Count -gt 0) {
    $details = $duplicateVersions | ForEach-Object { "$($_.Name): $($_.Group.File.Name -join ', ')" }
    throw "Duplicate migration versions found; no migrations were run:`n$($details -join "`n")"
}

$localVersions = @{}
foreach ($migration in $migrations) { $localVersions[$migration.Version] = $migration }

$ledgerExists = @(Invoke-AdminPsql @("-Atqc", "SELECT to_regclass('supabase_migrations.schema_migrations') IS NOT NULL"))
if ($ledgerExists.Count -ne 1 -or $ledgerExists[0].Trim() -notin @("t", "f")) {
    throw "Could not determine whether the local migration ledger exists. No migrations were run."
}
$ledgerVersions = @()
if ($ledgerExists[0].Trim() -eq "t") {
    $ledgerVersions = @(Invoke-AdminPsql @("-Atqc", "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version")) |
        ForEach-Object { $_.Trim() } |
        Where-Object { $_ }
}
if ($ledgerVersions.Count -eq 0) {
    $untrackedPublicSql = @'
SELECT (
  SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
) + (
  SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
)
'@
    $untrackedPublicObjects = @(Invoke-AdminPsql @("-Atqc", $untrackedPublicSql))
    if ($untrackedPublicObjects.Count -ne 1 -or $untrackedPublicObjects[0].Trim() -notmatch '^0$') {
        $objectCount = if ($untrackedPublicObjects.Count -eq 1) { $untrackedPublicObjects[0].Trim() } else { "unknown" }
        throw "The migration ledger is missing or empty, but public contains $objectCount database objects. Refusing to apply the full migration history; reconcile or back up this database first."
    }
}
$isFreshDatabase = $ledgerVersions.Count -eq 0
$seedBootstrapMarker = @(Invoke-AdminPsql @(
    "-Atqc",
    "SELECT to_regclass('supabase_migrations.system_seed_bootstrap') IS NOT NULL"
))
if ($seedBootstrapMarker.Count -ne 1 -or $seedBootstrapMarker[0].Trim() -notin @("t", "f")) {
    throw "Could not inspect the first-install system seed marker."
}
$seedBootstrapStatus = "none"
if ($seedBootstrapMarker[0].Trim() -eq "t") {
    $seedBootstrapStatusRows = @(Invoke-AdminPsql @(
        "-Atqc",
        "SELECT status FROM supabase_migrations.system_seed_bootstrap WHERE seed_key = 'system'"
    ))
    if ($seedBootstrapStatusRows.Count -gt 0) {
        $seedBootstrapStatus = $seedBootstrapStatusRows[0].Trim()
    }
}
if ($isFreshDatabase -and $seedBootstrapStatus -eq "complete") {
    throw "The database has a completed seed marker but no migration history. Reconcile its state before applying migrations."
}
$shouldInitializeSystemSeeds = $InitializeSystemSeedsOnFreshDatabase -and
    ($isFreshDatabase -or $seedBootstrapStatus -eq "in_progress")

function Get-ValidatedMigrationSql([object]$Migration) {
    $sql = Read-Utf8Text $Migration.File.FullName
    if ($sql -match '(?im)^\s*--\s*pg-delta:\s*transaction\s*=\s*false\s*$' -or
        $sql -match '(?i)\b(?:CREATE|DROP|REINDEX)\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\b') {
        throw "Non-transactional migration is not supported by this runner: $($Migration.File.Name)"
    }

    # Keep safe SQL preamble statements such as SET search_path, which some
    # valid migrations place before their own BEGIN. The runner wraps the whole
    # migration in a transaction, so that preamble still executes transactionally.
    $beginPattern = '(?is)\A(?<prefix>(?:(?:\s+)|(?:--[^\r\n]*(?:\r?\n|$))|(?:/\*.*?\*/\s*)|(?:SET\s+(?:(?:LOCAL|SESSION)\s+)?search_path\s+(?:TO|=)\s*[^;]+;\s*))*)BEGIN\s*;'
    # Some historical migrations notify PostgREST after their own COMMIT.
    # Remove only the wrapper COMMIT and retain those legal post-commit NOTIFYs
    # inside the transaction this runner adds around the migration.
    $commitPattern = '(?ims)^\s*COMMIT\s*;\s*(?<post>(?:(?:--[^\r\n]*(?:\r?\n|$))|(?:/\*.*?\*/\s*)|(?:NOTIFY\b[^;]*;\s*))*)\z'
    $beginMatch = [regex]::Match($sql, $beginPattern)
    $commitMatch = [regex]::Match($sql, $commitPattern)
    $isKnownLegacyOpenBegin = $false
    if ($beginMatch.Success -xor $commitMatch.Success) {
        $knownLegacyVersion = "20261129000001"
        $knownLegacyName = "20261129000001_restore_expense_read_and_management_rpc.sql"
        $knownLegacyHash = "3B712B344B76BBBDDA90657DE736020BB055491713FF17BDC64798F0AC774158"
        $currentHash = (Get-FileHash -LiteralPath $Migration.File.FullName -Algorithm SHA256).Hash
        $isKnownLegacyOpenBegin = $beginMatch.Success -and -not $commitMatch.Success -and
            $Migration.Version -eq $knownLegacyVersion -and
            $Migration.File.Name -eq $knownLegacyName -and
            $currentHash -eq $knownLegacyHash
        if (-not $isKnownLegacyOpenBegin) {
            throw "Migration has an unmatched outer BEGIN/COMMIT: $($Migration.File.Name)"
        }

        # This migration is already applied in existing databases and must stay
        # byte-for-byte immutable. For a fresh install, remove its known stray
        # outer BEGIN and let this runner's transaction commit the full file.
        $migrationPreamble = $beginMatch.Groups['prefix'].Value
        $sql = $migrationPreamble + $sql.Substring($beginMatch.Index + $beginMatch.Length)
        Write-Host "Normalized the checksum-pinned legacy transaction wrapper for $($Migration.File.Name); its migration file was not edited." -ForegroundColor Yellow
    }
    if ($beginMatch.Success -and -not $isKnownLegacyOpenBegin) {
        if (-not $commitMatch.Success) {
            throw "Migration has an unmatched outer BEGIN/COMMIT: $($Migration.File.Name)"
        }
        $postCommitSql = $commitMatch.Groups['post'].Value
        $migrationBodyStart = $beginMatch.Index + $beginMatch.Length
        if ($commitMatch.Index -lt $migrationBodyStart) {
            throw "Migration outer COMMIT precedes its BEGIN: $($Migration.File.Name)"
        }
        $migrationPreamble = $beginMatch.Groups['prefix'].Value
        $sql = $migrationPreamble + $sql.Substring($migrationBodyStart, $commitMatch.Index - $migrationBodyStart) + $postCommitSql
    }
    return $sql
}
$unknownVersions = @($ledgerVersions | Where-Object { -not $localVersions.ContainsKey($_) })
if ($unknownVersions.Count -gt 0) {
    throw "The database ledger contains versions missing from supabase/migrations: $($unknownVersions -join ', '). No migrations were run."
}

$appliedVersions = @{}
foreach ($version in $ledgerVersions) { $appliedVersions[$version] = $true }
$pending = @($migrations | Where-Object { -not $appliedVersions.ContainsKey($_.Version) })
if ($pending.Count -eq 0) {
    Assert-LocalMigrationSecurity
    Complete-FreshDatabaseInitialization
    Write-Output "Local Docker database is up to date (connected as supabase_admin)."
    return
}

$validatedMigrationSql = @{}
foreach ($migration in $pending) {
    $validatedMigrationSql[$migration.Version] = Get-ValidatedMigrationSql $migration
}
if ($DryRun) {
    Write-Output "Target: local Docker PostgreSQL at 127.0.0.1:$DatabasePort."
    Write-Output "Pending migrations: $($pending.Count)"
    $pending | ForEach-Object { Write-Output "  $($_.File.Name)" }
    if ($isFreshDatabase -and $InitializeSystemSeedsOnFreshDatabase) {
        Write-Output "System seeds will be installed once after the initial migration."
    }
    Write-Output "Dry run only; pending-file transaction checks passed and no SQL was applied."
    return
}

if (-not $Yes -and -not (Confirm-Migration "Apply $($pending.Count) pending migration(s) to the local Docker database?")) {
    throw "Cancelled; no migrations were applied."
}

if ($isFreshDatabase -and $InitializeSystemSeedsOnFreshDatabase -and $seedBootstrapStatus -eq "none") {
    Invoke-AdminPsql @(
        "-c",
        "CREATE SCHEMA IF NOT EXISTS supabase_migrations; CREATE TABLE IF NOT EXISTS supabase_migrations.system_seed_bootstrap (seed_key text PRIMARY KEY, status text NOT NULL CHECK (status IN ('in_progress', 'complete')), updated_at timestamptz NOT NULL DEFAULT now()); INSERT INTO supabase_migrations.system_seed_bootstrap (seed_key, status) VALUES ('system', 'in_progress') ON CONFLICT (seed_key) DO NOTHING"
    ) | Out-Null
}

if (@($pending | Where-Object Version -eq "20261216000001").Count -gt 0) {
    $bucketSeedPath = Join-Path $RepoRoot "supabase/seeds/01_system/13_storage_buckets.sql"
    if (-not (Test-Path -LiteralPath $bucketSeedPath -PathType Leaf)) {
        throw "Required storage bucket seed is missing: $bucketSeedPath"
    }
    $bucketExists = @(Invoke-AdminPsql @("-Atqc", "SELECT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'tenant-backups')"))
    if ($bucketExists.Count -ne 1 -or $bucketExists[0].Trim() -notin @("t", "f")) {
        throw "Could not verify the required tenant-backups bucket before migration."
    }
    if ($bucketExists[0].Trim() -eq "f") {
        Write-Host "Installing the required tenant-backups bucket." -ForegroundColor Cyan
        Invoke-AdminPsqlFile $bucketSeedPath | Out-Null
    }
}

foreach ($migration in $pending) {
    $sql = $validatedMigrationSql[$migration.Version]

    $escapedName = $migration.Name.Replace("'", "''")
    $historyInsert = "INSERT INTO supabase_migrations.schema_migrations (version, name, statements) VALUES ('$($migration.Version)', '$escapedName', NULL);"
        $ledgerSetup = @'
CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
    version text NOT NULL PRIMARY KEY,
    statements text[],
    name text NOT NULL
);
ALTER TABLE supabase_migrations.schema_migrations ADD COLUMN IF NOT EXISTS statements text[];
ALTER TABLE supabase_migrations.schema_migrations ADD COLUMN IF NOT EXISTS name text;
'@
        $transactionSql = "BEGIN;`r`n$ledgerSetup`r`n$sql`r`n$historyInsert`r`nCOMMIT;`r`n"
    $tempPath = Join-Path ([System.IO.Path]::GetTempPath()) "market-hub-migration-$($migration.Version).sql"
    $containerPath = "/tmp/market-hub-migration-$($migration.Version).sql"
    $utf8 = [System.Text.UTF8Encoding]::new($false)
    [System.IO.File]::WriteAllText($tempPath, $transactionSql, $utf8)

    try {
        $containerId = @(Invoke-Docker ($ComposeArgs + @("ps", "-q", "db")))
        if ($containerId.Count -ne 1 -or -not $containerId[0].Trim()) {
            throw "Could not identify the local Supabase database container."
        }
        Invoke-Docker @("cp", $tempPath, "$($containerId[0].Trim()):$containerPath") | Out-Null
        Write-Host "Applying $($migration.File.Name)" -ForegroundColor Cyan
        Invoke-AdminPsql @("-f", $containerPath) | Out-Null
    }
    finally {
        Remove-Item -LiteralPath $tempPath -Force -ErrorAction SilentlyContinue
        Invoke-Docker ($ComposeArgs + @("exec", "-T", "db", "rm", "-f", $containerPath)) | Out-Null
    }
}

Assert-LocalMigrationSecurity
Complete-FreshDatabaseInitialization
Write-Host "Applied $($pending.Count) migration(s) as supabase_admin." -ForegroundColor Green
