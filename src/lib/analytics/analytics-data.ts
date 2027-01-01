/**
 * جلب بيانات التحليلات من Supabase.
 *
 * كل استعلام يُقرأ على صفحات (`range`) حتى ينتهي، لأن PostgREST يقصّ الردّ عند
 * حدّه الأقصى للصفوف (1000 عادةً) بصمت — فكانت التحليلات القديمة تحسب جزءًا من
 * الفواتير فقط في الفترات الطويلة. سقف أمان يمنع الجلب اللانهائي.
 */
import { supabase } from "@/integrations/supabase/client";
import {
  rangeBounds,
  type DayRange,
  type PeriodRows,
  type Snapshot,
} from "@/lib/analytics/analytics-engine";

const PAGE = 1000;
const MAX_ROWS = 50_000;
const db = supabase as any;

type Builder = () => any;

/** يقرأ كل صفحات الاستعلام. `optional` يعيد [] عند خطأ صلاحيات أو جدول غير موجود. */
async function fetchAll<T>(build: Builder, optional = false): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) {
      if (optional) return rows;
      throw error;
    }
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

const EXCLUDED = "(draft,cancelled)";

let cachedHasInvoiceDate: boolean | null = null;

async function hasSalesInvoiceDateColumn(): Promise<boolean> {
  if (cachedHasInvoiceDate === true) return true;
  const { error } = await db.from("sales_invoices").select("invoice_date").limit(1);
  if (!error) {
    cachedHasInvoiceDate = true;
    return true;
  }
  return false;
}

