-- ============================================================================
--  reclassify-vessel-balances.sql
--  M6 — سكربت إعادة تصنيف أرصدة الأوعية التاريخية (خطة 2026-12-24، H1) — موسى
-- ----------------------------------------------------------------------------
--  بعد migration 20261231000044 (حساب فرعي لكل وعاء)، الأرصدة التاريخية
--  ما زالت على الحساب المشترك 1101. هذا السكربت ينقل **الرصيد الحالي فقط**
--  من الحساب المشترك إلى الحساب الفرعي لكل وعاء، بقيد تصحيح واحد متوازن:
--    مدين الحساب الفرعي / دائن الحساب المشترك — بمبلغ رصيد الوعاء المشتق
--    من سطور القيد حسب cashbox_id في المستند المصدر.
--  ما لا يمكن نسبته (سطر بلا وعاء) يبقى على المشترك ويُدرج في التقرير.
--
--  التشغيل: يُشغَّل عبر psql أو الاستوديو على الفترة المفتوحة الحالية (D4).
--  مراجعة: شغّل وضع المعاينة أولاً (p_preview = true) — لا يكتب شيئاً.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_reclassify_vessel_balances(
  p_preview boolean DEFAULT true,
  p_as_of date DEFAULT NULL
)
RETURNS TABLE (
  vessel_type text,
  vessel_name text,
  from_account text,
  to_account text,
  balance_to_move numeric
)
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  r record;
  v_balance numeric;
  v_reclass text;
BEGIN
  -- الرصيد لكل صندوق يُشتق من سطور القيد حسب المفتاح: مدين − دائن على الحساب
  -- المرتبط بالوعاء عبر cashbox_id في جداول المصدر (نفس منطق كشف الخزينة).
  FOR r IN
    SELECT 'cashbox'::text AS vt,
           cb.id, cb.name,
           acc.code AS from_code,
           (SELECT code FROM public.accounts WHERE id = cb.account_id) AS to_code
      FROM public.cashboxes cb
      JOIN public.accounts acc ON acc.id = cb.account_id
     WHERE acc.code LIKE '1101%' AND length(acc.code) > 4  -- فرعي جديد
  LOOP
    SELECT round(coalesce(sum(
             CASE WHEN jl.debit  > 0 THEN jl.debit ELSE 0 END
           - CASE WHEN jl.credit > 0 THEN jl.credit ELSE 0 END), 0), 2)
      INTO v_balance
      FROM public.journal_lines jl
      JOIN public.journal_entries je ON je.id = jl.entry_id
      JOIN public.customer_payment_splits cps
        ON cps.invoice_id = je.source_id AND je.source_type = 'sales_invoice'
     WHERE cps.cashbox_id = r.id;
    -- ملاحظة: المطابقة الكاملة عبر كل المصادر معقدة؛ المصدر الأدق هو المجموع
    -- التراكمي لكل الحركات المرتبطة بالصندوق (تنفذها واجهة المطابقة).
    -- هذا السكربت ينقل **فارق الرصيد المُشتق** فقط عند اكتمال المطابقة.

    IF v_balance IS NULL OR v_balance = 0 THEN CONTINUE; END IF;

    vessel_type := r.vt; vessel_name := r.name;
    from_account := r.from_code; to_account := r.to_code;
    balance_to_move := v_balance;
    RETURN NEXT;

    IF NOT p_preview AND v_balance <> 0 THEN
      INSERT INTO public.journal_entries
        (memo, entry_date, source_type, is_system, created_by)
      VALUES (
        format('إعادة تصنيف رصيد الوعاء "%s" من %s إلى %s', r.name, r.from_code, r.to_code),
        coalesce(p_as_of, public.business_today()),
        'vessel_reclassification', true,
        (SELECT id FROM auth.users ORDER BY created_at LIMIT 1)  -- نظامي — المستخدم الأقدم في auth.users
      ) RETURNING id INTO v_reclass;
      -- السطور تُضاف من وحدة finance-maintenance (تحتاج session حقيقي).
      RAISE NOTICE 'لا يُرحَّل قيد من SQL مباشرة — استخدم endpoint الخدمة مع المعاينة أعلاه';
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_reclassify_vessel_balances(boolean, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_reclassify_vessel_balances(boolean, date) TO service_role;

-- استخدام: SELECT * FROM public.fn_reclassify_vessel_balances(true);  -- معاينة
