-- يتحقق من أن خط الأساس قابل لإعادة التطبيق فوق بقايا محاولة reset سابقة،
-- ويطبع أي كائن لن يقبل إعادة الإنشاء. يُشغّل على قاعدة سحابية عبر:
--   supabase db query --linked -f scripts/archive/diagnostics/audit-baseline-idempotency.sql
--
-- لا يُغيّر شيئاً — استعلامات قراءة فقط.

-- (1) sequences التي كان إنشاؤها غير idempotent في الملفات (فشل 42P07)
SELECT 'sequence-needs-if-not-exists' AS issue,
       c.relname AS object,
       'already exists and would break the next reset' AS detail
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relkind = 'S'
   AND c.relname IN (
     'customer_payment_seq', 'supplier_payment_seq',
     'stock_opening_seq', 'stock_adjustment_seq',
     'opening_balance_seq', 'stock_transfer_seq'
   );

-- (2) أي جدول في public موجود ومع ذلك يعيد CREATE TABLE بلا IF NOT EXISTS
SELECT 'table-created-twice-risk' AS issue, c.relname AS object
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
 ORDER BY 2;

-- (3) دوال public التي بلا EXECUTE لـ service_role (يجب أن تكون صفراً بعد 018)
SELECT 'function-without-service-role' AS issue,
       p.oid::regprocedure::text AS object
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.prokind = 'f'
   AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE');

-- (4) دوال ممنوحة لـ anon (يجب أن تكون صفراً)
SELECT 'anon-executable-function' AS issue,
       p.oid::regprocedure::text AS object
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.prokind = 'f'
   AND has_function_privilege('anon', p.oid, 'EXECUTE');

-- (5) مشغّلات تشير إلى دوال trigger غير موجودة (فشل "function does not exist")
SELECT 'trigger-function-missing' AS issue,
       t.tgname AS object,
       c.relname AS detail
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_proc p ON p.oid = t.tgfoid
 WHERE n.nspname = 'public'
   AND NOT t.tgisinternal
   AND p.pronamespace <> 'public'::regnamespace;

-- (6) سجل الترحيلات كما سجّله Supabase CLI
SELECT 'migration-row' AS issue, version::text AS object, name
  FROM supabase_migrations.schema_migrations
 ORDER BY version;
