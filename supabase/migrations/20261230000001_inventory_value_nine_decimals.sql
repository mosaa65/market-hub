-- رفع دقة قيم حركة المخزون والمستندات المخزنية وتكاليف الوحدة المتبقية إلى 9 منازل.
--
-- السبب: تكاليف الوحدة وقيم طبقات التكلفة محفوظة أصلًا بـ 9 منازل (20261228000001)،
-- لكن «قيمة الحركة» نفسها (stock_movements.total_cost) وإجماليات التسويات والأرصدة
-- الافتتاحية كانت numeric(14,2)، وتكاليف الوحدة في توزيع التكاليف الإضافية كانت 4/6 منازل.
-- التقريب هناك يُظهر قيمة حركة لا تساوي الكمية × التكلفة، ويجعل عكس المشتريات/المرتجعات
-- يعيد تكلفة مقرّبة فتبقى كسور وهمية في المتوسط المرجح (أرباح أو خسائر وهمية).
--
-- النطاق: قيم المخزون وتكاليف الوحدة غير النقدية فقط. إجماليات الفواتير والمدفوعات
-- والقيود المحاسبية تبقى بدقة العملة (منزلتان) لأنها مبالغ نقدية فعلية.
--
-- نفس آلية الترحيل 20261228000001: حفظ العروض المعتمدة ومُشغّلات UPDATE OF ثم إسقاطها
-- وتغيير النوع وإعادتها كما كانت بالملكية والتعليقات والصلاحيات.

BEGIN;

CREATE TEMP TABLE inv_value_dp_targets (tbl text, col text, typ text) ON COMMIT DROP;
INSERT INTO inv_value_dp_targets (tbl, col, typ) VALUES
  -- قيم حركة المخزون والمستندات المخزنية (قيمة = كمية × تكلفة وحدة بـ 9 منازل)
  ('stock_movements', 'total_cost', 'numeric(28,9)'),
  ('stock_adjustment_items', 'total_cost', 'numeric(28,9)'),
  ('stock_adjustments', 'total_value', 'numeric(28,9)'),
  ('stock_opening_items', 'total_cost', 'numeric(28,9)'),
  ('stock_openings', 'total_value', 'numeric(28,9)'),
  -- تكاليف الوحدة في توزيع التكاليف الإضافية (كانت 4 و6 منازل)
  ('landed_cost_allocations', 'cost_per_unit', 'numeric(24,9)'),
  ('landed_cost_allocations', 'original_unit_cost', 'numeric(24,9)'),
  ('landed_cost_allocations', 'new_unit_cost', 'numeric(24,9)'),
  -- سجل تدقيق التكلفة
  ('costing_audit_log', 'incoming_cost', 'numeric(24,9)'),
  ('costing_audit_log', 'valuation_cost', 'numeric(24,9)'),
  ('costing_audit_log', 'value_after', 'numeric(28,9)'),
  -- تكاليف/أجور الوحدة في المطحنة (ديزل لكل وحدة، أجرة الطحن لكل كيس/كجم)
  ('milling_operation_costs', 'diesel_unit_cost', 'numeric(24,9)'),
  ('milling_service_documents', 'fee_per_unit', 'numeric(24,9)');

-- الأعمدة الموجودة فعلًا فقط (بعض الأعمدة اختيارية بحسب الوحدات المفعّلة).
CREATE TEMP TABLE inv_value_dp_columns ON COMMIT DROP AS
SELECT c.oid AS rel_oid, c.relname AS tbl, a.attnum, a.attname AS col, t.typ
  FROM inv_value_dp_targets t
  JOIN pg_class c ON c.relname = t.tbl AND c.relkind IN ('r', 'p')
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = t.col AND NOT a.attisdropped
 -- لا نضيّق عمودًا أوسع أصلًا: نغيّر فقط ما كانت دقته/منازله أقل من الهدف.
 WHERE a.atttypid = 'numeric'::regtype
   AND (a.atttypmod = -1) IS FALSE
   AND (((a.atttypmod - 4) & 65535) < 9
        OR ((a.atttypmod - 4) >> 16) < substring(t.typ from '\((\d+),')::int);

-- كل العروض المعتمدة على هذه الأعمدة، وما يعتمد عليها من عروض، مع عمق الاعتماد.
CREATE TEMP TABLE inv_value_dp_views ON COMMIT DROP AS
WITH RECURSIVE deps(view_oid, depth) AS (
  SELECT DISTINCT r.ev_class, 1
    FROM pg_depend d
    JOIN pg_rewrite r ON r.oid = d.objid
    JOIN inv_value_dp_columns tc ON tc.rel_oid = d.refobjid AND tc.attnum = d.refobjsubid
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
  IF EXISTS (SELECT 1 FROM inv_value_dp_views WHERE relkind <> 'v') THEN
    RAISE EXCEPTION 'inventory value precision: a materialized view depends on a target column (%)',
      (SELECT string_agg(relname, ', ') FROM inv_value_dp_views WHERE relkind <> 'v');
  END IF;
END;
$$;

-- مُشغّلات UPDATE OF المعلّقة على هذه الأعمدة تمنع تغيير النوع (SQLSTATE 0A000).
CREATE TEMP TABLE inv_value_dp_triggers ON COMMIT DROP AS
SELECT DISTINCT tg.tgname, c.relname, pg_get_triggerdef(tg.oid) AS definition, tg.tgenabled
  FROM pg_trigger tg
  JOIN pg_class c ON c.oid = tg.tgrelid
  JOIN inv_value_dp_columns tc ON tc.rel_oid = tg.tgrelid AND tc.attnum = ANY (tg.tgattr::int2[])
 WHERE NOT tg.tgisinternal;

DO $$
DECLARE
  v record;
BEGIN
  FOR v IN SELECT * FROM inv_value_dp_views ORDER BY depth DESC LOOP
    EXECUTE format('DROP VIEW IF EXISTS public.%I', v.relname);
  END LOOP;

  FOR v IN SELECT * FROM inv_value_dp_triggers LOOP
    EXECUTE format('DROP TRIGGER %I ON public.%I', v.tgname, v.relname);
  END LOOP;

  FOR v IN SELECT * FROM inv_value_dp_columns LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN %I TYPE %s USING %I::numeric',
      v.tbl, v.col, v.typ, v.col
    );
  END LOOP;

  FOR v IN SELECT * FROM inv_value_dp_triggers LOOP
    EXECUTE v.definition;
    IF v.tgenabled = 'D' THEN
      EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER %I', v.relname, v.tgname);
    END IF;
  END LOOP;
END;
$$;

DO $$
DECLARE
  v_view record;
  v_grant record;
  v_options text;
  v_grantee text;
BEGIN
  FOR v_view IN SELECT * FROM inv_value_dp_views ORDER BY depth ASC LOOP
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
END;
$$;

COMMIT;
