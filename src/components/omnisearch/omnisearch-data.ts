/**
 * جلب سجلات البحث الشامل من Supabase وخدمة الموارد البشرية.
 * لا نستعلم إلا الجداول التي تحتاجها نية البحث (intent.fetch)، فرقم فاتورة لا يلمس
 * جداول الأسماء، ورقم هاتف لا يلمس المنتجات.
 */
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";
import { money } from "@/lib/format";
import { formatFormalDate } from "@/lib/format-preferences";
import { normalizeSearchText } from "@/lib/navigation/route-search";
import type { OmniCategory, OmniIntent } from "@/lib/search/omnisearch-intent";

export interface OmniRecord {
  id: string;
  category: OmniCategory;
  title: string;
  subtitle: string;
  /** قيمة بارزة على طرف البطاقة (مبلغ/رصيد/سعر). */
  meta?: string;
  metaTone?: "positive" | "negative" | "neutral";
  to: string;
  /** معرف واجهة القائمة الجانبية التي تأخذ البطاقة لونها وأيقونتها منها. */
  routeId: string;
  avatarName?: string;
  imageUrl?: string | null;
  actions?: { label: string; to: string }[];
  /** نصوص التطابق للترتيب. */
  fields: string[];
}

export interface OmniDataAccess {
  sales: boolean;
  purchases: boolean;
  inventory: boolean;
  employees: boolean;
}

