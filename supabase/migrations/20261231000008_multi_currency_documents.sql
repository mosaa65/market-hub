-- ============================================================================
-- 20261231000003_multi_currency_documents.sql
-- نطاق: العملات المتعددة — المرحلة 2: إضافة حقول العملة الأربعة للجداول
--        الأساسية + Backfill (قيم قائمة = العملة الأساسية بسعر 1).
-- ----------------------------------------------------------------------------
-- المخطط فقط (ADR-008). لا منطق عمل هنا.
--
-- القاعدة الحاكمة:
--   * المبالغ الحالية (total, debit, credit, balance, amount, ...) تبقى
--     **دائماً بالعملة الأساسية** — حتى لا تنكسر أي تقارير/استعلامات قائمة.
--   * نضيف أعمدة موازية: العملة (currency_code)، سعر الصرف (exchange_rate)،
--     والمبلغ الأصلي (original_*). المبلغ الأصلي = المبلغ بالعملة الأجنبية،
--     والمبلغ الأساسي هو العمود الحالي.
--   * Backfill: كل الصفوف القائمة تُملأ عملةً = العملة الأساسية للمنشأة
--     (company_settings.currency، افتراضي 'YER') وسعر = 1، والأصل = الأساسي.
--   * company_id (nullable) على الرؤوس تمهيداً لتعدد الشركات (NULL = الحالي).
--
-- قرار: عمود العملة على **الرأس** لفواتير/السندات (اللون الواحد للمستند)،
--       وعلى **السطر** للقيود ودفاتر الذمم وسطور المستندات.
--       كل فاتورة بعملة واحدة (لا خلط عملات داخل مستند واحد).
-- ============================================================================

BEGIN;

-- ── 0) العملة الأساسية الحالية للمنشأة (تأتي من company_settings.currency) ──
-- نضبط currency_code الافتراضي بالقيمة الحالية للعملة الأساسية (نص حر قديم قد
-- لا يكون ISO، فنحوّله إلى YER إن لم يكن 3 أحرف). هذا يوافق منطق التطبيق
-- (useCompanyCurrency الافتراضي YER).
DO $fx_base$
DECLARE
  v_base text;
BEGIN
  SELECT upper(btrim(coalesce(NULLIF(currency, ''), 'YER')))
    INTO v_base
    FROM public.company_settings WHERE id = 1;
  IF v_base IS NULL OR v_base !~ '^[A-Z]{3}$' THEN
    v_base := 'YER';
  END IF;
  PERFORM set_config('app.fx_base_currency', v_base, true);
END;
$fx_base$;

-- ── 1) journal_entries — عملة القيد + سعر الصرف + عملة الأساس ───────────────
ALTER TABLE public.journal_entries
  ADD COLUMN IF NOT EXISTS currency_code       char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate       numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS base_currency_code  char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS company_id          uuid;

-- ── 2) journal_lines — العملة وسعر الصرف والمبلغ الأصلي (مدين/دائن) ────────
-- debit/credit = المبلغ بالعملة الأساسية (كما هي). original_* = بالعملة الأصلية.
ALTER TABLE public.journal_lines
  ADD COLUMN IF NOT EXISTS currency_code   char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate   numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_debit  numeric(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS original_credit numeric(18,2) NOT NULL DEFAULT 0;

-- ── 3) sales_invoices (رأس) ─────────────────────────────────────────────────
ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS currency_code       char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate       numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS base_currency_code  char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS company_id          uuid;

-- sales_invoice_items (سطر): الأسعار/الإجماليات الحالية بالأساسي، والأصل موازٍ.
ALTER TABLE public.sales_invoice_items
  ADD COLUMN IF NOT EXISTS currency_code        char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate        numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_unit_price  numeric(18,4),
  ADD COLUMN IF NOT EXISTS original_total       numeric(18,2);

-- ── 4) purchase_invoices (رأس) + items (سطر) ────────────────────────────────
ALTER TABLE public.purchase_invoices
  ADD COLUMN IF NOT EXISTS currency_code       char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate       numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS base_currency_code  char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS company_id          uuid;

ALTER TABLE public.purchase_invoice_items
  ADD COLUMN IF NOT EXISTS currency_code       char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate       numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_unit_cost  numeric(18,4),
  ADD COLUMN IF NOT EXISTS original_total      numeric(18,2);

-- ── 5) sales_returns / purchase_returns (رأس) + items (سطر) ────────────────
ALTER TABLE public.sales_returns
  ADD COLUMN IF NOT EXISTS currency_code       char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate       numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS base_currency_code  char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS company_id          uuid;

