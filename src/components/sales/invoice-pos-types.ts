import type { SellableProduct } from "@/lib/sales-invoice";

/**
 * مواصفات بيع المطحنة (درجة • نوع طحن • كيس • حجم) — وصفية فقط.
 *
 * نفس المنتج يُباع بأشكال عدة، فيبقى صفًا واحدًا في الكتالوج وتنتقل المواصفة
 * مع سطر البيع وتُطبع تحته. لا تفصل مخزونًا ولا تُنشئ منتجًا وهميًا.
 */
export interface ProductSpec {
  grainOrGrade: string;
  millingType: string;
  bagType: string;
  bagSizeKg: string;
}

/**
 * سطر الفاتورة أثناء التحرير (قبل الإصدار).
 *
 * `key` ثابت لكل سطر حتى يبقى تركيز المفاتيح والتركيب على السطر الصحيح بعد
 * إعادة الترتيب أو الحذف — الاعتماد على فهرس المصفوفة يجعل الأسهم تقفز إلى
 * سطر آخر بعد أي تحريك.
 */
export interface PosCartLine {
  key: string;
  product: SellableProduct;
  quantity: string;
  unitPrice: string;
  /**
   * وحدة البيع المختارة لهذا السطر (كيس/شوال/كيلو…)، أو `null` للوحدة
   * الأساسية. تُطبع في المستند وتُرسَل إلى المحرك كـ `uom_id` لتحويل الكمية
   * بنفس عامل التحويل المخزَّن — بلا حساب محلي مزدوج.
   */
  uomId?: string | null;
  /** عامل التحويل للوحدة الأساسية (1 للوحدة الأساسية). */
  uomFactor?: number;
  /** اسم الوحدة كما يُعرض في البند والطباعة. */
  uomLabel?: string | null;
  /** خطوة الزيادة المسموحة في هذه الوحدة (من `product_uoms`). */
  quantityStep?: number;
  batchId?: string | null;
  batchNumber?: string | null;
  /** مواصفات البيع المطحنية — تُطبع تحت اسم البند. */
  spec?: ProductSpec;
}

/** تكلفة وحدة السطر المختارة، أو `null` حين لا تُحمَّل التكلفة لهذا المستخدم. */
export function lineUnitCost(line: PosCartLine): number | null {
  if (line.product.cost_price == null) return null;
  return (
    line.product.sale_uoms.find((uom) => uom.unit_id === line.uomId)?.cost_price ??
    line.product.cost_price * (line.uomFactor ?? 1)
  );
}

export function isServiceProduct(product: SellableProduct): boolean {
  return (
    product.is_service === true ||
    product.item_nature === "SERVICE" ||
    product.item_class === "SERVICE"
  );
}

export function hasTrackedStock(product: SellableProduct): boolean {
  return (
    !isServiceProduct(product) &&
    product.inventory_policy !== "UNTRACKED" &&
    product.inventory_policy !== "CUSTOMER_OWNED"
  );
}

let lineSequence = 0;
export function newLineKey(): string {
  lineSequence += 1;
  return `line-${Date.now().toString(36)}-${lineSequence}`;
}
