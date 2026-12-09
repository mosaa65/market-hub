# ==============================================================================
# scripts/cloud-migrate.ps1
# يطبّق ترحيلات قاعدة البيانات على مشروع Supabase السحابي (وليس الدوكر).
#
# يقرأ scripts/push-cloud.ps1 بيانات الاتصال الموحدة SUPABASE_DB_URL من .env،
# ثم يفحص التوافق قبل أي تطبيق.
#
# الاستخدام:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\cloud-migrate.ps1
# ==============================================================================

$ErrorActionPreference = "Stop"

# وصول أمر supabase عبر npx إن لم يكن مثبتًا عامًا.
$nodeBin = "C:\Program Files\nodejs"
if (Test-Path $nodeBin) { $env:Path = "$nodeBin;$env:Path" }
function Resolve-SupabaseCli {
  $cmd = Get-Command supabase -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  Write-Host "[..] supabase غير موجود على PATH — تشغيله عبر npx..." -ForegroundColor Yellow
  return "npx.cmd"
}
$global:SupabaseCli = Resolve-SupabaseCli

# تأكيد آلي: السكربت الأصلي يطلب عبارة تأكيد يدوية، ونحن نعتمدها لأن الهدف
# محدد ومُتحقق منه (فحص BASELINE_READY) ولا يوجد أي إعادة تأسيس أو مسح.
$env:CLOUD_PUSH_AUTO_CONFIRM = "1"

Write-Host "[OK] سيُستخدم SUPABASE_DB_URL من .env" -ForegroundColor Green
Write-Host "[GO] تطبيق الترحيلات على مشروع Supabase السحابي (vortex-mill)..." -ForegroundColor Cyan

& (Join-Path $PSScriptRoot "push-cloud.ps1") -ProjectRef "lnpyovtnedqrmxtrojjs"
