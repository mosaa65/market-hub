# ============================================================================
# docker-db-manage.ps1 — إدارة كاملة للقطات (الصور) المحفوظة من قاعدة دوكر
# ============================================================================
# عرض كل اللقطات | حذف | استعادة | تنظيف | حالة دوكر — من نافذة واحدة.
#
# الاستخدام:
#   powershell -ExecutionPolicy Bypass -File scripts\docker-db-manage.ps1                 # عرض كل شيء
#   powershell -File scripts\docker-db-manage.ps1 -Action restore -Name vortex_db_snapshot_20261113_090000.sql.gz
#   powershell -File scripts\docker-db-manage.ps1 -Action delete -Name vortex_db_snapshot_20261113_090000.sql.gz
#   powershell -File scripts\docker-db-manage.ps1 -Action prune -Keep 5                   # حذف الأقدم وترك آخر 5
#   powershell -File scripts\docker-db-manage.ps1 -Action docker                          # حاويات/صور/أحجام دوكر
#
# الاستعادة تعيد النظام كما كان وقت اللقطة: يستبدل كل بيانات القاعدة الحالية
# بمحتوى اللقطة (--clean --if-exists داخل الملف نفسه يُسقط ويُعيد إنشاء).
# ============================================================================

param(
  [ValidateSet("list", "delete", "restore", "prune", "docker")]
  [string]$Action = "list",
  [string]$Name = "",
  [int]$Keep = 5,
  [string]$OutDir = "C:\Backups\VortexDB",
  [string]$Container = "vortex-erp-premium-db",
  [string]$DbUser = "postgres",
  [string]$Database = "postgres"
)

$ErrorActionPreference = "Stop"

function Find-Docker {
  $p = Get-Command docker -ErrorAction SilentlyContinue
  if (-not $p) {
    $candidate = "$env:ProgramFiles\Docker\Docker\resources\bin\docker.exe"
    if (Test-Path $candidate) { return $candidate }
    Write-Host "X دوكر غير موجود في PATH." -ForegroundColor Red
    exit 1
  }
  return "docker"
}
$docker = Find-Docker

function Show-Snapshots {
  Write-Host "`n== لقطات قاعدة البيانات في: $OutDir ==" -ForegroundColor Cyan
  if (-not (Test-Path $OutDir)) {
    Write-Host "  (لا يوجد مجلد لقطات بعد — نفّذ docker-db-snapshot.ps1 لإنشاء أول لقطة)"
    return
  }
  $snaps = Get-ChildItem -Path $OutDir -Filter "vortex_db_snapshot_*.sql.gz" |
    Sort-Object LastWriteTime -Descending
  if ($snaps.Count -eq 0) {
    Write-Host "  (لا لقطات محفوظة حتى الآن)"
    return
  }
  $i = 0
  foreach ($s in $snaps) {
    $i++
    $latest = if ($i -eq 1) { "  ← الأحدث" } else { "" }
    Write-Host ("  [{0}] {1}  {2:N2} MB  {3}{4}" -f $i, $s.Name, ($s.Length / 1MB), $s.LastWriteTime, $latest) -ForegroundColor $(if ($i -eq 1) { "Green" } else { "White" })
  }
  Write-Host "`n  الإجمالي: $($snaps.Count) لقطة"
}

function Get-SnapshotPath([string]$n) {
  if (-not $n) { Write-Host "X حدد -Name <اسم الملف>" -ForegroundColor Red; exit 1 }
  $p = Join-Path $OutDir $n
  if (-not (Test-Path $p)) { Write-Host "X الملف غير موجود: $p" -ForegroundColor Red; exit 1 }
  return $p
}

switch ($Action) {

  "list" {
    Show-Snapshots
  }

  "delete" {
    $p = Get-SnapshotPath $Name
    $confirm = Read-Host "حذف $Name نهائياً؟ (نعم/لا)"
    if ($confirm -ne "نعم") { Write-Host "أُلغي."; exit 0 }
    Remove-Item $p -Force
    Write-Host "OK حُذفت: $Name" -ForegroundColor Green
    Show-Snapshots
  }

  "prune" {
    $snaps = Get-ChildItem -Path $OutDir -Filter "vortex_db_snapshot_*.sql.gz" |
      Sort-Object LastWriteTime -Descending
    if ($snaps.Count -le $Keep) {
      Write-Host "لا شيء للحذف — العدد ($($snaps.Count)) ضمن الحد ($Keep)."
      exit 0
    }
    $old = $snaps | Select-Object -Skip $Keep
    foreach ($f in $old) {
      Remove-Item $f.FullName -Force
      Write-Host "  حُذفت: $($f.Name)"
    }
    Write-Host "OK تنظيف — بقي آخر $Keep لقطات." -ForegroundColor Green
    Show-Snapshots
  }

  "restore" {
    $p = Get-SnapshotPath $Name
    Write-Host "`n⚠️  الاستعادة ستستبدل كل بيانات قاعدة '$Database' في الحاوية '$Container'" -ForegroundColor Yellow
    Write-Host "    بمحتوى اللقطة: $Name" -ForegroundColor Yellow
    $confirm = Read-Host "اكتب: استعد للتأكيد"
    if ($confirm -ne "استعد") { Write-Host "أُلغيت الاستعادة."; exit 0 }

    # فك الضغط في ملف مؤقت
    $tmpSql = Join-Path $env:TEMP ([IO.Path]::GetFileNameWithoutExtension($p))
    Write-Host "1/2 فك الضغط..."
    $gz = [IO.File]::OpenRead($p)
    $out = [IO.File]::Create($tmpSql)
    $gzip = New-Object System.IO.Compression.GZipStream($gz, [System.IO.Compression.CompressionMode]::Decompress)
    $gzip.CopyTo($out); $gzip.Dispose(); $out.Dispose(); $gz.Dispose()

    Write-Host "2/2 ضخ اللقطة داخل قاعدة '$Database' في الحاوية '$Container'..."
    Get-Content $tmpSql -Raw | & $docker exec -i $Container psql -U $DbUser -d $Database -v ON_ERROR_STOP=0
    Remove-Item $tmpSql -Force -ErrorAction SilentlyContinue
    Write-Host "`nOK اكتملت الاستعادة من: $Name" -ForegroundColor Green
    Write-Host "  ملاحظة: أعد تشغيل واجهة النظام حتى تُحدَّث الجلسات والكاش."
  }

  "docker" {
    Write-Host "`n== حاويات دوكر العاملة ==" -ForegroundColor Cyan
    & $docker ps --format "table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}"
    Write-Host "`n== الصور (Images) ==" -ForegroundColor Cyan
    & $docker images --format "table {{.Repository}}\t{{.Tag}}\t{{.Size}}\t{{.CreatedSince}}"
    Write-Host "`n== الأحجام (Volumes) ==" -ForegroundColor Cyan
    & $docker volume ls --format "table {{.Name}}\t{{.Driver}}"
    Write-Host "`n== فحص صحة قاعدة البيانات ==" -ForegroundColor Cyan
    & $docker exec $Container pg_isready -U $DbUser -d $Database
  }
}
