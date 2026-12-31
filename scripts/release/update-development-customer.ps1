param(
    [string]$BackupRoot = (Join-Path $env:USERPROFILE "MarketHubBackups")
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$DeployDirectory = Join-Path $RepoRoot "deploy"
$AppEnvPath = Join-Path $DeployDirectory ".env.local-production"
$ProductionCompose = Join-Path $DeployDirectory "compose.production.yaml"
$LocalOverride = Join-Path $DeployDirectory "compose.local-production.override.yaml"
$StackDirectory = Join-Path $DeployDirectory "supabase-stack"
$StackEnvPath = Join-Path $StackDirectory ".env"
$MigrationRunner = Join-Path $RepoRoot "scripts/db/push-local-admin-migrations.ps1"
$BackupRunner = Join-Path $RepoRoot "scripts/backup/backup-local-production.ps1"

function Invoke-Git([string[]]$Arguments) {
    $previousPreference = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $raw = @(& git -C $RepoRoot @Arguments 2>&1)
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousPreference
    }
    $output = @($raw | ForEach-Object {
        if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.ToString() }
        else { [string]$_ }
    })
    if ($exitCode -ne 0) {
        throw "Git command failed: git $($Arguments -join ' ')`n$($output -join "`n")"
    }
    return $output
}

function Invoke-DockerCompose([string[]]$Arguments) {
    $previousPreference = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $output = @(& docker compose @script:ComposeArgs @Arguments 2>&1)
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousPreference
    }
    if ($exitCode -ne 0) {
        throw "Docker Compose command failed (exit $exitCode): docker compose $($script:ComposeArgs -join ' ') $($Arguments -join ' ')`n$($output -join "`n")"
    }
    return $output
}

function Read-EnvValue([string]$Path, [string]$Name, [string]$DefaultValue = "") {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Required private environment file is missing: $Path"
    }
    $prefix = "$Name="
    $rows = @(Get-Content -LiteralPath $Path | Where-Object { $_.StartsWith($prefix, [StringComparison]::Ordinal) })
    if ($rows.Count -gt 1) { throw "Expected at most one $Name setting in $Path." }
    if ($rows.Count -eq 0) { return $DefaultValue }
    return $rows[0].Substring($prefix.Length).Trim().Trim('"').Trim("'")
}

function Set-EnvValue([string]$Path, [string]$Name, [string]$Value) {
    $lines = @(Get-Content -LiteralPath $Path)
    $prefix = "$Name="
    $found = $false
    for ($index = 0; $index -lt $lines.Count; $index++) {
        if ($lines[$index].StartsWith($prefix, [StringComparison]::Ordinal)) {
            if ($found) { throw "Expected at most one $Name setting in $Path." }
            $lines[$index] = "$prefix$Value"
            $found = $true
        }
    }
    if (-not $found) { $lines += "$prefix$Value" }
    [System.IO.File]::WriteAllLines($Path, $lines, [System.Text.UTF8Encoding]::new($false))
}

function Invoke-PowerShellScript([string]$Path, [string[]]$Arguments) {
    $previousPreference = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $output = @(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Path @Arguments 2>&1)
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousPreference
    }
    if ($exitCode -ne 0) {
        throw "PowerShell task failed: $Path`n$($output -join "`n")"
    }
    return $output | ForEach-Object { [string]$_ }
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

foreach ($command in @("git", "docker")) {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { throw "$command is required on this device." }
}
foreach ($path in @($AppEnvPath, $ProductionCompose, $LocalOverride, $StackEnvPath, $MigrationRunner, $BackupRunner)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Local customer setup is incomplete: $path" }
}

if ((Read-EnvValue $AppEnvPath "SUPABASE_TARGET") -ne "docker" -or
    (Read-EnvValue $AppEnvPath "VITE_SUPABASE_TARGET") -ne "docker" -or
    (Read-EnvValue $AppEnvPath "VITE_SUPABASE_URL") -ne "http://localhost:8000" -or
    (Read-EnvValue $AppEnvPath "SUPABASE_URL") -ne "http://api-gw:8000") {
    throw "Refusing update: deploy/.env.local-production is not configured for the local Docker Supabase target."
}
$composeVersion = (& docker compose version --short).Trim().TrimStart('v')
if ($LASTEXITCODE -ne 0 -or $composeVersion -notmatch '^\d+\.\d+\.\d+' -or [version]$composeVersion -lt [version]'2.24.4') {
    throw "Docker Compose 2.24.4 or newer is required. Start or update Docker Desktop."
}

$repoTop = (Invoke-Git @("rev-parse", "--show-toplevel") | Select-Object -First 1).Trim()
if ([System.IO.Path]::GetFullPath($repoTop) -ne [System.IO.Path]::GetFullPath($RepoRoot)) {
    throw "Run this script from its installed repository; Git root does not match the script location."
}
$upstream = (Invoke-Git @("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}") | Select-Object -First 1).Trim()
if (-not $upstream -or $upstream -notmatch '^[^/]+/.+') { throw "The current branch must have a configured remote upstream." }
$beforePull = (Invoke-Git @("rev-parse", "HEAD") | Select-Object -First 1).Trim()
$worktree = @(Invoke-Git @("status", "--porcelain", "--untracked-files=normal"))
if ($worktree.Count -gt 0) {
    throw "The repository has local or untracked changes. Commit, stash, or review them before updating; no pull was attempted.`n$($worktree -join "`n")"
}

