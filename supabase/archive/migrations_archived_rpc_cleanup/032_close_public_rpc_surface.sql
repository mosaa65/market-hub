-- المرحلة 13.2 (جزء 2-ج) — الإقفال: صفر سطح RPC عام
--
-- بعد نقل نطاق الطحن/العهدة (012) إلى الباك اند، لم يبق في الواجهة أي نداء
-- `supabase.rpc(...)` (تحقق آلي: صفر). هذا الترحيل:
--  1. يجعل rpc_allowlist() **فارغة** — لا اسم يُدعى عبر PostgREST.
--  2. يسحب EXECUTE من authenticated وanon وPUBLIC على **كل** دوال public،
--     استثناءين فقط ضروريان لدوال القاعدة:
--       • دوال المشغلات (تستدعيها المحركات بصلاحية المالك، فلا تحتاج منحاً)؛
--       • دوال سياسات RLS التي تُستدعى مباشرة في POLICY (نصياً) — تبقى
--         لـ authenticated لأن Policy يُنفّذ بصلاحية المستدعي.
--  3. يُسقط دوال الطحن/العهدة (بكل overloads) بعد تحقق أن المخطط لا يعتمد
--     عليها (views/constraints). تُترك الدوال المرجعية الثلاث البسيطة
--     (custody_balance/grain_items/output_items) إلا إن كانت بلا مستخدم.
--  4. يُسقط مساعدات المصاريف 010 المتبقية إن لم يعد لها مستدعٍ.
--  5. يُبقي جسور الباك اند (post_stock_delta، create_journal_entry، …) حيّة
--     تحت service_role فقط — لا يُمنح منه شيء لـ authenticated.
--  6. يمنح service_role EXECUTE صريحاً على كل دوال public.
--
-- Rollback: أعد تنفيذ migrations 029 ثم 030 ثم 031 بالترتيب (كلها idempotent)،
-- مع إعادة بناء الدوال المحذوفة من تعريفاتها المحفوظة في git history قبل 032.
-- ⚠️ الترحيل يفقد سطح الترحيلات القديمة بالتصميم: أي عميل خارج هذا المستودع
-- كان ينادي RPC مباشرة سيتوقف — وهذا هو هدف المرحلة (Middleware/BE هو المصدر).

CREATE OR REPLACE FUNCTION public.rpc_allowlist() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT ARRAY[]::text[];
$$;

DO $$
DECLARE
  v_fn record;
  v_dropped int := 0;
  v_revoked int := 0;
  v_keep_policy text[];
  v_drop_names text[] := ARRAY[
    -- الطحن والعهدة (منقولة إلى backend/milling)
    'custody_intake', 'custody_intake_multi',
    'custody_milling', 'custody_milling_multi',
    'custody_deliver', 'custody_adjust', 'custody_adjustment',
    'custody_delivery', 'custody_balances', 'custody_link_invoice',
    'custody_grain_items', 'custody_output_items', 'custody_balance',
    'create_milling_service_document', 'create_milling_service_document_multi',
    'create_milling_service_document_multi_priced',
    'milling_document_process', 'milling_document_delivery',
    'consume_internal_supplies',
    'milling_custody_intake', 'milling_custody_issue_milling',
    'milling_custody_deliver', 'milling_custody_adjust',
    -- مساعدات المصاريف 010 التي بقي لها مستدعٍ من دورة الحياة — تُسقط فقط
    -- إن كانت بلا مستدعٍ SQL (الفحص أدناه يفعل ذلك شرطياً)
    'expense_can', 'expense_role_rank', 'save_expense_dimension'
  ];
BEGIN
  -- دوال تُستدعى نصياً داخل سياسات RLS: تبقى لـ authenticated.
  SELECT array_agg(DISTINCT m[1]) INTO v_keep_policy
    FROM pg_policies p,
         LATERAL regexp_matches(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, ''),
                                '([a-z_][a-z0-9_]*)\s*\(', 'g') AS m
   WHERE p.schemaname = 'public';

  -- (2) سحب كل سطح التنفيذ من authenticated/anon/PUBLIC عدا دوال السياسات.
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig, p.proname AS name
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prokind = 'f'
       AND NOT (p.proname = ANY (coalesce(v_keep_policy, ARRAY[]::text[])))
  LOOP
    EXECUTE 'REVOKE EXECUTE ON FUNCTION ' || v_fn.sig || ' FROM PUBLIC, anon, authenticated';
    v_revoked := v_revoked + 1;
  END LOOP;

  -- (3) إسقاط دوال الطحن (كل overloads) بعد التأكد أنها بلا مستدع داخلي.
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig, p.proname AS name
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prokind = 'f'
       AND p.proname = ANY (v_drop_names)
       AND NOT (p.proname = ANY (coalesce(v_keep_policy, ARRAY[]::text[])))
       AND NOT EXISTS (
         SELECT 1 FROM pg_proc c
          WHERE c.pronamespace = 'public'::regnamespace
            AND c.oid <> p.oid
            AND c.proname <> p.proname
            AND pg_get_functiondef(c.oid) ~ ('\m' || p.proname || '\m')
       )
       AND NOT EXISTS (
         SELECT 1
           FROM pg_depend d
          WHERE d.refobjid = p.oid
            AND d.classid = 'pg_proc'::regclass
            AND d.objid <> p.oid
       )
  LOOP
    EXECUTE 'DROP FUNCTION ' || v_fn.sig;
    v_dropped := v_dropped + 1;
  END LOOP;

  -- (6) service_role: الجسور تعمل داخلياً بلا سطح عام.
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind = 'f'
  LOOP
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || v_fn.sig || ' TO service_role';
  END LOOP;

  RAISE NOTICE 'Phase 13.2c: % revokes, % milling functions dropped. Policy fns kept: %',
    v_revoked, v_dropped, coalesce(array_to_string(v_keep_policy, ','), '(none)');
END $$;

-- أعد تحميل مخطط PostgREST حتى يرى السطح الجديد.
NOTIFY pgrst, 'reload schema';
