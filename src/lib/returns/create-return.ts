/**
 * مصدر واحد لشاشة إنشاء المرتجع (مبيعات / مشتريات).
 *
 * كل ما تحتاجه الشاشة — الأنواع والاستعلامات — هنا حتى تبقى مكوّنات
 * الواجهة نحيفة ومتماثلة بين مسارَي المبيعات والمشتريات.
 */
import { supabase } from "@/integrations/supabase/client";
import {
  addReturnableQuantities,
  quantityIncrementDecimals,
} from "@/lib/invoice-returnable-quantities";

export type ReturnKind = "sales" | "purchase";

export interface ReturnPartyOption {
  id: string;
  name: string;
  is_system?: boolean | null;
  phone?: string | null;
  balance?: number | null;
}

export interface ReturnWarehouseOption {
  id: string;
  name: string;
  name_ar: string | null;
  code?: string | null;
  is_default?: boolean | null;
}

/** حالة سداد الفاتورة الأصلية كما تراها شاشة المرتجع. */
export type ReturnInvoicePaymentState = "unpaid" | "partial" | "paid";

export interface ReturnSourceInvoice {
  id: string;
  invoice_number: string;
  warehouse_id?: string | null;
  total: number;
  /** المسدد على الفاتورة (سندات + دفعة أولى + مرتجعات سابقة مسوّاة عليها). */
  paid?: number | null;
  subtotal: number;
  discount: number;
  created_at: string;
  status?: string | null;
  /** العميل أو المورد صاحب الفاتورة — يُحدَّث منه طرف المرتجع تلقائياً. */
  party_id: string | null;
  party_name: string | null;
  party_phone?: string | null;
  payment_state: ReturnInvoicePaymentState;
  /** طريقة السداد المخزّنة على الفاتورة (نقد/آجل/مجزأ/بنك…) — للأيقونة واللون فقط. */
  payment_method?: string | null;
}

export function invoicePaymentState(total: number, paid: number): ReturnInvoicePaymentState {
  const t = Number(total) || 0;
  const p = Number(paid) || 0;
  if (p <= 0.004) return "unpaid";
  if (p + 0.004 >= t) return "paid";
  return "partial";
}

/**
 * معاينة التسوية — نفس قاعدة الخادم (backend/src/core/database/return-settlement.ts):
 * ذمة الطرف على الفاتورة أولاً، والزائد فقط يمر بالصندوق/البنك، أو يبقى رصيداً
 * للطرف عند اختيار «آجل». الخادم هو المرجع؛ هذه للعرض فقط.
 */
export function previewReturnSettlement(args: {
  returnTotal: number;
  invoiceTotal: number;
  invoicePaid: number;
  toPartyCredit: boolean;
}): { partySettled: number; cashRefund: number } {
  const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const total = r2(args.returnTotal);
  const open = Math.max(0, r2(args.invoiceTotal - args.invoicePaid));
  const onInvoice = r2(Math.min(total, open));
  if (args.toPartyCredit) return { partySettled: total, cashRefund: 0 };
  return { partySettled: onInvoice, cashRefund: r2(total - onInvoice) };
}

/** بند جاهز للاختيار — من فاتورة أصلية أو من كتالوج الأصناف مباشرة. */
export interface ReturnItemOption {
  /** معرّف فريد داخل الشاشة (بند الفاتورة، أو الصنف في مسار الكتالوج). */
  key: string;
  /** بند الفاتورة الأصلي — فارغ في مسار الكتالوج. */
  invoice_item_id: string | null;
  product_id: string;
  name: string;
  /** الاسم البديل (إنجليزي عادةً) لعرضه في الواجهة الإنجليزية. */
  name_alt?: string | null;
  sku: string | null;
  /** دور الصنف — لأيقونته الدائرية الملوّنة في سطر المرتجع. */
  item_class?: string | null;
  item_nature?: string | null;
  inventory_policy?: string | null;
  unit_label: string;
  uom_id: string | null;
  /** الكمية المتاحة للإرجاع (بوحدة الفاتورة/الكتالوج). */
  available: number;
  /** الكمية المباعة/المشتراة في الفاتورة الأصلية (بوحدة الإدخال). */
  sold?: number;
  /** ما أُرجع سابقاً من هذا السطر (بوحدة الإدخال). */
  returned_before?: number;
  /**
   * مرتجع المشتريات فقط: ما بيع من بضاعة هذا السطر بعد شرائها (بوحدة الإدخال)؛
   * مخصوم من `available` لأن المباع لم يعد في المخزون لإرجاعه للمورد.
   */
  sold_after_purchase?: number;
  /** خطوة الوحدة — تحدد عدد الخانات العشرية. */
  step: number;
  /** سعر/تكلفة الوحدة كما ظهرت في الفاتورة أو في الكتالوج. */
  unit_price: number;
  /**
   * مرتجع المشتريات فقط: نصيب الوحدة (بوحدة الإدخال) من التكاليف الإضافية المرسملة
   * على سطر الفاتورة (شحن، جمارك...). صفر إن لم تكن على الفاتورة تكاليف.
   */
  landed_per_unit?: number;
  /** ضريبة السطر لكل وحدة (بوحدة الإدخال). */
  tax_per_unit: number;
}

