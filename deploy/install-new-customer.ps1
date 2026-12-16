param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')]
    [string]$ReleaseTag,
    [string]$InstallDirectory = (Join-Path $env:ProgramData "VortexERP"),
    [string]$DataDirectory = (Join-Path $env:ProgramData "VortexERP/data")
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$InstallDirectory = [System.IO.Path]::GetFullPath($InstallDirectory)
$DataDirectory = [System.IO.Path]::GetFullPath($DataDirectory)
$installIsChildOfData = $InstallDirectory.StartsWith(
    $DataDirectory.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar,
    [StringComparison]::OrdinalIgnoreCase
)
if ($InstallDirectory -eq [System.IO.Path]::GetPathRoot($InstallDirectory) -or
    $DataDirectory -eq [System.IO.Path]::GetPathRoot($DataDirectory) -or
    $DataDirectory.TrimEnd('\', '/') -eq $InstallDirectory.TrimEnd('\', '/') -or
    $installIsChildOfData) {
    throw "DataDirectory must be a dedicated directory and cannot contain the application installation directory."
}
if ($InstallDirectory.Contains(',') -or $DataDirectory.Contains(',')) {
    throw "Install and data paths cannot contain commas because Docker uses them in a bind-mount specification."
}
if (Test-Path -LiteralPath $DataDirectory -PathType Container) {
    $existingData = @(Get-ChildItem -LiteralPath $DataDirectory -Force -ErrorAction SilentlyContinue)
    if ($existingData.Count -gt 0) {
        throw "Refusing to use a non-empty data directory: $DataDirectory. Select an empty path; no existing files were changed."
    }
}

$ReleaseDirectory = Split-Path -Parent $PSScriptRoot
$ManifestPath = Join-Path $ReleaseDirectory "release.json"
$HashPath = Join-Path $ReleaseDirectory "images/SHA256.txt"
$DeployDirectory = Join-Path $InstallDirectory "deploy"
$StackDirectory = Join-Path $DeployDirectory "supabase-stack"
$InstalledCompose = Join-Path $DeployDirectory "compose.customer.yaml"
$InstalledAppEnv = Join-Path $DeployDirectory ".env.local-production"
$StackCompose = Join-Path $StackDirectory "docker-compose.yml"
$StackOverride = Join-Path $StackDirectory "docker-compose.local-production.override.yaml"
$StackEnv = Join-Path $StackDirectory ".env"
$MigrationRunner = Join-Path $InstallDirectory "scripts/push-local-admin-migrations.ps1"
$SeedRunner = Join-Path $InstallDirectory "scripts/apply-customer-system-seeds.ps1"
$OwnerScript = Join-Path $InstallDirectory "scripts/bootstrap-local-owner.mjs"
$EnvGenerator = Join-Path $InstallDirectory "scripts/initialize-customer-docker-env.mjs"
$PlatformAdminCredentials = Join-Path $DataDirectory "platform-admin-credentials.txt"

foreach ($path in @($ManifestPath, $HashPath)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Release package is incomplete: $path" }
}
$manifest = Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json
if ($manifest.release_tag -ne $ReleaseTag -or $manifest.contains_supabase_images -ne $true -or
    $manifest.supabase_template_included -ne $true -or
    $manifest.deno_cache_included -ne $true -or
    $manifest.customer_system_seed_files -notcontains "06_platform_admins.sql" -or
    $manifest.images -notcontains "vortex-erp-frontend:$ReleaseTag" -or
    $manifest.images -notcontains "vortex-erp-backend:$ReleaseTag" -or
    $manifest.images -notcontains "vortex-erp-backup-worker:$ReleaseTag") {
    throw "This is not a first-install package with the requested application and pinned Supabase images."
}
$ImageArchiveVerifier = Join-Path $ReleaseDirectory "scripts/verify-release-images.ps1"
if (-not (Test-Path -LiteralPath $ImageArchiveVerifier -PathType Leaf)) { throw "Release image verifier is missing: $ImageArchiveVerifier" }
. $ImageArchiveVerifier
$imageArchivePaths = @(Get-VerifiedReleaseImageArchives -ReleaseDirectory $ReleaseDirectory -Manifest $manifest)
Assert-ReleaseDatabasePayload -ReleaseDirectory $ReleaseDirectory -Manifest $manifest
$templateDirectory = Join-Path $ReleaseDirectory "deploy/supabase-stack-template"
$platformAdminSeed = Join-Path $ReleaseDirectory "supabase/seeds/01_system/06_platform_admins.sql"
if (-not (Test-Path -LiteralPath $platformAdminSeed -PathType Leaf)) {
    throw "The first-install package is missing the required platform-admin seed."
}
if (-not (Test-Path -LiteralPath (Join-Path $templateDirectory "docker-compose.yml") -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $templateDirectory ".env.example") -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $templateDirectory "docker-compose.local-production.override.yaml") -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $templateDirectory "volumes/functions/main/index.ts") -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $templateDirectory "volumes/functions/deno.jsonc") -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $templateDirectory "deno-cache") -PathType Container)) {
    throw "The pinned Supabase stack template is incomplete."
}

