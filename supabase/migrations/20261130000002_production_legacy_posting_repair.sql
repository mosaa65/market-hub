-- ==============================================================================
-- 20261130000002_production_legacy_posting_repair.sql
--
-- إصلاح ترحيلات قديمة خاطئة لتشغيلات الإنتاج المحفوظة بالمحرّك القديم.
--
-- المشكلة المرصودة (PRO-2026-11-0004 و PRO-2026-11-0005):
--   القيد القديم كان:  مدين 1315 «مخزون مواد التعبئة»  /  دائن 1312 «إنتاج تحت التنفيذ»
--   أي أنه دائن حساب WIP بلا أي مدين سابق عليه، ومدين حساب تعبئة لا علاقة له
--   بالمنتج التام المصنوع. النتيجة على دفتر الأستاذ:
--      1312 = سالب 62,475  و  1311 (المواد الخام) غير مخصوم
--      1313 (المنتج التام) لم يُمدن  → المنتج في المخزون بلا تكلفة محاسبية
--   كما أن أعمدة أمر الإنتاج نفسها (material_cost/conversion_cost/output_cost)
--   بقيت أصفاراً رغم total_cost = 61,250 و 1,225.
--
-- الإصلاح هنا لا يحذف ولا يعدّل قيداً مرحّلاً (التاريخ المالي لا يُمس). بل:
--   1. يعيد احتساب إجماليات رأس أمر الإنتاج من سطوره الفعلية (idempotent).
--   2. يُسقط أثر القيد القديم بقيدين تصحيحيين موثّقين لكل تشغيلة متأثرة:
--        أ) Dr 1312 / Cr 1315  بمقدار ما أُسقط خطأً في حساب التعبئة
--        ب) Dr 1313 / Cr 1311  لرسملة المواد الخام في المنتج التام فعلياً
--      والنتيجة الصافية المطلوبة: 1311 −X، 1313 +X، 1312 = 0، 1315 = 0.
--
-- الشروط الآمنة:
--   • تعمل فقط على تشغيلات status='POSTED'.
--   • تعمل فقط عندما يوجد قيد قديم source_type='production_order' يمس 1315/1312 —
--     حتى لا تُطبَّق على التشغيلات الصحيحة (الناتجة بالمحرّك الحالي).
--   • لا تُكرَّر: تُتجاوز التشغيلة إذا سبق ترحيل قيد تصحيحي لها
--     (source_type = 'production_legacy_repair').
-- ==============================================================================

BEGIN;

-- ── 1. إعادة احتساب إجماليات رأس أمر الإنتاج من سطوره ─────────────────────────
UPDATE public.production_orders o
   SET material_cost = coalesce(m.total, 0),
       conversion_cost = coalesce(c.total, 0),
       output_cost = coalesce(x.total, 0),
       updated_at = now()
  FROM (
    SELECT production_order_id, round(sum(total_cost), 2) AS total
      FROM public.production_order_materials GROUP BY production_order_id
  ) m
  FULL JOIN (
    SELECT production_order_id, round(sum(amount), 2) AS total
      FROM public.production_order_cost_allocations GROUP BY production_order_id
  ) c ON c.production_order_id = m.production_order_id
  FULL JOIN (
    SELECT production_order_id, round(sum(allocated_cost), 2) AS total
      FROM public.production_order_outputs GROUP BY production_order_id
  ) x ON x.production_order_id = coalesce(m.production_order_id, c.production_order_id)
 WHERE o.id = coalesce(m.production_order_id, c.production_order_id, x.production_order_id)
   AND (o.material_cost, o.conversion_cost, o.output_cost)
       IS DISTINCT FROM (coalesce(m.total, 0), coalesce(c.total, 0), coalesce(x.total, 0));

-- ── 2. القيود التصحيحية للتشغيلات القديمة ذات الترحيل المعكوس الاتجاه ─────────
--
-- ملاحظة قيد فريد: uq_journal_source_active يمنع قيدين فعّالين بنفس
-- (source_type, source_id). لذلك مفتاح كل تصحيح هو *القيد القديم نفسه*
-- (source_id = معرّف القيد الخاطئ)، ونوعان مختلفان للتصحيحين، فيبقى التصحيح
-- أحادي لكل قيد قديم وقابلاً للتكرار بأمان.
DO $repair$
DECLARE
  v_bad     record;
  v_amount  numeric;
  v_je_id   uuid;
  v_num     text;
  v_actor   uuid;