ALTER TABLE public.sales_return_items
  ADD COLUMN IF NOT EXISTS currency_code        char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate        numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_unit_price  numeric(18,4),
  ADD COLUMN IF NOT EXISTS original_total       numeric(18,2);

ALTER TABLE public.purchase_returns
  ADD COLUMN IF NOT EXISTS currency_code       char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate       numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS base_currency_code  char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS company_id          uuid;

ALTER TABLE public.purchase_return_items
  ADD COLUMN IF NOT EXISTS currency_code       char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate       numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_unit_cost  numeric(18,4),
  ADD COLUMN IF NOT EXISTS original_total      numeric(18,2);

-- ── 6) customer_ledger / supplier_ledger ────────────────────────────────────
-- debit/credit = بالأساسي. original_amount = بالعملة الأصلية للحركة.
ALTER TABLE public.customer_ledger
  ADD COLUMN IF NOT EXISTS currency_code    char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate    numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_amount  numeric(14,2);

ALTER TABLE public.supplier_ledger
  ADD COLUMN IF NOT EXISTS currency_code    char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate    numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_amount  numeric(14,2);

-- ── 7) customer_payments / customer_payment_splits / supplier_payments ──────
ALTER TABLE public.customer_payments
  ADD COLUMN IF NOT EXISTS currency_code       char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate       numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_amount     numeric(14,2);

ALTER TABLE public.customer_payment_splits
  ADD COLUMN IF NOT EXISTS currency_code       char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate       numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_amount     numeric(14,2);

ALTER TABLE public.supplier_payments
  ADD COLUMN IF NOT EXISTS currency_code       char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate       numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_amount     numeric(14,2);

-- ── 8) cashboxes — عملة ثابتة لكل صندوق ─────────────────────────────────────
ALTER TABLE public.cashboxes
  ADD COLUMN IF NOT EXISTS currency_code  char(3) NOT NULL DEFAULT 'YER';

-- company_bank_accounts — العمود currency (نص) موجود أصلاً؛ نضيف currency_code
-- مرجعياً ونشتق قيمته من currency الحالي.
ALTER TABLE public.company_bank_accounts
  ADD COLUMN IF NOT EXISTS currency_code  char(3) NOT NULL DEFAULT 'YER';

-- ── 9) treasury_transfers — دعم تحويل الصرافة بين عملتين ────────────────────
ALTER TABLE public.treasury_transfers
  ADD COLUMN IF NOT EXISTS from_currency_code     char(3),
  ADD COLUMN IF NOT EXISTS to_currency_code       char(3),
  ADD COLUMN IF NOT EXISTS from_amount            numeric(18,2),
  ADD COLUMN IF NOT EXISTS to_amount              numeric(18,2),
  ADD COLUMN IF NOT EXISTS exchange_rate          numeric(24,10),
  ADD COLUMN IF NOT EXISTS fx_gain_loss_amount    numeric(18,2) NOT NULL DEFAULT 0;

-- ── 10) treasury_vouchers — عملة السند ──────────────────────────────────────
ALTER TABLE public.treasury_vouchers
  ADD COLUMN IF NOT EXISTS currency_code       char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate       numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_amount     numeric(18,2),
  ADD COLUMN IF NOT EXISTS base_currency_code  char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS company_id          uuid;

-- ── 11) cheques_register — عملة الشيك ───────────────────────────────────────
ALTER TABLE public.cheques_register
  ADD COLUMN IF NOT EXISTS currency_code  char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate  numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_amount numeric(18,2);

-- ── 12) expense_entries — يوجد currency (نص)؛ نربطه بالكتالوج ونضيف الأصل ──
ALTER TABLE public.expense_entries
  ADD COLUMN IF NOT EXISTS currency_code      char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate      numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS base_currency_code char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS company_id         uuid;

-- expense_payments — عملة الدفعة (المصروف عادة بالأساسي، لكن نحفظ الأصل)
ALTER TABLE public.expense_payments
  ADD COLUMN IF NOT EXISTS currency_code   char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate   numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_amount numeric(18,2);

-- ── 13) customers / suppliers — العملة الافتراضية ───────────────────────────
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS default_currency_code char(3);

ALTER TABLE public.suppliers
  ADD COLUMN IF NOT EXISTS default_currency_code char(3);

-- ── 14) قيود مدخلات (sanity) على السعر والمنازل ─────────────────────────────
DO $fx_checks$
DECLARE
  t text;
  -- جداول تحمل exchange_rate (الأوعية cashboxes/company_bank_accounts بعملة ثابتة بلا سعر).
  arr text[] := ARRAY[
    'journal_entries','journal_lines','sales_invoices','sales_invoice_items',
    'purchase_invoices','purchase_invoice_items','sales_returns','sales_return_items',
    'purchase_returns','purchase_return_items','customer_ledger','supplier_ledger',
    'customer_payments','customer_payment_splits','supplier_payments',
    'treasury_vouchers','cheques_register','expense_entries',
    'expense_payments'
  ];
