param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')]
    [string]$ReleaseTag,
    [string]$InstallDirectory = (Join-Path $env:ProgramData "VortexERP"),
    [switch]$ApplyMigrations
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ReleaseDirectory = Split-Path -Parent $PSScriptRoot
$ManifestPath = Join-Path $ReleaseDirectory "release.json"
$HashPath = Join-Path $ReleaseDirectory "images/SHA256.txt"
$DeployDirectory = Join-Path $InstallDirectory "deploy"
$InstalledCompose = Join-Path $DeployDirectory "compose.customer.yaml"
$InstalledEnv = Join-Path $DeployDirectory ".env.local-production"
$StackDirectory = Join-Path $DeployDirectory "supabase-stack"
$MigrationRunner = Join-Path $InstallDirectory "scripts/push-local-admin-migrations.ps1"
$BackupRunner = Join-Path $InstallDirectory "scripts/backup-local-production.ps1"
$MigrationDirectory = Join-Path $InstallDirectory "supabase/migrations"

foreach ($path in @($ManifestPath, $HashPath, $InstalledEnv, (Join-Path $StackDirectory ".env"), (Join-Path $StackDirectory "docker-compose.yml"))) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Customer installation or release package is incomplete: $path"
    }
}

$manifest = Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json
if ($manifest.release_tag -ne $ReleaseTag -or
    $manifest.images -notcontains "vortex-erp-frontend:$ReleaseTag" -or
    $manifest.images -notcontains "vortex-erp-backend:$ReleaseTag" -or
    $manifest.images -notcontains "vortex-erp-backup-worker:$ReleaseTag") {
    throw "The requested release tag does not match the package manifest. No image was loaded."
}
$ImageArchiveVerifier = Join-Path $ReleaseDirectory "scripts/verify-release-images.ps1"
if (-not (Test-Path -LiteralPath $ImageArchiveVerifier -PathType Leaf)) { throw "Release image verifier is missing: $ImageArchiveVerifier" }
. $ImageArchiveVerifier
$imageArchivePaths = @(Get-VerifiedReleaseImageArchives -ReleaseDirectory $ReleaseDirectory -Manifest $manifest)
Assert-ReleaseDatabasePayload -ReleaseDirectory $ReleaseDirectory -Manifest $manifest

$docker = Get-Command docker -ErrorAction SilentlyContinue
if (-not $docker) { throw "Docker Desktop CLI was not found. Install or start Docker Desktop first." }
& docker compose version *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker Compose is not available. Start Docker Desktop and try again." }
& docker info *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker Engine is not ready. Start Docker Desktop and try again." }
Assert-ReleaseImageTagsAvailable $manifest

function Set-EnvFileValue([string]$Path, [string]$Name, [string]$Value) {
    $lines = @(Get-Content -LiteralPath $Path)
    $prefix = "$Name="
    $matches = @($lines | Where-Object { $_.StartsWith($prefix, [StringComparison]::Ordinal) })
    if ($matches.Count -gt 1) { throw "Expected at most one $Name setting in the private app environment." }
    if ($matches.Count -eq 1) {
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i].StartsWith($prefix, [StringComparison]::Ordinal)) {
                $lines[$i] = "$prefix$Value"
                break
            }
        }
    } else {
        $lines += "$prefix$Value"
    }
    [System.IO.File]::WriteAllLines($Path, $lines, [System.Text.UTF8Encoding]::new($false))
}

Copy-Item -LiteralPath (Join-Path $ReleaseDirectory "deploy/compose.customer.yaml") -Destination $InstalledCompose -Force
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $MigrationDirectory) | Out-Null
New-Item -ItemType Directory -Force -Path $MigrationDirectory | Out-Null
foreach ($sourceMigration in Get-ChildItem -LiteralPath (Join-Path $ReleaseDirectory "supabase/migrations") -Filter "*.sql" -File) {
    $installedMigration = Join-Path $MigrationDirectory $sourceMigration.Name
    if (Test-Path -LiteralPath $installedMigration -PathType Leaf) {
        $sourceHash = (Get-FileHash -LiteralPath $sourceMigration.FullName -Algorithm SHA256).Hash
        $installedHash = (Get-FileHash -LiteralPath $installedMigration -Algorithm SHA256).Hash
        if ($sourceHash -ne $installedHash) {
            throw "Migration file changed after an earlier release: $($sourceMigration.Name). Preserve migration history and review manually."
        }
    } else {
        Copy-Item -LiteralPath $sourceMigration.FullName -Destination $installedMigration
    }
}
New-Item -ItemType Directory -Force -Path (Join-Path $InstallDirectory "scripts") | Out-Null
Copy-Item -LiteralPath (Join-Path $ReleaseDirectory "scripts/push-local-admin-migrations.ps1") -Destination $MigrationRunner -Force
Copy-Item -LiteralPath (Join-Path $ReleaseDirectory "scripts/backup-local-production.ps1") -Destination $BackupRunner -Force

