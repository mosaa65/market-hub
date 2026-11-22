/**
 * محمّل بيانات شاشة إنشاء المرتجع — مصدر واحد لشاشتي المبيعات والمشتريات.
 *
 * كل ما تحتاجه الشاشة قبل الكتابة:
 *   • المستودعات (مع الافتراضي) — مورد الإرجاع.
 *   • الأطراف: العملاء أو الموردون، برصيدهم، لأنهم يظهرون في منتقي الطرف الموحد.
 *   • كتالوج الأصناف القابلة للبيع/الشراء مع سعر الوحدة الأساسية ووحدة الأساس
 *     ونسبة الضريبة وخطوة الكمية، فلا يحتاج المنتقي لجلب أي شيء إضافي.
 *   • فواتير الطرف (اختياري): إن اختار المستخدم فاتورة أصلية، تُجلب بنودها
 *     القابلة للإرجاع فقط عبر `addReturnableQuantities`.
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { addReturnableQuantities } from "@/lib/invoice-returnable-quantities";
import type { ParticleKind } from "./return-types";

export interface ReturnWarehouse {
  id: string;
  name: string;
  name_ar: string | null;
  is_default: boolean | null;
}

export interface ReturnParty {
  id: string;
  name: string;
  phone?: string | null;
  balance?: number | null;
  is_system?: boolean | null;
}

/** صنف من الكتالوج — ما يحتاجه سطر المرتجع ليُحسب دون طلب إضافي. */
export interface CatalogItem {
  id: string;
  name: string;
  name_ar: string | null;
  sku: string | null;
  item_class: string | null;
  uom_id: string | null;
  uom_name: string | null;
  uom_name_ar: string | null;
  unit_price: number;
  cost_price: number;
  tax_rate: number;
  quantity_increment: number;
}

export interface PartyInvoice {
  id: string;
  invoice_number: string;
  total: number;
  subtotal: number;
  discount: number;
  created_at: string;
}

/** سطر فاتورة أصلية معروض للإرجاع (كمية قابلة للإرجاع محسوبة مسبقًا). */
export interface InvoiceReturnableItem {
  id: string;
  product_id: string;
  quantity: number;
  entered_quantity: number | null;
  unit_price: number;
  entered_unit_price: number | null;
  tax: number;
  uom_id: string | null;
  uom_conversion_factor: number | null;
  uom_quantity_increment: number | null;
  returnable_entered_quantity: number;
  returnable_quantity_increment: number;
  products: { id: string; name: string | null; name_ar: string | null; sku: string | null } | null;
  uom: { name: string | null; name_ar: string | null } | null;
}

export const returnLookupKeys = {
  warehouses: ["return-form", "warehouses"] as const,
  parties: (kind: ParticleKind) => ["return-form", "parties", kind] as const,
  catalog: (kind: ParticleKind) => ["return-form", "catalog", kind] as const,
  invoices: (kind: ParticleKind, partyId: string) =>
    ["return-form", "invoices", kind, partyId] as const,
};

export async function fetchReturnWarehouses(): Promise<ReturnWarehouse[]> {
  const { data, error } = await (supabase as any)
    .from("warehouses")
    .select("id,name,name_ar,is_default")
    .eq("is_active", true)
    .order("name");
  if (error) throw error;
  return (data ?? []) as ReturnWarehouse[];
}

export async function fetchReturnParties(kind: ParticleKind): Promise<ReturnParty[]> {
  const table = kind === "sales" ? "customers" : "suppliers";
  const { data, error } = await (supabase as any)
    .from(table)
    .select("id,name,phone,balance,is_system")
    .eq("is_active", true)
    .order("name");
  if (error) throw error;
  return (data ?? []) as ReturnParty[];
}

/**
 * كتالوج الأصناف: المبيعات ترى الأصناف القابلة للبيع، والمشتريات ترى ما قبله
 * الشراء. كلاهما لا يشمل الخدمات ولا الأصناف غير النشطة لأنها لا ترجع للمخزون.
 */
export async function fetchReturnCatalog(kind: ParticleKind): Promise<CatalogItem[]> {
  const sellableColumn = kind === "sales" ? "is_sellable" : "is_purchasable";
  const { data, error } = await (supabase as any)
    .from("products")
    .select(
      "id,name,name_ar,sku,item_class,base_uom_id,unit_id,sale_price,cost_price,tax_rate,uom_quantity_increment,uom:units!products_base_uom_id_fkey(name,name_ar)",
    )
    .eq("is_active", true)
    .eq(sellableColumn, true)
    .order("name")
    .limit(2000);
  if (error) throw error;

  return ((data ?? []) as any[]).map((row) => ({
    id: row.id,
    name: row.name,
    name_ar: row.name_ar ?? null,
    sku: row.sku ?? null,
    item_class: row.item_class ?? null,
    uom_id: row.base_uom_id ?? row.unit_id ?? null,
    uom_name: row.uom?.name ?? null,
    uom_name_ar: row.uom?.name_ar ?? null,
    unit_price: Number(kind === "sales" ? (row.sale_price ?? 0) : (row.cost_price ?? 0)) || 0,
    cost_price: Number(row.cost_price ?? 0) || 0,
    tax_rate: Number(row.tax_rate ?? 0) || 0,
    quantity_increment: Number(row.uom_quantity_increment ?? 0) || 0.001,
  }));
}

