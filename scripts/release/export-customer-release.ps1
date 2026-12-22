param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')]
    [string]$ReleaseTag,
    [string]$OutputDirectory = (Join-Path $env:LOCALAPPDATA "VortexERP\release-packages"),
    [switch]$IncludeSupabaseImages,
    [switch]$ResumePartial
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if ($ReleaseTag -notmatch '^(?<date>\d{4}\.\d{2}\.\d{2})\.(?<sequence>[1-9]\d{0,2})$') {
    throw "ReleaseTag must use YYYY.MM.DD.N format, for example 2026.12.15.1."
}
$parsedReleaseDate = [datetime]::MinValue
if (-not [datetime]::TryParseExact(
    $Matches.date,
    'yyyy.MM.dd',
    [Globalization.CultureInfo]::InvariantCulture,
    [Globalization.DateTimeStyles]::None,
    [ref]$parsedReleaseDate
)) {
    throw "ReleaseTag contains an invalid calendar date: $ReleaseTag"
}

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$DeployDirectory = Join-Path $RepoRoot "deploy"
$AppEnv = Join-Path $DeployDirectory ".env.local-production"
$StackDirectory = Join-Path $DeployDirectory "supabase-stack"
$StackEnv = Join-Path $StackDirectory ".env"
$ProductionCompose = Join-Path $DeployDirectory "compose.production.yaml"
$LocalOverride = Join-Path $DeployDirectory "compose.local-production.override.yaml"
$CustomerCompose = Join-Path $DeployDirectory "compose.customer.yaml"
$CustomerSupabaseOverride = Join-Path $DeployDirectory "supabase-customer.override.yaml"
$ProgressHelper = Join-Path $PSScriptRoot "customer-operation-progress.ps1"
$MigrationCheck = Join-Path $RepoRoot "scripts/checks/check-migrations-order.mjs"

$repoRootFullPath = [System.IO.Path]::GetFullPath($RepoRoot).TrimEnd('\', '/')
$outputFullPath = [System.IO.Path]::GetFullPath($OutputDirectory).TrimEnd('\', '/')
$repoChildPrefix = $repoRootFullPath + [System.IO.Path]::DirectorySeparatorChar
if ($outputFullPath.Equals($repoRootFullPath, [StringComparison]::OrdinalIgnoreCase) -or
    $outputFullPath.StartsWith($repoChildPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Release output must be outside the source checkout so Docker cannot copy old release archives into a new build context."
}
if ($outputFullPath -eq [System.IO.Path]::GetPathRoot($outputFullPath).TrimEnd('\', '/')) {
    throw "Release output must be a dedicated folder, not a drive root."
}

foreach ($path in @($AppEnv, $StackEnv, (Join-Path $StackDirectory "docker-compose.yml"), $ProductionCompose, $LocalOverride, $CustomerCompose, $CustomerSupabaseOverride, $ProgressHelper, $MigrationCheck)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Release build input is missing: $path" }
}

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) { throw "Node.js is required on the build machine to validate migration files before exporting a release." }
# Windows PowerShell 5.1 can turn native stderr into a terminating
# NativeCommandError when ErrorActionPreference is Stop. Migration warnings are
# expected on stderr, so capture them without losing Node's real exit code.
$previousErrorActionPreference = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    $migrationCheckRawOutput = @(& $nodeCommand.Source $MigrationCheck 2>&1)
    $migrationCheckExitCode = $LASTEXITCODE
}
finally {
    $ErrorActionPreference = $previousErrorActionPreference
}
$migrationCheckOutput = @($migrationCheckRawOutput | ForEach-Object {
    if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.ToString() }
    else { [string]$_ }
})
if ($migrationCheckExitCode -ne 0) {
    throw "Migration preflight failed; no release images or package were produced:`n$($migrationCheckOutput -join "`n")"
}
Write-Host ($migrationCheckOutput -join "`n") -ForegroundColor Green

$composeVersion = (& docker compose version --short).Trim().TrimStart('v')
if ($LASTEXITCODE -ne 0 -or $composeVersion -notmatch '^\d+\.\d+\.\d+') {
    throw "Docker Compose could not be queried. Start Docker Desktop and try again."
}
if ([version]$composeVersion -lt [version]'2.24.4') { throw "Docker Compose 2.24.4 or newer is required." }

function Invoke-DockerCaptured([string[]]$Arguments) {
    # Windows PowerShell 5.1 can promote stderr from native commands to a
    # terminating NativeCommandError when ErrorActionPreference is Stop.
    # Capture it under Continue so callers can inspect the real exit code.
    $previousErrorActionPreference = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $rawOutput = @(& docker @Arguments 2>&1)
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }

    $output = @($rawOutput | ForEach-Object {
        if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.ToString() }
        else { [string]$_ }
    })

    return [pscustomobject]@{
        ExitCode = $exitCode
        Output = $output
    }
}

