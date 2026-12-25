BEGIN;

-- This repair owns the canonical names of system categories linked to system accounts.
SET LOCAL session_replication_role = replica;

-- Repair UTF-8 mojibake in production and milling cost account names.
UPDATE public.accounts
SET name_ar = seed.name_ar
FROM (
  VALUES
    ('5250', convert_from(decode('d8aad983d8a7d984d98ad98120d8a7d984d8aad8b5d986d98ad8b920d988d8a7d984d8a5d986d8aad8a7d8ac','hex'),'UTF8')),
    ('5251', convert_from(decode('d8a3d8acd988d8b120d8b9d985d8a7d984d8a920d8a7d984d8a5d986d8aad8a7d8ac','hex'),'UTF8')),
    ('5252', convert_from(decode('d988d982d988d8af20d988d8afd98ad8b2d98420d985d8a8d8a7d8b4d8b120d984d984d8a5d986d8aad8a7d8ac','hex'),'UTF8')),
    ('5253', convert_from(decode('d985d988d8a7d8af20d8aad8b9d8a8d8a6d8a920d8bad98ad8b120d985d8aed8b2d986d98ad8a920d984d984d8a5d986d8aad8a7d8ac','hex'),'UTF8')),
    ('5350', convert_from(decode('d8aad983d8a7d984d98ad98120d8aed8afd985d8a920d8a7d984d8b7d8add986','hex'),'UTF8')),
    ('5351', convert_from(decode('d8b9d985d8a7d984d8a920d8aed8afd985d8a920d8a7d984d8b7d8add986','hex'),'UTF8')),
    ('5352', convert_from(decode('d8b7d8a7d982d8a920d988d988d982d988d8af20d8aed8afd985d8a920d8a7d984d8b7d8add986','hex'),'UTF8')),
    ('5353', convert_from(decode('d8b5d98ad8a7d986d8a920d985d8b9d8afd8a7d8aa20d8aed8afd985d8a920d8a7d984d8b7d8add986','hex'),'UTF8')),
    ('5354', convert_from(decode('d985d988d8a7d8af20d8aad8b4d8bad98ad98420d8aed8afd985d8a920d8a7d984d8b7d8add986','hex'),'UTF8'))
) AS seed(code, name_ar)
WHERE public.accounts.code = seed.code;

-- Repair linked system category Arabic labels only.
UPDATE public.expense_categories ec
SET name_ar = a.name_ar,
    is_active = true
FROM public.accounts a
WHERE ec.account_id = a.id
  AND a.code IN ('5251', '5252', '5253', '5351', '5352', '5353', '5354');

DO $verify$
DECLARE
  v_bad text[];
BEGIN
  SELECT array_agg(seed.code)
    INTO v_bad
  FROM (
    VALUES
      ('5250'), ('5251'), ('5252'), ('5253'),
      ('5350'), ('5351'), ('5352'), ('5353'), ('5354')
  ) AS seed(code)
  JOIN public.accounts a ON a.code = seed.code
  WHERE a.name_ar = '????' OR a.name_ar LIKE '%?' OR a.name_ar ~ '^[?]+$';

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Arabic account names are still invalid for: %', array_to_string(v_bad, ', ');
  END IF;
END;
$verify$;

COMMIT;
