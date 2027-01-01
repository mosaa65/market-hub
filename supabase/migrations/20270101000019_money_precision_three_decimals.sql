-- ============================================================================
--  20270101000019_money_precision_three_decimals.sql
--  M-8 — رفع دقة أعمدة المال من numeric(18,2) إلى numeric(18,3)
-- ----------------------------------------------------------------------------
--  السياق: أدوات المال المشتركة (backend/src/common/money/money.ts) كانت تقصّ
--  المنازل عند 2 (MONEY_STORAGE_SCALE = 2) لأن كل أعمدة المبالغ numeric(18,2)،
--  فتُضيّع عملات بثلاث منازل (KWD/BHD/OMR/JOD/TND/LYD/IQD). هذا الترحيل يوسّع
--  الحاوية أولاً، ثم يُرفع MONEY_STORAGE_SCALE إلى 3 في الكود.
--
--  النطاق: **كل عمود numeric(18,2) في جداول public** (باستثناء الأعمدة المولّدة
--  GENERATED — لا يجوز تغيير نوعها)، بلا فقد قيم: التوسيع 18,2 → 18,3 يحافظ على
--  القيم بلا تقريب. لا يُغيّر أي قيد CHECK أو افتراضي.
--
--  النمط: كما في 20261228000001 (رفع دقة أسعار الوحدة) — تُحفظ تعريفات العروض
--  المعتمدة (بشكل تكراري) ومُشغّلات UPDATE OF، ثم تُسقط وتُعاد بنفس التعريف
--  والملكية والتعليقات والصلاحيات.
--
--  معرّف آمن للتكرار: الأعمدة الموجودة فعلًا بالنوع numeric(18,2) فقط.
-- ============================================================================

BEGIN;

-- ── 1) جرد كل أعمدة المال numeric(18,2) (غير المولّدة) في public ────────────
CREATE TEMP TABLE money_18_2_columns ON COMMIT DROP AS
SELECT c.oid AS rel_oid, c.relname AS tbl, a.attnum, a.attname AS col
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  JOIN pg_attribute a ON a.attrelid = c.oid
 WHERE c.relkind IN ('r', 'p')
   AND a.attnum > 0
   AND NOT a.attisdropped
   AND a.attgenerated = ''           -- استثناء الأعمدة المولّدة (لا نوعها قابل للتغيير)
   AND a.atttypid = 'numeric'::regtype
   AND a.atttypmod = ((18 << 16) | 2); -- numeric(18,2) بالضبط

-- ── 2) كل العروض المعتمدة على هذه الأعمدة (بشكل تكراري حتى عمق 20) ─────────
CREATE TEMP TABLE money_18_2_views ON COMMIT DROP AS
WITH RECURSIVE deps(view_oid, depth) AS (
  SELECT DISTINCT r.ev_class, 1
    FROM pg_depend d
    JOIN pg_rewrite r ON r.oid = d.objid
    JOIN money_18_2_columns tc ON tc.rel_oid = d.refobjid AND tc.attnum = d.refobjsubid
   WHERE d.classid = 'pg_rewrite'::regclass
     AND d.refclassid = 'pg_class'::regclass
     AND r.ev_class <> d.refobjid
  UNION
  SELECT r.ev_class, deps.depth + 1
    FROM deps
    JOIN pg_depend d ON d.refobjid = deps.view_oid
                    AND d.classid = 'pg_rewrite'::regclass
                    AND d.refclassid = 'pg_class'::regclass
    JOIN pg_rewrite r ON r.oid = d.objid
   WHERE r.ev_class <> deps.view_oid
     AND deps.depth < 20
)
SELECT c.oid AS view_oid,
       c.relname,
       c.relkind,
       max(deps.depth) AS depth,
       pg_get_viewdef(c.oid, true) AS definition,
       c.reloptions,
       pg_get_userbyid(c.relowner) AS owner_name,
       obj_description(c.oid, 'pg_class') AS comment,
       c.relacl
  FROM deps
  JOIN pg_class c ON c.oid = deps.view_oid
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
 GROUP BY c.oid, c.relname, c.relkind, c.reloptions, c.relowner, c.relacl;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM money_18_2_views WHERE relkind <> 'v') THEN
    RAISE EXCEPTION 'money precision: a materialized view depends on a money column (%)',
      (SELECT string_agg(relname, ', ') FROM money_18_2_views WHERE relkind <> 'v');
  END IF;
END $$;

-- ── 3) مُشغّلات UPDATE OF المعلّقة على هذه الأعمدة ───────────────────────────
CREATE TEMP TABLE money_18_2_triggers ON COMMIT DROP AS
SELECT DISTINCT tg.tgname, c.relname, pg_get_triggerdef(tg.oid) AS definition, tg.tgenabled
  FROM pg_trigger tg
  JOIN pg_class c ON c.oid = tg.tgrelid
  JOIN money_18_2_columns tc ON tc.rel_oid = tg.tgrelid AND tc.attnum = ANY (tg.tgattr::int2[])
 WHERE NOT tg.tgisinternal;

-- ── 4) أسقط العروض ثم المشغّلات ثم وسّع الأعمدة ثم أعد المشغّلات ─────────────
DO $$
DECLARE
  v record;
BEGIN
  FOR v IN SELECT * FROM money_18_2_views ORDER BY depth DESC LOOP
    EXECUTE format('DROP VIEW IF EXISTS public.%I', v.relname);
  END LOOP;

  FOR v IN SELECT * FROM money_18_2_triggers LOOP
    EXECUTE format('DROP TRIGGER %I ON public.%I', v.tgname, v.relname);
  END LOOP;

  FOR v IN SELECT * FROM money_18_2_columns LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN %I TYPE numeric(18,3) USING %I::numeric',
      v.tbl, v.col, v.col
    );
  END LOOP;

  FOR v IN SELECT * FROM money_18_2_triggers LOOP
    EXECUTE v.definition;
    IF v.tgenabled = 'D' THEN
      EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER %I', v.relname, v.tgname);
    END IF;
  END LOOP;
END $$;

-- ── 5) أعد العروض كما كانت (بالتعريف والعنونة والصلاحيات) ─────────────────
DO $$
DECLARE
  v_view record;
  v_grant record;
  v_options text;
  v_grantee text;
BEGIN
  FOR v_view IN SELECT * FROM money_18_2_views ORDER BY depth ASC LOOP
    v_options := CASE WHEN cardinality(v_view.reloptions) > 0
                      THEN format(' WITH (%s)', array_to_string(v_view.reloptions, ', '))
                      ELSE '' END;
    EXECUTE format('CREATE VIEW public.%I%s AS %s', v_view.relname, v_options, v_view.definition);
    EXECUTE format('ALTER VIEW public.%I OWNER TO %I', v_view.relname, v_view.owner_name);

    IF v_view.comment IS NOT NULL THEN
      EXECUTE format('COMMENT ON VIEW public.%I IS %L', v_view.relname, v_view.comment);
    END IF;

    IF v_view.relacl IS NOT NULL THEN
      FOR v_grant IN SELECT * FROM aclexplode(v_view.relacl) LOOP
        v_grantee := CASE WHEN v_grant.grantee = 0
                          THEN 'PUBLIC'
                          ELSE quote_ident(pg_get_userbyid(v_grant.grantee)) END;
        EXECUTE format(
          'GRANT %s ON public.%I TO %s%s',
          v_grant.privilege_type,
          v_view.relname,
          v_grantee,
          CASE WHEN v_grant.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END
        );
      END LOOP;
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;