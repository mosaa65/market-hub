import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { PgService } from "../../../core/database/pg.service";

/**
 * إصلاح ذاتي لمخطط «أجور الطحن في مرحلة الطحن».
 *
 * السبب: سند الاستلام العيني (بلا فاتورة أجور) يتطلب أن يقبل
 * milling_service_documents.sales_invoice_id القيمة NULL وأن توجد جداول
 * milling_fee_prepaid_ledger وmilling_operation_invoices. عند قاعدة لم يُطبَّق
 * عليها ترحيل 20261231000025 (مثلاً بسبب تعارض ترقيم الترحيلات سابقاً) يفشل
 * كل استلام، فلا تظهر السجلات ولا أرصدة الحبوب في شاشة الطحن.
 *
 * هذه الخدمة تفحص المخطط عند الإقلاع وقبل كل عملية أمانات، وإن كان ناقصاً
 * تطبّق نفس محتوى الترحيل (وهو idempotent بالكامل) داخل معاملة مستقلة مع
 * قفل استشاري لمنع التطبيق المتوازي. لا يُشغَّل أي DDL إن كان المخطط سليماً.
 * المصدر المرجعي: supabase/migrations/20261231000025_repair_milling_fee_stage_schema.sql
 */
const REPAIR_SQL = String.raw`
-- 1) مفتاح المرحلة
ALTER TABLE public.company_settings
  ADD COLUMN IF NOT EXISTS milling_fee_stage text NOT NULL DEFAULT 'milling';
ALTER TABLE public.company_settings
  DROP CONSTRAINT IF EXISTS company_settings_milling_fee_stage_check;
ALTER TABLE public.company_settings
  ADD CONSTRAINT company_settings_milling_fee_stage_check
  CHECK (milling_fee_stage IN ('intake', 'milling'));
ALTER TABLE public.company_settings
  ADD COLUMN IF NOT EXISTS milling_fee_stage_changed_at timestamptz;
UPDATE public.company_settings
   SET milling_fee_stage_changed_at = coalesce(milling_fee_stage_changed_at, now())
 WHERE id = 1;
COMMENT ON COLUMN public.company_settings.milling_fee_stage IS
  'مرحلة إصدار فاتورة أجور الطحن: milling = عند الطحن (افتراضي)، intake = عند الاستلام (السلوك القديم).';

-- 2) سند استلام بلا فاتورة
ALTER TABLE public.milling_service_documents
  ALTER COLUMN sales_invoice_id DROP NOT NULL;

-- 3) فاتورة أجور عملية الطحن
CREATE TABLE IF NOT EXISTS public.milling_operation_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL UNIQUE,
  operation_number text NOT NULL UNIQUE,
  sales_invoice_id uuid UNIQUE REFERENCES public.sales_invoices(id) ON DELETE RESTRICT,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  warehouse_id uuid NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  service_item_id uuid REFERENCES public.products(id) ON DELETE RESTRICT,
  billing_basis text NOT NULL CHECK (billing_basis IN ('PER_BAG', 'PER_KG')),
  fee_per_unit numeric(24,9) NOT NULL DEFAULT 0 CHECK (fee_per_unit >= 0),
  milled_quantity numeric(14,3) NOT NULL DEFAULT 0 CHECK (milled_quantity >= 0),
  prepaid_quantity_applied numeric(14,3) NOT NULL DEFAULT 0 CHECK (prepaid_quantity_applied >= 0),
  fee_quantity numeric(14,3) NOT NULL DEFAULT 0 CHECK (fee_quantity >= 0),
  gross_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (gross_amount >= 0),
  discount numeric(18,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total numeric(18,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  reversed_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT milling_operation_invoices_qty_check
    CHECK (fee_quantity <= milled_quantity + 0.001)
);
CREATE INDEX IF NOT EXISTS idx_milling_operation_invoices_customer
  ON public.milling_operation_invoices(customer_id, created_at);

ALTER TABLE public.milling_operation_invoices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS milling_operation_invoices_read ON public.milling_operation_invoices;
CREATE POLICY milling_operation_invoices_read
  ON public.milling_operation_invoices
  FOR SELECT TO authenticated
  USING (public.can_view_milling());
REVOKE ALL ON TABLE public.milling_operation_invoices FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.milling_operation_invoices TO authenticated;
GRANT ALL ON TABLE public.milling_operation_invoices TO service_role;

-- 4) رصيد الكمية المدفوعة الأجور مسبقاً
CREATE TABLE IF NOT EXISTS public.milling_fee_prepaid_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  warehouse_id uuid NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  item_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  bags numeric(14,3) NOT NULL DEFAULT 0,
  kg numeric(14,3) NOT NULL DEFAULT 0,
  source_type text NOT NULL CHECK (source_type IN (
    'opening_cutover', 'intake_invoiced', 'milling_consumed', 'milling_reversed', 'intake_edit',
    'custody_clamp'
  )),
  source_id uuid,
  reference text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_milling_fee_prepaid_ledger_key
  ON public.milling_fee_prepaid_ledger(customer_id, warehouse_id, item_id);
CREATE INDEX IF NOT EXISTS idx_milling_fee_prepaid_ledger_source
  ON public.milling_fee_prepaid_ledger(source_id) WHERE source_id IS NOT NULL;

ALTER TABLE public.milling_fee_prepaid_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS milling_fee_prepaid_ledger_read ON public.milling_fee_prepaid_ledger;
CREATE POLICY milling_fee_prepaid_ledger_read
  ON public.milling_fee_prepaid_ledger
  FOR SELECT TO authenticated
  USING (public.can_view_milling());
REVOKE ALL ON TABLE public.milling_fee_prepaid_ledger FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.milling_fee_prepaid_ledger TO authenticated;
GRANT ALL ON TABLE public.milling_fee_prepaid_ledger TO service_role;

-- زرع تلقائي: كل رصيد حبوب قائم الآن دُفعت أجوره عند الاستلام.
INSERT INTO public.milling_fee_prepaid_ledger
  (customer_id, warehouse_id, item_id, bags, kg, source_type, reference)
SELECT b.customer_id, b.warehouse_id, b.item_id,
       greatest(b.bags, 0), greatest(b.kg, 0), 'opening_cutover',
       'رصيد مدفوع الأجور عند الاستلام قبل نقل الأجور إلى الطحن'
  FROM (
    SELECT l.customer_id, l.warehouse_id, l.item_id,
           sum(l.bags_in - l.bags_out) AS bags,
           sum(l.kg_in - l.kg_out) AS kg
      FROM public.custody_ledger l
     WHERE l.customer_id IS NOT NULL
       AND l.warehouse_id IS NOT NULL
       AND l.item_id IN (
         SELECT DISTINCT x.item_id FROM public.custody_ledger x
          WHERE x.entry_type::text IN ('INTAKE', 'OPENING')
       )
     GROUP BY l.customer_id, l.warehouse_id, l.item_id
  ) b
 WHERE (b.bags > 0 OR b.kg > 0)
   AND NOT EXISTS (
     SELECT 1 FROM public.milling_fee_prepaid_ledger p WHERE p.source_type = 'opening_cutover'
   );

-- 4ب) قصّ الرصيد المسبق تلقائياً عند أي خروج من الأمانة (تسليم حبوب خام، تحويل، ...)
--     حتى لا تُعتبر حبوب تُستلم لاحقاً «مدفوعة مسبقاً» بعد أن خرجت الحبوب القديمة.
CREATE OR REPLACE FUNCTION public.milling_fee_prepaid_clamp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pb numeric; v_pk numeric; v_cb numeric; v_ck numeric;
BEGIN
  IF coalesce(NEW.bags_out, 0) = 0 AND coalesce(NEW.kg_out, 0) = 0 THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(sum(bags), 0), coalesce(sum(kg), 0) INTO v_pb, v_pk
    FROM public.milling_fee_prepaid_ledger
   WHERE customer_id = NEW.customer_id AND warehouse_id = NEW.warehouse_id
     AND item_id = NEW.item_id;
  IF v_pb <= 0 AND v_pk <= 0 THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(sum(bags_in - bags_out), 0), coalesce(sum(kg_in - kg_out), 0)
    INTO v_cb, v_ck
    FROM public.custody_ledger
   WHERE customer_id = NEW.customer_id AND warehouse_id = NEW.warehouse_id
     AND item_id = NEW.item_id;
  IF v_pb > greatest(v_cb, 0) OR v_pk > greatest(v_ck, 0) THEN
    INSERT INTO public.milling_fee_prepaid_ledger
      (customer_id, warehouse_id, item_id, bags, kg, source_type, source_id, reference)
    VALUES (
      NEW.customer_id, NEW.warehouse_id, NEW.item_id,
      -greatest(v_pb - greatest(v_cb, 0), 0),
      -greatest(v_pk - greatest(v_ck, 0), 0),
      'custody_clamp', NEW.id, NEW.doc_number
    );
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.milling_fee_prepaid_clamp() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_milling_fee_prepaid_clamp ON public.custody_ledger;
CREATE TRIGGER trg_milling_fee_prepaid_clamp
  AFTER INSERT ON public.custody_ledger
  FOR EACH ROW EXECUTE FUNCTION public.milling_fee_prepaid_clamp();

-- الرصيد المتاح = مجموع الدفتر محصوراً بين صفر ورصيد الأمانة الفعلي.
CREATE OR REPLACE VIEW public.milling_fee_prepaid_balances
  WITH (security_invoker = 'true') AS
WITH prepaid AS (
  SELECT customer_id, warehouse_id, item_id, sum(bags) AS bags, sum(kg) AS kg
    FROM public.milling_fee_prepaid_ledger
   GROUP BY customer_id, warehouse_id, item_id
),
custody AS (
  SELECT customer_id, warehouse_id, item_id,
         sum(bags_in - bags_out) AS bags, sum(kg_in - kg_out) AS kg
    FROM public.custody_ledger
   GROUP BY customer_id, warehouse_id, item_id
)
SELECT p.customer_id, p.warehouse_id, p.item_id,
       greatest(0, least(p.bags, coalesce(c.bags, 0)))::numeric(14,3) AS prepaid_bags,
       greatest(0, least(p.kg, coalesce(c.kg, 0)))::numeric(14,3) AS prepaid_kg
  FROM prepaid p
  LEFT JOIN custody c
    ON c.customer_id = p.customer_id AND c.warehouse_id = p.warehouse_id AND c.item_id = p.item_id;

REVOKE ALL ON TABLE public.milling_fee_prepaid_balances FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.milling_fee_prepaid_balances TO authenticated, service_role;

-- 5) تكاليف التشغيل اختيارية عند تعطيل ميزتها
ALTER TABLE public.milling_operation_costs
  ALTER COLUMN diesel_product_id DROP NOT NULL;
ALTER TABLE public.milling_operation_costs
  DROP CONSTRAINT IF EXISTS milling_operation_costs_diesel_quantity_check;
ALTER TABLE public.milling_operation_costs
  ADD CONSTRAINT milling_operation_costs_diesel_quantity_check CHECK (diesel_quantity >= 0);
`;

