$j = Get-Content $env:TEMP\vitest2.json -Raw | ConvertFrom-Json
Write-Output "success: $($j.success) failedTests: $($j.numFailedTests) passed: $($j.numPassedTests)"
$j.testResults | ForEach-Object {
  $_.assertionResults | Where-Object { $_.status -eq 'failed' } | ForEach-Object {
    Write-Output "== $($_.fullName)"
    $msg = $_.failureMessages | Select-Object -First 1
    if ($msg.Length -gt 800) { Write-Output $msg.Substring(0, 800) } else { Write-Output $msg }
  }
}
