-- ═══════════════════════════════════════════════════════════════════════════
-- دمج وحدات القياس المكررة (مثل «كيس» الظاهرة مرتين)
--
-- السبب: بذرة 04_units.sql كانت تُدرج «كيس» و«Bag» معاً، وكلاهما name_ar = 'كيس'
-- ونوعه PACKAGING، فتظهر «كيس» مرتين في كل قوائم الوحدات.
--
-- القرار:
-- * تُعدّ الوحدتان مكررتين إذا تطابق الاسم العربي (بعد التهذيب) ونوع الوحدة والمعامل.
-- * تُحفظ وحدة واحدة: التي اسمها = اسمها العربي، ثم الأقدم.
-- * تُنقل كل المراجع (كل مفاتيح FK المشيرة إلى units) إلى الوحدة المحفوظة.
--   في product_uoms لا يُنقل السطر إذا كان للصنف سطر بالوحدة المحفوظة (قيد التفرد)،
--   وتبقى الوحدة المكررة حينها ولا تُحذف.
-- * كل دمج في كتلة مستقلة: أي تعارض (قيد، مشغّل حماية) يلغي دمج تلك الوحدة فقط
--   ويسجّل NOTICE، دون إيقاف الترحيل.
-- لا يغيّر أي كمية أو معامل تحويل أو قيد محاسبي؛ يغيّر معرّف الوحدة المشار إليه فقط.
-- ═══════════════════════════════════════════════════════════════════════════

DO $$
DECLARE
  grp record;
  dup_id uuid;
  fk record;
  remaining bigint;
BEGIN
  FOR grp IN
    SELECT
      lower(btrim(coalesce(name_ar, name))) AS label,
      dimension_code,
      factor_to_reference,
      (array_agg(id ORDER BY (name = coalesce(name_ar, name)) DESC, created_at, id))[1] AS keep_id,
      (array_agg(id ORDER BY (name = coalesce(name_ar, name)) DESC, created_at, id))[2:] AS dup_ids
    FROM public.units
    GROUP BY 1, 2, 3
    HAVING count(*) > 1
  LOOP
    FOREACH dup_id IN ARRAY grp.dup_ids LOOP
      BEGIN
        -- product_uoms أولاً لاحترام UNIQUE (product_id, unit_id).
        UPDATE public.product_uoms pu
           SET unit_id = grp.keep_id
         WHERE pu.unit_id = dup_id
           AND NOT EXISTS (
             SELECT 1 FROM public.product_uoms k
              WHERE k.product_id = pu.product_id AND k.unit_id = grp.keep_id
           );

        FOR fk IN
          SELECT c.conrelid::regclass AS tbl, a.attname AS col
            FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
           WHERE c.contype = 'f'
             AND c.confrelid = 'public.units'::regclass
             AND array_length(c.conkey, 1) = 1
             AND c.conrelid <> 'public.product_uoms'::regclass
        LOOP
          EXECUTE format('UPDATE %s SET %I = $1 WHERE %I = $2', fk.tbl, fk.col, fk.col)
            USING grp.keep_id, dup_id;
        END LOOP;

        SELECT count(*) INTO remaining FROM public.product_uoms WHERE unit_id = dup_id;
        IF remaining = 0 THEN
          DELETE FROM public.units WHERE id = dup_id;
          RAISE NOTICE 'units: merged duplicate % into % (%)', dup_id, grp.keep_id, grp.label;
        ELSE
          RAISE NOTICE 'units: % kept — % product(s) define both units', dup_id, remaining;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE 'units: could not merge % into %: %', dup_id, grp.keep_id, SQLERRM;
      END;
    END LOOP;
  END LOOP;
END $$;