const CHECK_SQL = `SELECT
   (SELECT is_nullable FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'milling_service_documents'
       AND column_name = 'sales_invoice_id') AS invoice_nullable,
   (SELECT count(*) FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'company_settings'
       AND column_name = 'milling_fee_stage') AS has_stage,
   to_regclass('public.milling_fee_prepaid_ledger') IS NOT NULL AS has_prepaid,
   to_regclass('public.milling_operation_invoices') IS NOT NULL AS has_op_invoices`;

const ADVISORY_LOCK_KEY = 864_202_612;

@Injectable()
export class MillingSchemaRepairService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MillingSchemaRepairService.name);
  private verified = false;
  private inflight: Promise<void> | null = null;

  constructor(private readonly pg: PgService) {}

  onApplicationBootstrap(): void {
    // لا نؤخر إقلاع الخادم؛ أي فشل يُسجَّل ويُعاد المحاولة عند أول عملية أمانات.
    void this.ensure().catch((err) =>
      this.logger.warn(`تعذّر فحص/إصلاح مخطط أجور الطحن عند الإقلاع: ${(err as Error).message}`),
    );
  }

  /** يضمن جاهزية المخطط. يُستدعى قبل فتح معاملة العمل (لتفادي تعارض الأقفال). */
  async ensure(): Promise<void> {
    if (this.verified) return;
    if (!this.inflight) {
      this.inflight = this.run().finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  private isReady(r: Record<string, unknown> | undefined): boolean {
    return (
      !!r &&
      r.invoice_nullable === "YES" &&
      Number(r.has_stage) > 0 &&
      r.has_prepaid === true &&
      r.has_op_invoices === true
    );
  }

  private async run(): Promise<void> {
    const client = await this.pg.connect();
    try {
      const first = await client.query(CHECK_SQL);
      if (this.isReady(first.rows[0])) {
        this.verified = true;
        return;
      }
      this.logger.warn(
        "مخطط أجور الطحن ناقص في قاعدة البيانات؛ جارٍ تطبيق ترحيل الإصلاح تلقائياً…",
      );
      await client.query("BEGIN");
      try {
        await client.query("SELECT pg_advisory_xact_lock($1)", [ADVISORY_LOCK_KEY]);
        const again = await client.query(CHECK_SQL);
        if (!this.isReady(again.rows[0])) {
          await client.query(REPAIR_SQL);
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      }
      await client.query("NOTIFY pgrst, 'reload schema'").catch(() => undefined);
      const after = await client.query(CHECK_SQL);
      this.verified = this.isReady(after.rows[0]);
      if (this.verified) this.logger.log("تم إصلاح مخطط أجور الطحن تلقائياً.");
    } finally {
      client.release();
    }
  }
}
