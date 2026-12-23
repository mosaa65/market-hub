param([switch]$Yes)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$StackDir = Join-Path $RepoRoot "deploy/supabase-stack"
$StackEnv = Join-Path $StackDir ".env"
$AppEnv = Join-Path $RepoRoot "deploy/.env.local-production"
$ComposeFile = Join-Path $StackDir "docker-compose.yml"
$OverrideFile = Join-Path $StackDir "docker-compose.local-production.override.yaml"
$SeedFile = Join-Path $RepoRoot "supabase/seeds/01_system/06_platform_admins.sql"
$LocalPassword = "Super#2004"

foreach ($path in @($StackEnv, $AppEnv, $ComposeFile, $OverrideFile, $SeedFile)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Local platform-admin restore setup is incomplete: $path"
    }
}

function Read-EnvValue([string]$Path, [string]$Name) {
    $prefix = "$Name="
    $rows = @(Get-Content -LiteralPath $Path | Where-Object { $_.StartsWith($prefix, [StringComparison]::Ordinal) })
    if ($rows.Count -ne 1) { throw "Expected exactly one $Name setting in $Path." }
    return $rows[0].Substring($prefix.Length).Trim()
}

if ((Read-EnvValue $AppEnv "SUPABASE_TARGET") -ne "docker" -or
    (Read-EnvValue $AppEnv "VITE_SUPABASE_TARGET") -ne "docker") {
    throw "Refusing platform-admin restore: this is not the isolated Docker target."
}

if (-not $Yes) {
    $confirmation = (Read-Host "Type RESTORE LOCAL PLATFORM ADMINS to restore the four local accounts and passwords").Trim()
    if ($confirmation -cne "RESTORE LOCAL PLATFORM ADMINS") {
        throw "Cancelled; platform administrators were not changed."
    }
}

$composeArgs = @(
    "--project-name", "supabase",
    "--env-file", $StackEnv,
    "-f", $ComposeFile,
    "-f", $OverrideFile
)

$port = @(& docker compose @composeArgs port db 5432)
if ($LASTEXITCODE -ne 0 -or $port.Count -ne 1 -or $port[0].Trim() -ne "127.0.0.1:5433") {
    throw "Refusing platform-admin restore: PostgreSQL is not exposed only at 127.0.0.1:5433."
}

$containerIds = @(& docker compose @composeArgs ps -q db)
if ($LASTEXITCODE -ne 0 -or $containerIds.Count -ne 1 -or -not $containerIds[0].Trim()) {
    throw "Could not identify the local PostgreSQL container."
}

$tempPath = Join-Path ([System.IO.Path]::GetTempPath()) ("vortex-local-platform-admins-{0}.sql" -f [guid]::NewGuid().ToString("N"))
$containerPath = "/tmp/vortex-local-platform-admins.sql"
$sql = @(
    "SET vortex.platform_admin_password_1 = '$LocalPassword';",
    "SET vortex.platform_admin_password_2 = '$LocalPassword';",
    "SET vortex.platform_admin_password_3 = '$LocalPassword';",
    "SET vortex.platform_admin_password_4 = '$LocalPassword';",
    [System.IO.File]::ReadAllText($SeedFile, [System.Text.UTF8Encoding]::new($false, $true))
) -join "`n"

try {
    [System.IO.File]::WriteAllText($tempPath, $sql, [System.Text.UTF8Encoding]::new($false))
    & docker cp $tempPath "$($containerIds[0].Trim()):$containerPath"
    if ($LASTEXITCODE -ne 0) { throw "Could not copy the platform-admin seed into Docker." }

    & docker compose @composeArgs exec -T -e PGCLIENTENCODING=UTF8 db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -f $containerPath
    if ($LASTEXITCODE -ne 0) { throw "Platform-admin restore failed." }

    $verification = @(& docker compose @composeArgs exec -T db psql -U supabase_admin -d postgres -Atqc @"
SELECT 'platform_admins|' || count(*) FROM public.platform_admins WHERE user_id IN ('a0000000-0000-4000-a000-000000000001','a0000000-0000-4000-a000-000000000002','a0000000-0000-4000-a000-000000000003','a0000000-0000-4000-a000-000000000004');
SELECT 'auth_users|' || count(*) FROM auth.users WHERE id IN ('a0000000-0000-4000-a000-000000000001','a0000000-0000-4000-a000-000000000002','a0000000-0000-4000-a000-000000000003','a0000000-0000-4000-a000-000000000004');
SELECT 'email_identities|' || count(*) FROM auth.identities WHERE provider = 'email' AND user_id IN ('a0000000-0000-4000-a000-000000000001','a0000000-0000-4000-a000-000000000002','a0000000-0000-4000-a000-000000000003','a0000000-0000-4000-a000-000000000004');
SELECT 'phone_identities|' || count(*) FROM auth.identities WHERE provider = 'phone' AND user_id IN ('a0000000-0000-4000-a000-000000000001','a0000000-0000-4000-a000-000000000002','a0000000-0000-4000-a000-000000000003','a0000000-0000-4000-a000-000000000004');
SELECT 'original_password|' || count(*) FROM auth.users u WHERE u.id IN ('a0000000-0000-4000-a000-000000000001','a0000000-0000-4000-a000-000000000002','a0000000-0000-4000-a000-000000000003','a0000000-0000-4000-a000-000000000004') AND extensions.crypt('$LocalPassword', u.encrypted_password) = u.encrypted_password;
"@
    )
    if ($LASTEXITCODE -ne 0) { throw "Platform-admin verification failed." }

    foreach ($row in @("platform_admins|4", "auth_users|4", "email_identities|4", "phone_identities|4", "original_password|4")) {
        if ($verification -notcontains $row) { throw "Unexpected platform-admin state: $($verification -join '; ')." }
    }

    Write-Host "[OK] Restored the four platform admins with local password Super#2004." -ForegroundColor Green
}
finally {
    & docker compose @composeArgs exec -T db rm -f $containerPath | Out-Null
    Remove-Item -LiteralPath $tempPath -Force -ErrorAction SilentlyContinue
}
