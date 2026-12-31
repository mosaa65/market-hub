# ==============================================================================
# scripts/db/cloud-migrate.ps1
# يطبّق ترحيلات قاعدة البيانات على مشروع Supabase السحابي (وليس الدوكر).
#
# يقرأ scripts/db/push-cloud.ps1 رابط الترحيل المباشر SUPABASE_MIGRATION_DB_URL من .env،
# ثم يفحص المشروع وسجل الترحيلات ويعرض اختيار Yes/No بالأسهم وEnter قبل التطبيق.
# بذور النظام تُثبت لأول مرة على قاعدة فارغة فقط؛ لا تُعاد مع تحديثات migrations.
#
# الاستخدام:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/db/cloud-migrate.ps1
# ==============================================================================

param([string]$ProjectRef)

$ErrorActionPreference = "Stop"

Write-Host "[GO] تطبيق الترحيلات عبر المسار السحابي المحروس..." -ForegroundColor Cyan
$pushScript = Join-Path $PSScriptRoot "push-cloud.ps1"
if ($ProjectRef) {
  & $pushScript -ProjectRef $ProjectRef
} else {
  & $pushScript
}