$composeVersionText = (& docker compose version --short).Trim().TrimStart('v')
if ($LASTEXITCODE -ne 0 -or $composeVersionText -notmatch '^\d+\.\d+\.\d+') { throw "Docker Compose is unavailable. Start Docker Desktop first." }
if ([version]$composeVersionText -lt [version]'2.24.4') { throw "Docker Compose 2.24.4 or newer is required." }
& docker info *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker Engine is not ready. Start Docker Desktop and try again." }
Assert-ReleaseImageTagsAvailable $manifest

foreach ($path in @($InstalledAppEnv, $StackDirectory, (Join-Path $InstallDirectory "supabase/migrations"))) {
    if (Test-Path -LiteralPath $path) { throw "Refusing to replace existing installation material: $path" }
}
foreach ($path in @(
    $InstalledCompose,
    (Join-Path $InstallDirectory "supabase/seeds/01_system"),
    (Join-Path $InstallDirectory "scripts/push-local-admin-migrations.ps1"),
    (Join-Path $InstallDirectory "scripts/apply-customer-system-seeds.ps1"),
    (Join-Path $InstallDirectory "scripts/backup-local-production.ps1"),
    (Join-Path $InstallDirectory "scripts/protect-local-production-env.ps1"),
    (Join-Path $InstallDirectory "scripts/bootstrap-local-owner.mjs"),
    (Join-Path $InstallDirectory "scripts/initialize-customer-docker-env.mjs")
)) {
    if (Test-Path -LiteralPath $path) { throw "Refusing to replace existing installation material: $path" }
}
New-Item -ItemType Directory -Force -Path $DeployDirectory, $StackDirectory, (Join-Path $InstallDirectory "scripts"), (Join-Path $InstallDirectory "supabase/migrations"), (Join-Path $InstallDirectory "supabase/seeds/01_system") | Out-Null
foreach ($item in Get-ChildItem -LiteralPath $templateDirectory -Force) {
    Copy-Item -LiteralPath $item.FullName -Destination $StackDirectory -Recurse -Force
}
Copy-Item -LiteralPath (Join-Path $ReleaseDirectory "deploy/compose.customer.yaml") -Destination $InstalledCompose
foreach ($scriptName in @(
    "push-local-admin-migrations.ps1",
    "apply-customer-system-seeds.ps1",
    "backup-local-production.ps1",
    "protect-local-production-env.ps1",
    "bootstrap-local-owner.mjs",
    "initialize-customer-docker-env.mjs"
)) {
    Copy-Item -LiteralPath (Join-Path $ReleaseDirectory "scripts/$scriptName") -Destination (Join-Path $InstallDirectory "scripts/$scriptName")
}
foreach ($migration in Get-ChildItem -LiteralPath (Join-Path $ReleaseDirectory "supabase/migrations") -Filter "*.sql" -File) {
    Copy-Item -LiteralPath $migration.FullName -Destination (Join-Path $InstallDirectory "supabase/migrations/$($migration.Name)")
}
foreach ($seed in Get-ChildItem -LiteralPath (Join-Path $ReleaseDirectory "supabase/seeds/01_system") -Filter "*.sql" -File) {
    Copy-Item -LiteralPath $seed.FullName -Destination (Join-Path $InstallDirectory "supabase/seeds/01_system/$($seed.Name)")
}
New-Item -ItemType Directory -Force -Path (Join-Path $DataDirectory "supabase-postgres"), (Join-Path $DataDirectory "supabase-storage"), (Join-Path $DataDirectory "backups") | Out-Null
$dataOwnerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$icaclsPath = Join-Path $env:SystemRoot "System32/icacls.exe"
& $icaclsPath $DataDirectory /inheritance:r /grant:r "*${dataOwnerSid}:(OI)(CI)(F)" "*S-1-5-18:(OI)(CI)(F)" "*S-1-5-32-544:(OI)(CI)(F)" /T /C | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not restrict access to the new database, Storage, and backup data directory." }

foreach ($imageArchivePath in $imageArchivePaths) {
    & docker load --input $imageArchivePath
    if ($LASTEXITCODE -ne 0) { throw "Could not load image archive: $(Split-Path -Leaf $imageArchivePath)" }
}
Assert-ReleaseImagesLoaded $manifest

