# Rebuild app + backend images and restart containers (local production compose)
$ErrorActionPreference = 'Continue'
Set-Location 'C:\Users\PC\Desktop\market-hup'

$composeArgs = @(
  '--project-name', 'vortex-erp',
  '--env-file', 'deploy/.env.local-production',
  '-f', 'deploy/compose.production.yaml',
  '-f', 'deploy/compose.local-production.override.yaml'
)

$log = 'C:\Users\PC\Desktop\market-hup\.output\docker-rebuild.log'
"=== build start $(Get-Date) ===" | Out-File $log -Encoding utf8

docker compose @composeArgs build --pull=false app backend *>> $log
"build exit: $LASTEXITCODE" | Out-File $log -Append -Encoding utf8
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

docker compose @composeArgs up -d --pull never --wait app backend *>> $log
"up exit: $LASTEXITCODE" | Out-File $log -Append -Encoding utf8
exit $LASTEXITCODE
