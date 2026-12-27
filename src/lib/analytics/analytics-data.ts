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

export async function fetchPeriodRows(range: DayRange): Promise<PeriodRows> {
  const { startIso, endIso } = rangeBounds(range);
  const [sales, items, returns, returnItems, saleCosts, returnCosts, expenses, purchases] =
    await Promise.all([
      fetchAll<any>(() =>
        db
          .from("sales_invoices")
          .select("id,total,paid,payment_method,created_at,customer_id")
          .not("status", "in", EXCLUDED)
          .gte("created_at", startIso)
          .lt("created_at", endIso)
          .order("created_at", { ascending: true }),
      ),
      fetchAll<any>(() =>
        db
          .from("sales_invoice_items")
          .select("id,product_id,quantity,total,invoice_id,sales_invoices!inner(created_at,status)")
          .not("sales_invoices.status", "in", EXCLUDED)
          .gte("sales_invoices.created_at", startIso)
          .lt("sales_invoices.created_at", endIso)
          .order("id", { ascending: true }),
      ),
      fetchAll<any>(
        () =>
          db
            .from("sales_returns")
            .select("id,total,created_at,customer_id")
            .gte("created_at", startIso)
            .lt("created_at", endIso)
            .order("created_at", { ascending: true }),
        true,
      ),
      fetchAll<any>(
        () =>
          db
            .from("sales_return_items")
            .select("id,product_id,quantity,total,sales_returns!inner(created_at)")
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
            .from("purchase_invoices")
            .select("id,total,created_at")
            .not("status", "in", EXCLUDED)
            .gte("created_at", startIso)
            .lt("created_at", endIso)
            .order("created_at", { ascending: true }),
        true,
      ),
    ]);
  return { sales, items, returns, returnItems, saleCosts, returnCosts, expenses, purchases };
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
