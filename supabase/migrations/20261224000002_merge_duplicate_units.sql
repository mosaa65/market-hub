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
-- * إذا عرّف أي صنف الوحدتين معاً في product_uoms لا يُدمج شيء لتلك الوحدة إطلاقاً
--   (لا الحركات ولا غيرها)، لأن معامليهما قد يختلفان؛ وتبقى ظاهرة لمراجعتها يدوياً.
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
        -- إذا عرّف صنفٌ الوحدتين معاً (ربما بمعاملين مختلفين، مثل كيس 10 كجم وكيس 50 كجم)
        -- فلا يُدمج شيء لهذه الوحدة، حتى لا تُقرأ كميات حركاتها بمعامل الوحدة الأخرى.
        SELECT count(DISTINCT d.product_id) INTO remaining
          FROM public.product_uoms d
          JOIN public.product_uoms k ON k.product_id = d.product_id AND k.unit_id = grp.keep_id
         WHERE d.unit_id = dup_id;
        IF remaining > 0 THEN
          RAISE NOTICE 'units: % kept — % product(s) define both units', dup_id, remaining;
          CONTINUE;
        END IF;

        -- كل المفاتيح الأجنبية أحادية العمود المشيرة إلى units (منها product_uoms وproducts
        -- وسطور الحركات)، فتبقى الكميات ومعاملاتها كما هي وتتغير الوحدة المشار إليها فقط.
        FOR fk IN
          SELECT c.conrelid::regclass AS tbl, a.attname AS col
            FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
           WHERE c.contype = 'f'
             AND c.confrelid = 'public.units'::regclass
             AND array_length(c.conkey, 1) = 1
        LOOP
          EXECUTE format('UPDATE %s SET %I = $1 WHERE %I = $2', fk.tbl, fk.col, fk.col)
            USING grp.keep_id, dup_id;
        END LOOP;

        DELETE FROM public.units WHERE id = dup_id;
        RAISE NOTICE 'units: merged duplicate % into % (%)', dup_id, grp.keep_id, grp.label;
      EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE 'units: could not merge % into %: %', dup_id, grp.keep_id, SQLERRM;
      END;
    END LOOP;
  END LOOP;
END $$;