export async function fetchPeriodRows(range: DayRange): Promise<PeriodRows> {
  const { startIso, endIso } = rangeBounds(range);
  const useInvoiceDate = await hasSalesInvoiceDateColumn();
  const [
    sales,
    items,
    returns,
    returnItems,
    saleCosts,
    returnCosts,
    expenses,
    ledgerLines,
    purchases,
  ] = await Promise.all([
    fetchAll<any>(() => {
      let q = db
        .from("sales_invoices")
        .select(
          useInvoiceDate
            ? "id,subtotal,discount,tax,total,paid,advance_applied,payment_method,invoice_date,created_at,customer_id"
            : "id,subtotal,discount,tax,total,paid,advance_applied,payment_method,created_at,customer_id",
        )
        .not("status", "in", EXCLUDED);
      q = useInvoiceDate
        ? q
            .gte("invoice_date", range.from)
            .lte("invoice_date", range.to)
            .order("invoice_date", { ascending: true })
        : q
            .gte("created_at", startIso)
            .lt("created_at", endIso)
            .order("created_at", { ascending: true });
      return q;
    }),
    fetchAll<any>(() => {
      let q = db
        .from("sales_invoice_items")
        .select(
          useInvoiceDate
            ? "id,product_id,quantity,tax,total,invoice_id,sales_invoices!inner(invoice_date,created_at,status)"
            : "id,product_id,quantity,tax,total,invoice_id,sales_invoices!inner(created_at,status)",
        )
        .not("sales_invoices.status", "in", EXCLUDED);
      q = useInvoiceDate
        ? q
            .gte("sales_invoices.invoice_date", range.from)
            .lte("sales_invoices.invoice_date", range.to)
        : q.gte("sales_invoices.created_at", startIso).lt("sales_invoices.created_at", endIso);
      return q.order("id", { ascending: true });
    }),
    fetchAll<any>(
      () =>
        db
          .from("sales_returns")
          .select("id,subtotal,tax,total,created_at,customer_id")
          .gte("created_at", startIso)
          .lt("created_at", endIso)
          .order("created_at", { ascending: true }),
      true,
    ),
    fetchAll<any>(
      () =>
        db
          .from("sales_return_items")
          .select("id,product_id,quantity,tax,total,sales_returns!inner(created_at)")
          .gte("sales_returns.created_at", startIso)
          .lt("sales_returns.created_at", endIso)
          .order("id", { ascending: true }),
      true,
    ),
    fetchAll<any>(
      () =>
        db
          .from("stock_movements")
          .select("id,product_id,total_cost,source_id,created_at")
          .eq("source_type", "sales_invoice")
          .eq("movement_type", "sale")
          .gte("created_at", startIso)
          .lt("created_at", endIso)
          .order("id", { ascending: true }),
      true,
    ),
    fetchAll<any>(
      () =>
        db
          .from("stock_movements")
          .select("id,product_id,total_cost,source_id,created_at")
          .eq("source_type", "sales_return")
          .gte("created_at", startIso)
          .lt("created_at", endIso)
          .order("id", { ascending: true }),
      true,
    ),
    fetchAll<any>(
      () =>
        db
          .from("expense_entries")
          .select(
            "id,total_amount,expense_date,created_at,expense_lines(id,net_amount,gross_amount,expense_categories(name,name_ar))",
          )
          .in("status", ["POSTED", "PARTIALLY_PAID", "PAID", "CLOSED"])
          .gte("expense_date", range.from)
          .lte("expense_date", range.to)
          .order("id", { ascending: true }),
      true,
    ),
    fetchAll<any>(
      () =>
        db
          .from("journal_lines")
          .select(
            "id,debit,credit,accounts!inner(code,name_ar,account_type),journal_entries!inner(status,entry_date,source_type)",
          )
          .in("journal_entries.status", ["POSTED", "REVERSED"])
          .eq("accounts.account_type", "EXPENSE")
          .neq("accounts.code", "5111")
          .gte("journal_entries.entry_date", range.from)
          .lte("journal_entries.entry_date", range.to)
          .order("id", { ascending: true }),
      true,
    ),
    fetchAll<any>(
      () =>
        db
          .from("purchase_invoices")
          .select("id,total,created_at")
          .not("status", "in", EXCLUDED)
          .gte("created_at", startIso)
          .lt("created_at", endIso)
          .order("created_at", { ascending: true }),
      true,
    ),
  ]);

  const expByAcct = new Map<string, { code: string; name_ar: string | null; amount: number }>();
  for (const row of ledgerLines) {
    const src = row.journal_entries?.source_type;
    if (src === "fiscal_year_close" || src === "fiscal_year_close_reversal") continue;
    const code = String(row.accounts?.code ?? "");
    if (!code || code === "5111") continue;
    const net = Number(row.debit ?? 0) - Number(row.credit ?? 0);
    const prev = expByAcct.get(code) ?? {
      code,
      name_ar: row.accounts?.name_ar ?? null,
      amount: 0,
    };
    prev.amount += net;
    expByAcct.set(code, prev);
  }
  const ledgerExpenses = Array.from(expByAcct.values()).map((r) => ({
    ...r,
    amount: Math.round(r.amount * 100) / 100,
  }));

  return {
    sales,
    items,
    returns,
    returnItems,
    saleCosts,
    returnCosts,
    expenses,
    ledgerExpenses,
    purchases,
  };
}

export async function fetchSnapshot(): Promise<Snapshot> {
  const [products, inventory, costLayers, customers, allocations] = await Promise.all([
    fetchAll<any>(() =>
      db
        .from("products")
        .select(
          "id,name,name_ar,cost_price,min_stock,is_active,categories(name,name_ar),brands(name,name_ar)",
        )
        .order("id", { ascending: true }),
    ),
    fetchAll<any>(
      () =>
        db
          .from("inventory")
          .select("id,product_id,quantity,warehouse_id,warehouses(name,name_ar)")
          .order("id", { ascending: true }),
      true,
    ),
    fetchAll<any>(
      () =>
        db
          .from("item_cost_layers")
          .select("id,product_id,quantity,total_value")
          .eq("owner_type", "COMPANY")
          .order("id", { ascending: true }),
      true,
    ),
    fetchAll<any>(
      () =>
        db
          .from("customers")
          .select("id,name,created_at,balance,is_system")
          .order("id", { ascending: true }),
      true,
    ),
    fetchAll<any>(
      () =>
        db
          .from("production_order_cost_allocations")
          .select("id,expense_line_id,amount")
          .order("id", { ascending: true }),
      true,
    ),
  ]);
  return { products, inventory, costLayers, customers, allocations };
}