$edgeRuntimeImages = @($manifest.images | Where-Object { $_ -match '^supabase/edge-runtime:' })
if ($edgeRuntimeImages.Count -ne 1) { throw "The first-install package must contain exactly one pinned Edge Runtime image." }
$denoCacheSource = (Join-Path $StackDirectory "deno-cache").Replace('\', '/')
& docker volume create supabase_deno-cache *> $null
if ($LASTEXITCODE -ne 0) { throw "Could not prepare the persistent Supabase Deno dependency cache volume." }
& docker run --rm --pull=never --network none `
    --mount "type=volume,source=supabase_deno-cache,target=/root/.cache/deno" `
    --mount "type=bind,source=$denoCacheSource,target=/seed,readonly" `
    --entrypoint sh $edgeRuntimeImages[0] -c "mkdir -p /root/.cache/deno && cp -a /seed/. /root/.cache/deno/"
if ($LASTEXITCODE -ne 0) { throw "Could not seed the Supabase Deno dependency cache from the offline release package." }

$backendImage = "vortex-erp-backend:$ReleaseTag"
$stackSource = $StackDirectory.Replace('\', '/')
$deploySource = $DeployDirectory.Replace('\', '/')
$scriptSource = (Join-Path $InstallDirectory "scripts").Replace('\', '/')
$dataPath = $DataDirectory.Replace('\', '/').TrimEnd('/')
& docker run --rm `
    --mount "type=bind,source=$stackSource,target=/stack" `
    --mount "type=bind,source=$deploySource,target=/deploy" `
    --mount "type=bind,source=$scriptSource,target=/app/scripts,readonly" `
    --env "VORTEX_RELEASE=$ReleaseTag" `
    --env "VORTEX_DATA_DIR=$dataPath" `
    --env "VORTEX_STACK_DIRECTORY=/stack" `
    --env "VORTEX_DEPLOY_DIRECTORY=/deploy" `
    --entrypoint node $backendImage /app/scripts/initialize-customer-docker-env.mjs
if ($LASTEXITCODE -ne 0) { throw "Could not generate private customer configuration. No Supabase containers were started." }

& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $InstallDirectory "scripts/protect-local-production-env.ps1")
if ($LASTEXITCODE -ne 0) {
    Remove-Item -LiteralPath $InstalledAppEnv, $StackEnv -Force -ErrorAction SilentlyContinue
    throw "Could not restrict access to the generated secret files. Removed the new environment files; do not start the database stack."
}

$supabaseArgs = @(
    "compose", "--project-name", "supabase", "--env-file", $StackEnv,
    "-f", $StackCompose, "-f", $StackOverride
)
& docker @supabaseArgs config --quiet
if ($LASTEXITCODE -ne 0) { throw "The generated Supabase Compose configuration is invalid. No containers were started." }
Write-Host "Starting the pinned Supabase images with persistent data under $dataPath ..." -ForegroundColor Cyan
& docker @supabaseArgs up -d --pull never --wait
if ($LASTEXITCODE -ne 0) { throw "Supabase did not become ready. Keep the generated data directory and inspect Docker logs before retrying." }

$previousErrorPreference = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    $migrationPreview = @(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $MigrationRunner -DryRun 2>&1)
    $migrationExitCode = $LASTEXITCODE
}
finally { $ErrorActionPreference = $previousErrorPreference }
if ($migrationExitCode -ne 0) { throw "Migration preview failed; no app containers were started:`n$($migrationPreview -join "`n")" }
if (($migrationPreview -join "`n") -match "up to date") { throw "A new empty customer database unexpectedly has an existing application migration ledger." }
Write-Host ($migrationPreview -join "`n")
$migrationConfirmation = (Read-Host "Type yes to initialize the new empty customer database").Trim()
if ($migrationConfirmation -notin @("yes", "y", "YES", "Y")) { throw "Cancelled. Supabase is running with an empty application schema; no application images were started." }
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $MigrationRunner -Yes
if ($LASTEXITCODE -ne 0) { throw "Schema initialization failed. Preserve the generated data directory and review the migration ledger." }

$seedConfirmation = (Read-Host "Type APPLY VORTEX CUSTOMER SYSTEM SEEDS AND PLATFORM ADMINS to add references and platform accounts (no sample company/products)").Trim()
if ($seedConfirmation -cne "APPLY VORTEX CUSTOMER SYSTEM SEEDS AND PLATFORM ADMINS") { throw "Cancelled after schema initialization. No system seed data was added and the app was not started." }
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $SeedRunner -Yes -IncludePlatformAdmins -PlatformAdminCredentialsPath $PlatformAdminCredentials
if ($LASTEXITCODE -ne 0) { throw "Customer reference seeds failed. Preserve the database and review the seed transaction before continuing." }

$appArgs = @(
    "compose", "--project-name", "vortex-erp", "--env-file", $InstalledAppEnv,
    "-f", $InstalledCompose
)
& docker @appArgs config --quiet
if ($LASTEXITCODE -ne 0) { throw "Customer application Compose configuration is invalid." }
& docker @appArgs up -d --no-build --pull never --wait app backend
if ($LASTEXITCODE -ne 0) { throw "The app or backend failed its health check. Keep the database and data directories intact while diagnosing." }

$ownerEmail = (Read-Host "Owner email").Trim().ToLowerInvariant()
$ownerName = (Read-Host "Owner full name").Trim()
if ($ownerEmail -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' -or $ownerName.Length -lt 2 -or $ownerName.Length -gt 120 -or $ownerName -match '[\r\n]') {
    throw "Enter a valid owner email and a name of 2 to 120 characters without line breaks. The app is running; create the owner before customer use."
}
$securePassword = Read-Host "Owner password (16 to 128 characters)" -AsSecureString
$secureConfirmation = Read-Host "Confirm owner password" -AsSecureString
$ownerPassword = $null
$ownerPasswordConfirmation = $null
$ownerInputPath = Join-Path $env:TEMP "vortex-owner-bootstrap-$([guid]::NewGuid().ToString('N')).json"
try {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
    try { $ownerPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureConfirmation)
    try { $ownerPasswordConfirmation = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    if ($ownerPassword -cne $ownerPasswordConfirmation -or $ownerPassword.Length -lt 16 -or $ownerPassword.Length -gt 128 -or $ownerPassword -match '[\r\n]') {
        throw "The owner passwords must match and contain 16 to 128 characters on one line."
    }

    New-Item -ItemType File -Path $ownerInputPath | Out-Null
    $ownerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $icaclsPath = Join-Path $env:SystemRoot "System32/icacls.exe"
    & $icaclsPath $ownerInputPath /inheritance:r /grant:r "*${ownerSid}:(F)" "*S-1-5-18:(F)" "*S-1-5-32-544:(F)" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Could not restrict access to the temporary owner credential file." }

    $ownerInput = [ordered]@{
        apiUrl = "http://api-gw:8000"
        supabaseTarget = "docker"
        secretKey = (Get-Content -LiteralPath $InstalledAppEnv | Where-Object { $_.StartsWith("SUPABASE_SECRET_KEY=", [StringComparison]::Ordinal) } | Select-Object -First 1).Substring("SUPABASE_SECRET_KEY=".Length)
        databasePassword = (Get-Content -LiteralPath $StackEnv | Where-Object { $_.StartsWith("POSTGRES_PASSWORD=", [StringComparison]::Ordinal) } | Select-Object -First 1).Substring("POSTGRES_PASSWORD=".Length)
        databaseUrl = "postgresql://postgres@supabase-db:5432/postgres?sslmode=disable"
        email = $ownerEmail
        fullName = $ownerName
        password = $ownerPassword
    }
    [System.IO.File]::WriteAllText($ownerInputPath, ($ownerInput | ConvertTo-Json -Compress), [System.Text.UTF8Encoding]::new($false))

    $ownerInputSource = $ownerInputPath.Replace('\', '/')
    & docker run --rm --network supabase_default `
        --mount "type=bind,source=$ownerInputSource,target=/run/secrets/owner-bootstrap.json,readonly" `
        --mount "type=bind,source=$scriptSource,target=/app/scripts,readonly" `
        --env "SUPABASE_BOOTSTRAP_INPUT_FILE=/run/secrets/owner-bootstrap.json" `
        --entrypoint node $backendImage /app/scripts/bootstrap-local-owner.mjs
    if ($LASTEXITCODE -ne 0) { throw "Owner account setup failed. Keep the installation data intact and inspect the Auth user before retrying." }
}
finally {
    $ownerPassword = $null
    $ownerPasswordConfirmation = $null
    Remove-Item -LiteralPath $ownerInputPath -Force -ErrorAction SilentlyContinue
    $securePassword.Dispose()
    $secureConfirmation.Dispose()
}

Write-Host "New customer installation is ready at http://localhost:3000." -ForegroundColor Green
Write-Host "Persistent PostgreSQL data: $dataPath/supabase-postgres"
Write-Host "Persistent Supabase Storage: $dataPath/supabase-storage"
Write-Host "Initial platform-admin credentials: $PlatformAdminCredentials (keep private; change after first sign-in)."
Write-Host "These data directories are outside the image archive; back them up with scripts/backup-local-production.ps1."