BEGIN
  FOREACH t IN ARRAY arr LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = t || '_exchange_rate_positive'
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (exchange_rate > 0)',
        t, t || '_exchange_rate_positive');
    END IF;
  END LOOP;
END;
$fx_checks$;

-- ── 15) Backfill: الصفوف القائمة = العملة الأساسية بسعر 1 والأصل = الأساسي ──
-- نقوم به الآن بعد الإضافات. الافتراضي 'YER' ثم نضبط على العملة الأساسية
-- الفعلية للمنشأة (من company_settings) ليطابق الواقع.
DO $fx_backfill$
DECLARE
  v_base text := upper(btrim(coalesce(current_setting('app.fx_base_currency', true), 'YER')));
BEGIN
  IF v_base NOT IN (SELECT code FROM public.currencies) THEN
    -- لو لم تُزرع العملة بعد (بذرة غير مُشغّلة)، نُبقي القيمة الافتراضية 'YER'.
    v_base := 'YER';
  END IF;

  -- journal_entries
  UPDATE public.journal_entries
     SET currency_code = v_base, base_currency_code = v_base
   WHERE status NOT IN ('POSTED', 'REVERSED')
     AND currency_code = 'YER'
     AND base_currency_code = 'YER';
  -- journal_lines: الأصل = الأساسي؛ لا نُعدّل سطور القيود المرحّلة أو المعكوسة
  UPDATE public.journal_lines jl
     SET currency_code = v_base,
         original_debit = CASE WHEN jl.debit <> 0 THEN jl.debit ELSE jl.original_debit END,
         original_credit = CASE WHEN jl.credit <> 0 THEN jl.credit ELSE jl.original_credit END
   FROM public.journal_entries je
   WHERE je.id = jl.entry_id
     AND je.status NOT IN ('POSTED', 'REVERSED')
     AND jl.original_debit = 0
     AND jl.original_credit = 0;

  -- sales_invoices + items
  UPDATE public.sales_invoices
     SET currency_code = v_base, base_currency_code = v_base
   WHERE currency_code = 'YER' AND base_currency_code = 'YER';
  UPDATE public.sales_invoice_items si
     SET currency_code = si.currency_code,
         original_unit_price = COALESCE(si.original_unit_price, si.base_unit_price, si.unit_price),
         original_total      = COALESCE(si.original_total, si.total)
   WHERE si.original_total IS NULL;

  -- purchase_invoices + items
  UPDATE public.purchase_invoices
     SET currency_code = v_base, base_currency_code = v_base
   WHERE currency_code = 'YER' AND base_currency_code = 'YER';
  UPDATE public.purchase_invoice_items pi
     SET original_unit_cost = COALESCE(pi.original_unit_cost, pi.base_unit_cost, pi.unit_cost),
         original_total     = COALESCE(pi.original_total, pi.total)
   WHERE pi.original_total IS NULL;

  -- returns
  UPDATE public.sales_returns
     SET currency_code = v_base, base_currency_code = v_base
   WHERE currency_code = 'YER' AND base_currency_code = 'YER';
  UPDATE public.sales_return_items ri
     SET original_unit_price = COALESCE(ri.original_unit_price, ri.entered_unit_price, ri.unit_price),
         original_total      = COALESCE(ri.original_total, ri.total)
   WHERE ri.original_total IS NULL;

  UPDATE public.purchase_returns
     SET currency_code = v_base, base_currency_code = v_base
   WHERE currency_code = 'YER' AND base_currency_code = 'YER';
  UPDATE public.purchase_return_items ri
     SET original_unit_cost = COALESCE(ri.original_unit_cost, ri.entered_unit_cost, ri.unit_cost),
         original_total     = COALESCE(ri.original_total, ri.total)
   WHERE ri.original_total IS NULL;

  -- ledgers: الأصل = مدين+دائن (حركة واحدة)
  UPDATE public.customer_ledger
     SET currency_code = v_base, original_amount = COALESCE(original_amount, debit + credit)
   WHERE original_amount IS NULL;
  UPDATE public.supplier_ledger
     SET currency_code = v_base, original_amount = COALESCE(original_amount, debit + credit)
   WHERE original_amount IS NULL;

  -- payments
  UPDATE public.customer_payments
     SET currency_code = v_base, original_amount = COALESCE(original_amount, amount)
   WHERE original_amount IS NULL;
  UPDATE public.customer_payment_splits
     SET currency_code = v_base, original_amount = COALESCE(original_amount, amount)
   WHERE original_amount IS NULL;
  UPDATE public.supplier_payments
     SET currency_code = v_base, original_amount = COALESCE(original_amount, amount)
   WHERE original_amount IS NULL;

  -- cashboxes + bank accounts: العملة الأساسية
  UPDATE public.cashboxes SET currency_code = v_base WHERE currency_code = 'YER';
  UPDATE public.company_bank_accounts
     SET currency_code = CASE
           WHEN upper(btrim(coalesce(currency, ''))) ~ '^[A-Z]{3}$' THEN upper(btrim(currency))
           ELSE v_base
         END
   WHERE currency_code = 'YER';

  -- treasury transfers: نفس العملة طرفين (تُعدَّل يدوياً في تحويل الصرافة)
  UPDATE public.treasury_transfers
     SET from_currency_code = COALESCE(from_currency_code, v_base),
         to_currency_code   = COALESCE(to_currency_code, v_base),
         from_amount        = COALESCE(from_amount, amount),
         to_amount          = COALESCE(to_amount, amount),
         exchange_rate      = COALESCE(exchange_rate, 1)
   WHERE from_currency_code IS NULL OR to_currency_code IS NULL;

  -- treasury vouchers
  UPDATE public.treasury_vouchers
     SET currency_code = v_base,
         base_currency_code = v_base,
         original_amount = COALESCE(original_amount, amount)
   WHERE currency_code = 'YER' AND original_amount IS NULL;

  -- cheques
  UPDATE public.cheques_register
     SET currency_code = v_base, original_amount = COALESCE(original_amount, amount)
   WHERE original_amount IS NULL;

  -- expenses: currency_code من currency النصي إن كان ISO، وإلا الأساسي
  UPDATE public.expense_entries
     SET currency_code = CASE
           WHEN upper(btrim(coalesce(currency, ''))) ~ '^[A-Z]{3}$' THEN upper(btrim(currency))
           ELSE v_base
         END,
         base_currency_code = v_base
   WHERE currency_code = 'YER';
  UPDATE public.expense_payments
     SET currency_code = v_base, original_amount = COALESCE(original_amount, amount)
   WHERE original_amount IS NULL;

  -- customers/suppliers: الافتراضي = العملة الأساسية (يُعدَّل من الشاشة لاحقاً)
  UPDATE public.customers SET default_currency_code = v_base WHERE default_currency_code IS NULL;
  UPDATE public.suppliers SET default_currency_code = v_base WHERE default_currency_code IS NULL;