/** فواتير الطرف — اختيارية تمامًا، ووجودها لا يمنع الإرجاع من الكتالوج. */
export async function fetchPartyInvoices(
  kind: ParticleKind,
  partyId: string,
): Promise<PartyInvoice[]> {
  // العميل/المورد موجود في القاعدة لكنه قد يغيب عن الأنواع المولّدة — نستخدم عميلاً غير مُقيّد.
  const client = supabase as any;
  const { data, error } =
    kind === "sales"
      ? await client
          .from("sales_invoices")
          .select("id,invoice_number,total,subtotal,discount,created_at,status")
          .eq("customer_id", partyId)
          .in("status", ["confirmed", "returned"])
          .order("created_at", { ascending: false })
          .limit(200)
      : await client
          .from("purchase_invoices")
          .select("id,invoice_number,total,subtotal,discount,created_at,status")
          .eq("supplier_id", partyId)
          .in("status", ["confirmed", "returned"])
          .order("created_at", { ascending: false })
          .limit(200);
  if (error) throw error;
  return (data ?? []) as PartyInvoice[];
}

export async function fetchReturnableInvoiceItems(
  kind: ParticleKind,
  invoiceId: string,
): Promise<InvoiceReturnableItem[]> {
  if (kind === "sales") {
    const { data, error } = await (supabase as any)
      .from("sales_invoices")
      .select(
        "id,sales_invoice_items(id,quantity,unit_price,base_unit_price,tax,product_id,uom_id,entered_quantity,entered_unit_price,uom_conversion_factor,uom_quantity_increment,products(id,name,name_ar,sku),uom:units!sales_invoice_items_uom_id_fkey(name,name_ar))",
      )
      .eq("id", invoiceId)
      .maybeSingle();
    if (error) throw error;
    const rows = ((data as any)?.sales_invoice_items ?? []) as any[];
    const withRemaining = await addReturnableQuantities("sales", invoiceId, rows);
    return withRemaining
      .filter((row) => row.returnable_entered_quantity > 0)
      .map((row) => ({ ...row, unit_price: Number(row.unit_price ?? 0) }));
  }

  const { data, error } = await (supabase as any)
    .from("purchase_invoices")
    .select(
      "id,purchase_invoice_items(id,quantity,unit_cost,base_unit_cost,tax,product_id,uom_id,entered_quantity,entered_unit_cost,uom_conversion_factor,uom_quantity_increment,products(id,name,name_ar,sku),uom:units!purchase_invoice_items_uom_id_fkey(name,name_ar))",
    )
    .eq("id", invoiceId)
    .maybeSingle();
  if (error) throw error;
  const rows = ((data as any)?.purchase_invoice_items ?? []) as any[];
  const withRemaining = await addReturnableQuantities("purchase", invoiceId, rows);
  return withRemaining
    .filter((row) => row.returnable_entered_quantity > 0)
    .map((row) => ({
      ...row,
      unit_price: Number(row.unit_cost ?? 0),
      entered_unit_price: row.entered_unit_cost ?? null,
      unit_cost: Number(row.unit_cost ?? 0),
      entered_unit_cost: row.entered_unit_cost ?? null,
    }));
}

/* ── Hooks ── */

export function useReturnWarehouses() {
  return useQuery({
    queryKey: returnLookupKeys.warehouses,
    queryFn: fetchReturnWarehouses,
    staleTime: 5 * 60 * 1000,
  });
}

export function useReturnParties(kind: ParticleKind) {
  return useQuery({
    queryKey: returnLookupKeys.parties(kind),
    queryFn: () => fetchReturnParties(kind),
    staleTime: 2 * 60 * 1000,
  });
}

export function useReturnCatalog(kind: ParticleKind) {
  return useQuery({
    queryKey: returnLookupKeys.catalog(kind),
    queryFn: () => fetchReturnCatalog(kind),
    staleTime: 2 * 60 * 1000,
  });
}

export function usePartyInvoices(kind: ParticleKind, partyId: string) {
  return useQuery({
    queryKey: returnLookupKeys.invoices(kind, partyId),
    queryFn: () => fetchPartyInvoices(kind, partyId),
    enabled: Boolean(partyId),
    staleTime: 30 * 1000,
  });
}

export function useReturnableInvoiceItems(kind: ParticleKind, invoiceId: string) {
  return useQuery({
    queryKey: ["return-form", "invoice-items", kind, invoiceId],
    queryFn: () => fetchReturnableInvoiceItems(kind, invoiceId),
    enabled: Boolean(invoiceId),
    staleTime: 0,
  });
}
