-- المرحلة 13.2 (جزء 2-ج) — استرجاع item_stock_effect
--
-- 032 أسقط بالخطأ `item_stock_effect` — سببها منطقي وليس تصادفياً: الشرط
-- `NOT EXISTS (SELECT 1 FROM pg_depend WHERE refobjid = p.oid …)` كان يستثني
-- الدالة من الإسقاط فقط إن كانت **مستهدَفة** بتبعية، بينما التي لها **تبعيات
-- صادرة** (وهي كل دالة تستدعي غيرها) لا تُستثنى. النتيجة: الدالة التي تقرأها
-- `resolve_sale_line` (الـ View/الـ LATERAL) اختفت، فصار أي بيع يفشل.
--
-- الإصلاح: إعادة بناء الدالة بنص 006 الأصلي حرفياً (SECURITY DEFINER, STABLE)
-- ومنحها لـ authenticated (الباك اند يعمل تحت هذا الدور)، ثم توثيق الدرس في
-- DECISIONS-LOG: لا تُسقط دالة قبل فحص `pg_depend` في **اتجاهين**، واستخدم
-- `DROP … ` فقط بعد `pg_get_functiondef` يُظهر خلوّ التعريف من أي استدعاء إليها.

CREATE OR REPLACE FUNCTION public.item_stock_effect(p_item_id uuid, p_direction text)
    RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_nature public.item_nature;
  v_policy public.inventory_policy;
BEGIN
  SELECT p.item_nature INTO v_nature FROM public.products p WHERE p.id = p_item_id;
  IF v_nature IS NULL THEN
    RETURN 'NONE';
  END IF;

  -- A SERVICE never moves company stock, in either direction.
  IF v_nature = 'SERVICE' THEN
    RETURN 'NONE';
  END IF;

  v_policy := public.item_effective_policy(p_item_id);

  -- Rule 4 / Rule 5: only TRACKED goods move stock. UNTRACKED goods are sold
  -- and purchased without any inventory effect; CUSTOMER_OWNED material is
  -- never company stock, so a normal sale/purchase never touches it.
  IF v_policy <> 'TRACKED' THEN
    RETURN 'NONE';
  END IF;

  RETURN CASE WHEN p_direction = 'out' THEN 'STOCK_ISSUE' ELSE 'STOCK_RECEIPT' END;
END $$;

REVOKE EXECUTE ON FUNCTION public.item_stock_effect(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.item_stock_effect(uuid, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
