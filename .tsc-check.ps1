$env:Path = [System.Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [System.Environment]::GetEnvironmentVariable('Path','User')
Set-Location C:\Users\mousa\Desktop\project\market-hup
npx tsc --noEmit -p tsconfig.json
if ($?) { Write-Output "TSC-OK" } else { Write-Output "TSC-FAIL" }