Write-Host "Updating from $upstream using fast-forward only..." -ForegroundColor Cyan
Invoke-Git @("pull", "--ff-only") | ForEach-Object { Write-Host $_ }
$releaseCommit = (Invoke-Git @("rev-parse", "HEAD") | Select-Object -First 1).Trim()
$releaseTag = "local-$($releaseCommit.Substring(0, 12))"
$previousRelease = Read-EnvValue $AppEnvPath "VORTEX_RELEASE" "local-production"
$previousProcessRelease = $env:VORTEX_RELEASE
$previousProcessAppEnv = $env:VORTEX_APP_ENV_FILE
$migrationApplied = $false
$script:ComposeArgs = @(
    "--project-name", "vortex-erp",
    "--env-file", $AppEnvPath,
    "-f", $ProductionCompose,
    "-f", $LocalOverride
)

try {
    Invoke-DockerCompose @("config", "--quiet") | Out-Null

    $env:VORTEX_RELEASE = $releaseTag
    $env:VORTEX_APP_ENV_FILE = $AppEnvPath.Replace('\', '/')
    Write-Host "Building backend image for $releaseTag..." -ForegroundColor Cyan
    Invoke-DockerCompose @("build", "backend") | ForEach-Object { Write-Host $_ }
    Write-Host "Building frontend image for $releaseTag..." -ForegroundColor Cyan
    Invoke-DockerCompose @("build", "app") | ForEach-Object { Write-Host $_ }

    $workerRunning = @(@(Invoke-DockerCompose @("--profile", "backup", "ps", "--status", "running", "-q", "backup-worker")) |
        ForEach-Object { "$_" } |
        Where-Object { $_.Trim() })
    if ($workerRunning.Count -gt 0) {
        Write-Host "Backup worker is active; building its image too..." -ForegroundColor Cyan
        Invoke-DockerCompose @("--profile", "backup", "build", "--pull=false", "backup-worker") | ForEach-Object { Write-Host $_ }
    }

    Write-Host "Checking pending database migrations..." -ForegroundColor Cyan
    $migrationPreview = Invoke-PowerShellScript $MigrationRunner @("-DryRun")
    $migrationPreview | ForEach-Object { Write-Host $_ }
    $hasPendingMigrations = -not (($migrationPreview -join "`n") -match "Local Docker database is up to date")
    if ($hasPendingMigrations) {
        if (-not (Confirm-Migration "Create a full backup and apply the reviewed pending migrations?")) {
            throw "Cancelled before backup or database changes. New images remain built but are not active."
        }
        Invoke-PowerShellScript $BackupRunner @("-DestinationRoot", $BackupRoot) | ForEach-Object { Write-Host $_ }
        Invoke-PowerShellScript $MigrationRunner @("-Yes") | ForEach-Object { Write-Host $_ }
        $migrationApplied = $true
    } else {
        Write-Host "No migrations are pending." -ForegroundColor Green
    }

    Write-Host "Starting backend and frontend and waiting for health checks..." -ForegroundColor Cyan
    Invoke-DockerCompose @("up", "-d", "--no-deps", "--no-build", "--pull", "never", "--wait", "backend", "app") |
        ForEach-Object { Write-Host $_ }

    if ($workerRunning.Count -gt 0) {
        Invoke-DockerCompose @("--profile", "backup", "up", "-d", "--no-deps", "--no-build", "--pull", "never", "--wait", "backup-worker") |
            ForEach-Object { Write-Host $_ }
    }

    Set-EnvValue $AppEnvPath "VORTEX_RELEASE" $releaseTag
    Write-Host "Update complete. Commit: $releaseCommit; image tag: $releaseTag" -ForegroundColor Green
    Write-Host "The Supabase stack and its images were not changed."
}
catch {
    Write-Error $_ -ErrorAction Continue
    if (-not $migrationApplied -and $releaseTag -and $previousRelease) {
        Write-Warning "No migration was applied. Attempting to restore application images tagged $previousRelease..."
        try {
            $env:VORTEX_RELEASE = $previousRelease
            Invoke-DockerCompose @("up", "-d", "--no-deps", "--no-build", "--pull", "never", "--wait", "backend", "app") |
                ForEach-Object { Write-Host $_ }
            Write-Warning "Previous application images are healthy again."
        }
        catch {
            Write-Warning "Automatic image rollback failed. Keep the database and image state unchanged for manual review: $_"
        }
    }
    if ($migrationApplied) {
        Write-Warning "A database migration was applied. Automatic image rollback was intentionally skipped because the schema may now be forward-migrated. Review logs and use the verified backup if recovery is needed."
    }
    throw
}
finally {
    if ($null -eq $previousProcessRelease) { Remove-Item Env:VORTEX_RELEASE -ErrorAction SilentlyContinue }
    else { $env:VORTEX_RELEASE = $previousProcessRelease }
    if ($null -eq $previousProcessAppEnv) { Remove-Item Env:VORTEX_APP_ENV_FILE -ErrorAction SilentlyContinue }
    else { $env:VORTEX_APP_ENV_FILE = $previousProcessAppEnv }
}
