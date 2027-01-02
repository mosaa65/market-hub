param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')]
    [string]$ReleaseTag,
    [string]$InstallDirectory = (Join-Path $env:ProgramData "VortexERP"),
    [switch]$ApplyMigrations
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Confirm-CustomerMigration([string]$Message) {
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

$ReleaseDirectory = Split-Path -Parent $PSScriptRoot
$ManifestPath = Join-Path $ReleaseDirectory "release.json"
$HashPath = Join-Path $ReleaseDirectory "images/SHA256.txt"
$ProgressScript = Join-Path $ReleaseDirectory "scripts/customer-operation-progress.ps1"
$DeployDirectory = Join-Path $InstallDirectory "deploy"
$LogDirectory = Join-Path $InstallDirectory "logs"
$InstalledCompose = Join-Path $DeployDirectory "compose.customer.yaml"
$InstalledEnv = Join-Path $DeployDirectory ".env.local-production"
$StackDirectory = Join-Path $DeployDirectory "supabase-stack"
$MigrationRunner = Join-Path $InstallDirectory "scripts/push-local-admin-migrations.ps1"
$BackupRunner = Join-Path $InstallDirectory "scripts/backup-local-production.ps1"
$MigrationDirectory = Join-Path $InstallDirectory "supabase/migrations"
$SystemSeedDirectory = Join-Path $InstallDirectory "supabase/seeds/01_system"

foreach ($path in @($ManifestPath, $HashPath, $InstalledEnv, (Join-Path $StackDirectory ".env"), (Join-Path $StackDirectory "docker-compose.yml"))) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Customer installation or release package is incomplete: $path"
    }
}
if (-not (Test-Path -LiteralPath $ProgressScript -PathType Leaf)) { throw "Release progress monitor is missing: $ProgressScript" }
$dockerCommand = Get-Command docker -ErrorAction SilentlyContinue
if (-not $dockerCommand) { throw "Docker Desktop CLI was not found. Start or install Docker Desktop first." }
$powershellCommand = Get-Command powershell.exe -ErrorAction SilentlyContinue
if (-not $powershellCommand) { throw "Windows PowerShell was not found. This customer updater requires powershell.exe." }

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
$OperationLog = Join-Path $LogDirectory ("update-{0}-{1}.log" -f $ReleaseTag, (Get-Date -Format "yyyyMMdd-HHmmss"))

& docker compose version *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker Compose is not available. Start Docker Desktop and try again." }
& docker info *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker Engine is not ready. Start Docker Desktop and try again." }
Assert-ReleaseImageTagsAvailable $manifest
$ProgressScript = [System.IO.Path]::GetFullPath($ProgressScript)
. $ProgressScript
Initialize-VortexCustomerOperationLog -Path $OperationLog
Write-VortexCustomerProgress -Stage "PREFLIGHT" -Message "Docker host and release contents verified." -LogPath $OperationLog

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
Write-VortexCustomerProgress -Stage "DATABASE" -Message "Checking and installing migration files without overwriting existing history." -LogPath $OperationLog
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
New-Item -ItemType Directory -Force -Path $SystemSeedDirectory | Out-Null
Copy-Item -LiteralPath (Join-Path $ReleaseDirectory "scripts/push-local-admin-migrations.ps1") -Destination $MigrationRunner -Force
Copy-Item -LiteralPath (Join-Path $ReleaseDirectory "scripts/backup-local-production.ps1") -Destination $BackupRunner -Force
foreach ($sourceSeed in Get-ChildItem -LiteralPath (Join-Path $ReleaseDirectory "supabase/seeds/01_system") -Filter "*.sql" -File) {
    Copy-Item -LiteralPath $sourceSeed.FullName -Destination (Join-Path $SystemSeedDirectory $sourceSeed.Name) -Force
}

$previousRelease = $env:VORTEX_RELEASE
$env:VORTEX_RELEASE = $ReleaseTag

