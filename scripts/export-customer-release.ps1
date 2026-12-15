param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')]
    [string]$ReleaseTag,
    [string]$OutputDirectory = (Join-Path $env:LOCALAPPDATA "VortexERP\release-packages"),
    [switch]$IncludeSupabaseImages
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

$RepoRoot = Split-Path -Parent $PSScriptRoot
$DeployDirectory = Join-Path $RepoRoot "deploy"
$AppEnv = Join-Path $DeployDirectory ".env.local-production"
$StackDirectory = Join-Path $DeployDirectory "supabase-stack"
$StackEnv = Join-Path $StackDirectory ".env"
$ProductionCompose = Join-Path $DeployDirectory "compose.production.yaml"
$LocalOverride = Join-Path $DeployDirectory "compose.local-production.override.yaml"
$CustomerCompose = Join-Path $DeployDirectory "compose.customer.yaml"
$CustomerSupabaseOverride = Join-Path $DeployDirectory "supabase-customer.override.yaml"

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

foreach ($path in @($AppEnv, $StackEnv, (Join-Path $StackDirectory "docker-compose.yml"), $ProductionCompose, $LocalOverride, $CustomerCompose, $CustomerSupabaseOverride)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Release build input is missing: $path" }
}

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
$sourceBranch = (& git -C $RepoRoot branch --show-current).Trim()
if ($LASTEXITCODE -ne 0) { throw "Could not resolve the source branch." }
if (-not $sourceBranch) { $sourceBranch = "detached" }

& docker info *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker Engine is not ready. Start Docker Desktop before building a customer release." }

$applicationImages = @(
    "vortex-erp-frontend:$ReleaseTag",
    "vortex-erp-backend:$ReleaseTag",
    "vortex-erp-backup-worker:$ReleaseTag"
)
foreach ($image in $applicationImages) {
    if (Test-DockerImageExists $image) {
        throw "Release image tag already exists locally and will not be overwritten: $image"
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
if (Test-Path -LiteralPath $releaseDirectory) { throw "Release output already exists; choose another tag or review it manually: $releaseDirectory" }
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
    Write-Host "Building frontend, backend, and backup-worker images with the repository's locked npm dependencies..." -ForegroundColor Cyan
    & docker compose @buildArgs build app backend backup-worker
    if ($LASTEXITCODE -ne 0) { throw "Application image build failed. No customer archive was produced." }

    $images = @($applicationImages)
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
        Write-Host "Exporting image $($index + 1)/$($images.Count): $($images[$index])" -ForegroundColor Cyan
        & docker save --output $archivePath $images[$index]
        if ($LASTEXITCODE -ne 0) { throw "Docker could not export image $($images[$index])." }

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
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "push-local-admin-migrations.ps1") -Destination (Join-Path $scriptsOutput "push-local-admin-migrations.ps1")
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "backup-local-production.ps1") -Destination (Join-Path $scriptsOutput "backup-local-production.ps1")
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "protect-local-production-env.ps1") -Destination (Join-Path $scriptsOutput "protect-local-production-env.ps1")
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "apply-customer-system-seeds.ps1") -Destination (Join-Path $scriptsOutput "apply-customer-system-seeds.ps1")
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "bootstrap-local-owner.mjs") -Destination (Join-Path $scriptsOutput "bootstrap-local-owner.mjs")
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "initialize-customer-docker-env.mjs") -Destination (Join-Path $scriptsOutput "initialize-customer-docker-env.mjs")
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "verify-release-images.ps1") -Destination (Join-Path $scriptsOutput "verify-release-images.ps1")
    Copy-Item -LiteralPath (Join-Path $DeployDirectory "install-new-customer.ps1") -Destination (Join-Path $deployOutput "install-new-customer.ps1")
    foreach ($migration in Get-ChildItem -LiteralPath (Join-Path $RepoRoot "supabase/migrations") -Filter "*.sql" -File) {
        Copy-Item -LiteralPath $migration.FullName -Destination (Join-Path $migrationsOutput $migration.Name)
    }
    $systemSeedsOutput = Join-Path $releaseDirectory "supabase/seeds/01_system"
    New-Item -ItemType Directory -Force -Path $systemSeedsOutput | Out-Null
    $customerSeedNames = @(
        "01_modules.sql", "02_plans.sql", "03_chart_of_accounts.sql", "04_units.sql",
        "05_expense_categories.sql", "07_document_numbering.sql", "08_payment_methods.sql",
        "09_essential_partners.sql", "10_production_expense_defaults.sql",
        "11_accounting_periods.sql", "12_milling_reference.sql", "13_storage_buckets.sql"
    )
    foreach ($seedName in $customerSeedNames) {
        $seedSource = Join-Path $RepoRoot "supabase/seeds/01_system/$seedName"
        if (-not (Test-Path -LiteralPath $seedSource -PathType Leaf)) { throw "Required customer reference seed is missing: $seedName" }
        Copy-Item -LiteralPath $seedSource -Destination (Join-Path $systemSeedsOutput $seedName)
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
- Use -IncludeSupabaseImages to add pinned Supabase images and a clean stack template for first-time installations. The installer generates unique secrets inside the bundled backend image, keeps database and Storage in stable host directories, applies system references without developer accounts or demo company/product data, then creates a customer owner.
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
