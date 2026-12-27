-- حذف قيود العكس الثلاثة الناتجة عن العكس الذري (المصدر: journal_entry)
BEGIN;
SET LOCAL session_replication_role = replica;

DELETE FROM public.journal_lines
 WHERE entry_id IN ('6eb8d43d-e911-4813-a495-bbfd934b5fd5','87a64bc1-651f-4c99-bba1-8bab81d4ac65','269ffa13-a6f6-4373-8bd0-f2193f1ad695');
DELETE FROM public.journal_entries
 WHERE id IN ('6eb8d43d-e911-4813-a495-bbfd934b5fd5','87a64bc1-651f-4c99-bba1-8bab81d4ac65','269ffa13-a6f6-4373-8bd0-f2193f1ad695');
-- المراجعات المرجعية التي ذكرت القيود المعكوسة
DELETE FROM public.audit_logs
 WHERE entity_type = 'milling_operation_cost'
   AND entity_id = '7e1a4646-a3e5-4ec4-be75-707581667756'::uuid;

COMMIT;