function Test-DockerImageExists([string]$Image) {
    $inspection = Invoke-DockerCaptured @("image", "inspect", $Image)
    if ($inspection.ExitCode -eq 0) { return $true }

    $errorText = $inspection.Output -join "`n"
    if ($errorText -match '(?i)\bno such (?:image|object)\b') { return $false }

    throw "Could not inspect Docker image tag '$Image' (exit $($inspection.ExitCode)).`n$errorText"
}

function Get-TarEntryText([string]$ArchivePath, [string]$EntryPath) {
    $tarCommand = Get-Command tar.exe -ErrorAction SilentlyContinue
    if (-not $tarCommand) { return $null }

    $previousErrorActionPreference = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $rawOutput = @(& $tarCommand.Source -xOf $ArchivePath $EntryPath 2>&1)
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }
    if ($exitCode -ne 0) { return $null }

    return (@($rawOutput | ForEach-Object {
        if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.ToString() }
        else { [string]$_ }
    }) -join "`n")
}

function Test-DockerArchiveMatchesImage([string]$ArchivePath, [string]$Image, [string]$ImageId) {
    $ociIndexText = Get-TarEntryText $ArchivePath "index.json"
    $dockerManifestText = Get-TarEntryText $ArchivePath "manifest.json"
    if (-not $ociIndexText -or -not $dockerManifestText) { return $false }

    try {
        $ociIndex = ConvertFrom-Json -InputObject $ociIndexText -ErrorAction Stop
        $dockerManifest = @(ConvertFrom-Json -InputObject $dockerManifestText -ErrorAction Stop)
        $matchingIndex = @($ociIndex.manifests | Where-Object { $_.digest -eq $ImageId })
        $matchingTag = @($dockerManifest | Where-Object { $_.RepoTags -contains $Image })
        return ($matchingIndex.Count -eq 1 -and $matchingTag.Count -eq 1)
    }
    catch {
        return $false
    }
}

$sourceWorktree = @(& git -C $RepoRoot status --porcelain=v1 --untracked-files=all)
if ($LASTEXITCODE -ne 0) { throw "Could not inspect the Git working tree; release provenance is unknown." }
if ($sourceWorktree.Count -gt 0) {
    $changeSummary = ($sourceWorktree | Select-Object -First 20) -join '; '
    throw "Customer releases must be built from a clean, committed source tree. Review or commit these changes first: $changeSummary"
}
$sourceCommit = (& git -C $RepoRoot rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $sourceCommit -notmatch '^[A-Fa-f0-9]{40,64}$') {
    throw "Could not resolve the full source commit; release provenance is unknown."
}
$sourceBranchOutput = @(& git -C $RepoRoot branch --show-current)
$sourceBranchExitCode = $LASTEXITCODE
if ($sourceBranchExitCode -ne 0) { throw "Could not resolve the source branch." }
$sourceBranch = if ($sourceBranchOutput.Count -gt 0) { [string]$sourceBranchOutput[0] } else { "" }
$sourceBranch = $sourceBranch.Trim()
if (-not $sourceBranch) { $sourceBranch = "detached" }

