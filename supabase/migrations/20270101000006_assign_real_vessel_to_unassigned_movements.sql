-- ============================================================================
-- 20270101000006_assign_real_vessel_to_unassigned_movements.sql
-- إسناد الحركات «غير المسندة لوعاء» إلى وعائها الحقيقي
-- ----------------------------------------------------------------------------
-- المشكلة: بعض العمليات (تحصيلات، سداد موردين، مصروفات، مرتجعات، سندات…)
-- حُفظت وعمودا cashbox_id و bank_account_id فارغان، مع أن الخادم رحّل قيدها
-- فعليًا على حساب وعاء محدد (resolve_document_settlement_account يختار حساب
-- التسوية من إعداد طريقة الدفع ثم الوعاء الافتراضي للقناة). لذلك كانت تظهر في
-- الخزينة «غير مسندة لوعاء» ولا تدخل كشف الصندوق/البنك الذي تأثر بها فعلًا.
--
-- الحل:
--   1) دالة resolve_movement_vessel(method, method_id): تحسب رمز الحساب الذي
--      يُرحَّل عليه المستند بنفس دالة الخادم، ثم تعيد الوعاء الذي يملك هذا
--      الحساب (صندوق أو بنك أو محفظة). الآجل والمجزأ والشيكات لا وعاء لها.
--   2) زناد BEFORE INSERT على جداول الحركات: إن جاء الصف بلا وعاء
--      وطريقة دفعه لها وعاء، يُملأ الوعاء الحقيقي تلقائيًا فلا تتكرر المشكلة.
--   3) تعبئة تاريخية للصفوف القائمة (مع تعطيل الزنادات الأخرى أثناء التعبئة
--      حتى لا يُعاد ترحيل قيود أو تتغير طوابع التعديل).
--   لا يُنشأ أي قيد جديد ولا يتغير رصيد في الأستاذ: نحن نصحّح «الوسم» فقط
--   ليطابق القيد المرحّل أصلًا.
-- ============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.resolve_movement_vessel(
  p_method text,
  p_method_id text DEFAULT NULL
)
RETURNS TABLE (cashbox_id uuid, bank_account_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_method text := lower(btrim(coalesce(p_method, '')));
  v_method_id text := lower(btrim(coalesce(p_method_id, '')));
  v_code text;
  v_account_id uuid;
BEGIN
  IF v_method IN ('', 'credit', 'split', 'cheque') AND v_method_id IN ('', 'credit', 'split', 'cheque') THEN
    RETURN;
  END IF;

  -- نفس الحساب الذي يرحّل عليه الخادم المستند بلا وعاء صريح.
  BEGIN
    v_code := public.resolve_document_settlement_account(
      nullif(v_method, ''), NULL, NULL, nullif(v_method_id, '')
    );
  EXCEPTION WHEN OTHERS THEN
    v_code := NULL;
  END;
  IF v_code IS NULL THEN
    RETURN;
  END IF;

  SELECT a.id INTO v_account_id FROM public.accounts a WHERE a.code = v_code;
  IF v_account_id IS NULL THEN
    RETURN;
  END IF;

  -- الوعاء الذي يملك هذا الحساب؛ عند الاشتراك (حسابات تجميعية قديمة) يُقدَّم الافتراضي ثم النشط.
  RETURN QUERY
  SELECT v.cashbox_id, v.bank_account_id
    FROM (
      SELECT c.id AS cashbox_id, NULL::uuid AS bank_account_id,
             c.is_default, c.is_active, c.created_at
        FROM public.cashboxes c
       WHERE c.account_id = v_account_id
      UNION ALL
      SELECT NULL::uuid, b.id, b.is_default, b.is_active, b.created_at
        FROM public.company_bank_accounts b
       WHERE b.account_id = v_account_id
    ) v
   ORDER BY v.is_default DESC, v.is_active DESC, v.created_at ASC
   LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_movement_vessel(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_movement_vessel(text, text) TO authenticated, service_role;

-- زناد عام: يقرأ اسم عمود طريقة الدفع من وسيط الزناد.
CREATE OR REPLACE FUNCTION public.trg_assign_real_vessel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_row jsonb := to_jsonb(NEW);
  v_method text := v_row ->> TG_ARGV[0];
  v_method_id text := CASE WHEN v_row ? 'payment_method_id' THEN v_row ->> 'payment_method_id' END;
  v_cashbox uuid;
  v_bank uuid;
BEGIN
  IF (v_row ->> 'cashbox_id') IS NOT NULL OR (v_row ->> 'bank_account_id') IS NOT NULL THEN
    RETURN NEW;
  END IF;
  SELECT r.cashbox_id, r.bank_account_id INTO v_cashbox, v_bank
    FROM public.resolve_movement_vessel(v_method, v_method_id) r;
  IF v_cashbox IS NULL AND v_bank IS NULL THEN
    RETURN NEW;
  END IF;
  NEW := jsonb_populate_record(
    NEW,
    jsonb_build_object('cashbox_id', v_cashbox, 'bank_account_id', v_bank)
  );
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  -- (الجدول، عمود طريقة الدفع، شرط أن للحركة أثرًا نقديًا)
  v_targets text[][] := ARRAY[
    ARRAY['customer_payments',        'payment_method', 'true'],
    ARRAY['customer_payment_splits',  'method',         'true'],
    ARRAY['sales_invoices',           'payment_method', 'coalesce(paid,0) > 0'],
    ARRAY['purchase_invoices',        'payment_method', 'coalesce(paid,0) > 0'],
    ARRAY['supplier_payments',        'payment_method', 'true'],
    ARRAY['expenses',                 'payment_method', 'true'],
    ARRAY['expense_payments',         'payment_method', 'true'],
    ARRAY['sales_returns',            'refund_method',  'true'],
    ARRAY['purchase_returns',         'refund_method',  'true'],
    ARRAY['supplier_refunds',         'payment_method', 'true'],
    ARRAY['treasury_vouchers',        'payment_method', 'true'],
    ARRAY['owner_drawings',           'payment_method', 'true']
  ];
  v_t text[];
  v_table text;
  v_method_col text;
  v_cond text;
  v_has_paid boolean;
  v_count bigint;
BEGIN
  FOREACH v_t SLICE 1 IN ARRAY v_targets LOOP
    v_table := v_t[1];
    v_method_col := v_t[2];
    v_cond := v_t[3];

    -- نتخطى الجداول/الأعمدة غير الموجودة في هذه النسخة.
    IF (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = v_table
           AND column_name IN ('cashbox_id', 'bank_account_id', v_method_col)) < 3 THEN
      RAISE NOTICE 'إسناد الأوعية: تخطي % (أعمدة الوعاء أو الطريقة غير موجودة)', v_table;
      CONTINUE;
    END IF;
    IF v_cond <> 'true' THEN
      SELECT EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_schema = 'public' AND table_name = v_table AND column_name = 'paid')
        INTO v_has_paid;
      IF NOT v_has_paid THEN v_cond := 'true'; END IF;
    END IF;

    -- (1) الزناد للحركات الجديدة
    EXECUTE format('DROP TRIGGER IF EXISTS trg_assign_real_vessel ON public.%I', v_table);
    EXECUTE format(
      'CREATE TRIGGER trg_assign_real_vessel BEFORE INSERT
         ON public.%I FOR EACH ROW EXECUTE FUNCTION public.trg_assign_real_vessel(%L)',
      v_table, v_method_col
    );

    -- (2) التعبئة التاريخية بلا إطلاق زنادات الترحيل/التعديل
    -- Supabase السحابي يمنع session_replication_role (صلاحية superuser)،
    -- لذا نعطّل زنادات المستخدم مؤقتًا بـ ALTER TABLE (مسموح لمالك الجداول).
    EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', v_table);
    EXECUTE format(
      'UPDATE public.%1$I t
          SET cashbox_id = r.cashbox_id,
              bank_account_id = r.bank_account_id
         FROM (
           SELECT x.id, rv.cashbox_id, rv.bank_account_id
             FROM public.%1$I x
             CROSS JOIN LATERAL public.resolve_movement_vessel(
               x.%2$I::text,
               %3$s
             ) rv
            WHERE x.cashbox_id IS NULL AND x.bank_account_id IS NULL
              AND (%4$s)
         ) r
        WHERE t.id = r.id',
      v_table,
      v_method_col,
      CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                         WHERE table_schema = 'public' AND table_name = v_table
                           AND column_name = 'payment_method_id')
           THEN 'x.payment_method_id::text' ELSE 'NULL::text' END,
      replace(v_cond, 'paid', 'x.paid')
    );
    GET DIAGNOSTICS v_count = ROW_COUNT;
    EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', v_table);
    RAISE NOTICE 'إسناد الأوعية: % — أُسند % صفًا إلى وعائه الحقيقي', v_table, v_count;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
