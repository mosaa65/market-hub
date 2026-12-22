# Test
$OutputEncoding = [Console]::OutputEncoding = [Text.Encoding]::UTF8
$val = 'ظ†طµظپ ط¯ط³طھط©'
$clean = ($val -replace '\uFEFF', '')
Write-Output "clean=$clean"
$fixed = ($clean + "`n") | node deploy\fix_mojibake2.cjs
Write-Output "raw-fixed=$fixed"
$fixed2 = ($fixed -replace '\uFEFF', '').TrimEnd()
Write-Output "trimmed=$fixed2"
Write-Output ("equal=" + ($fixed2 -eq $clean))

