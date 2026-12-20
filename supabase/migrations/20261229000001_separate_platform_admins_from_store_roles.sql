-- Keep platform administration separate from store membership without
-- violating the last-active-store-owner constraint. A platform admin's owner
-- role is removed only after an active non-platform owner exists.
BEGIN;

DELETE FROM public.user_roles AS ur
USING public.platform_admins AS pa
WHERE ur.user_id = pa.user_id
  AND ur.role <> 'owner'::public.app_role;

-- The deferred owner guard runs at COMMIT. Preserve an owner membership when
-- removing it would leave the store without any active non-platform owner.
DELETE FROM public.user_roles AS ur
USING public.platform_admins AS pa
WHERE ur.user_id = pa.user_id
  AND ur.role = 'owner'::public.app_role
  AND EXISTS (
    SELECT 1
    FROM public.user_roles AS candidate
    JOIN public.profiles AS profile ON profile.id = candidate.user_id
    WHERE candidate.role = 'owner'::public.app_role
      AND profile.is_active
      AND NOT EXISTS (
        SELECT 1
        FROM public.platform_admins AS candidate_admin
        WHERE candidate_admin.user_id = candidate.user_id
      )
  );

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.user_roles AS ur
    JOIN public.platform_admins AS pa ON pa.user_id = ur.user_id
    JOIN public.profiles AS profile ON profile.id = ur.user_id
    WHERE ur.role = 'owner'::public.app_role
      AND profile.is_active
  ) THEN
    RAISE NOTICE 'An active platform admin still owns the store. Assign an active non-platform store owner, then remove the platform admin owner role.';
  END IF;
END;
$$;

COMMIT;
