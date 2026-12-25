-- ============================================================================
--  M0 — فحص حي (قراءة فقط) لصحة بيانات العملات — موسى العواضي
--  الخطة: docs/plans/2026-12-24_plan_treasury-currency-remediation-team-split-ar.md
--  الهدف: تحديد حجم الضرر الحقيقي في البيانات قبل M1 وM8 والقرارات D4.
--  كل الاستعلامات SELECT فقط. شغّلها على النسخة الإنتاجية عبر psql أو الاستوديو.
--  كل قسم يُعطى عنواناً رقمياً ليُستشهد به في التقرير.
-- ============================================================================

-- ── 1) تحويلات بعملة غير أساسية قبل 79b69f3 (متأثرة C1: رحّلت بسعر 1) ────────
SELECT 'C1_transfers_before_fix' AS check_id, count(*) AS affected_rows
FROM public.treasury_transfers t
WHERE t.created_at < '2026-12-24'              -- تاريخ دخول الإصلاح/79b69f3 — عدّل التاريخ عند التشغيل
  AND t.from_currency_code IS NOT NULL
  AND t.from_currency_code <> t.to_currency_code;

-- ── 2) سطور قيود البيع التي فيها original × rate ≠ base (متأثرة C2) ─────────
SELECT 'C2_sale_line_inconsistency' AS check_id, count(*) AS affected_rows
FROM public.journal_lines jl
JOIN public.journal_entries je ON je.id = jl.entry_id
WHERE je.source_type IN ('sale', 'sales_invoice')
  AND jl.currency_code IS NOT NULL
  AND jl.exchange_rate IS NOT NULL
  AND jl.original_amount IS NOT NULL
  AND abs(jl.original_amount * jl.exchange_rate - jl.base_amount) > 0.01;

-- ── 3) حركات نقدية بلا وعاء ──────────────────────────────────────────────────
SELECT 'movements_without_vessel' AS check_id, source_table, count(*) AS affected_rows
FROM (
  SELECT 'treasury_vouchers' AS source_table, id FROM public.treasury_vouchers
   WHERE cashbox_id IS NULL AND bank_account_id IS NULL
  UNION ALL
  SELECT 'treasury_transfers', id FROM public.treasury_transfers
   WHERE from_cashbox_id IS NULL AND from_bank_account_id IS NULL
  UNION ALL
  SELECT 'customer_payments', id FROM public.customer_payments
   WHERE cashbox_id IS NULL AND bank_account_id IS NULL
  UNION ALL
  SELECT 'supplier_payments', id FROM public.supplier_payments
   WHERE cashbox_id IS NULL AND bank_account_id IS NULL
) u
GROUP BY source_table;

-- ── 4) حركات نقدية بلا عملة ──────────────────────────────────────────────────
SELECT 'movements_without_currency' AS check_id, source_table, count(*) AS affected_rows
FROM (
  SELECT 'treasury_vouchers' AS source_table, id FROM public.treasury_vouchers WHERE currency_code IS NULL
  UNION ALL
  SELECT 'customer_payments', id FROM public.customer_payments WHERE currency_code IS NULL
  UNION ALL
  SELECT 'supplier_payments', id FROM public.supplier_payments WHERE currency_code IS NULL
  UNION ALL
  SELECT 'customer_payment_splits', id FROM public.customer_payment_splits WHERE currency_code IS NULL
  UNION ALL
  SELECT 'expense_payments', id FROM public.expense_payments WHERE currency_code IS NULL
  UNION ALL
  SELECT 'cheques_register', id FROM public.cheques_register WHERE currency_code IS NULL
) u
GROUP BY source_table;

-- ── 5) صناديق متعددة تشترك في حساب أستاذ واحد (خلط الأوعية في 1101) ─────────
SELECT 'cashboxes_sharing_account' AS check_id, account_id, count(*) AS cashbox_count
FROM public.cashboxes
WHERE account_id IS NOT NULL
GROUP BY account_id
HAVING count(*) > 1;

-- ── 6) قيم عملة يتيمة (غير موجودة في كتالوج currencies) ─────────────────────
SELECT 'orphan_currency_codes' AS check_id, source_table, currency_code, count(*) AS affected_rows
FROM (
  SELECT 'treasury_vouchers' AS source_table, currency_code::text FROM public.treasury_vouchers
  UNION ALL
  SELECT 'customer_payments', currency_code::text FROM public.customer_payments
  UNION ALL
  SELECT 'supplier_payments', currency_code::text FROM public.supplier_payments
  UNION ALL
  SELECT 'expense_payments', currency_code::text FROM public.expense_payments
  UNION ALL
  SELECT 'cashboxes', currency_code::text FROM public.cashboxes
  UNION ALL
  SELECT 'journal_lines', currency_code::text FROM public.journal_lines
) u
WHERE currency_code IS NOT NULL
  AND currency_code NOT IN (SELECT code FROM public.currencies)
GROUP BY source_table, currency_code;

-- ── 7) حركات بنك/محفظة بعملة تخالف عملة الحساب (بعد النموذج B) ───────────────
SELECT 'bank_movements_currency_mismatch' AS check_id, count(*) AS affected_rows
FROM public.customer_payments cp
JOIN public.company_bank_accounts ba ON ba.id = cp.bank_account_id
WHERE cp.currency_code IS DISTINCT FROM ba.currency_code;

-- ── 8) صلاحيات cashboxes الفعلية (تشخيص E4: هل الكتابة ممنوعة؟) ──────────────
SELECT 'cashboxes_grants' AS check_id, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name = 'cashboxes'
ORDER BY grantee, privilege_type;

-- ── 9) تكرار الافتتاحي لنفس الوعاء (M9 يمنعه لاحقاً) ─────────────────────────
SELECT 'duplicate_opening_balance_lines' AS check_id, cashbox_id, currency_code, count(*) AS affected_rows
FROM public.stock_opening_balance_lines
WHERE cashbox_id IS NOT NULL
GROUP BY cashbox_id, currency_code
HAVING count(*) > 1;

-- ── 10) بيع سطر دفعه بعملة الفاتورة رغم دفع بعملة أخرى — توقيع C2 في البيانات ─
SELECT 'C2_signature_split_paid_other_currency' AS check_id, count(*) AS affected_rows
FROM public.sale_payment_splits sps
JOIN public.sales s ON s.id = sps.sale_id
WHERE sps.currency_code IS NOT NULL
  AND s.currency_code IS NOT NULL
  AND sps.currency_code <> s.currency_code
  AND abs(coalesce(sps.exchange_rate, 1) - 1) < 0.0001
  AND sps.currency_code <> (SELECT currency FROM public.company_settings LIMIT 1);
