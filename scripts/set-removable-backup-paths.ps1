 # Replaces every BACKUP_*_PATH_* line with an auto-discovered removable-drive
# mount point so any USB flash drive works without editing .env again.
# The path is stored in the compose-independent format the worker expects.
$ErrorActionPreference = 'Stop'

# Detect USB / external drives: DriveType 2 = removable, 3 = fixed local,
# 4 = network. Anything that is NOT the system drive (C:) and not a network
# share is treated as a swappable external disk (USB flash included).
$candidates = @()
foreach ($disk in Get-WmiObject Win32_LogicalDisk) {
  $letter = $disk.DeviceID.TrimEnd('\')
  if ($letter -eq 'C:') { continue }
  if ($disk.DriveType -notin @(2, 3)) { continue }
  $root = "$letter\"
  $candidates += ("$letter/")
  foreach ($dir in Get-ChildItem $root -Directory -ErrorAction SilentlyContinue) {
    $candidates += $dir.FullName.Replace('\', '/')
  }
}

$candidates = @($candidates | Select-Object -Unique)
Write-Output 'Removable drive paths found:'
$candidates | ForEach-Object { Write-Output "  $_" }

$path = 'deploy\.env.local-production'
$bytes = [IO.File]::ReadAllBytes($path)
if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
  $bytes = $bytes[3..($bytes.Length - 1)]
}
$lines = [Text.Encoding]::UTF8.GetString($bytes) -split "`r?`n"

# Slot 1 gets the first candidate (if any); slots 2 and 3 fall back to
# well-known existing paths, otherwise stay empty so Compose uses its default.
$slotPaths = @(($candidates + $null * 3)[0..2])

# Prefer the deepest "backup-like" folder name if one exists (e.g. a folder
# named like a backup directory on the external drive). Search order: slot 1.
$backupLike = @($candidates | Where-Object {
  $leaf = ($_ -split '/')[-1]
  if (-not $leaf) { return $false }
  $codepoints = ($leaf.ToCharArray() | ForEach-Object { '{0:X4}' -f [int]$_ }) -join ''
  ($codepoints.Length -ge 8 -and (
    $codepoints.Contains('06460633062E') -or                       # نسخ
    $codepoints.Contains('0627062D0628063706380627') -or           # احطياط
    $codepoints.Contains('064106480631062A06430633')               # فورتكس
  )) -or
  $leaf -imatch 'backup' -or $leaf -imatch 'vortex'
})
if ($backupLike.Count -gt 0) {
  Write-Output 'Backup-like folders found:'
  $backupLike | ForEach-Object { Write-Output "  $_" }
  # Prefer a real backup-folder match (Arabic backup words) over a plain
  # 'vortex' match so releases/tools folders are not chosen first.
  $preferred = @($backupLike | Where-Object {
    $leaf = ($_ -split '/')[-1]
    ($leaf.ToCharArray() | ForEach-Object { '{0:X4}' -f [int]$_ }) -join '' -match '06460633062E|0627062D0628|062D0637'
  })
  $slotPaths[0] = if ($preferred.Count -gt 0) { $preferred[0] } else { $backupLike[0] }
}
for ($i = 0; $i -lt $lines.Count; $i++) {
  if ($lines[$i] -match '^(BACKUP_ADDITIONAL_PATH_[123])=') {
    $slot = [int]$Matches[1].Substring('BACKUP_ADDITIONAL_PATH_'.Length) - 1
    $value = if ($slot -lt $slotPaths.Count -and $slotPaths[$slot]) { $slotPaths[$slot] } else { '' }
    $lines[$i] = "$($Matches[1])=$value"
    Write-Output "Set $($Matches[1]) = $value"
  }
}

foreach ($line in $lines) {
  if ($line -match '^(BACKUP_HOST_PATH|BACKUP_ADDITIONAL_PATH_[123])=(.+)$') {
    $p = $Matches[2].Trim()
    if ($p -and -not (Test-Path -LiteralPath $p)) { throw "Path does not exist: $p" }
  }
}

[IO.File]::WriteAllBytes($path, [Text.Encoding]::UTF8.GetBytes(($lines -join "`n") + "`n"))
Write-Output 'env rewritten (UTF-8 no BOM)'