export interface ReturnLinesMeta {
  /** معامل خصم الفاتورة الأصلية (1 = بلا خصم). */
  discountFactor: number;
  /** هل السطر مأخوذ من فاتورة أصلية (يتحكم في طريقة الإرسال). */
  fromInvoice: boolean;
}

const PARTY_TABLE = { sales: "customers", purchase: "suppliers" } as const;
const ITEM_TABLE = { sales: "sales_invoice_items", purchase: "purchase_invoice_items" } as const;
const ITEM_FK = {
  sales: "sales_invoice_items_uom_id_fkey",
  purchase: "purchase_invoice_items_uom_id_fkey",
} as const;

export async function fetchReturnParties(kind: ReturnKind): Promise<ReturnPartyOption[]> {
  const { data, error } = await supabase
    .from(PARTY_TABLE[kind])
    .select("id,name,phone,balance,is_system")
    .eq("is_active", true)
    .order("name");
  if (error) throw error;
  return (data ?? []) as ReturnPartyOption[];
}

export async function fetchReturnWarehouses(): Promise<ReturnWarehouseOption[]> {
  const { data, error } = await supabase
    .from("warehouses")
    .select("id,name,name_ar,code,is_default")
    .eq("is_active", true)
    .order("name");
  if (error) throw error;
  return (data ?? []) as ReturnWarehouseOption[];
}

/**
 * الفواتير المؤهلة للإرجاع — «الفاتورة أولاً».
 *
 * تعمل بدون طرف (كل الفواتير المؤكدة الأحدث أولاً)، والطرف فلتر اختياري.
 * البحث يتم في الخادم برقم الفاتورة أو اسم/هاتف الطرف بدل تحميل حد ثابت.
 * نستبعد المسودات والملغاة والمرتجعة بالكامل لأن الخادم يرفضها.
 */
export async function fetchReturnSourceInvoices(
  kind: ReturnKind,
  opts: { partyId?: string | null; search?: string | null; limit?: number } = {},
): Promise<ReturnSourceInvoice[]> {
  const isSales = kind === "sales";
  const table = isSales ? "sales_invoices" : "purchase_invoices";
  const partyTable = PARTY_TABLE[kind];
  const partyColumn = isSales ? "customer_id" : "supplier_id";
  const limit = opts.limit ?? 50;
  const term = (opts.search ?? "")
    .trim()
    .replace(/[%,()*]/g, " ")
    .trim();

  // The typed client can't narrow a union table name, so the untyped builder is used.
  const db = supabase as any;

  // البحث باسم/هاتف الطرف يُحوَّل إلى قائمة معرّفات ثم يُدمج مع البحث بالرقم.
  let partyIdsForSearch: string[] = [];
  if (term) {
    const { data: parties, error: partyError } = await db
      .from(partyTable)
      .select("id")
      .or(`name.ilike.%${term}%,phone.ilike.%${term}%`)
      .limit(50);
    if (partyError) throw partyError;
    partyIdsForSearch = ((parties ?? []) as { id: string }[]).map((p) => p.id);
  }

  let query = db
    .from(table)
    .select(
      `id,invoice_number,warehouse_id,total,paid,subtotal,discount,created_at,status,payment_method,${partyColumn},party:${partyTable}(id,name,phone)`,
    )
    .neq("status", "draft")
    .neq("status", "cancelled")
    .neq("status", "returned");
  if (opts.partyId) query = query.eq(partyColumn, opts.partyId);
  if (term) {
    const filters = [`invoice_number.ilike.%${term}%`];
    if (partyIdsForSearch.length)
      filters.push(`${partyColumn}.in.(${partyIdsForSearch.join(",")})`);
    query = query.or(filters.join(","));
  }
  const { data, error } = await query.order("created_at", { ascending: false }).limit(limit);
  if (error) throw error;

  return ((data ?? []) as any[]).map((row) => {
    const total = Number(row.total ?? 0);
    const paid = Number(row.paid ?? 0);
    return {
      id: row.id,
      invoice_number: row.invoice_number,
      warehouse_id: row.warehouse_id ?? null,
      total,
      paid,
      subtotal: Number(row.subtotal ?? 0),
      discount: Number(row.discount ?? 0),
      created_at: row.created_at,
      status: row.status ?? null,
      party_id: row[partyColumn] ?? row.party?.id ?? null,
      party_name: row.party?.name ?? null,
      party_phone: row.party?.phone ?? null,
      payment_state: invoicePaymentState(total, paid),
      payment_method: row.payment_method ?? null,
    } satisfies ReturnSourceInvoice;
  });
}

