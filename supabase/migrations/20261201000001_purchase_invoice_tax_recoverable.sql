-- ============================================================================
-- إضافة علم استرداد ضريبة المدخلات إلى فواتير المشتريات
--
-- السبب: كان قيد المشتريات يُرسل الضريبة دائمًا إلى 1316 (أصل ضريبي مسترد)،
-- والمرتجع يعكسها من 1316 أيضًا. لكن الضريبة غير القابلة للاسترداد يجب أن
-- تُرسمل في تكلفة المخزون/المصروف (IAS 2). بلا هذا العمود لا يمكن للمرتجع
-- أن يعرف كيف عالجت الفاتورة الأصلية ضريبتها، فينشأ خلل دائم بين الفاتورة
-- والمرتجع عند وجود ضريبة غير مستردة.
--
-- الافتراضي true = السلوك الحالي (ضريبة مستردة)، فلا يتغيّر أي مستند قائم.
-- يعيد التشغيل بأمان على قواعد سابقة أو قواعد أضيف فيها العمود يدويًا.
-- يبدّل إلى مالك الجدول داخل معاملة الترحيل إذا كان دور الاتصال مخولًا بذلك؛
-- لا يغيّر ملكية الجدول ولا يحاول تجاوز صلاحيات قاعدة البيانات.
-- ============================================================================

DO $migration$
DECLARE
  v_table_owner name;
  v_column_type oid;
  v_column_not_null boolean;
BEGIN
  SELECT owner_role.rolname
    INTO v_table_owner
    FROM pg_class AS relation
    JOIN pg_namespace AS ns ON ns.oid = relation.relnamespace
    JOIN pg_roles AS owner_role ON owner_role.oid = relation.relowner
    WHERE ns.nspname = 'public'
     AND relation.relname = 'purchase_invoices'
     AND relation.relkind IN ('r', 'p');

  IF v_table_owner IS NULL THEN
    RAISE EXCEPTION 'Required table public.purchase_invoices was not found; refusing purchase tax migration.'
      USING ERRCODE = '42P01';
  END IF;

  IF current_user <> v_table_owner THEN
    BEGIN
      EXECUTE format('SET LOCAL ROLE %I', v_table_owner);
    EXCEPTION
      WHEN insufficient_privilege THEN
        RAISE EXCEPTION 'Cannot apply purchase tax migration: the migration role cannot assume owner role "%".', v_table_owner
          USING ERRCODE = '42501',
                HINT = 'Run migrations with the database migration administrator or the owner of public.purchase_invoices. Table ownership was not changed.';
    END;
  END IF;

  ALTER TABLE public.purchase_invoices
    ADD COLUMN IF NOT EXISTS tax_recoverable boolean DEFAULT true;

  SELECT attribute.atttypid, attribute.attnotnull
    INTO v_column_type, v_column_not_null
    FROM pg_attribute AS attribute
   WHERE attribute.attrelid = 'public.purchase_invoices'::regclass
     AND attribute.attname = 'tax_recoverable'
     AND attribute.attnum > 0
     AND NOT attribute.attisdropped;

  IF v_column_type IS DISTINCT FROM 'boolean'::regtype::oid THEN
    RAISE EXCEPTION 'Column public.purchase_invoices.tax_recoverable exists with an incompatible type; expected boolean.'
      USING ERRCODE = '42804';
  END IF;

  ALTER TABLE public.purchase_invoices
    ALTER COLUMN tax_recoverable SET DEFAULT true;

  IF NOT v_column_not_null THEN
    UPDATE public.purchase_invoices
       SET tax_recoverable = true
     WHERE tax_recoverable IS NULL;

    ALTER TABLE public.purchase_invoices
      ALTER COLUMN tax_recoverable SET NOT NULL;
  END IF;

  COMMENT ON COLUMN public.purchase_invoices.tax_recoverable IS
    'هل ضريبة المدخلات على هذه الفاتورة قابلة للاسترداد؟ true => أصل ضريبي 1316، false => تُرسمل في تكلفة المخزون/المصروف.';
END;
$migration$;
