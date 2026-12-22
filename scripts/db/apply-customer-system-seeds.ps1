param(
    [switch]$Yes,
    [switch]$IncludePlatformAdmins,
    [string]$PlatformAdminCredentialsPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
trap {
    [Console]::Error.WriteLine($_.ToString())
    exit 1
}

$ScriptFolderName = Split-Path -Leaf $PSScriptRoot
$RepoRoot = if ($ScriptFolderName -in @("db", "backup")) {
    Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
} else {
    Split-Path -Parent $PSScriptRoot
}
$StackDir = Join-Path $RepoRoot "deploy/supabase-stack"
$StackEnv = Join-Path $StackDir ".env"
$AppEnv = Join-Path $RepoRoot "deploy/.env.local-production"
$ComposeFile = Join-Path $StackDir "docker-compose.yml"
$OverrideFile = Join-Path $StackDir "docker-compose.local-production.override.yaml"
$SeedDirectory = Join-Path $RepoRoot "supabase/seeds/01_system"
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
    "13_storage_buckets.sql",
    "14_currencies.sql"
)
$SeedsToApply = @($SystemSeeds)
if ($IncludePlatformAdmins) {
    $SeedsToApply = @($SystemSeeds) + @("06_platform_admins.sql")
    if (-not $PlatformAdminCredentialsPath) {
        throw "Platform admin seeds require a protected credentials-file path."
    }
    $PlatformAdminCredentialsPath = [System.IO.Path]::GetFullPath($PlatformAdminCredentialsPath)
}
$ComposeArgs = @(
    "compose", "--project-name", $StackProjectName,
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
    (Read-EnvValue $AppEnv "VITE_SUPABASE_URL") -ne "http://localhost:$ApiPort" -or
    (Read-EnvValue $AppEnv "SUPABASE_URL") -ne "http://api-gw:8000") {
    throw "Refusing customer seed: the app environment is not the isolated local Docker target."
}

$migrationPath = Join-Path $RepoRoot "supabase/migrations"
$migrations = @(Get-ChildItem -LiteralPath $migrationPath -Filter "*.sql" -File | Sort-Object Name)
if ($migrations.Count -eq 0) { throw "No release migration files were found." }
foreach ($name in $SeedsToApply) {
    if (-not (Test-Path -LiteralPath (Join-Path $SeedDirectory $name) -PathType Leaf)) {
        throw "A required customer system seed is missing: $name"
    }
}

$publishedPort = @(Invoke-Docker ($ComposeArgs + @("port", "db", "5432")))
if ($publishedPort.Count -ne 1 -or $publishedPort[0].Trim() -ne "127.0.0.1:$DatabasePort") {
    throw "Refusing customer seed: PostgreSQL is not published only at 127.0.0.1:$DatabasePort."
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
    if ($IncludePlatformAdmins) {
        Write-Host "This applies system references and platform-admin accounts with new random passwords for this installation."
        Write-Host "The credentials will be saved to the protected file: $PlatformAdminCredentialsPath"
    } else {
        Write-Host "This applies system reference seeds only. Platform-admin accounts are not rerun unless -IncludePlatformAdmins is specified."
    }
    Write-Host "Files: $($SeedsToApply -join ', ')"
    $confirmation = (Read-Host "Type APPLY VORTEX CUSTOMER SYSTEM SEEDS to continue").Trim()
    if ($confirmation -cne "APPLY VORTEX CUSTOMER SYSTEM SEEDS") { throw "Cancelled; no system seeds were applied." }
}

