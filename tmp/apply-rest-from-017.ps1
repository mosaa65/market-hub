Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

# Resume from 017 onward (001..016 already applied and recorded).
$done = @('001','002','003','004','005','006','007','008','009','010','011','012','013','014','015','016')

$migrations = Get-ChildItem (Join-Path $RepoRoot "supabase/migrations") -Filter "*.sql" |
    Where-Object { $_.BaseName -match '^\d+_' } | Sort-Object Name

foreach ($mig in $migrations) {
    $ver = ($mig.BaseName -split "_", 2)[0]
    if ($done -contains $ver) { continue }
    $dest = "/tmp/mig_$($mig.Name)"
    & docker cp $mig.FullName vortex-erp-premium-db:$dest | Out-Null
    Write-Host "== Applying $($mig.Name) ==" -ForegroundColor Cyan
    & docker exec vortex-erp-premium-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -f $dest 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Migration $($mig.Name) FAILED - error output:" -ForegroundColor Red
        & docker exec vortex-erp-premium-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -f $dest 2>&1 | Select-Object -Last 6
        throw "Migration $($mig.Name) FAILED."
    }
    & docker exec vortex-erp-premium-db psql -U supabase_admin -d postgres -c "INSERT INTO supabase_migrations.schema_migrations(version, statements, name) VALUES ('$ver', '{}', '$($mig.BaseName)');" | Out-Null
    & docker exec vortex-erp-premium-db rm -f $dest | Out-Null
}
Write-Host "ALL MIGRATIONS APPLIED." -ForegroundColor Green
& docker exec vortex-erp-premium-db psql -U supabase_admin -d postgres -Atqc "SELECT count(*) FROM supabase_migrations.schema_migrations"
