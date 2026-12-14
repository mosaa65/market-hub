function Get-VerifiedReleaseImageArchives {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$ReleaseDirectory,
        [Parameter(Mandatory = $true)]
        [object]$Manifest
    )

    $imageDirectory = Join-Path $ReleaseDirectory "images"
    $hashPath = Join-Path $imageDirectory "SHA256.txt"
    if (-not (Test-Path -LiteralPath $hashPath -PathType Leaf)) {
        throw "Release image hash file is missing: $hashPath"
    }

    $hashesByName = @{}
    foreach ($line in Get-Content -LiteralPath $hashPath) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        if ($line -notmatch '^([A-Fa-f0-9]{64})\s+\*?(.+?)\s*$') {
            throw "Invalid SHA256.txt entry. No images were loaded."
        }
        $name = $Matches[2].Trim()
        if ($name -ne [System.IO.Path]::GetFileName($name) -or $hashesByName.ContainsKey($name)) {
            throw "Unsafe or duplicate image archive name in SHA256.txt: $name"
        }
        $hashesByName[$name] = $Matches[1].ToUpperInvariant()
    }

    $entries = @()
    if ($Manifest.PSObject.Properties.Name -contains "image_archives" -and $null -ne $Manifest.image_archives) {
        $entries = @($Manifest.image_archives)
        if ($entries.Count -eq 0) { throw "Release manifest contains an empty image archive list." }

        $manifestImages = @($Manifest.images | ForEach-Object { [string]$_ } | Sort-Object -Unique)
        $archiveImages = @($entries | ForEach-Object { [string]$_.image } | Sort-Object -Unique)
        $imageDifference = @(Compare-Object -ReferenceObject $manifestImages -DifferenceObject $archiveImages)
        if ($manifestImages.Count -eq 0 -or
            $manifestImages.Count -ne $archiveImages.Count -or
            $imageDifference.Count -gt 0 -or
            $entries.Count -ne $Manifest.images.Count) {
            throw "Release archive list does not match the manifest image list. No images were loaded."
        }
    } else {
        # Backward compatibility for releases that used one tar file.
        $legacyName = "vortex-erp-images-$($Manifest.release_tag).tar"
        $entries = @([pscustomobject]@{
            file_name = $legacyName
            sha256 = $hashesByName[$legacyName]
            size_bytes = $null
        })
    }

    $verifiedPaths = @()
    foreach ($entry in $entries) {
        $name = [string]$entry.file_name
        if ($name -notmatch '^image-\d{2}\.tar$' -and $name -ne "vortex-erp-images-$($Manifest.release_tag).tar") {
            throw "Unsupported image archive name: $name"
        }
        if (-not $hashesByName.ContainsKey($name) -or
            [string]$entry.sha256 -ne $hashesByName[$name]) {
            throw "Image archive hash manifest is missing or inconsistent for $name."
        }

        $archivePath = Join-Path $imageDirectory $name
        if (-not (Test-Path -LiteralPath $archivePath -PathType Leaf)) {
            throw "Release image archive is missing: $archivePath"
        }
        $archive = Get-Item -LiteralPath $archivePath
        if ($null -ne $entry.size_bytes -and [long]$entry.size_bytes -ne [long]$archive.Length) {
            throw "Image archive size does not match release.json: $name"
        }
        $actualHash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash
        if ($actualHash -ne $hashesByName[$name]) {
            throw "Image archive SHA-256 mismatch: $name"
        }
        $verifiedPaths += $archivePath
    }

    return $verifiedPaths
}