& docker info *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker Engine is not ready. Start Docker Desktop before building a customer release." }
if ($IncludeSupabaseImages) {
    $denoCacheVolume = "supabase_deno-cache"
    $denoCacheVolumeInspection = Invoke-DockerCaptured @("volume", "inspect", $denoCacheVolume)
    if ($denoCacheVolumeInspection.ExitCode -ne 0) {
        throw "The local Supabase Deno cache volume '$denoCacheVolume' is missing. Start the pinned local Edge Runtime and resolve the customer function dependencies before exporting an offline installer."
    }
}

$applicationImages = @(
    "vortex-erp-frontend:$ReleaseTag",
    "vortex-erp-backend:$ReleaseTag",
    "vortex-erp-backup-worker:$ReleaseTag"
)
if ($ResumePartial) {
    $partialImageDirectory = Join-Path (Join-Path $OutputDirectory $ReleaseTag) "images"
    for ($index = 0; $index -lt $applicationImages.Count; $index++) {
        $image = $applicationImages[$index]
        if (-not (Test-DockerImageExists $image)) {
            throw "Cannot resume safely because the already-exported release image is missing locally: $image"
        }

        $inspection = Invoke-DockerCaptured @("image", "inspect", "--format", '{{.Id}}', $image)
        $imageId = ($inspection.Output -join "`n").Trim()
        $archivePath = Join-Path $partialImageDirectory ("image-{0:D2}.tar" -f ($index + 1))
        if ($inspection.ExitCode -ne 0 -or $imageId -notmatch '^sha256:[A-Fa-f0-9]{64}$' -or
            -not (Test-DockerArchiveMatchesImage $archivePath $image $imageId)) {
            throw "Cannot resume safely: the partial archive for $image does not match the local image. No image was overwritten."
        }
    }
}
else {
    foreach ($image in $applicationImages) {
        if (Test-DockerImageExists $image) {
            throw "Release image tag already exists locally and will not be overwritten: $image"
        }
    }
}

function Get-DockerImagePlatform([string]$Image) {
    $inspection = Invoke-DockerCaptured @("image", "inspect", "--format", '{{.Os}}/{{.Architecture}}', $Image)
    if ($inspection.ExitCode -eq 0) { return (($inspection.Output -join "`n").Trim()) }

    $errorText = $inspection.Output -join "`n"
    if ($errorText -match '(?i)\bno such (?:image|object)\b') { return $null }

    throw "Could not inspect Docker image platform for '$Image' (exit $($inspection.ExitCode)).`n$errorText"
}

function Assert-LinuxAmd64Image([string]$Image) {
    $platform = Get-DockerImagePlatform $Image
    if ($platform -ne "linux/amd64") {
        throw "Image $Image has platform '$platform'; customer releases require linux/amd64."
    }
}

$releaseDirectory = Join-Path $OutputDirectory $ReleaseTag
if (Test-Path -LiteralPath $releaseDirectory) {
    if (-not $ResumePartial) { throw "Release output already exists; use -ResumePartial only for an incomplete export created by this script: $releaseDirectory" }
    if (Test-Path -LiteralPath (Join-Path $releaseDirectory "release.json")) {
        throw "The release already has a manifest and cannot be resumed as a partial export: $releaseDirectory"
    }
    if (-not (Test-Path -LiteralPath (Join-Path $releaseDirectory "images") -PathType Container)) {
        throw "The existing release directory has no images folder and cannot be resumed safely: $releaseDirectory"
    }
}
elseif ($ResumePartial) {
    throw "-ResumePartial was specified but no partial release directory exists: $releaseDirectory"
}
$imageDirectory = Join-Path $releaseDirectory "images"
$deployOutput = Join-Path $releaseDirectory "deploy"
$scriptsOutput = Join-Path $releaseDirectory "scripts"
$migrationsOutput = Join-Path $releaseDirectory "supabase/migrations"
New-Item -ItemType Directory -Force -Path $imageDirectory, $deployOutput, $scriptsOutput, $migrationsOutput | Out-Null

