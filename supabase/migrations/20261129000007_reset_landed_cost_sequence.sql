BEGIN;

DO $$
DECLARE
  v_max bigint;
BEGIN
  SELECT coalesce(max(
    nullif((regexp_match(voucher_number, '([0-9]+)$'))[1], '')::bigint
  ), 0)
  INTO v_max
  FROM public.landed_cost_vouchers;

  -- تصحيح: لا نستخدم last_value القديم بعد أن كانت أول مزامنة جمعت السنة والأرقام.
  PERFORM setval('public.landed_cost_voucher_seq', v_max, true);
END $$;

COMMIT;
