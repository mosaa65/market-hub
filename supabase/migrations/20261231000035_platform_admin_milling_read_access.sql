-- Platform superadmins are kept out of tenant/store user_roles by design.
-- They may still access the platform's milling workspace when the module is enabled.
BEGIN;

CREATE OR REPLACE FUNCTION public.can_view_milling() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT public.is_staff(auth.uid())
     AND COALESCE((
       SELECT cs.catalog_modules->>'millingMode'
         FROM public.company_settings cs
        WHERE cs.id = 1
     ), 'simplified') <> 'none'
     AND (
       EXISTS (
         SELECT 1
           FROM public.user_roles ur
          WHERE ur.user_id = auth.uid()
            AND ur.role IN ('owner', 'manager', 'accountant', 'warehouse', 'cashier')
       )
       OR public.is_platform_superadmin(auth.uid())
     );
$$;

REVOKE ALL ON FUNCTION public.can_view_milling() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_milling() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