BEGIN
  FOR v_bad IN
    SELECT je.id, je.source_id AS order_id, je.entry_date,
           o.order_number, o.completed_by, o.created_by
      FROM public.journal_entries je
      JOIN public.production_orders o ON o.id = je.source_id
     WHERE je.source_type = 'production_order'
       AND je.status = 'POSTED'
       AND je.reverses_id IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.journal_entries r WHERE r.reverses_id = je.id
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.journal_entries f
          WHERE f.source_type = 'production_legacy_repair' AND f.source_id = je.id
       )
       AND EXISTS (
         SELECT 1
           FROM public.journal_lines jl
           JOIN public.accounts a ON a.id = jl.account_id
          WHERE jl.entry_id = je.id AND a.code = '1315' AND jl.debit > 0
       )
     ORDER BY je.entry_number
  LOOP
    SELECT round(coalesce(sum(jl.debit - jl.credit), 0), 2) INTO v_amount
      FROM public.journal_lines jl
      JOIN public.accounts a ON a.id = jl.account_id
     WHERE jl.entry_id = v_bad.id AND a.code = '1315';

    IF v_amount IS NULL OR v_amount <= 0 THEN
      CONTINUE;
    END IF;

    v_actor := coalesce(v_bad.completed_by, v_bad.created_by);

    -- أ) إلغاء الأثر الخاطئ: Dr 1312 / Cr 1315
    SELECT public.fn_next_document_number('journal_entry') INTO v_num;
    INSERT INTO public.journal_entries
      (entry_number, entry_date, memo, status, source_type, source_id, is_system,
       total_debit, total_credit, created_by, posted_by, posted_at)
    VALUES (v_num, v_bad.entry_date,
            'تصحيح ترحيل قديم لتشغيلة ' || v_bad.order_number || ' — إلغاء تحميل مخزون التعبئة',
            'POSTED', 'production_legacy_repair', v_bad.id, true,
            v_amount, v_amount, v_actor, v_actor, now())
    RETURNING id INTO v_je_id;

    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, memo)
    SELECT v_je_id, a.id, v_amount, 0,
           'إعادة إنتاج تحت التنفيذ لما أُقفل خطأً — ' || v_bad.order_number
      FROM public.accounts a WHERE a.code = '1312';
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, memo)
    SELECT v_je_id, a.id, 0, v_amount,
           'إلغاء مدين مخزون التعبئة الخاطئ — ' || v_bad.order_number
      FROM public.accounts a WHERE a.code = '1315';

    -- ب) الترحيل الصحيح: Dr 1313 (منتج تام) / Cr 1311 (مواد خام)
    SELECT public.fn_next_document_number('journal_entry') INTO v_num;
    INSERT INTO public.journal_entries
      (entry_number, entry_date, memo, status, source_type, source_id, is_system,
       total_debit, total_credit, created_by, posted_by, posted_at)
    VALUES (v_num, v_bad.entry_date,
            'تصحيح ترحيل قديم لتشغيلة ' || v_bad.order_number || ' — رسملة المواد في المنتج التام',
            'POSTED', 'production_legacy_reclass', v_bad.id, true,
            v_amount, v_amount, v_actor, v_actor, now())
    RETURNING id INTO v_je_id;

    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, memo)
    SELECT v_je_id, a.id, v_amount, 0,
           'استلام ناتج تشغيلة ' || v_bad.order_number
      FROM public.accounts a WHERE a.code = '1313';
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, memo)
    SELECT v_je_id, a.id, 0, v_amount,
           'صرف مواد لتشغيلة ' || v_bad.order_number
      FROM public.accounts a WHERE a.code = '1311';
  END LOOP;
END;
$repair$;

-- ── 3. تحقق ختامي: رصيد 1312 (إنتاج تحت التنفيذ) يجب أن يكون صفراً ─────────────
DO $verify$
DECLARE
  v_wip numeric;
BEGIN
  SELECT round(coalesce(sum(jl.debit - jl.credit), 0), 2) INTO v_wip
    FROM public.journal_lines jl
    JOIN public.accounts a ON a.id = jl.account_id
   WHERE a.code = '1312';

  IF abs(v_wip) > 0.01 THEN
    RAISE EXCEPTION
      'رصيد حساب الإنتاج تحت التنفيذ 1312 لا يزال % — راجع التشغيلات قبل إقفال الترحيل',
      v_wip;
  END IF;
END;
$verify$;

COMMIT;

NOTIFY pgrst, 'reload schema';
