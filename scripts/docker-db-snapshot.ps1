# ============================================================================
# docker-db-snapshot.ps1 — لقطة قاعدة بيانات كاملة من حاوية دوكر (5 نسخ متدورة)
# ============================================================================
# ماذا يفعل؟
#   1) يأخذ pg_dump كامل من قاعدة بيانات PostgreSQL داخل حاوية دوكر
#      (مخطط + بيانات كل الجداول + أدوار النظام) — هذه لقطة حقيقية
#      "تعيد النظام كما كان" على مستوى قاعدة البيانات.
#   2) يحفظها في مجلد على جهازك (C:\Backups\VortexDB افتراضياً).
#   3) يبقي فقط آخر 5 نسخ ويحذف الأقدم تلقائياً.
#
# الاستخدام (نافذة PowerShell عادية على الجهاز المضيف):
#   powershell -ExecutionPolicy Bypass -File scripts\docker-db-snapshot.ps1
# أو بمتغيرات مخصصة:
#   powershell -File scripts\docker-db-snapshot.ps1 -Container supabase_db_vortex -Keep 5 -OutDir "D:\Backups\Vortex"
#
# جدولته التلقائية على ويندوز (مهمة مجدولة كل 12 ساعة مثلاً):
#   schtasks /Create /TN "Vortex DB Snapshot" /SC HOUR /MO 12 /TR ^
#     "powershell -ExecutionPolicy Bypass -File C:\path\to\docker-db-snapshot.ps1" /RU SYSTEM
#
# الاستعادة من لقطة (على الجهاز المضيف):
#   Get-Content .\vortex_db_snapshot_YYYYMMDD_HHMMSS.sql.gz -Raw | docker exec -i <CONTAINER> psql -U postgres -d postgres
#   أو فك الضغط أولاً ثم: psql -f الملف
# ============================================================================

param(
  # اسم حاوية قاعدة البيانات في دوكر (غيّره لاسم حاويتك الفعلي)
  [string]$Container = "supabase_db_vortex",
  # مستخدم قاعدة البيانات داخل الحاوية
  [string]$DbUser = "postgres",
  # اسم قاعدة البيانات
  [string]$Database = "postgres",
  # كم نسخة نحتفظ (افتراضي 5 كما طلبت)
  [int]$Keep = 5,
  # مجلد الحفظ على الجهاز المضيف
  [string]$OutDir = "C:\Backups\VortexDB",
  # إضافة نسخة من حجم تخزين Supabase Storage (ملفات الحاوية السحابية) اختيارياً
  [switch]$IncludeStorageVolume,
  # اسم حجم التخزين (volume) الخاص بـ storage-api إن فُعل -IncludeStorageVolume
  [string]$StorageVolume = "supabase_storage_vortex"
)

$ErrorActionPreference = "Stop"

# ── فحوص مسبقة ──────────────────────────────────────────────────────────────
Write-Host "== لقطة قاعدة بيانات Vortex من دوكر ==" -ForegroundColor Cyan

$dockerOk = Get-Command docker -ErrorAction SilentlyContinue
if (-not $dockerOk) {
  Write-Host "X غير قادر على العثور على دوكر. تأكد أنه يعمل ومثبت." -ForegroundColor Red
  exit 1
}

$running = docker ps --filter "name=$Container" --format "{{.Names}}" 2>$null
if (-not $running) {
  Write-Host "X الحاوية '$Container' غير موجودة أو غير مشغلة." -ForegroundColor Red
  Write-Host "  اعرض الحاويات بـ: docker ps --format '{{.Names}}'"
  Write-Host "  ثم أعد التشغيل بـ -Container <الاسم-الصحيح>" -ForegroundColor Yellow
  exit 1
}

# ── تجهيز مجلد الحفظ ────────────────────────────────────────────────────────
if (-not (Test-Path $OutDir)) {
  New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
  Write-Host "أُنشئ مجلد الحفظ: $OutDir"
}

$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$snapPath = Join-Path $OutDir "vortex_db_snapshot_$stamp.sql"

# ── 1) التفريغ الكامل (pg_dump من داخل الحاوية إلى ملف على المضيف) ──────────
Write-Host "1/3 جارٍ تفريغ قاعدة البيانات من الحاوية '$Container'..." -ForegroundColor Cyan
try {
  docker exec $Container pg_dump -U $DbUser -d $Database --clean --if-exists > $snapPath
  if ($LASTEXITCODE -ne 0) { throw "فشل pg_dump (رمز $LASTEXITCODE)" }
} catch {
  Write-Host "X فشل التفريغ: $_" -ForegroundColor Red
  exit 1
}

# ── 2) ضغط اللقطة ────────────────────────────────────────────────────────────
Write-Host "2/3 جارٍ الضغط..." -ForegroundColor Cyan
$gzPath = "$snapPath.gz"
# ضغط عبر .NET (متوافق مع PowerShell 5.1 بلا أدوات خارجية)
$bytes = [System.IO.File]::ReadAllBytes($snapPath)
$ms = New-Object System.IO.MemoryStream
$gz = New-Object System.IO.Compression.GZipStream($ms, [System.IO.Compression.CompressionLevel]::Optimal)
$gz.Write($bytes, 0, $bytes.Length); $gz.Close()
[System.IO.File]::WriteAllBytes($gzPath, $ms.ToArray())
Remove-Item $snapPath -Force
$sizeMB = [math]::Round((Get-Item $gzPath).Length / 1MB, 2)
Write-Host "   تم: $gzPath ($sizeMB MB)"

# ── 3) نسخة اختيارية من حجم تخزين الملفات (Supabase Storage) ────────────────
if ($IncludeStorageVolume) {
  Write-Host "(اختياري) جارٍ نسخ حجم التخزين '$StorageVolume'..." -ForegroundColor Cyan
  try {
    $volPath = Join-Path $OutDir "storage_volume_$stamp.tar"
    docker run --rm -v "${StorageVolume}:/data" -v "${OutDir}:/backup" alpine `
      sh -c "tar czf /backup/$(Split-Path $volPath -Leaf) -C /data ."
    if ($LASTEXITCODE -eq 0) { Write-Host "   تم: $volPath" }
  } catch {
    Write-Host "! تعذر نسخ حجم التخزين: $_" -ForegroundColor Yellow
  }
}

# ── 4) سياسة الاحتفاظ: إبقاء آخر N نسخ فقط ──────────────────────────────────
Write-Host "4/4 تطبيق الاحتفاظ: إبقاء آخر $Keep نسخ..." -ForegroundColor Cyan
$snaps = Get-ChildItem -Path $OutDir -Filter "vortex_db_snapshot_*.sql.gz" |
  Sort-Object LastWriteTime -Descending
if ($snaps.Count -gt $Keep) {
  $old = $snaps | Select-Object -Skip $Keep
  foreach ($f in $old) {
    Remove-Item $f.FullName -Force
    Write-Host "   حُذفت نسخة قديمة: $($f.Name)"
  }
}

Write-Host ""
Write-Host "OK تمت اللقطة بنجاح — النسخ الحالية:" -ForegroundColor Green
Get-ChildItem -Path $OutDir -Filter "vortex_db_snapshot_*.sql.gz" |
  Sort-Object LastWriteTime -Descending |
  ForEach-Object { Write-Host ("   {0}  ({1:N2} MB)" -f $_.Name, ($_.Length / 1MB)) }
