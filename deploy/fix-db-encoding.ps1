# Fix all mojibake text in DB: pulls corrupted rows, fixes encoding, writes back.
$OutputEncoding = [Console]::OutputEncoding = [Text.Encoding]::UTF8
Set-Location 'C:\Users\PC\Desktop\market-hup'

# Tables/columns with Arabic text affected
$targets = @(
  @{table='units';        col='name_ar'},
  @{table='packaging_types'; col='name_ar'}
  @{table='packaging_types'; col='name'}
)

foreach ($t in $targets) {
  $tbl = $t.table; $col = $t.col
  Write-Output "=== $tbl.$col ==="
  # get rows where column contains mojibake signature chars
  $rows = docker exec supabase-db psql -U postgres -d postgres -t -A -F '|' -c "SELECT id, $col FROM $tbl WHERE $col ~ '[طظط¯ط³ط©]' AND $col !~ '[ء-ي]{3,}' OR $col LIKE '%ط·%' OR $col LIKE '%ط¸%';" 2>$null
  foreach ($row in $rows) {
    if (-not $row -or $row -notmatch '\|') { continue }
    $id, $val = $row -split '\|', 2
    if (-not $val) { continue }
    $clean = ($val -replace '\uFEFF', '')
    $fixed = ($clean + "`n") | node deploy\fix_mojibake2.cjs
    $fixed = ($fixed -replace '\uFEFF', '').TrimEnd()
    # only accept if fixed differs AND no mojibake signature chars remain AND no UNMAPPED
    if (-not $fixed -or $fixed -match 'UNMAPPED' -or $fixed -eq $clean) { Write-Output "SKIP id=$id val=$clean"; continue }
    if ($fixed -match '[طظط¯ط³ط©]' -and $fixed -notmatch '[ء-ي]') { Write-Output "SKIP-SUSPECT id=$id -> $fixed"; continue }
    $fixedEsc = $fixed.Replace("'", "''")
    $q = "UPDATE $tbl SET $col = '$fixedEsc' WHERE id = '$id';"
    docker exec supabase-db psql -U postgres -d postgres -c $q
    Write-Output "FIXED $tbl.id=$id : '$val' -> '$fixed'"
  }
}
Write-Output '=== ALL DONE ==='
