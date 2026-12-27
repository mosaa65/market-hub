#!/usr/bin/env bash
# E10: يجهّز قاعدة PostgreSQL فارغة لرحلات الخزينة والعملات طرفاً لطرف:
#   حد أدنى من مخطط Supabase ← رقع إعادة البناء ← كل الهجرات بالترتيب ← بذور النظام.
#
# الاستخدام (القاعدة يجب أن تكون فارغة، والمستخدم superuser، والترميز UTF8):
#   createdb -E UTF8 -T template0 erp_e2e
#   E2E_DATABASE_URL="postgresql://postgres@localhost:5432/erp_e2e" bash e2e/db/bootstrap.sh
set -euo pipefail
: "${E2E_DATABASE_URL:?اضبط E2E_DATABASE_URL على قاعدة اختبار فارغة}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
run() { psql "$E2E_DATABASE_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }
strip_bom() { sed '1s/^\xEF\xBB\xBF//' "$1" > "$2"; }

DB_NAME="$(psql "$E2E_DATABASE_URL" -X -Atc 'SELECT current_database()')"
echo "• مخطط Supabase الأدنى → $DB_NAME"
run -f "$ROOT/e2e/db/supabase-shim.sql"
run -c "ALTER DATABASE \"$DB_NAME\" SET search_path TO public, extensions"

echo "• رقع إعادة البناء (ما يغطيه المخطط الأدنى يُتجاوز)"
psql "$E2E_DATABASE_URL" -X -q -f "$ROOT/scripts/db/db-rebuild-patches.sql" >/dev/null 2>&1 || true

# هجرة 20261216000001 تشترط وجود حاوية tenant-backups (مصدرها بذرة الحاويات).
strip_bom "$ROOT/supabase/seeds/01_system/13_storage_buckets.sql" "$TMP/b.sql"
run -1 -f "$TMP/b.sql" >/dev/null

echo "• الهجرات"
count=0
for f in $(ls "$ROOT/supabase/migrations" | grep -E '^[0-9]+_.*\.sql$' | sort); do
  strip_bom "$ROOT/supabase/migrations/$f" "$TMP/m.sql"
  # هذه الهجرة تفتح BEGIN بنفسها؛ نشغّلها داخل معاملتنا الواحدة.
  if [ "$f" = "20261129000001_restore_expense_read_and_management_rpc.sql" ]; then
    sed -i '0,/^BEGIN;/s/^BEGIN;//' "$TMP/m.sql"
  fi
  if ! out=$(run -1 -f "$TMP/m.sql" 2>&1); then
    echo "✖ فشلت الهجرة $f"; echo "$out" | grep -E 'ERROR|LINE' | head -5; exit 1
  fi
  count=$((count + 1))
done
echo "  $count هجرة"

echo "• بذور النظام (01_system)"
for f in $(ls "$ROOT/supabase/seeds/01_system" | grep -E '\.sql$' | sort); do
  # مدراء المنصة يعتمدون على قيود auth الكاملة في Supabase؛ غير لازمين للرحلات.
  [ "$f" = "06_platform_admins.sql" ] && continue
  strip_bom "$ROOT/supabase/seeds/01_system/$f" "$TMP/s.sql"
  run -f "$TMP/s.sql" >/dev/null
done
echo "✔ القاعدة جاهزة: E2E_DATABASE_URL=… npm run test:e2e:treasury"
