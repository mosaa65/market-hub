 $ErrorActionPreference = 'Continue'
$composeArgs = @(
  '--project-name', 'vortex-erp',
  '--env-file', 'deploy/.env.local-production',
  '-f', 'deploy/compose.production.yaml',
  '-f', 'deploy/compose.local-production.override.yaml'
)
Set-Location 'C:\Users\PC\Desktop\market-hup'
Write-Output "=== BUILD START $(Get-Date) ==="
docker compose @composeArgs build --pull=false app backend backup-worker
Write-Output "=== BUILD EXIT: $LASTEXITCODE ==="
if ($LASTEXITCODE -eq 0) {
  docker compose @composeArgs --profile backup up -d --pull never --wait
  Write-Output "=== UP EXIT: $LASTEXITCODE ==="
  docker compose @composeArgs --profile backup restart
  Write-Output "=== RESTART EXIT: $LASTEXITCODE ==="
  docker compose @composeArgs --profile backup ps
}
Write-Output "=== DONE $(Get-Date) ==="