$previousRelease = $env:VORTEX_RELEASE
try {
    $env:VORTEX_RELEASE = $ReleaseTag
    $buildArgs = @(
        "--profile", "backup", "--env-file", $AppEnv,
        "-f", $ProductionCompose,
        "-f", $LocalOverride
    )
    if ($ResumePartial) {
        Write-Host "Reusing the existing application images after matching each image ID to its partial archive..." -ForegroundColor DarkCyan
    }
    else {
        Write-Host "Building frontend, backend, and backup-worker images with the repository's locked npm dependencies..." -ForegroundColor Cyan
        & docker compose @buildArgs build --pull=false app backend backup-worker
        if ($LASTEXITCODE -ne 0) { throw "Application image build failed. No customer archive was produced." }
    }

    $images = @($applicationImages)
    $edgeRuntimeImage = $null
    foreach ($image in $applicationImages) { Assert-LinuxAmd64Image $image }
    if ($IncludeSupabaseImages) {
        $supabaseArgs = @(
            "--project-name", "supabase", "--env-file", $StackEnv,
            "-f", (Join-Path $StackDirectory "docker-compose.yml"),
            "-f", (Join-Path $StackDirectory "docker-compose.local-production.override.yaml")
        )
        Write-Host "Collecting the Supabase images pinned in the stack's compose file..." -ForegroundColor Cyan
        $supabaseImages = @(& docker compose @supabaseArgs config --images)
        if ($LASTEXITCODE -ne 0 -or $supabaseImages.Count -eq 0) { throw "Could not resolve the pinned Supabase image list." }
        $supabaseImages = @($supabaseImages | Where-Object { $_ } | Select-Object -Unique)
        $edgeRuntimeMatches = @($supabaseImages | Where-Object { $_ -match '^supabase/edge-runtime:' })
        if ($edgeRuntimeMatches.Count -ne 1) { throw "Could not identify the single pinned Supabase Edge Runtime image." }
        $edgeRuntimeImage = $edgeRuntimeMatches[0]
        foreach ($supabaseImage in $supabaseImages) {
            $imagePlatform = Get-DockerImagePlatform $supabaseImage
            if ($imagePlatform -ne "linux/amd64") {
                Write-Host "Ensuring pinned Supabase image is linux/amd64: $supabaseImage" -ForegroundColor DarkCyan
                & docker pull --platform linux/amd64 $supabaseImage
                if ($LASTEXITCODE -ne 0) { throw "Pinned Supabase image download failed. The application images remain built locally." }
            }
            Assert-LinuxAmd64Image $supabaseImage
        }
        $images += $supabaseImages
    }

    $imageRecords = @()
    foreach ($image in $images) {
        $platform = Get-DockerImagePlatform $image
        if ($platform -ne "linux/amd64") { throw "Image $image has unexpected platform '$platform'." }
        $imageId = & docker image inspect --format '{{.Id}}' $image
        if ($LASTEXITCODE -ne 0 -or ([string]$imageId).Trim() -notmatch '^sha256:[A-Fa-f0-9]{64}$') {
            throw "Could not record immutable image ID for $image."
        }
        $imageRecords += [ordered]@{
            name = $image
            id = ([string]$imageId).Trim()
            platform = $platform
        }
    }

    $imageArchives = @()
    for ($index = 0; $index -lt $images.Count; $index++) {
        $archiveName = "image-{0:D2}.tar" -f ($index + 1)
        $archivePath = Join-Path $imageDirectory $archiveName
        $reuseArchive = $false
        if ($ResumePartial -and (Test-Path -LiteralPath $archivePath -PathType Leaf)) {
            $reuseArchive = Test-DockerArchiveMatchesImage $archivePath $images[$index] $imageRecords[$index].id
        }
        if ($reuseArchive) {
            Write-Host "Reusing verified image $($index + 1)/$($images.Count): $($images[$index])" -ForegroundColor DarkCyan
        }
        else {
            Write-Host "Exporting image $($index + 1)/$($images.Count): $($images[$index])" -ForegroundColor Cyan
            & docker save --output $archivePath $images[$index]
            if ($LASTEXITCODE -ne 0) { throw "Docker could not export image $($images[$index])." }
        }

        $archive = Get-Item -LiteralPath $archivePath
        if ($archive.Length -ge 3.5GB) {
            throw "Image archive $archiveName is too large for safe FAT32 transfer. Use an NTFS or exFAT drive."
        }
        $imageArchives += [ordered]@{
            file_name = $archiveName
            image = $images[$index]
            size_bytes = [long]$archive.Length
            sha256 = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash
        }
    }

    Copy-Item -LiteralPath $CustomerCompose -Destination (Join-Path $deployOutput "compose.customer.yaml")
    Copy-Item -LiteralPath (Join-Path $DeployDirectory "app.local-production.env.example") -Destination (Join-Path $deployOutput "app.local-production.env.example")
    Copy-Item -LiteralPath (Join-Path $DeployDirectory "update-customer-images.ps1") -Destination (Join-Path $deployOutput "update-customer-images.ps1")
    $installLauncher = @'
@echo off
setlocal
for /f "usebackq delims=" %%T in (`powershell.exe -NoProfile -Command "(Get-Content -Raw '%~dp0release.json' | ConvertFrom-Json).release_tag"`) do set "RELEASE_TAG=%%T"
if not defined RELEASE_TAG (
  echo Could not read release_tag from release.json.
  pause
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\install-new-customer.ps1" -ReleaseTag "%RELEASE_TAG%"
set "EXIT_CODE=%ERRORLEVEL%"
pause
exit /b %EXIT_CODE%
'@
    $updateLauncher = @'
@echo off
setlocal
for /f "usebackq delims=" %%T in (`powershell.exe -NoProfile -Command "(Get-Content -Raw '%~dp0release.json' | ConvertFrom-Json).release_tag"`) do set "RELEASE_TAG=%%T"
if not defined RELEASE_TAG (
  echo Could not read release_tag from release.json.
  pause
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\update-customer-images.ps1" -ReleaseTag "%RELEASE_TAG%"
set "EXIT_CODE=%ERRORLEVEL%"
pause
exit /b %EXIT_CODE%
'@
    Set-Content -LiteralPath (Join-Path $releaseDirectory "install.bat") -Value $installLauncher -Encoding ascii
    Set-Content -LiteralPath (Join-Path $releaseDirectory "update.bat") -Value $updateLauncher -Encoding ascii
    Copy-Item -LiteralPath (Join-Path $RepoRoot "scripts/db/push-local-admin-migrations.ps1") -Destination (Join-Path $scriptsOutput "push-local-admin-migrations.ps1")
    Copy-Item -LiteralPath (Join-Path $RepoRoot "scripts/backup/backup-local-production.ps1") -Destination (Join-Path $scriptsOutput "backup-local-production.ps1")
    Copy-Item -LiteralPath (Join-Path $RepoRoot "scripts/db/protect-local-production-env.ps1") -Destination (Join-Path $scriptsOutput "protect-local-production-env.ps1")
    Copy-Item -LiteralPath (Join-Path $RepoRoot "scripts/db/apply-customer-system-seeds.ps1") -Destination (Join-Path $scriptsOutput "apply-customer-system-seeds.ps1")
    Copy-Item -LiteralPath (Join-Path $RepoRoot "scripts/db/initialize-customer-docker-env.mjs") -Destination (Join-Path $scriptsOutput "initialize-customer-docker-env.mjs")
    Copy-Item -LiteralPath (Join-Path $RepoRoot "scripts/release/verify-release-images.ps1") -Destination (Join-Path $scriptsOutput "verify-release-images.ps1")
    Copy-Item -LiteralPath (Join-Path $RepoRoot "scripts/release/customer-operation-progress.ps1") -Destination (Join-Path $scriptsOutput "customer-operation-progress.ps1")
    Copy-Item -LiteralPath (Join-Path $DeployDirectory "install-new-customer.ps1") -Destination (Join-Path $deployOutput "install-new-customer.ps1")
    foreach ($migration in Get-ChildItem -LiteralPath (Join-Path $RepoRoot "supabase/migrations") -Filter "*.sql" -File) {
        Copy-Item -LiteralPath $migration.FullName -Destination (Join-Path $migrationsOutput $migration.Name)
    }
    $systemSeedsOutput = Join-Path $releaseDirectory "supabase/seeds/01_system"
    New-Item -ItemType Directory -Force -Path $systemSeedsOutput | Out-Null
    $customerSeedNames = @(
        "01_modules.sql", "02_plans.sql", "03_chart_of_accounts.sql", "04_units.sql",
        "05_expense_categories.sql", "06_platform_admins.sql", "07_document_numbering.sql", "08_payment_methods.sql",
        "09_essential_partners.sql", "10_production_expense_defaults.sql",
        "11_accounting_periods.sql", "12_milling_reference.sql", "13_storage_buckets.sql", "14_currencies.sql"
    )
    foreach ($seedName in $customerSeedNames) {
        $seedSource = Join-Path $RepoRoot "supabase/seeds/01_system/$seedName"
        if (-not (Test-Path -LiteralPath $seedSource -PathType Leaf)) { throw "Required customer reference seed is missing: $seedName" }
        $seedDestination = Join-Path $systemSeedsOutput $seedName
        if ($seedName -eq "06_platform_admins.sql") {
            $seedSql = [System.IO.File]::ReadAllText($seedSource)
            $passwordFallbackPattern = "COALESCE\(NULLIF\(current_setting\('vortex\.platform_admin_password_(?<number>[1-4])',\s*true\),\s*''\),\s*'[^']*'\)"
            $fallbackMatches = [regex]::Matches($seedSql, $passwordFallbackPattern)
            if ($fallbackMatches.Count -ne 4) { throw "Platform-admin seed must have exactly four local password fallbacks before customer sanitization." }
            $seedSql = [regex]::Replace($seedSql, $passwordFallbackPattern, "NULLIF(current_setting('vortex.platform_admin_password_`$1', true), '')")
            $firstBegin = [regex]::Match($seedSql, '(?im)^BEGIN\s*;')
            if (-not $firstBegin.Success) { throw "Platform-admin seed has no transaction boundary for customer validation." }
            $credentialGuard = @'
DO $$
BEGIN
  IF NULLIF(current_setting('vortex.platform_admin_password_1', true), '') IS NULL
     OR NULLIF(current_setting('vortex.platform_admin_password_2', true), '') IS NULL
     OR NULLIF(current_setting('vortex.platform_admin_password_3', true), '') IS NULL
     OR NULLIF(current_setting('vortex.platform_admin_password_4', true), '') IS NULL THEN
    RAISE EXCEPTION 'Customer platform-admin passwords must be generated by the installer.';
  END IF;
END $$;

'@
            $seedSql = $seedSql.Insert($firstBegin.Index + $firstBegin.Length, "`r`n`r`n$credentialGuard")
            [System.IO.File]::WriteAllText($seedDestination, $seedSql, [System.Text.UTF8Encoding]::new($false))
        } else {
            Copy-Item -LiteralPath $seedSource -Destination $seedDestination
        }
    }

    $supabaseTemplateIncluded = $false
    if ($IncludeSupabaseImages) {
        $versionPath = Join-Path $StackDirectory ".supabase-version"
        $versionText = Get-Content -LiteralPath $versionPath -Raw
        if ($versionText.Trim() -ne "ref=self-hosted/v0.8.3") {
            throw "The generated Supabase stack is not pinned to the approved self-hosted/v0.8.3 source."
        }
        $stackTemplate = Join-Path $deployOutput "supabase-stack-template"
        New-Item -ItemType Directory -Force -Path $stackTemplate | Out-Null
        Copy-Item -LiteralPath (Join-Path $StackDirectory "docker-compose.yml") -Destination $stackTemplate
        Copy-Item -LiteralPath (Join-Path $StackDirectory ".env.example") -Destination $stackTemplate
        Copy-Item -LiteralPath $versionPath -Destination (Join-Path $stackTemplate ".supabase-version")
        Copy-Item -LiteralPath $CustomerSupabaseOverride -Destination (Join-Path $stackTemplate "docker-compose.local-production.override.yaml")

        $stackFiles = @(
            "volumes/api/envoy/cds.yaml", "volumes/api/envoy/docker-entrypoint.sh",
            "volumes/api/envoy/envoy.yaml", "volumes/api/envoy/lds.template.yaml",
            "volumes/db/_supabase.sql", "volumes/db/jwt.sql", "volumes/db/logs.sql",
            "volumes/db/pooler.sql", "volumes/db/realtime.sql", "volumes/db/roles.sql",
            "volumes/db/webhooks.sql", "volumes/pooler/pooler.exs"
        )
        foreach ($relativePath in $stackFiles) {
            $sourcePath = Join-Path $StackDirectory $relativePath
            if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) { throw "Pinned Supabase stack input is missing: $relativePath" }
            $destinationPath = Join-Path $stackTemplate $relativePath
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destinationPath) | Out-Null
            Copy-Item -LiteralPath $sourcePath -Destination $destinationPath
        }
        $functionsOutput = Join-Path $stackTemplate "volumes/functions"
        New-Item -ItemType Directory -Force -Path $functionsOutput, (Join-Path $stackTemplate "volumes/snippets"), (Join-Path $stackTemplate "volumes/storage") | Out-Null
        Copy-Item -Path (Join-Path $RepoRoot "supabase/functions/*") -Destination $functionsOutput -Recurse -Force
        foreach ($functionRuntimePath in @("main/index.ts", "deno.jsonc")) {
            $functionRuntimeSource = Join-Path $StackDirectory "volumes/functions/$functionRuntimePath"
            if (-not (Test-Path -LiteralPath $functionRuntimeSource -PathType Leaf)) {
                throw "Pinned Supabase Edge Runtime input is missing: volumes/functions/$functionRuntimePath"
            }
            $functionRuntimeDestination = Join-Path $functionsOutput $functionRuntimePath
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $functionRuntimeDestination) | Out-Null
            Copy-Item -LiteralPath $functionRuntimeSource -Destination $functionRuntimeDestination -Force
        }

        # Preserve the already-resolved Deno modules from the local, pinned
        # Edge Runtime volume. Customer first-install machines can therefore
        # boot the functions offline without pulling jsr:/esm.sh dependencies.
        $cacheHelperName = "vortex-deno-cache-export-$([guid]::NewGuid().ToString('N'))"
        # Avoid nested shell quotes here: Windows PowerShell 5.1 can strip them
        # while forwarding the command string to Docker's native argument parser.
        $cacheHelperCommand = 'mkdir -p /tmp/vortex-deno-cache && cp -a /root/.cache/deno/. /tmp/vortex-deno-cache/ && find /tmp/vortex-deno-cache -type f -print -quit > /tmp/vortex-deno-cache-first-file && test -s /tmp/vortex-deno-cache-first-file'
        $cacheHelper = Invoke-DockerCaptured @(
            "run", "--name", $cacheHelperName, "--pull=never",
            "--mount", "type=volume,source=$denoCacheVolume,target=/root/.cache/deno",
            "--entrypoint", "sh", $edgeRuntimeImage, "-c", $cacheHelperCommand
        )
        if ($cacheHelper.ExitCode -ne 0) {
            & docker rm -f $cacheHelperName *> $null
            throw "The local Deno cache is empty or could not be read. Resolve the Edge Runtime's customer function dependencies before exporting an offline installer."
        }
        try {
            $denoCacheOutput = Join-Path $stackTemplate "deno-cache"
            New-Item -ItemType Directory -Force -Path $denoCacheOutput | Out-Null
            & docker cp "${cacheHelperName}:/tmp/vortex-deno-cache/." $denoCacheOutput
            if ($LASTEXITCODE -ne 0) { throw "Could not copy the Deno dependency cache into the customer template." }
        }
        finally { & docker rm -f $cacheHelperName *> $null }
        $supabaseTemplateIncluded = $true
    }

    $migrationFileRecords = @(Get-ChildItem -LiteralPath $migrationsOutput -Filter "*.sql" -File | Sort-Object Name | ForEach-Object {
        [ordered]@{
            name = $_.Name
            sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
        }
    })
    $seedFileRecords = @(Get-ChildItem -LiteralPath $systemSeedsOutput -Filter "*.sql" -File | Sort-Object Name | ForEach-Object {
        [ordered]@{
            name = $_.Name
            sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
        }
    })

    $manifest = [ordered]@{
        release_tag = $ReleaseTag
        release_version_scheme = "YYYY.MM.DD.N"
        source_commit = $sourceCommit.Substring(0, 12)
        source_commit_full = $sourceCommit
        source_branch = $sourceBranch
        source_worktree_clean = $true
        platform = "linux/amd64"
        images = $images
        image_records = $imageRecords
        image_archives = $imageArchives
        archive_format = "one-image-per-tar; FAT32-safe"
        contains_supabase_images = [bool]$IncludeSupabaseImages
        supabase_template_included = $supabaseTemplateIncluded
        deno_cache_included = [bool]$IncludeSupabaseImages
        migration_files = @($migrationFileRecords | ForEach-Object { $_.name })
        migration_file_records = $migrationFileRecords
        customer_system_seed_files = $customerSeedNames
        customer_system_seed_records = $seedFileRecords
        created_at_utc = [DateTime]::UtcNow.ToString("o")
        database_data_included = $false
        private_environment_files_included = $false
    }
    $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $releaseDirectory "release.json") -Encoding utf8

    $releaseReadme = @"
