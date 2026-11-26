-- Phase C — preview (ROLLBACK): duplicate supplier_ledger manual rows
BEGIN;

SELECT 'before' AS stage, entry_type, count(*)
FROM public.supplier_ledger GROUP BY entry_type ORDER BY entry_type;

SELECT count(*) AS dup_candidates
FROM public.supplier_ledger
WHERE entry_type IN ('INVOICE','PAYMENT')
  AND reference_type = 'purchase_invoice'
  AND source_key IS NULL
  AND EXISTS (SELECT 1 FROM public.supplier_ledger t2
              WHERE t2.reference_type='purchase_invoice'
                AND t2.reference_id = supplier_ledger.reference_id
                AND t2.source_key IS NOT NULL);

SELECT supplier_id, reference_id, entry_type, source_key, debit, credit, balance_after
FROM public.supplier_ledger
WHERE reference_type='purchase_invoice'
  AND reference_id IN (SELECT reference_id FROM public.supplier_ledger
                       WHERE entry_type IN ('INVOICE','PAYMENT')
                         AND reference_type='purchase_invoice'
                         AND source_key IS NULL
                         AND EXISTS (SELECT 1 FROM public.supplier_ledger t2
                                     WHERE t2.reference_type='purchase_invoice'
                                       AND t2.reference_id = supplier_ledger.reference_id
                                       AND t2.source_key IS NOT NULL))
ORDER BY reference_id, entry_type, source_key NULLS FIRST;

DELETE FROM public.supplier_ledger
 WHERE entry_type IN ('INVOICE','PAYMENT')
   AND reference_type = 'purchase_invoice'
   AND source_key IS NULL
   AND EXISTS (SELECT 1 FROM public.supplier_ledger t2
               WHERE t2.reference_type='purchase_invoice'
                 AND t2.reference_id = supplier_ledger.reference_id
                 AND t2.source_key IS NOT NULL);

SELECT 'after' AS stage, entry_type, count(*)
FROM public.supplier_ledger GROUP BY entry_type ORDER BY entry_type;

SELECT public.recalculate_supplier_balance(id, 'post-cleanup')
FROM public.suppliers
WHERE id IN (SELECT DISTINCT supplier_id FROM public.supplier_ledger
             WHERE entry_type IN ('INVOICE','PAYMENT'));

-- balance reconciliation check
SELECT s.id, s.name, s.balance,
       COALESCE((SELECT SUM(CASE WHEN sl.entry_type IN ('INVOICE','PURCHASE_INVOICE') THEN sl.credit ELSE -sl.debit END)
                 FROM public.supplier_ledger sl WHERE sl.supplier_id = s.id),0) AS ledger_calc
FROM public.suppliers s
ORDER BY s.name;

ROLLBACK;
