-- ============================================================================
-- فرض نمط المنشأة على مستوى قاعدة البيانات
-- ============================================================================
-- عند ضبط company_settings.catalog_modules.millingMode على none يجب ألا
-- تبقى أي سياسة RLS أو دالة صلاحية قادرة على تمرير عمليات المطحنة.

BEGIN;

CREATE OR REPLACE FUNCTION public.can_operate_milling() RETURNS boolean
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
            AND ur.role IN ('owner', 'manager', 'warehouse', 'cashier')
       )
       OR public.is_platform_superadmin(auth.uid())
     );
$$;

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
     AND EXISTS (
       SELECT 1
         FROM public.user_roles ur
        WHERE ur.user_id = auth.uid()
          AND ur.role IN ('owner', 'manager', 'accountant', 'warehouse', 'cashier')
     );
$$;

REVOKE ALL ON FUNCTION public.can_operate_milling() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_view_milling() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_operate_milling() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_view_milling() TO authenticated, service_role;

COMMIT;