$previousRelease = $env:VORTEX_RELEASE
$env:VORTEX_RELEASE = $ReleaseTag

foreach ($imageArchivePath in $imageArchivePaths) {
    & docker load --input $imageArchivePath
    if ($LASTEXITCODE -ne 0) { throw "Could not load image archive: $(Split-Path -Leaf $imageArchivePath)" }
}
Assert-ReleaseImagesLoaded $manifest
Write-Host "Loaded application images for release $ReleaseTag." -ForegroundColor Green

$network = @(& docker network ls --filter name=^supabase_default$ --format "{{.Name}}")
if ($LASTEXITCODE -ne 0 -or $network -notcontains "supabase_default") {
    throw "The customer's existing Supabase network supabase_default is missing. No application containers were changed."
}

$composeArgs = @(
    "compose", "--project-name", "vortex-erp",
    "--env-file", $InstalledEnv,
    "-f", $InstalledCompose
)
$env:VORTEX_APP_ENV_FILE = $InstalledEnv.Replace('\', '/')
& docker @composeArgs config --quiet
if ($LASTEXITCODE -ne 0) { throw "Customer runtime Compose configuration is invalid. No application containers were changed." }

$previousErrorPreference = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    $migrationPreview = @(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $MigrationRunner -DryRun 2>&1)
    $migrationExitCode = $LASTEXITCODE
}
finally {
    $ErrorActionPreference = $previousErrorPreference
}
if ($migrationExitCode -ne 0) {
    throw "Migration preview failed. No application containers were changed:`n$($migrationPreview -join "`n")"
}
$hasPendingMigrations = -not (($migrationPreview -join "`n") -match "up to date")
if ($hasPendingMigrations -and -not $ApplyMigrations) {
    Write-Host ($migrationPreview -join "`n")
    throw "This release has pending database migrations. Review the SQL, then rerun with -ApplyMigrations to create a backup, apply them, and update the app."
}

if ($hasPendingMigrations) {
    if (-not (Test-Path -LiteralPath $BackupRunner -PathType Leaf)) {
        throw "The backup script is missing. Migrations were not applied."
    }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $BackupRunner
    if ($LASTEXITCODE -ne 0) { throw "The pre-migration backup failed. Migrations and app images were not activated." }

    Write-Host ($migrationPreview -join "`n")
    $confirmation = (Read-Host "Type yes to apply the reviewed pending migrations after the backup").Trim()
    if ($confirmation -notin @("yes", "y", "YES", "Y")) {
        throw "Cancelled. The images were loaded, but database and running application were not changed."
    }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $MigrationRunner -Yes
    if ($LASTEXITCODE -ne 0) { throw "Migration application failed. Do not start the new app until the database state is reviewed." }
}

& docker @composeArgs up -d --no-build --pull never --wait app backend
if ($LASTEXITCODE -ne 0) {
    if ($null -eq $previousRelease) { Remove-Item Env:VORTEX_RELEASE -ErrorAction SilentlyContinue }
    else { $env:VORTEX_RELEASE = $previousRelease }
    throw "The new application containers did not become healthy. Previous release images remain available for rollback."
}

$worker = @(& docker inspect --format "{{.State.Running}}" vortex-erp-backup-worker 2>$null)
if ($LASTEXITCODE -eq 0 -and $worker -contains "true") {
    & docker compose --project-name vortex-erp --env-file $InstalledEnv -f $InstalledCompose --profile backup up -d --no-build --pull never --wait backup-worker
    if ($LASTEXITCODE -ne 0) { throw "The app updated, but the backup worker did not become healthy." }
}

Set-EnvFileValue $InstalledEnv "VORTEX_RELEASE" $ReleaseTag
if ($null -eq $previousRelease) { Remove-Item Env:VORTEX_RELEASE -ErrorAction SilentlyContinue }
else { $env:VORTEX_RELEASE = $previousRelease }
Remove-Item Env:VORTEX_APP_ENV_FILE -ErrorAction SilentlyContinue
Write-Host "Vortex ERP release $ReleaseTag is running from prebuilt images." -ForegroundColor Green
Write-Host "Customer Docker performed no source checkout, npm install, or image build."