/** يمنع كسر صيغة فلتر PostgREST ويهرّب محارف LIKE. */
export function sanitizeSearchTerm(raw: string): string {
  return raw
    .replace(/[\\"'()]/g, " ")
    .replace(/,/g, " ")
    .replace(/[%_]/g, (m) => `\\${m}`)
    .replace(/\s+/g, " ")
    .trim();
}

/** نمط ILIKE متسامح مع الحروف العربية المتشابهة (أ/ا، ة/ه، ي/ى…). */
export function tolerantPattern(term: string): string {
  return term
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/(\\[%_])|[اأإآٱءةهيىئوؤ]/g, (m, escaped) => (escaped ? escaped : "_"))
    .replace(/ /g, "%");
}

function matchesTolerant(query: string, ...fields: (string | null | undefined)[]): boolean {
  const tokens = normalizeSearchText(query).split(" ").filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = fields.map((f) => normalizeSearchText(f ?? "")).join(" ");
  return tokens.every((t) => haystack.includes(t));
}

export function isAbortError(error: unknown): boolean {
  if (!error) return false;
  const e = error as { name?: string; message?: string; details?: string };
  if (e.name === "AbortError") return true;
  return `${e.message ?? ""} ${e.details ?? ""}`.toLowerCase().includes("abort");
}

type Row = Record<string, any>;

export async function fetchOmniRecords(
  intent: OmniIntent,
  access: OmniDataAccess,
  isAr: boolean,
  signal: AbortSignal,
): Promise<OmniRecord[]> {
  const safe = sanitizeSearchTerm(intent.term);
  if (!safe) return [];
  const term = tolerantPattern(safe);
  const digits = intent.digits;
  const phoneMatchable = digits.length >= 3 && /^[+\d\s-]+$/.test(intent.term);
  const want = (c: OmniCategory) => intent.fetch.includes(c);
  const empty = Promise.resolve({ data: [] as Row[] });

  const [products, invoices, purchases, customers, suppliers, employees] = await Promise.all([
    want("product")
      ? supabase
          .from("products")
          .select("id, name, name_ar, barcode, sku, sale_price, image_url")
          .or(
            intent.signal === "barcode" || intent.signal === "short-number"
              ? `barcode.ilike.%${safe}%,sku.ilike.%${safe}%`
              : `name.ilike.%${term}%,name_ar.ilike.%${term}%,barcode.ilike.%${safe}%,sku.ilike.%${safe}%`,
          )
          .limit(12)
          .abortSignal(signal)
      : empty,
    want("invoice") && access.sales
      ? supabase
          .from("sales_invoices")
          .select("id, invoice_number, total, created_at, customers(name, phone)")
          .ilike("invoice_number", `%${safe}%`)
          .order("created_at", { ascending: false })
          .limit(8)
          .abortSignal(signal)
      : empty,
    want("purchase") && access.purchases
      ? supabase
          .from("purchase_invoices")
          .select("id, invoice_number, total, created_at, suppliers(name)")
          .ilike("invoice_number", `%${safe}%`)
          .order("created_at", { ascending: false })
          .limit(8)
          .abortSignal(signal)
      : empty,
    want("customer")
      ? supabase
          .from("customers")
          .select("id, name, phone, balance")
          .or(
            phoneMatchable
              ? `phone.ilike.%${digits}%,name.ilike.%${term}%`
              : `name.ilike.%${term}%`,
          )
          .limit(12)
          .abortSignal(signal)
      : empty,
    want("supplier")
      ? supabase
          .from("suppliers")
          .select("id, name, phone, balance")
          .or(
            phoneMatchable
              ? `phone.ilike.%${digits}%,name.ilike.%${term}%`
              : `name.ilike.%${term}%`,
          )
          .limit(12)
          .abortSignal(signal)
      : empty,
    want("employee") && access.employees
      ? nestApi.hr
          .listEmployees({ search: safe })
          .then((r) => (r?.employees ?? []) as Row[])
          .catch(() => [] as Row[])
      : Promise.resolve([] as Row[]),
  ]);

  for (const res of [products, invoices, purchases, customers, suppliers] as {
    error?: unknown;
  }[]) {
    if (res && "error" in res && res.error) throw res.error;
  }

  const q = intent.term;
  const out: OmniRecord[] = [];
  const cash = isAr ? "عميل نقدي" : "Cash customer";

  for (const inv of ((invoices as { data: Row[] | null }).data ?? []) as Row[]) {
    const party = inv.customers?.name || cash;
    out.push({
      id: `inv-${inv.id}`,
      category: "invoice",
      title: String(inv.invoice_number ?? ""),
      subtitle: `${party} • ${formatFormalDate(inv.created_at, { isRtl: isAr })}`,
      meta: money(Number(inv.total ?? 0)),
      to: `/sales?invoiceId=${inv.id}`,
      routeId: "sales",
      fields: [String(inv.invoice_number ?? ""), party],
    });
  }
  for (const inv of ((purchases as { data: Row[] | null }).data ?? []) as Row[]) {
    const party = inv.suppliers?.name || (isAr ? "مورد نقدي" : "Cash supplier");
    out.push({
      id: `pinv-${inv.id}`,
      category: "purchase",
      title: String(inv.invoice_number ?? ""),
      subtitle: `${party} • ${formatFormalDate(inv.created_at, { isRtl: isAr })}`,
      meta: money(Number(inv.total ?? 0)),
      to: `/purchases?invoiceId=${inv.id}`,
      routeId: "purchases",
      fields: [String(inv.invoice_number ?? ""), party],
    });
  }
  for (const p of ((products as { data: Row[] | null }).data ?? []) as Row[]) {
    if (!matchesTolerant(q, p.name, p.name_ar, p.barcode, p.sku)) continue;
    const name = (isAr ? p.name_ar || p.name : p.name || p.name_ar) ?? "";
    out.push({
      id: `prod-${p.id}`,
      category: "product",
      title: name,
      subtitle: [p.barcode, p.sku].filter(Boolean).join(" • ") || (isAr ? "صنف" : "Item"),
      meta: money(Number(p.sale_price ?? 0)),
      to: `/products?productId=${p.id}`,
      routeId: "products",
      imageUrl: p.image_url,
      actions: access.inventory
        ? [{ label: isAr ? "المخزون" : "Stock", to: `/inventory?productId=${p.id}` }]
        : undefined,
      fields: [name, p.name, p.barcode, p.sku].filter(Boolean),
    });
  }
  const party = (row: Row, category: "customer" | "supplier") => {
    if (!matchesTolerant(q, row.name, row.phone?.replace(/\D/g, ""))) return;
    const balance = Number(row.balance ?? 0);
    out.push({
      id: `${category === "customer" ? "cust" : "supp"}-${row.id}`,
      category,
      title: row.name,
      subtitle:
        row.phone ||
        (category === "customer" ? (isAr ? "عميل" : "Customer") : isAr ? "مورد" : "Supplier"),
      meta: balance ? money(balance) : undefined,
      metaTone:
        balance > 0
          ? category === "customer"
            ? "negative"
            : "neutral"
          : balance < 0
            ? "positive"
            : "neutral",
      to: `/${category === "customer" ? "customers" : "suppliers"}/${row.id}`,
      routeId: category === "customer" ? "customers" : "suppliers",
      avatarName: row.name,
      actions:
        category === "customer" && access.sales
          ? [{ label: isAr ? "فواتيره" : "Invoices", to: `/sales?customerId=${row.id}` }]
          : undefined,
      fields: [row.name, row.phone].filter(Boolean),
    });
  };
  for (const c of ((customers as { data: Row[] | null }).data ?? []) as Row[]) party(c, "customer");
  for (const s of ((suppliers as { data: Row[] | null }).data ?? []) as Row[]) party(s, "supplier");
  for (const emp of employees as Row[]) {
    const name = ((isAr ? emp.full_name_ar : emp.full_name_en || emp.full_name_ar) || "") as string;
    out.push({
      id: `emp-${emp.id}`,
      category: "employee",
      title: name,
      subtitle:
        [emp.employee_code, emp.position_name || emp.department_name, emp.phone]
          .filter(Boolean)
          .join(" • ") || (isAr ? "موظف" : "Employee"),
      to: `/hr/employees/${emp.id}`,
      routeId: "hr-employees",
      avatarName: name,
      fields: [name, emp.full_name_en, emp.employee_code, emp.phone].filter(Boolean),
    });
  }
  return out;
}