$containerIds = @(Invoke-Docker ($ComposeArgs + @("ps", "-q", "db")))
if ($containerIds.Count -ne 1 -or -not $containerIds[0].Trim()) { throw "Could not identify the local Supabase database container." }
$platformAdminPasswords = @{}
$platformAdminRows = @()
if ($IncludePlatformAdmins) {
    if (Test-Path -LiteralPath $PlatformAdminCredentialsPath) {
        throw "Refusing to overwrite existing platform-admin credentials: $PlatformAdminCredentialsPath"
    }
    $adminSeedPath = Join-Path $SeedDirectory "06_platform_admins.sql"
    $adminSeedSql = Get-Content -LiteralPath $adminSeedPath -Raw
    $adminPattern = "(?im)^\s*\('(?<id>[0-9a-f-]{36})'::uuid,\s*'(?<email>[^']+)',\s*'(?<phone>[^']+)',\s*(?:COALESCE\(\s*)?NULLIF\(current_setting\('vortex\.platform_admin_password_(?<number>[1-9][0-9]*)',\s*true\),\s*''\)(?:\s*,\s*(?:'[^']*'|NULL)\s*\))?"
    $platformAdminRows = @([regex]::Matches($adminSeedSql, $adminPattern) | ForEach-Object {
        [pscustomobject]@{
            Id = $_.Groups['id'].Value
            Email = $_.Groups['email'].Value
            Phone = $_.Groups['phone'].Value
            Number = [int]$_.Groups['number'].Value
        }
    })
    if ($platformAdminRows.Count -ne 4 -or (($platformAdminRows.Number | Sort-Object -Unique) -join ',') -ne '1,2,3,4') {
        throw "The platform-admin seed must define exactly four numbered password settings (1 through 4)."
    }
    if ((Test-Path -LiteralPath (Split-Path -Parent $PlatformAdminCredentialsPath) -PathType Container) -eq $false) {
        throw "Platform-admin credentials directory does not exist: $(Split-Path -Parent $PlatformAdminCredentialsPath)"
    }
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        foreach ($row in $platformAdminRows) {
            $randomBytes = New-Object byte[] 24
            $rng.GetBytes($randomBytes)
            $platformAdminPasswords[$row.Number] = [Convert]::ToBase64String($randomBytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
            [Array]::Clear($randomBytes, 0, $randomBytes.Length)
        }
    }
    finally { $rng.Dispose() }

    $ownerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $icaclsPath = Join-Path $env:SystemRoot "System32/icacls.exe"
    $credentialLines = @(
        "Vortex ERP platform administrator credentials",
        "Installation-specific random passwords. Keep this file private and remove it after securely transferring the credentials.",
        ""
    )
    foreach ($row in $platformAdminRows) {
        $credentialLines += "Account $($row.Number): $($row.Email)"
        $credentialLines += "Phone: $($row.Phone)"
        $credentialLines += "Password: $($platformAdminPasswords[$row.Number])"
        $credentialLines += ""
    }
    New-Item -ItemType File -Path $PlatformAdminCredentialsPath | Out-Null
    & $icaclsPath $PlatformAdminCredentialsPath /inheritance:r /grant:r "*${ownerSid}:(F)" "*S-1-5-18:(F)" "*S-1-5-32-544:(F)" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Remove-Item -LiteralPath $PlatformAdminCredentialsPath -Force -ErrorAction SilentlyContinue
        throw "Could not restrict access to the platform-admin credentials file."
    }
    [System.IO.File]::WriteAllLines($PlatformAdminCredentialsPath, $credentialLines, [System.Text.UTF8Encoding]::new($false))
}

$platformAdminsApplied = $false
try {
    foreach ($name in $SeedsToApply) {
        $source = Join-Path $SeedDirectory $name
        $temporaryPath = Join-Path ([System.IO.Path]::GetTempPath()) "vortex-customer-seed-$([guid]::NewGuid().ToString('N')).sql"
        $containerPath = "/tmp/vortex-customer-seed-$([guid]::NewGuid().ToString('N')).sql"
        try {
            if ($name -eq "06_platform_admins.sql") {
                $ownerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
                New-Item -ItemType File -Path $temporaryPath | Out-Null
                & $icaclsPath $temporaryPath /inheritance:r /grant:r "*${ownerSid}:(F)" "*S-1-5-18:(F)" "*S-1-5-32-544:(F)" | Out-Null
                if ($LASTEXITCODE -ne 0) { throw "Could not restrict access to the temporary platform-admin seed file." }
                $sqlBuilder = [System.Text.StringBuilder]::new()
                foreach ($row in $platformAdminRows) {
                    [void]$sqlBuilder.AppendLine("SET vortex.platform_admin_password_$($row.Number) = '$($platformAdminPasswords[$row.Number])';")
                }
                [void]$sqlBuilder.AppendLine([System.IO.File]::ReadAllText($source))
                [System.IO.File]::WriteAllText($temporaryPath, $sqlBuilder.ToString(), [System.Text.UTF8Encoding]::new($false))
            } else {
                [System.IO.File]::Copy($source, $temporaryPath)
            }
            Invoke-Docker @("cp", $temporaryPath, "$($containerIds[0].Trim()):$containerPath") | Out-Null
            Write-Host "Applying system reference seed: $name" -ForegroundColor Cyan
            Invoke-Docker ($ComposeArgs + @(
                "exec", "-T", "db", "psql", "-U", "supabase_admin", "-d", "postgres",
                "-v", "ON_ERROR_STOP=1", "-f", $containerPath
            )) | ForEach-Object { if ($_ -match "^(INSERT|UPDATE|CREATE|DO|BEGIN|COMMIT|NOTICE|WARNING|ERROR)") { Write-Host $_ } }
            if ($name -eq "06_platform_admins.sql") { $platformAdminsApplied = $true }
        }
        finally {
            Remove-Item -LiteralPath $temporaryPath -Force -ErrorAction SilentlyContinue
            Invoke-Docker ($ComposeArgs + @("exec", "-T", "db", "rm", "-f", $containerPath)) | Out-Null
        }
    }
} catch {
    if ($IncludePlatformAdmins -and -not $platformAdminsApplied) {
        Remove-Item -LiteralPath $PlatformAdminCredentialsPath -Force -ErrorAction SilentlyContinue
    }
    throw
}

if ($IncludePlatformAdmins) {
    Write-Host "Customer system references and platform-admin accounts were applied. Unique account passwords are in: $PlatformAdminCredentialsPath" -ForegroundColor Green
} else {
    Write-Host "Customer system reference data was applied. Platform-admin accounts and sample company/product data were not changed." -ForegroundColor Green
}
