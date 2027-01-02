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

function Get-ReleaseImageRecords([object]$Manifest) {
    $hasCurrentReleaseMetadata = $Manifest.PSObject.Properties.Name -contains "release_version_scheme"
    if ($hasCurrentReleaseMetadata) {
        $tagMatch = [string]$Manifest.release_tag
        $validVersion = $false
        if ($Manifest.release_version_scheme -eq "SemVer") {
            $validVersion = $tagMatch -match '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$'
        }
        elseif ($Manifest.release_version_scheme -eq "YYYY.MM.DD.N" -and
            $tagMatch -match '^(?<date>\d{4}\.\d{2}\.\d{2})\.[1-9]\d{0,2}$') {
            $manifestReleaseDate = [datetime]::MinValue
            $validVersion = [datetime]::TryParseExact(
                $Matches.date,
                'yyyy.MM.dd',
                [Globalization.CultureInfo]::InvariantCulture,
                [Globalization.DateTimeStyles]::None,
                [ref]$manifestReleaseDate
            )
        }
        if (-not $validVersion -or
            $Manifest.source_worktree_clean -ne $true -or
            $Manifest.source_commit_full -notmatch '^[A-Fa-f0-9]{40,64}$' -or
            $Manifest.source_commit -ne ([string]$Manifest.source_commit_full).Substring(0, 12) -or
            [string]::IsNullOrWhiteSpace([string]$Manifest.source_branch) -or
            $Manifest.platform -ne "linux/amd64") {
            throw "Release provenance is incomplete or the source tree was not clean."
        }
    }
    if ($Manifest.PSObject.Properties.Name -notcontains "image_records" -or $null -eq $Manifest.image_records) {
        if ($hasCurrentReleaseMetadata) { throw "Release image identity records are missing." }
        return @()
    }

    $records = @($Manifest.image_records)
    $manifestImages = @($Manifest.images | ForEach-Object { [string]$_ } | Sort-Object -Unique)
    $recordImages = @($records | ForEach-Object { [string]$_.name } | Sort-Object -Unique)
    $difference = @(Compare-Object -ReferenceObject $manifestImages -DifferenceObject $recordImages)
    if ($records.Count -eq 0 -or $records.Count -ne $Manifest.images.Count -or
        $difference.Count -gt 0 -or
        @($records | Where-Object { $_.id -notmatch '^sha256:[A-Fa-f0-9]{64}$' -or $_.platform -ne "linux/amd64" }).Count -gt 0) {
        throw "Release image identity records are incomplete or inconsistent with the manifest."
    }
    return $records
}

function Assert-ReleaseImageTagsAvailable([object]$Manifest) {
    foreach ($record in (Get-ReleaseImageRecords $Manifest)) {
        & docker image inspect ([string]$record.name) *> $null
        if ($LASTEXITCODE -ne 0) { continue }
        $existingId = & docker image inspect --format '{{.Id}}' ([string]$record.name)
        if ($LASTEXITCODE -ne 0) { throw "Could not inspect existing image tag $($record.name)." }
        if (([string]$existingId).Trim() -ne [string]$record.id) {
            throw "Refusing to overwrite image tag $($record.name) with different image contents. Use a new release tag."
        }
    }
}

function Assert-ReleaseImagesLoaded([object]$Manifest) {
    foreach ($record in (Get-ReleaseImageRecords $Manifest)) {
        & docker image inspect ([string]$record.name) *> $null
        if ($LASTEXITCODE -ne 0) { throw "Release image did not load: $($record.name)" }
        $loadedId = & docker image inspect --format '{{.Id}}' ([string]$record.name)
        if ($LASTEXITCODE -ne 0 -or ([string]$loadedId).Trim() -ne [string]$record.id) {
            throw "Loaded image identity does not match the release manifest: $($record.name)"
        }
        $loadedPlatform = & docker image inspect --format '{{.Os}}/{{.Architecture}}' ([string]$record.name)
        if ($LASTEXITCODE -ne 0 -or ([string]$loadedPlatform).Trim() -ne [string]$record.platform) {
            throw "Loaded image platform does not match the release manifest: $($record.name)"
        }
    }
}

function Assert-ReleaseDatabasePayload([string]$ReleaseDirectory, [object]$Manifest) {
    $hasCurrentReleaseMetadata = $Manifest.PSObject.Properties.Name -contains "release_version_scheme"
    if ($hasCurrentReleaseMetadata) {
        $requiredProperties = @(
            "migration_files",
            "migration_file_records",
            "customer_system_seed_files",
            "customer_system_seed_records"
        )
        $missingProperties = @($requiredProperties | Where-Object { $Manifest.PSObject.Properties.Name -notcontains $_ })
        if ($missingProperties.Count -gt 0) {
            throw "Current release manifest is missing database payload metadata: $($missingProperties -join ', ')."
        }
    }

    $payloads = @(
        [pscustomobject]@{
            ManifestProperty = "migration_file_records"
            Directory = Join-Path $ReleaseDirectory "supabase/migrations"
            Description = "migration"
        },
        [pscustomobject]@{
            ManifestProperty = "customer_system_seed_records"
            Directory = Join-Path $ReleaseDirectory "supabase/seeds/01_system"
            Description = "customer system seed"
        }
    )

    foreach ($payload in $payloads) {
        if ($Manifest.PSObject.Properties.Name -notcontains $payload.ManifestProperty) {
            continue
        }

        $records = @($Manifest.PSObject.Properties[$payload.ManifestProperty].Value)
        $actualFiles = @(Get-ChildItem -LiteralPath $payload.Directory -Filter "*.sql" -File -ErrorAction SilentlyContinue)
        $expectedNames = @($records | ForEach-Object { [string]$_.name } | Sort-Object -Unique)
        $actualNames = @($actualFiles | ForEach-Object { $_.Name } | Sort-Object -Unique)
        $difference = @(Compare-Object -ReferenceObject $expectedNames -DifferenceObject $actualNames)
        $listedProperty = if ($payload.Description -eq "migration") { "migration_files" } else { "customer_system_seed_files" }
        $listedNames = @($Manifest.PSObject.Properties[$listedProperty].Value | ForEach-Object { [string]$_ } | Sort-Object -Unique)
        $listedDifference = @(Compare-Object -ReferenceObject $expectedNames -DifferenceObject $listedNames)
        if ($records.Count -ne $actualFiles.Count -or $difference.Count -gt 0 -or $listedDifference.Count -gt 0) {
            throw "Release $($payload.Description) files do not match release.json. No migration or seed was applied."
        }

        foreach ($record in $records) {
            $name = [string]$record.name
            if ($name -ne [System.IO.Path]::GetFileName($name) -or
                $record.sha256 -notmatch '^[A-Fa-f0-9]{64}$') {
                throw "Release manifest contains an unsafe or invalid $($payload.Description) hash record."
            }
            $path = Join-Path $payload.Directory $name
            if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
                throw "Release $($payload.Description) file is missing: $name"
            }
            $actualHash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
            if ($actualHash -ne [string]$record.sha256) {
                throw "Release $($payload.Description) SHA-256 mismatch: $name"
            }
        }
    }
}
