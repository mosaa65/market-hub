param(
    [string]$AppEnvironmentFile,
    [string]$StackDirectory
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ScriptFolderName = Split-Path -Leaf $PSScriptRoot
$RepoRoot = if ($ScriptFolderName -in @("db", "backup")) {
    Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
} else {
    Split-Path -Parent $PSScriptRoot
}
if ([string]::IsNullOrWhiteSpace($AppEnvironmentFile)) {
    $AppEnvironmentFile = Join-Path $RepoRoot "deploy/.env.local-production"
}
if ([string]::IsNullOrWhiteSpace($StackDirectory)) {
    $StackDirectory = Join-Path $RepoRoot "deploy/supabase-stack"
}
$AppEnvironmentFile = [System.IO.Path]::GetFullPath($AppEnvironmentFile)
$StackDirectory = [System.IO.Path]::GetFullPath($StackDirectory)
$PrivateFiles = @($AppEnvironmentFile)
if (Test-Path -LiteralPath $StackDirectory -PathType Container) {
    $PrivateFiles += @(
        Get-ChildItem -LiteralPath $StackDirectory -Force -File |
            Where-Object { $_.Name -eq ".env" -or $_.Name.StartsWith(".env.", [StringComparison]::Ordinal) } |
            ForEach-Object { $_.FullName }
    )
}
if ($PrivateFiles.Count -lt 2) {
    throw "The self-hosted Supabase environment file was not found under $StackDirectory."
}
$CurrentUserSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$IcaclsPath = Join-Path $env:SystemRoot "System32/icacls.exe"

foreach ($PrivateFile in $PrivateFiles) {
    if (-not (Test-Path -LiteralPath $PrivateFile -PathType Leaf)) {
        throw "Required private environment file is missing: $PrivateFile"
    }

    $Grants = @(
        "*$($CurrentUserSid):(F)"
        "*S-1-5-18:(F)"
        "*S-1-5-32-544:(F)"
    )
    & $IcaclsPath $PrivateFile /inheritance:r /grant:r @Grants | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Could not restrict access to private environment file: $PrivateFile"
    }
    Write-Host "Restricted access to $PrivateFile"
}
