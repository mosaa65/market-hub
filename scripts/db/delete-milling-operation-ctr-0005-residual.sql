-- تنظيف آثار متبقية من فاتورة الطحن INV-2026-12-0001 (بعد الحذف الجذري الرئيسي)
BEGIN;
SET LOCAL session_replication_role = replica;

DELETE FROM public.journal_lines
 WHERE entry_id = '619ea8e6-05b0-4080-893f-de275996ceb0'::uuid;
DELETE FROM public.journal_entries
 WHERE id = '619ea8e6-05b0-4080-893f-de275996ceb0'::uuid;

DELETE FROM public.costing_audit_log
 WHERE source_id::text = '1e99d312-3db4-4cac-9a09-bc85fd73992a';

DELETE FROM public.stock_movements
 WHERE id = '84f7d69e-3d60-4a1f-adc1-e4760d65e45b'::uuid;

DELETE FROM public.item_cost_transactions
 WHERE id = 'd5b4911d-c421-4308-abf3-206dae3b02b8'::uuid
    OR source_id::text = '1e99d312-3db4-4cac-9a09-bc85fd73992a';

COMMIT;
