BEGIN;

INSERT INTO public.document_numbering
  (document_type, section, label_ar, label_en, prefix, separator, format_tokens, padding, date_part, reset_policy)
VALUES
  ('sales_invoice', 'sales', 'فاتورة مبيعات', 'Sales Invoice', 'INV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('sales_return', 'sales', 'مرتجع مبيعات', 'Sales Return', 'SRT', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('quotation', 'sales', 'عرض سعر', 'Quotation', 'QUO', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('sales_order', 'sales', 'أمر بيع', 'Sales Order', 'SOR', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('purchase_invoice', 'purchase', 'فاتورة مشتريات', 'Purchase Invoice', 'PIN', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('purchase_return', 'purchase', 'مرتجع مشتريات', 'Purchase Return', 'PRT', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('purchase_order', 'purchase', 'أمر شراء', 'Purchase Order', 'POR', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('goods_receipt', 'inventory', 'سند استلام', 'Goods Receipt', 'GRN', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('stock_transfer', 'inventory', 'تحويل مخزني', 'Stock Transfer', 'STR', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('stock_adjustment', 'inventory', 'تسوية مخزنية', 'Stock Adjustment', 'ADJ', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('milling_intake', 'milling', 'سند استلام أمانات', 'Milling Intake', 'MIN', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('milling_service', 'milling', 'سند خدمة طحن', 'Milling Service', 'MSV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('customer_payment', 'receipts', 'سند قبض عميل', 'Customer Payment', 'CRP', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('supplier_payment', 'payments', 'سند صرف مورد', 'Supplier Payment', 'SPV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('expense', 'payments', 'سند مصروف', 'Expense Voucher', 'EXP', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('journal_entry', 'finance', 'قيد يومية', 'Journal Entry', 'JRN', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('customer_receipt', 'receipts', 'سند قبض عميل', 'Customer Receipt', 'CRV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('supplier_voucher', 'payments', 'سند صرف مورد', 'Supplier Voucher', 'SVV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('custody_receipt', 'milling', 'سند حركة أمانة', 'Custody Receipt', 'CTR', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('production_order', 'production', 'أمر إنتاج', 'Production Order', 'PRO', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('treasury_receipt_voucher', 'treasury', 'سند قبض عام', 'General Receipt Voucher', 'TRV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('treasury_payment_voucher', 'treasury', 'سند صرف عام', 'General Payment Voucher', 'TPV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('opening_balance', 'opening', 'رصيد افتتاحي', 'Opening Balance', 'OPN', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('landed_cost_voucher', 'purchase', 'سند تكلفة إضافية', 'Landed Cost Voucher', 'LCV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('treasury_transfer', 'treasury', 'سند تحويل مالي', 'Treasury Transfer Voucher', 'TRF', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('owner_drawing', 'treasury', 'سند مسحوبات المالك', 'Owner Drawing Voucher', 'DRW', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('hr_advance', 'hr', 'سند سلفة راتب', 'Salary Advance Voucher', 'ADV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('hr_salary_payment', 'hr', 'سند صرف راتب', 'Salary Payment Voucher', 'SAL', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('hr_loan', 'hr', 'سند قرض موظف', 'Employee Loan Voucher', 'LON', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('hr_bonus', 'hr', 'سند مكافأة موظف', 'Employee Bonus Voucher', 'BON', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('hr_deduction', 'hr', 'سند خصم راتب', 'Salary Deduction Voucher', 'DED', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never'),
  ('hr_payroll_payment', 'hr', 'سند دفعة رواتب', 'Payroll Payment Voucher', 'PRV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never')
ON CONFLICT (document_type, scope, (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)))
DO NOTHING;

WITH legacy_defaults(document_type, legacy_prefixes, default_prefix) AS (
  VALUES
    ('sales_invoice', ARRAY['INV']::text[], 'INV'),
    ('sales_return', ARRAY['SR', 'SRT']::text[], 'SRT'),
    ('quotation', ARRAY['QUO']::text[], 'QUO'),
    ('sales_order', ARRAY['SO', 'SOR']::text[], 'SOR'),
    ('purchase_invoice', ARRAY['PO', 'PIN']::text[], 'PIN'),
    ('purchase_return', ARRAY['PR', 'PRT']::text[], 'PRT'),
    ('purchase_order', ARRAY['PO', 'POR']::text[], 'POR'),
    ('goods_receipt', ARRAY['GRN']::text[], 'GRN'),
    ('stock_transfer', ARRAY['TR', 'STR']::text[], 'STR'),
    ('stock_adjustment', ARRAY['ADJ']::text[], 'ADJ'),
    ('milling_intake', ARRAY['MI', 'MIN']::text[], 'MIN'),
    ('milling_service', ARRAY['MS', 'MIL', 'MSV']::text[], 'MSV'),
    ('customer_payment', ARRAY['RV', 'REC', 'CRP']::text[], 'CRP'),
    ('supplier_payment', ARRAY['PV', 'SPV']::text[], 'SPV'),
    ('expense', ARRAY['EXP']::text[], 'EXP'),
    ('journal_entry', ARRAY['JV', 'JE', 'JRN']::text[], 'JRN'),
    ('customer_receipt', ARRAY['CRV']::text[], 'CRV'),
    ('supplier_voucher', ARRAY['SVV']::text[], 'SVV'),
    ('custody_receipt', ARRAY['CR', 'CTR']::text[], 'CTR'),
    ('production_order', ARRAY['PRO']::text[], 'PRO'),
    ('treasury_receipt_voucher', ARRAY['RV', 'TRV']::text[], 'TRV'),
    ('treasury_payment_voucher', ARRAY['PV', 'TPV']::text[], 'TPV'),
    ('opening_balance', ARRAY['OB', 'OPN']::text[], 'OPN'),
    ('landed_cost_voucher', ARRAY['LCV']::text[], 'LCV'),
    ('treasury_transfer', ARRAY['TRF']::text[], 'TRF'),
    ('owner_drawing', ARRAY['DRW']::text[], 'DRW'),
    ('hr_advance', ARRAY['ADV']::text[], 'ADV'),
    ('hr_salary_payment', ARRAY['SAL']::text[], 'SAL'),
    ('hr_loan', ARRAY['LOAN', 'LON']::text[], 'LON'),
    ('hr_bonus', ARRAY['BON']::text[], 'BON'),
    ('hr_deduction', ARRAY['DED']::text[], 'DED'),
    ('hr_payroll_payment', ARRAY['PAYV', 'PRV']::text[], 'PRV')
), legacy_formats(format_tokens) AS (
  VALUES
    ('{PREFIX}-{YYYY}-{MM}-{SEQ}'),
    ('{PREFIX}-{YYYY}-{SEQ}'),
    ('{PREFIX}-{YYYY}-{MM}-{DD}-{SEQ}'),
    ('{PREFIX}-{YYYY}{MM}{DD}-{SEQ}')
)
UPDATE public.document_numbering AS numbering
SET prefix = legacy.default_prefix,
    separator = '-',
    format_tokens = '{PREFIX}-{YYYY}-{MM}-{SEQ}',
    padding = 4,
    date_part = 'year_month',
    updated_at = now()
FROM legacy_defaults AS legacy,
     legacy_formats AS format
WHERE numbering.document_type = legacy.document_type
  AND numbering.prefix = ANY(legacy.legacy_prefixes)
  AND numbering.format_tokens = format.format_tokens
  AND numbering.separator = '-'
  AND numbering.padding IN (3, 4)
  AND numbering.scope = 'global'
  AND numbering.scope_id IS NULL;

COMMIT;