Vortex ERP customer release: $ReleaseTag

- Release tags use YYYY.MM.DD.N and must come from a clean committed checkout.
- Every image in this release targets linux/amd64 and uses the same Vortex release tag.
- The images are exported one per .tar file so every file stays below FAT32's 4 GB limit. The install and update scripts load all verified archives.
- Load the included images on the developer/build machine only if needed; the customer scripts do this automatically.
- The customer update script expects an existing Vortex installation under C:\ProgramData\VortexERP by default.
- The package contains no Git checkout, Node/npm installer, private environment file, database data, or Supabase Storage data.
- For a schema-changing release, the updater creates a database and Storage backup, previews the bundled SQL, and asks before applying it.
- Run install.bat for a clean customer installation or update.bat to load and activate this release; database migrations still require review and confirmation.
- Use -IncludeSupabaseImages to add pinned Supabase images, the warmed Deno dependency cache, and a clean stack template for first-time installations. The installer generates unique secrets inside the bundled backend image, keeps database and Storage in stable host directories, applies system references and platform-admin accounts with installation-specific random passwords, and does not create a store owner. Sign in as a platform administrator to create the first store owner in the app. Progress and command output are logged under the installation directory's logs folder.
- Never place customer .env files, database dumps, or Storage folders in this release directory.

See deploy/update-customer-images.ps1 and release.json for the supported update path and exact image tags.
"@
    Set-Content -LiteralPath (Join-Path $releaseDirectory "README.txt") -Value $releaseReadme -Encoding utf8

    $hashLines = @($imageArchives | ForEach-Object { "$($_.sha256)  $($_.file_name)" })
    Set-Content -LiteralPath (Join-Path $imageDirectory "SHA256.txt") -Value $hashLines -Encoding ascii
    Write-Host "Release folder created: $releaseDirectory" -ForegroundColor Green
    Write-Host "Verified image archives: $($imageArchives.Count)"
}
finally {
    if ($null -eq $previousRelease) { Remove-Item Env:VORTEX_RELEASE -ErrorAction SilentlyContinue }
    else { $env:VORTEX_RELEASE = $previousRelease }
}
