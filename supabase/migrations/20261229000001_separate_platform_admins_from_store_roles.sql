-- Keep platform administration separate from store membership.
-- Platform admins create the first store owner through the application; they
-- must not count as store users or receive the store-wide owner role.
BEGIN;

DELETE FROM public.user_roles AS ur
USING public.platform_admins AS pa
WHERE ur.user_id = pa.user_id;

COMMIT;