foreach ($imageArchivePath in $imageArchivePaths) {
    $imageName = Split-Path -Leaf $imageArchivePath
    Invoke-VortexCustomerProcess -FilePath $dockerCommand.Source -Arguments @("load", "--input", $imageArchivePath) `
        -Description "Loading customer image archive $imageName" -LogPath $OperationLog | Out-Null
}
Assert-ReleaseImagesLoaded $manifest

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
    $migrationPreviewResult = Invoke-VortexCustomerProcess -FilePath $powershellCommand.Source `
        -Arguments @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $MigrationRunner, "-DryRun") `
        -Description "Previewing pending customer database migrations" -LogPath $OperationLog
    $migrationPreview = @($migrationPreviewResult.Output)
    $migrationExitCode = $migrationPreviewResult.ExitCode
}
finally {
    $ErrorActionPreference = $previousErrorPreference
}
if ($migrationExitCode -ne 0) {
    throw "Migration preview failed. No application containers were changed. Log: $OperationLog"
}
$hasPendingMigrations = -not (($migrationPreview -join "`n") -match "up to date")
if ($hasPendingMigrations -and -not $ApplyMigrations) {
    throw "This release has pending database migrations. Review the SQL, then rerun with -ApplyMigrations to create a backup, apply them, and update the app. Log: $OperationLog"
}

if ($hasPendingMigrations) {
    if (-not (Test-Path -LiteralPath $BackupRunner -PathType Leaf)) {
        throw "The backup script is missing. Migrations were not applied."
    }
    Invoke-VortexCustomerProcess -FilePath $powershellCommand.Source `
        -Arguments @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $BackupRunner) `
        -Description "Creating the required pre-migration database and Storage backup" -LogPath $OperationLog | Out-Null

    if (-not (Confirm-CustomerMigration "Apply the reviewed pending migrations after the backup?")) {
        throw "Cancelled. The images were loaded, but database and running application were not changed."
    }
    Invoke-VortexCustomerProcess -FilePath $powershellCommand.Source `
        -Arguments @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $MigrationRunner, "-Yes") `
        -Description "Applying the reviewed customer database migrations" -LogPath $OperationLog | Out-Null
} else {
    Write-VortexCustomerProgress -Stage "DATABASE" -Message "No database migrations are pending." -LogPath $OperationLog
}

Write-VortexCustomerProgress -Stage "APPLICATION" -Message "Starting the selected app and backend images." -LogPath $OperationLog
Invoke-VortexCustomerProcess -FilePath $dockerCommand.Source `
    -Arguments ($composeArgs + @("up", "-d", "--no-build", "--pull", "never", "--wait", "app", "backend")) `
    -Description "Starting Vortex ERP and waiting for application health checks" -LogPath $OperationLog | Out-Null

$worker = @(& docker inspect --format "{{.State.Running}}" vortex-erp-backup-worker 2>$null)
if ($LASTEXITCODE -eq 0 -and $worker -contains "true") {
    $workerArgs = @("compose", "--project-name", "vortex-erp", "--env-file", $InstalledEnv, "-f", $InstalledCompose,
        "--profile", "backup", "up", "-d", "--no-build", "--pull", "never", "--wait", "backup-worker")
    Invoke-VortexCustomerProcess -FilePath $dockerCommand.Source -Arguments $workerArgs `
        -Description "Updating the backup worker and waiting for its health check" -LogPath $OperationLog | Out-Null
}

Set-EnvFileValue $InstalledEnv "VORTEX_RELEASE" $ReleaseTag
if ($null -eq $previousRelease) { Remove-Item Env:VORTEX_RELEASE -ErrorAction SilentlyContinue }
else { $env:VORTEX_RELEASE = $previousRelease }
Remove-Item Env:VORTEX_APP_ENV_FILE -ErrorAction SilentlyContinue
Write-Host "Vortex ERP release $ReleaseTag is running from prebuilt images." -ForegroundColor Green
Write-Host "Customer Docker performed no source checkout, npm install, or image build."
Write-Host "Update progress and command output: $OperationLog"
