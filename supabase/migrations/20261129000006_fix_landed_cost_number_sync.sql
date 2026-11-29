BEGIN;

-- السجلات القديمة قد تكون بصيغة LC-YYYY-00007؛ استخدم آخر جزء رقمي فقط.
DO $$
DECLARE
  v_max bigint;
BEGIN
  SELECT coalesce(max(
    nullif(split_part(voucher_number, '-', 3), '')::bigint
  ), 0)
  INTO v_max
  FROM public.landed_cost_vouchers;

  PERFORM setval(
    'public.landed_cost_voucher_seq',
    greatest(v_max, (SELECT last_value FROM public.landed_cost_voucher_seq)),
    true
  );
END $$;

COMMIT;