/** فاتورة واحدة بنفس شكل القائمة — لروابط `?invoiceId=` ولما يخرج عن أول 50. */
export async function fetchReturnSourceInvoice(
  kind: ReturnKind,
  invoiceId: string,
): Promise<ReturnSourceInvoice | null> {
  const isSales = kind === "sales";
  const partyTable = PARTY_TABLE[kind];
  const partyColumn = isSales ? "customer_id" : "supplier_id";
  const { data, error } = await (supabase as any)
    .from(isSales ? "sales_invoices" : "purchase_invoices")
    .select(
      `id,invoice_number,warehouse_id,total,paid,subtotal,discount,created_at,status,payment_method,${partyColumn},party:${partyTable}(id,name,phone)`,
    )
    .eq("id", invoiceId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as any;
  const total = Number(row.total ?? 0);
  const paid = Number(row.paid ?? 0);
  return {
    id: row.id,
    invoice_number: row.invoice_number,
    warehouse_id: row.warehouse_id ?? null,
    total,
    paid,
    subtotal: Number(row.subtotal ?? 0),
    discount: Number(row.discount ?? 0),
    created_at: row.created_at,
    status: row.status ?? null,
    party_id: row[partyColumn] ?? row.party?.id ?? null,
    party_name: row.party?.name ?? null,
    party_phone: row.party?.phone ?? null,
    payment_state: invoicePaymentState(total, paid),
    payment_method: row.payment_method ?? null,
  };
}

/** مجموع المرتجعات السابقة على الفاتورة — للعرض في بطاقة الفاتورة. */
export async function fetchInvoiceReturnsTotal(
  kind: ReturnKind,
  invoiceId: string,
): Promise<number> {
  const { data, error } = await (supabase as any)
    .from(kind === "sales" ? "sales_returns" : "purchase_returns")
    .select("total")
    .eq("invoice_id", invoiceId);
  if (error) throw error;
  const sum = ((data ?? []) as { total: number | string | null }[]).reduce(
    (acc, row) => acc + (Number(row.total) || 0),
    0,
  );
  return Math.round(sum * 100) / 100;
}

function moneyPerUnit(value: unknown, quantity: unknown): number {
  const tax = Number(value ?? 0);
  const qty = Number(quantity ?? 0);
  return qty > 0 ? tax / qty : 0;
}

/** بنود فاتورة أصلية مع الكميات المتبقية القابلة للإرجاع. */
export async function fetchInvoiceReturnItems(
  kind: ReturnKind,
  invoiceId: string,
): Promise<{ items: ReturnItemOption[]; discountFactor: number }> {
  const priceColumn = kind === "sales" ? "unit_price" : "unit_cost";
  const enteredPriceColumn = kind === "sales" ? "entered_unit_price" : "entered_unit_cost";
  const landedColumn = kind === "purchase" ? ",allocated_additional_cost" : "";
  const columns = `id,invoice_number,subtotal,discount,${ITEM_TABLE[kind]}(id,quantity,${priceColumn},base_${priceColumn},tax,product_id,uom_id,entered_quantity,${enteredPriceColumn},uom_conversion_factor,uom_quantity_increment${landedColumn},products(id,name,name_ar,sku,item_class,item_nature,inventory_policy),uom:units!${ITEM_FK[kind]}(name,name_ar,dimension_code))`;
  const response =
    kind === "sales"
      ? await (supabase as any)
          .from("sales_invoices")
          .select(columns)
          .eq("id", invoiceId)
          .maybeSingle()
      : await (supabase as any)
          .from("purchase_invoices")
          .select(columns)
          .eq("id", invoiceId)
          .maybeSingle();
  if (response.error) throw response.error;
  const data: any = response.data;
  if (!data) return { items: [], discountFactor: 1 };

  const rawItems = ((data as any)[ITEM_TABLE[kind]] ?? []) as any[];
  const enriched = await addReturnableQuantities(
    kind === "sales" ? "sales" : "purchase",
    invoiceId,
    rawItems,
  );

  // مرتجع المشتريات: ما بيع من بضاعة الفاتورة لا يُرجع للمورد. الخادم يطبق القاعدة
  // نفسها؛ إن تعذّرت القراءة هنا نُكمل بحد المرتجع السابق ويرفض الخادم أي تجاوز.
  const soldByLine = new Map<string, { sold: number; returnable: number }>();
  if (kind === "purchase") {
    const { data: rows, error } = await (supabase as any).rpc(
      "purchase_invoice_returnable_quantities",
      { p_invoice_id: invoiceId },
    );
    if (error) {
      console.warn("purchase_invoice_returnable_quantities failed", error);
    } else {
      for (const row of (rows ?? []) as Array<{
        invoice_item_id: string;
        sold_quantity: number | string;
        returnable_quantity: number | string;
      }>) {
        soldByLine.set(row.invoice_item_id, {
          sold: Number(row.sold_quantity) || 0,
          returnable: Number(row.returnable_quantity) || 0,
        });
      }
    }
  }

  // نعرض كل أسطر الفاتورة (حتى المرتجعة بالكامل) ليرى المستخدم الصورة كاملة؛
  // الكمية القابلة للإدخال مقيدة بالمتاح.
  const items: ReturnItemOption[] = enriched
    .filter((item: any) => Boolean(item.products))
    .map((item: any) => {
      const product = item.products;
      const sold = Number(item.entered_quantity ?? item.quantity ?? 0);
      const returnableAfterPriorReturns = Number(
        item.returnable_entered_quantity ?? item.entered_quantity ?? item.quantity ?? 0,
      );
      const step = Number(
        item.returnable_quantity_increment ?? item.uom_quantity_increment ?? 0.001,
      );
      const factor = Number(item.uom_conversion_factor) || 1;
      const soldInfo = soldByLine.get(item.id);
      const soldAfterPurchase = soldInfo ? Math.round((soldInfo.sold / factor) * 1e6) / 1e6 : 0;
      const available = soldInfo
        ? Math.min(
            returnableAfterPriorReturns,
            Number(
              (
                Math.floor((Math.max(0, soldInfo.returnable) / factor + 1e-9) / step) * step
              ).toFixed(quantityIncrementDecimals(step)),
            ),
          )
        : returnableAfterPriorReturns;
      return {
        key: `inv:${item.id}`,
        invoice_item_id: item.id,
        product_id: item.product_id ?? product.id,
        name: product.name_ar || product.name || product.sku || "—",
        name_alt: product.name || null,
        sku: product.sku ?? null,
        item_class: product.item_class ?? null,
        item_nature: product.item_nature ?? null,
        inventory_policy: product.inventory_policy ?? null,
        unit_label: item.uom?.name_ar || item.uom?.name || "وحدة",
        uom_id: item.uom_id ?? null,
        available,
        sold,
        returned_before: Math.max(0, Math.round((sold - returnableAfterPriorReturns) * 1e6) / 1e6),
        sold_after_purchase: soldAfterPurchase,
        step,
        unit_price: Number(item[enteredPriceColumn] ?? item[priceColumn] ?? 0),
        tax_per_unit: moneyPerUnit(item.tax, item.entered_quantity ?? item.quantity),
        landed_per_unit:
          kind === "purchase"
            ? moneyPerUnit(item.allocated_additional_cost, item.entered_quantity ?? item.quantity)
            : 0,
      } as ReturnItemOption;
    });

  const subtotal = Number((data as any).subtotal ?? 0);
  const discount = Number((data as any).discount ?? 0);
  const discountFactor = subtotal > 0 && discount > 0 ? 1 - Math.min(1, discount / subtotal) : 1;

  return { items, discountFactor };
}

/** أصناف الكتالوج للإرجاع المباشر بلا فاتورة. */
async function fetchCatalogReturnItems(kind: ReturnKind): Promise<ReturnItemOption[]> {
  const { data, error } = await supabase
    .from("products")
    .select(
      "id,name,name_ar,sku,unit_id,is_sellable,item_class,sale_price,cost_price,unit:units!products_unit_id_fkey(name,name_ar)",
    )
    .eq("is_active", true)
    .order("name")
    .limit(2000);
  if (error) throw error;

  return ((data ?? []) as any[])
    .filter((p) => (kind === "sales" ? p.is_sellable !== false : p.item_class !== "SERVICE"))
    .map((p) => {
      const price = Number(kind === "sales" ? (p.sale_price ?? 0) : (p.cost_price ?? 0));
      return {
        key: `cat:${p.id}`,
        invoice_item_id: null,
        product_id: p.id,
        name: p.name_ar || p.name,
        name_alt: p.name || null,
        sku: p.sku ?? null,
        unit_label: p.unit?.name_ar || p.unit?.name || "وحدة",
        uom_id: p.unit_id ?? null,
        available: 0,
        step: 0.001,
        unit_price: price,
        tax_per_unit: 0,
      } as ReturnItemOption;
    });
}

export function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}
