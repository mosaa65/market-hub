param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')]
    [string]$ReleaseTag,
    [string]$InstallDirectory = (Join-Path $env:ProgramData "VortexERP"),
    [string]$DataDirectory = (Join-Path $env:ProgramData "VortexERP/data"),
    [ValidatePattern('^[a-z0-9][a-z0-9-]{0,23}$')]
    [string]$DockerProjectSuffix,
    [ValidateRange(1, 65535)]
    [int]$AppPort = 3000,
    [ValidateRange(1, 65535)]
    [int]$ApiPort = 8000,
    [ValidateRange(1, 65535)]
    [int]$DatabasePort = 5433
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Confirm-CustomerAction([string]$Message) {
    if ([Console]::IsInputRedirected -or [Console]::IsOutputRedirected) {
        throw "Interactive installation confirmation requires a terminal."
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

function Set-EnvFileValue([string]$Path, [string]$Name, [string]$Value) {
    $lines = @(Get-Content -LiteralPath $Path)
    $prefix = "$Name="
    $matches = @($lines | Where-Object { $_.StartsWith($prefix, [StringComparison]::Ordinal) })
    if ($matches.Count -gt 1) { throw "Expected at most one $Name setting in $Path." }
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

function Set-IsolatedContainerNames([string]$Path, [string]$Prefix) {
    $lines = [System.Collections.Generic.List[string]]::new()
    foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
        if ($line -match '^(?<indent>\s*container_name:\s*)(?<name>[^#\s]+)(?<tail>\s*(?:#.*)?)$') {
            $indent = $Matches.indent
            $containerName = $Matches.name.Trim('"', "'")
            $tail = $Matches.tail
            if ($containerName -eq "realtime-dev.supabase-realtime") {
                $shortName = "realtime"
            } elseif ($containerName.StartsWith("vortex-erp-premium-", [StringComparison]::Ordinal)) {
                $shortName = $containerName.Substring("vortex-erp-premium-".Length)
            } elseif ($containerName.StartsWith("vortex-erp-", [StringComparison]::Ordinal)) {
                $shortName = $containerName.Substring("vortex-erp-".Length)
            } elseif ($containerName.StartsWith("supabase-", [StringComparison]::Ordinal)) {
                $shortName = $containerName.Substring("supabase-".Length)
            } else {
                throw "Cannot safely isolate unexpected Compose container name '$containerName' in $Path."
            }
            $line = "$indent$Prefix$shortName$tail"
        }
        $lines.Add($line)
    }
    [System.IO.File]::WriteAllLines($Path, $lines, [System.Text.UTF8Encoding]::new($false))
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
$ProgressScript = Join-Path $ReleaseDirectory "scripts/customer-operation-progress.ps1"
$DeployDirectory = Join-Path $InstallDirectory "deploy"
$LogDirectory = Join-Path $InstallDirectory "logs"
$StackDirectory = Join-Path $DeployDirectory "supabase-stack"
$InstalledCompose = Join-Path $DeployDirectory "compose.customer.yaml"
$InstalledAppEnv = Join-Path $DeployDirectory ".env.local-production"
$StackCompose = Join-Path $StackDirectory "docker-compose.yml"
$StackOverride = Join-Path $StackDirectory "docker-compose.local-production.override.yaml"
$StackEnv = Join-Path $StackDirectory ".env"
$MigrationRunner = Join-Path $InstallDirectory "scripts/push-local-admin-migrations.ps1"
$SeedRunner = Join-Path $InstallDirectory "scripts/apply-customer-system-seeds.ps1"
$hasDockerProjectSuffix = -not [string]::IsNullOrWhiteSpace($DockerProjectSuffix)
$StackProjectName = if ($hasDockerProjectSuffix) { "supabase-$DockerProjectSuffix" } else { "supabase" }
$AppProjectName = if ($hasDockerProjectSuffix) { "vortex-erp-$DockerProjectSuffix" } else { "vortex-erp" }
$SupabaseNetworkName = "${StackProjectName}_default"
$DenoCacheVolume = "${StackProjectName}_deno-cache"
$IsolatedContainerPrefix = if ($hasDockerProjectSuffix) { "vortex-erp-$DockerProjectSuffix-" } else { $null }
$uniqueHostPorts = @($AppPort, $ApiPort, $DatabasePort) | Select-Object -Unique
if ($uniqueHostPorts.Count -ne 3) { throw "AppPort, ApiPort, and DatabasePort must be different host ports." }
if ($hasDockerProjectSuffix -and ($AppPort -eq 3000 -or $ApiPort -eq 8000 -or $DatabasePort -eq 5433)) {
    throw "An isolated Docker installation must use non-default AppPort, ApiPort, and DatabasePort values."
}

foreach ($path in @($ManifestPath, $HashPath)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Release package is incomplete: $path" }
}
if (-not (Test-Path -LiteralPath $ProgressScript -PathType Leaf)) { throw "Release progress monitor is missing: $ProgressScript" }
$dockerCommand = Get-Command docker -ErrorAction SilentlyContinue
if (-not $dockerCommand) { throw "Docker Desktop CLI was not found. Start or install Docker Desktop first." }
$powershellCommand = Get-Command powershell.exe -ErrorAction SilentlyContinue
if (-not $powershellCommand) { throw "Windows PowerShell was not found. This customer installer requires powershell.exe." }
$ProgressScript = [System.IO.Path]::GetFullPath($ProgressScript)
. $ProgressScript
$OperationLog = Join-Path $LogDirectory ("install-{0}-{1}.log" -f $ReleaseTag, (Get-Date -Format "yyyyMMdd-HHmmss"))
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
    (Join-Path $InstallDirectory "scripts/initialize-customer-docker-env.mjs")
)) {
    if (Test-Path -LiteralPath $path) { throw "Refusing to replace existing installation material: $path" }
}
Initialize-VortexCustomerOperationLog -Path $OperationLog
Write-VortexCustomerProgress -Stage "PREFLIGHT" -Message "Package and empty install paths verified." -LogPath $OperationLog -PercentComplete 3
New-Item -ItemType Directory -Force -Path $DeployDirectory, $StackDirectory, (Join-Path $InstallDirectory "scripts"), (Join-Path $InstallDirectory "supabase/migrations"), (Join-Path $InstallDirectory "supabase/seeds/01_system") | Out-Null
foreach ($item in Get-ChildItem -LiteralPath $templateDirectory -Force) {
    Copy-Item -LiteralPath $item.FullName -Destination $StackDirectory -Recurse -Force
}
$stackOverrideContent = [System.IO.File]::ReadAllText(
    $StackOverride,
    [System.Text.UTF8Encoding]::new($false, $true)
)
foreach ($requiredMount in @(
    '${VORTEX_DATA_DIR:?VORTEX_DATA_DIR is required}/supabase-postgres',
    '${VORTEX_DATA_DIR:?VORTEX_DATA_DIR is required}/supabase-storage'
)) {
    if (-not $stackOverrideContent.Contains($requiredMount)) {
        throw "The bundled customer Supabase override is missing its required persistent data path: $requiredMount"
    }
}
Copy-Item -LiteralPath (Join-Path $ReleaseDirectory "deploy/compose.customer.yaml") -Destination $InstalledCompose
if ($hasDockerProjectSuffix) {
    Set-IsolatedContainerNames -Path $StackCompose -Prefix $IsolatedContainerPrefix
    Set-IsolatedContainerNames -Path $StackOverride -Prefix $IsolatedContainerPrefix
    $stackOverrideContent = [System.IO.File]::ReadAllText($StackOverride)
    $stackOverrideContent = $stackOverrideContent.Replace(
        "127.0.0.1:8000:8000/tcp",
        ("127.0.0.1:{0}:8000/tcp" -f $ApiPort)
    ).Replace(
        "127.0.0.1:5433:5432",
        ("127.0.0.1:{0}:5432" -f $DatabasePort)
    )
    [System.IO.File]::WriteAllText($StackOverride, $stackOverrideContent, [System.Text.UTF8Encoding]::new($false))
    Set-IsolatedContainerNames -Path $InstalledCompose -Prefix $IsolatedContainerPrefix
    $installedComposeContent = [System.IO.File]::ReadAllText($InstalledCompose).Replace(
        "name: supabase_default",
        "name: $SupabaseNetworkName"
    )
    [System.IO.File]::WriteAllText($InstalledCompose, $installedComposeContent, [System.Text.UTF8Encoding]::new($false))
}
foreach ($scriptName in @(
    "push-local-admin-migrations.ps1",
    "apply-customer-system-seeds.ps1",
    "backup-local-production.ps1",
    "protect-local-production-env.ps1",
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
Write-VortexCustomerProgress -Stage "FILES" -Message "Installer files and database payload copied." -LogPath $OperationLog -PercentComplete 7
New-Item -ItemType Directory -Force -Path (Join-Path $DataDirectory "supabase-postgres"), (Join-Path $DataDirectory "supabase-storage"), (Join-Path $DataDirectory "backups") | Out-Null
$dataOwnerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$icaclsPath = Join-Path $env:SystemRoot "System32/icacls.exe"
& $icaclsPath $DataDirectory /inheritance:r /grant:r "*${dataOwnerSid}:(OI)(CI)(F)" "*S-1-5-18:(OI)(CI)(F)" "*S-1-5-32-544:(OI)(CI)(F)" /T /C | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not restrict access to the new database, Storage, and backup data directory." }

$imageArchiveCount = $imageArchivePaths.Count
for ($imageIndex = 0; $imageIndex -lt $imageArchiveCount; $imageIndex++) {
    $imageArchivePath = $imageArchivePaths[$imageIndex]
    $imageName = Split-Path -Leaf $imageArchivePath
    $imageStartPercent = 8 + [int][Math]::Floor(39 * $imageIndex / $imageArchiveCount)
    $imageDonePercent = 8 + [int][Math]::Floor(39 * ($imageIndex + 1) / $imageArchiveCount)
    Invoke-VortexCustomerProcess -FilePath $dockerCommand.Source -Arguments @("load", "--input", $imageArchivePath) `
        -Description "Loading customer image archive $($imageIndex + 1)/$imageArchiveCount ($imageName)" `
        -LogPath $OperationLog -ProgressPercent $imageStartPercent | Out-Null
    Write-VortexCustomerProgress -Stage "IMAGES" -Message "Loaded image archive $($imageIndex + 1) of $imageArchiveCount." `
        -LogPath $OperationLog -PercentComplete $imageDonePercent
}
Assert-ReleaseImagesLoaded $manifest

$edgeRuntimeImages = @($manifest.images | Where-Object { $_ -match '^supabase/edge-runtime:' })
if ($edgeRuntimeImages.Count -ne 1) { throw "The first-install package must contain exactly one pinned Edge Runtime image." }
    $denoCacheSource = (Join-Path $StackDirectory "deno-cache").Replace('\', '/')
& docker volume create $DenoCacheVolume *> $null
if ($LASTEXITCODE -ne 0) { throw "Could not prepare the persistent Supabase Deno dependency cache volume." }
$denoCacheArgs = @(
    "run", "--rm", "--pull=never", "--network", "none",
    "--mount", "type=volume,source=$DenoCacheVolume,target=/root/.cache/deno",
    "--mount", "type=bind,source=$denoCacheSource,target=/seed,readonly",
    "--entrypoint", "sh", $edgeRuntimeImages[0], "-c", "mkdir -p /root/.cache/deno && cp -a /seed/. /root/.cache/deno/"
)
Invoke-VortexCustomerProcess -FilePath $dockerCommand.Source -Arguments $denoCacheArgs `
    -Description "Preparing the offline Supabase function dependency cache" -LogPath $OperationLog -ProgressPercent 50 | Out-Null
Write-VortexCustomerProgress -Stage "CACHE" -Message "Offline Supabase function cache is ready." -LogPath $OperationLog -PercentComplete 53

$backendImage = "vortex-erp-backend:$ReleaseTag"
$stackSource = $StackDirectory.Replace('\', '/')
$deploySource = $DeployDirectory.Replace('\', '/')
$scriptSource = (Join-Path $InstallDirectory "scripts").Replace('\', '/')
$dataPath = $DataDirectory.Replace('\', '/').TrimEnd('/')
$environmentArgs = @(
    "run", "--rm",
    "--mount", "type=bind,source=$stackSource,target=/stack",
    "--mount", "type=bind,source=$deploySource,target=/deploy",
    "--mount", "type=bind,source=$scriptSource,target=/app/scripts,readonly",
    "--env", "VORTEX_RELEASE=$ReleaseTag",
    "--env", "VORTEX_DATA_DIR=$dataPath",
    "--env", "VORTEX_STACK_DIRECTORY=/stack",
    "--env", "VORTEX_DEPLOY_DIRECTORY=/deploy",
    "--entrypoint", "node", $backendImage, "/app/scripts/initialize-customer-docker-env.mjs"
)
Invoke-VortexCustomerProcess -FilePath $dockerCommand.Source -Arguments $environmentArgs `
    -Description "Generating private customer environment files" -LogPath $OperationLog -ProgressPercent 56 | Out-Null
Set-EnvFileValue -Path $InstalledAppEnv -Name "APP_PORT" -Value ([string]$AppPort)
Set-EnvFileValue -Path $InstalledAppEnv -Name "VITE_SUPABASE_URL" -Value "http://localhost:$ApiPort"
Set-EnvFileValue -Path $StackEnv -Name "API_GW_HTTP_PORT" -Value ([string]$ApiPort)
Set-EnvFileValue -Path $StackEnv -Name "SUPABASE_PUBLIC_URL" -Value "http://localhost:$ApiPort"
Set-EnvFileValue -Path $StackEnv -Name "API_EXTERNAL_URL" -Value "http://localhost:$ApiPort/auth/v1"
Set-EnvFileValue -Path $StackEnv -Name "SITE_URL" -Value "http://localhost:$AppPort"
Set-EnvFileValue -Path $StackEnv -Name "ADDITIONAL_REDIRECT_URLS" -Value "http://localhost:$AppPort/**"
Write-VortexCustomerProgress -Stage "ENVIRONMENT" -Message "Private customer environment files generated." -LogPath $OperationLog -PercentComplete 60

& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $InstallDirectory "scripts/protect-local-production-env.ps1") `
    -AppEnvironmentFile $InstalledAppEnv -StackDirectory $StackDirectory
if ($LASTEXITCODE -ne 0) {
    Remove-Item -LiteralPath $InstalledAppEnv, $StackEnv -Force -ErrorAction SilentlyContinue
    throw "Could not restrict access to the generated secret files. Removed the new environment files; do not start the database stack."
}

$supabaseArgs = @(
    "compose", "--project-name", $StackProjectName, "--env-file", $StackEnv,
    "-f", $StackCompose, "-f", $StackOverride
)
& docker @supabaseArgs config --quiet
if ($LASTEXITCODE -ne 0) { throw "The generated Supabase Compose configuration is invalid. No containers were started." }
Write-VortexCustomerProgress -Stage "SUPABASE" -Message "Starting pinned services with persistent data under $dataPath." -LogPath $OperationLog -PercentComplete 63
Invoke-VortexCustomerProcess -FilePath $dockerCommand.Source -Arguments ($supabaseArgs + @("up", "-d", "--pull", "never", "--wait")) `
    -Description "Starting Supabase and waiting for database and API health checks" -LogPath $OperationLog -ProgressPercent 67 | Out-Null
Write-VortexCustomerProgress -Stage "SUPABASE" -Message "Supabase services passed their health checks." -LogPath $OperationLog -PercentComplete 73
$env:VORTEX_SUPABASE_PROJECT_NAME = $StackProjectName
$env:VORTEX_INSTALL_API_PORT = [string]$ApiPort
$env:VORTEX_INSTALL_DATABASE_PORT = [string]$DatabasePort

$previousErrorPreference = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    $migrationPreviewResult = Invoke-VortexCustomerProcess -FilePath $powershellCommand.Source `
        -Arguments @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $MigrationRunner, "-DryRun") `
        -Description "Previewing first-install schema migrations" -LogPath $OperationLog -ProgressPercent 75
    $migrationPreview = @($migrationPreviewResult.Output)
    $migrationExitCode = $migrationPreviewResult.ExitCode
}
finally { $ErrorActionPreference = $previousErrorPreference }
if ($migrationExitCode -ne 0) { throw "Migration preview failed; no app containers were started. Log: $OperationLog" }
if (($migrationPreview -join "`n") -match "up to date") { throw "A new empty customer database unexpectedly has an existing application migration ledger." }
$pendingMigrationCount = @($manifest.migration_files).Count
Write-VortexCustomerProgress -Stage "MIGRATIONS" -Message "Preview passed; $pendingMigrationCount migration file(s) are pending." -LogPath $OperationLog -PercentComplete 77
if (-not (Confirm-CustomerAction "Initialize the new empty customer database?")) { throw "Cancelled. Supabase is running with an empty application schema; no application images were started." }
Invoke-VortexCustomerProcess -FilePath $powershellCommand.Source `
    -Arguments @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $MigrationRunner, "-Yes") `
    -Description "Applying the reviewed customer database migrations" -LogPath $OperationLog -ProgressPercent 82 | Out-Null
Write-VortexCustomerProgress -Stage "MIGRATIONS" -Message "Application schema migrations completed." -LogPath $OperationLog -PercentComplete 88

if (-not (Confirm-CustomerAction "Install the system references and platform-admin accounts for this first setup? (No sample company or products)")) {
    throw "Cancelled after schema initialization. No system seed data was added and the app was not started."
}
Write-VortexCustomerProgress -Stage "SEEDS" -Message "Applying system references and platform-admin accounts." -LogPath $OperationLog
Invoke-VortexCustomerProcess -FilePath $powershellCommand.Source `
    -Arguments @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $SeedRunner, "-Yes") `
    -Description "Applying system references and creating platform-admin accounts" -LogPath $OperationLog -ProgressPercent 92 | Out-Null

$appArgs = @(
    "compose", "--project-name", $AppProjectName, "--env-file", $InstalledAppEnv,
    "-f", $InstalledCompose
)
& docker @appArgs config --quiet
if ($LASTEXITCODE -ne 0) { throw "Customer application Compose configuration is invalid." }
Write-VortexCustomerProgress -Stage "APPLICATION" -Message "Starting Vortex ERP application services." -LogPath $OperationLog
Invoke-VortexCustomerProcess -FilePath $dockerCommand.Source -Arguments ($appArgs + @("up", "-d", "--no-build", "--pull", "never", "--wait", "app", "backend")) `
    -Description "Starting Vortex ERP and waiting for application health checks" -LogPath $OperationLog -ProgressPercent 97 | Out-Null

Write-VortexCustomerProgress -Stage "COMPLETE" -Message "Vortex ERP and its application database are ready." -LogPath $OperationLog -PercentComplete 100
Write-Host "New customer installation is ready at http://localhost:$AppPort." -ForegroundColor Green
Write-Host "Persistent PostgreSQL data: $dataPath/supabase-postgres"
Write-Host "Persistent Supabase Storage: $dataPath/supabase-storage"
Write-Host "Initial platform-admin password: Super#2004 (keep private)."
Write-Host "Create the store owner by signing in as a platform administrator and using the in-app user-management screen."
Write-Host "These data directories are outside the image archive; back them up with scripts/backup-local-production.ps1."
Write-Host "Installation progress and command output: $OperationLog"
