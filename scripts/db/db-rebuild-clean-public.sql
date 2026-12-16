-- مسح شامل لمخطط public قبل تطبيق ترحيلات التطبيق.
-- يُطبق فقط من scripts/db/db-rebuild-local.mjs على قاعدة Docker المحلية
-- بعد إعادة إنشاء مجلد البيانات — يضمن صفحة بيضاء حتى لو فشلت جولة سابقة
-- وتركت كائنات (الترحيلات غير كلها idempotent).
DO $$
DECLARE r record;
BEGIN
  -- 1) حذف كل الدوال في public
  FOR r IN
    SELECT p.oid AS fnoid
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
  LOOP
    EXECUTE 'DROP FUNCTION ' || r.fnoid::regprocedure::text || ' CASCADE';
  END LOOP;

  -- 2) حذف كل الجداول والعروض والمواد المتجسدة والتسلسلات والأنواع
  --    (لا نلمس الكائنات التابعة لامتداد pg_graphql داخل graphql — d.deptype = 'e')
  FOR r IN
    SELECT c.relname::text AS objname, c.relkind::text AS kind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
  LOOP
    IF r.kind IN ('r', 'p', 'v', 'm') THEN
      EXECUTE 'DROP TABLE ' || quote_ident(r.objname) || ' CASCADE';
    ELSE
      EXECUTE 'DROP SEQUENCE ' || quote_ident(r.objname) || ' CASCADE';
    END IF;
  END LOOP;

  -- 3) حذف كل الأنواع المخصصة في public
  FOR r IN
    SELECT t.typname::text AS tname
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
      AND t.typtype IN ('e', 'c', 'd', 'r')
      AND t.typname NOT LIKE '_%'
  LOOP
    EXECUTE 'DROP TYPE ' || quote_ident(r.tname) || ' CASCADE';
  END LOOP;
END $$;

-- 4) صلاحيات المخطط الافتراضية
GRANT ALL ON SCHEMA public TO postgres, anon, authenticated, service_role;
