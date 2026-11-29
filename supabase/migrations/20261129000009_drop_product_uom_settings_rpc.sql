BEGIN;

DROP FUNCTION IF EXISTS public.save_product_uom_settings(uuid, jsonb, jsonb, integer);

COMMIT;

NOTIFY pgrst, 'reload schema';