END;
$fx_backfill$;

COMMIT;
BEGIN;

-- ── 16) فهارس مفيدة على العملة (اختيارية خفيفة) ─────────────────────────────
CREATE INDEX IF NOT EXISTS ix_sales_invoices_currency ON public.sales_invoices (currency_code);
CREATE INDEX IF NOT EXISTS ix_purchase_invoices_currency ON public.purchase_invoices (currency_code);
CREATE INDEX IF NOT EXISTS ix_journal_lines_currency ON public.journal_lines (currency_code);

-- ── 17) ملاحظات توثيقية ─────────────────────────────────────────────────────
COMMENT ON COLUMN public.journal_lines.debit IS 'المبلغ بالعملة الأساسية (معتمد لكل التقارير).';
COMMENT ON COLUMN public.journal_lines.original_debit IS 'المبلغ المدين بالعملة الأصلية للسطر (currency_code).';
COMMENT ON COLUMN public.journal_lines.exchange_rate IS 'سعر الصرف المجمّد وقت القيد: 1 وحدة من currency_code = exchange_rate من العملة الأساسية.';
COMMENT ON COLUMN public.cashboxes.currency_code IS 'عملة الصندوق الثابتة — كل صندوق بعملة واحدة.';
COMMENT ON COLUMN public.company_bank_accounts.currency_code IS 'عملة الحساب البنكي الثابتة (مرجعية لكتالوج العملات).';
COMMENT ON COLUMN public.customers.default_currency_code IS 'العملة الافتراضية لفواتير العميل (تعبّأ تلقائياً).';
COMMENT ON COLUMN public.suppliers.default_currency_code IS 'العملة الافتراضية لمشتريات المورد.';
COMMENT ON COLUMN public.treasury_transfers.fx_gain_loss_amount IS 'فرق العملة على تحويل الصرافة بين عملتين (موجب=ربح، سالب=خسارة).';

COMMIT;
NOTIFY pgrst, 'reload schema';
