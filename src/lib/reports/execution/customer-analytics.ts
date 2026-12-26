/**
 * تحليلات العملاء في الخادم: أفضل العملاء مبيعاً، والأكثر ربحية، والنشطون،
 * وغير النشطين، والمتأخرون في السداد.
 *
 * لا حساب جديد للمبالغ هنا: المبيعات والمرتجعات والتكلفة من محرك التجميع نفسه
 * الذي يبني «كشف مبيعات ومتحصلات العملاء»، والأرصدة وآخر سداد من دفتر العملاء
 * الذي يبني «أرصدة العملاء»، والمتبقي من الفواتير المستحقة. لذلك تتطابق
 * الأرقام بين هذه التقارير وتقارير الحسابات حرفياً.
 */
import { resolveDateRangeBoundaries, round2 } from "../rules";
import { daysBetween } from "./calculations/party-ledger";
import { sortReportRows } from "./contract";
import { fetchRowsKeyset } from "./fetch";
import { applyOneOrMany, applyStatusFilter } from "./filters";
import {
  CUSTOMER_OVERDUE_AFTER_DAYS,
  businessDateKey,
  computeDueInvoices,
  computePartyBalancesReport,
  todayBusinessDate,
} from "./party-reports";
import { computeSalesGrouped } from "./sales.functions";
import { searchTerm } from "./shared";

type AnyFilters = Record<string, any>;
type Sort = { field?: string; order?: "asc" | "desc" };
type Row = Record<string, any>;

const WALK_IN = "walk-in";

interface CustomerMaster {
  id: string;
  name: string;
  phone: string | null;
  isActive: boolean;
  isSystem: boolean;
  createdAt: string | null;
  creditLimit: number | null;
}

/** بطاقات العملاء المسجلين (لاستبعاد العميل النقدي العام وإظهار الهاتف). */
async function fetchCustomers(supabase: any, filters: AnyFilters) {
  const rows = await fetchRowsKeyset<Row>(supabase, {
    source: "customers",
    columns: ["id", "name", "phone", "is_active", "is_system", "created_at", "credit_limit"],
    key: "id",
    apply: (query) => applyOneOrMany(query, "id", filters.customerIds, filters.customerId),
    context: "CustomerAnalyticsCustomers",
  });
  const map = new Map<string, CustomerMaster>();
  for (const row of rows) {
    map.set(row.id, {
      id: row.id,
      name: row.name ?? "عميل غير محدد",
      phone: row.phone ?? null,
      isActive: row.is_active !== false,
      isSystem: row.is_system === true,
      createdAt: row.created_at ?? null,
      creditLimit:
        row.credit_limit === null || row.credit_limit === undefined
          ? null
          : Number(row.credit_limit),
    });
  }
  return map;
}

function matches(term: string, ...values: Array<string | null | undefined>) {
  if (!term) return true;
  const needle = term.toLowerCase();
  return values.some((value) => value && value.toLowerCase().includes(needle));
}

/** عميل حقيقي يدخل التحليل: ليس النقدي العام ولا عميل نظام. */
function isRealCustomer(id: unknown, customers: Map<string, CustomerMaster>) {
  if (!id || id === WALK_IN) return false;
  return !customers.get(String(id))?.isSystem;
}

/** مبيعات الفترة لكل عميل من محرك التجميع الموحّد. البحث هنا باسم العميل لا بالصنف. */
async function periodSalesByCustomer(supabase: any, filters: AnyFilters) {
  const { search: _search, ...salesFilters } = filters;
  const result = await computeSalesGrouped(
    supabase,
    salesFilters,
    ["customer"],
    "net_after_returns",
    "desc",
  );
  // صفوف التجميع تحمل أعمدة البعد (الاسم) والتحصيل المضافة ديناميكياً.
  return { ...result, rows: result.rows as Row[] };
}

/** أرصدة العملاء الختامية وآخر سداد من دفتر العملاء نفسه (كل الفترات حتى نهاية الفترة). */
async function balancesByCustomer(supabase: any, filters: AnyFilters) {
  const result = await computePartyBalancesReport(supabase, "customer", {
    customerIds: filters.customerIds,
    customerId: filters.customerId,
    endDate: filters.endDate,
  });
  return new Map(result.rows.map((row) => [String(row.customer_id), row]));
}

function asOfDate(filters: AnyFilters) {
  return filters.endDate ?? todayBusinessDate();
}

/** تصنيف ABC حسب النسبة التراكمية من المبيعات (باريتو 80/95). */
function abcClass(shareBefore: number): "A" | "B" | "C" {
  if (shareBefore < 80) return "A";
  if (shareBefore < 95) return "B";
  return "C";
}

// ─────────────────────────── أفضل العملاء من حيث المبيعات ───────────────────────────

export async function computeTopCustomersBySales(supabase: any, filters: AnyFilters, sort: Sort) {
  const [sales, customers] = await Promise.all([
    periodSalesByCustomer(supabase, filters),
    fetchCustomers(supabase, filters),
  ]);
  const term = searchTerm(filters.search);
  const ranked = sales.rows
    .filter((row) => isRealCustomer(row.id, customers))
    .filter((row) => matches(term, row.customer_name, customers.get(String(row.id))?.phone))
    .filter((row) => Number(row.net_after_returns) > 0)
    .sort((a, b) => Number(b.net_after_returns) - Number(a.net_after_returns));

  const totalSales = ranked.reduce((sum, row) => sum + Number(row.net_after_returns), 0);
  let cumulative = 0;
  const rows = ranked.map((row, index) => {
    const value = Number(row.net_after_returns);
    cumulative += value;
    const share = totalSales > 0 ? round2((value / totalSales) * 100) : 0;
    const cumulativeShare = totalSales > 0 ? round2((cumulative / totalSales) * 100) : 0;
    return {
      id: row.id,
      customer_id: row.id,
      rank: index + 1,
      customer_name: row.customer_name,
      phone: customers.get(String(row.id))?.phone ?? null,
      invoice_count: row.invoice_count,
      quantity: row.quantity,
      net_sales: row.net_sales,
      sales_returns: row.sales_returns,
      net_after_returns: row.net_after_returns,
      sales_share: share,
      cumulative_share: cumulativeShare,
      // الفئة حسب النسبة التراكمية قبل العميل: من يعبر حد 80% يبقى في A لأنه يكملها.
      abc_class: abcClass(round2(cumulativeShare - share)),
      average_invoice: row.average_invoice,
      paid_amount: row.paid_amount,
      remaining_amount: row.remaining_amount,
      last_invoice_at: row.last_invoice_at,
    };
  });

  const classA = rows.filter((row) => row.abc_class === "A");
  const top10 = rows.slice(0, 10).reduce((sum, row) => sum + Number(row.net_after_returns), 0);
  return {
    rows: sort.field ? sortReportRows(rows, sort.field, sort.order ?? "desc") : rows,
    metrics: {
      customerCount: rows.length,
      netSalesAfterReturns: round2(totalSales),
      classACount: classA.length,
      top10Share: totalSales > 0 ? round2((top10 / totalSales) * 100) : null,
      averagePerCustomer: rows.length ? round2(totalSales / rows.length) : null,
    } as Record<string, number | null>,
  };
}

// ─────────────────────────── العملاء الأكثر ربحية ───────────────────────────

export async function computeMostProfitableCustomers(
  supabase: any,
  filters: AnyFilters,
  sort: Sort,
  canViewCost: boolean,
) {
  if (!canViewCost) {
    throw new Error("هذا التقرير يعرض التكلفة والأرباح، وصلاحيتك لا تسمح بعرضها.");
  }
  const [sales, customers] = await Promise.all([
    periodSalesByCustomer(supabase, filters),
    fetchCustomers(supabase, filters),
  ]);
  const term = searchTerm(filters.search);
  const eligible = sales.rows
    .filter((row) => isRealCustomer(row.id, customers))
    .filter((row) => matches(term, row.customer_name, customers.get(String(row.id))?.phone))
    .filter((row) => Number(row.net_after_returns) !== 0 || Number(row.gross_margin ?? 0) !== 0);
  // الأعلى ربحاً أولاً؛ من لا تُعرف تكلفته (ربح فارغ) في آخر القائمة.
  const ranked = sortReportRows(eligible, "gross_margin", "desc");

  const totalProfit = ranked.reduce(
    (sum, row) => sum + Math.max(0, Number(row.gross_margin ?? 0)),
    0,
  );
  let totalMargin = 0;
  let totalSales = 0;
  let totalCost = 0;
  let uncosted = 0;
  let lossMaking = 0;
  const rows = ranked.map((row, index) => {
    const margin =
      row.gross_margin === null || row.gross_margin === undefined ? null : Number(row.gross_margin);
    totalSales += Number(row.net_after_returns ?? 0);
    totalCost += Number(row.total_cost ?? 0);
    if (margin !== null) totalMargin += margin;
    if (margin !== null && margin < 0) lossMaking += 1;
    uncosted += Number(row.uncosted_lines ?? 0);
    return {
      id: row.id,
      customer_id: row.id,
      rank: index + 1,
      customer_name: row.customer_name,
      phone: customers.get(String(row.id))?.phone ?? null,
      invoice_count: row.invoice_count,
      net_after_returns: row.net_after_returns,
      total_cost: row.total_cost,
      gross_margin: margin,
      margin_percentage: row.margin_percentage,
      profit_share:
        margin !== null && margin > 0 && totalProfit > 0 ? round2((margin / totalProfit) * 100) : 0,
      profit_per_invoice:
        margin !== null && row.invoice_count ? round2(margin / Number(row.invoice_count)) : null,
      uncosted_lines: row.uncosted_lines,
      last_invoice_at: row.last_invoice_at,
    };
  });

  return {
    rows: sort.field ? sortReportRows(rows, sort.field, sort.order ?? "desc") : rows,
    metrics: {
      customerCount: rows.length,
      netSalesAfterReturns: round2(totalSales),
      costAfterReturns: round2(totalCost),
      grossMarginAfterReturns: round2(totalMargin),
      marginPercentageAfterReturns:
        totalSales > 0 ? round2((totalMargin / totalSales) * 100) : null,
      lossMakingCustomers: lossMaking,
      uncostedLines: uncosted,
    } as Record<string, number | null>,
    uncostedLines: uncosted,
  };
}

// ─────────────────────────── العملاء النشطون ───────────────────────────

/** أول فاتورة على الإطلاق لكل عميل حتى نهاية الفترة، وعدد فواتيره وإجماليها. */
async function lifetimeInvoices(supabase: any, filters: AnyFilters, endIso: string) {
  const rows = await fetchRowsKeyset<Row>(supabase, {
    source: "sales_invoice_register",
    columns: ["invoice_id", "customer_id", "created_at", "total"],
    key: "invoice_id",
    apply: (query) => {
      query = query.lte("created_at", endIso).not("customer_id", "is", null);
      query = applyStatusFilter(query, {});
      return applyOneOrMany(query, "customer_id", filters.customerIds, filters.customerId);
    },
    context: "CustomerLifetimeInvoices",
  });
  const map = new Map<string, { first: string; last: string; count: number; total: number }>();
  for (const row of rows) {
    if (!row.customer_id || !row.created_at) continue;
    const acc = map.get(row.customer_id);
    const total = Number(row.total ?? 0) || 0;
    if (!acc) {
      map.set(row.customer_id, { first: row.created_at, last: row.created_at, count: 1, total });
      continue;
    }
    if (Date.parse(row.created_at) < Date.parse(acc.first)) acc.first = row.created_at;
    if (Date.parse(row.created_at) > Date.parse(acc.last)) acc.last = row.created_at;
    acc.count += 1;
    acc.total += total;
  }
  return map;
}

export async function computeActiveCustomers(supabase: any, filters: AnyFilters, sort: Sort) {
  const { startIso, endIso } = resolveDateRangeBoundaries(filters.startDate, filters.endDate);
  const asOf = asOfDate(filters);
  const [sales, customers, lifetime, balances] = await Promise.all([
    periodSalesByCustomer(supabase, filters),
    fetchCustomers(supabase, filters),
    lifetimeInvoices(supabase, filters, endIso),
    balancesByCustomer(supabase, filters),
  ]);
  const term = searchTerm(filters.search);
  const rows: Row[] = [];
  let netSales = 0;
  let invoices = 0;
  let newCustomers = 0;
  for (const row of sales.rows) {
    if (!isRealCustomer(row.id, customers)) continue;
    if (!row.invoice_count) continue;
    const customer = customers.get(String(row.id));
    if (!matches(term, row.customer_name, customer?.phone)) continue;
    const life = lifetime.get(String(row.id));
    const isNew = Boolean(
      filters.startDate && life && Date.parse(life.first) >= Date.parse(startIso),
    );
    const lastDay = row.last_invoice_at ? businessDateKey(row.last_invoice_at) : null;
    const firstDay = row.first_invoice_at ? businessDateKey(row.first_invoice_at) : null;
    const count = Number(row.invoice_count);
    netSales += Number(row.net_after_returns ?? 0);
    invoices += count;
    if (isNew) newCustomers += 1;
    rows.push({
      id: row.id,
      customer_id: row.id,
      customer_name: row.customer_name,
      phone: customer?.phone ?? null,
      customer_type: isNew ? "new" : "returning",
      invoice_count: count,
      net_after_returns: row.net_after_returns,
      average_invoice: row.average_invoice,
      first_invoice_at: row.first_invoice_at,
      last_invoice_at: row.last_invoice_at,
      days_since_last_purchase: lastDay ? Math.max(0, daysBetween(lastDay, asOf)) : null,
      // متوسط الأيام بين فاتورتين متتاليتين داخل الفترة.
      purchase_interval_days:
        count > 1 && firstDay && lastDay
          ? round2(daysBetween(firstDay, lastDay) / (count - 1))
          : null,
      remaining_amount: row.remaining_amount,
      closing_balance: balances.get(String(row.id))?.closing_balance ?? 0,
    });
  }
  const registered = [...customers.values()].filter((c) => !c.isSystem && c.isActive).length;
  return {
    rows: sortReportRows(rows, sort.field ?? "net_after_returns", sort.order ?? "desc"),
    metrics: {
      activeCount: rows.length,
      registeredCount: registered,
      activeShare: registered > 0 ? round2((rows.length / registered) * 100) : null,
      newCustomers,
      netSalesAfterReturns: round2(netSales),
      invoiceCount: invoices,
      averagePerCustomer: rows.length ? round2(netSales / rows.length) : null,
    } as Record<string, number | null>,
  };
}

// ─────────────────────────── العملاء غير النشطين ───────────────────────────

function inactivityStatus(days: number | null): string {
  if (days === null) return "never";
  if (days > 180) return "lost";
  if (days > 90) return "at_risk";
  if (days > 30) return "slowing";
  return "recent";
}

export async function computeInactiveCustomers(supabase: any, filters: AnyFilters, sort: Sort) {
  const { startIso, endIso } = resolveDateRangeBoundaries(filters.startDate, filters.endDate);
  const asOf = asOfDate(filters);
  const [customers, lifetime, balances] = await Promise.all([
    fetchCustomers(supabase, filters),
    lifetimeInvoices(supabase, filters, endIso),
    balancesByCustomer(supabase, filters),
  ]);
  const term = searchTerm(filters.search);
  const rows: Row[] = [];
  let neverBought = 0;
  let lostValue = 0;
  let receivables = 0;
  for (const customer of customers.values()) {
    if (customer.isSystem || !customer.isActive) continue;
    // عميل سُجّل بعد نهاية الفترة لا يُعد غير نشط فيها.
    if (customer.createdAt && Date.parse(customer.createdAt) > Date.parse(endIso)) continue;
    if (!matches(term, customer.name, customer.phone)) continue;
    const life = lifetime.get(customer.id);
    // نشط في الفترة = له فاتورة بين بدايتها ونهايتها؛ هذا التقرير يعرض العكس.
    if (life && Date.parse(life.last) >= Date.parse(startIso)) continue;
    const lastDay = life ? businessDateKey(life.last) : null;
    const days = lastDay ? Math.max(0, daysBetween(lastDay, asOf)) : null;
    const balance = Number(balances.get(customer.id)?.closing_balance ?? 0);
    if (!life) neverBought += 1;
    lostValue += life?.total ?? 0;
    if (balance > 0) receivables += balance;
    rows.push({
      id: customer.id,
      customer_id: customer.id,
      customer_name: customer.name,
      phone: customer.phone,
      inactivity_status: inactivityStatus(days),
      last_invoice_at: life?.last ?? null,
      days_since_last_purchase: days,
      lifetime_invoice_count: life?.count ?? 0,
      lifetime_sales: round2(life?.total ?? 0),
      lifetime_average_invoice: life?.count ? round2(life.total / life.count) : null,
      closing_balance: round2(balance),
      registered_at: customer.createdAt,
    });
  }
  return {
    rows: sortReportRows(rows, sort.field ?? "lifetime_sales", sort.order ?? "desc"),
    metrics: {
      inactiveCount: rows.length,
      neverBought,
      lostValue: round2(lostValue),
      receivables: round2(receivables),
    } as Record<string, number | null>,
  };
}

// ─────────────────────────── العملاء المتأخرون في السداد ───────────────────────────

function riskLevel(maxDaysLate: number): string {
  if (maxDaysLate > 90) return "critical";
  if (maxDaysLate > 60) return "high";
  if (maxDaysLate > 30) return "medium";
  return "low";
}

/**
 * الفاتورة متأخرة إذا تجاوزت موعد التذكير المسجّل لها، أو — بلا موعد مسجّل —
 * تجاوز عمرها مهلة السداد المعتمدة في أرصدة العملاء (CUSTOMER_OVERDUE_AFTER_DAYS).
 */
export async function computeLateCustomers(supabase: any, filters: AnyFilters, sort: Sort) {
  const asOf = todayBusinessDate();
  const scope = { customerIds: filters.customerIds, customerId: filters.customerId };
  const [due, balances, customers] = await Promise.all([
    computeDueInvoices(supabase, "customer", { ...scope, asOfDate: asOf }),
    computePartyBalancesReport(supabase, "customer", scope),
    fetchCustomers(supabase, filters),
  ]);
  const balanceById = new Map(balances.rows.map((row) => [String(row.customer_id), row]));

  interface LateAcc {
    id: string;
    name: string;
    lateCount: number;
    lateAmount: number;
    openAmount: number;
    openCount: number;
    maxDaysLate: number;
    oldestDue: string | null;
    d90: number;
  }
  const byCustomer = new Map<string, LateAcc>();
  for (const invoice of due.rows) {
    const id = invoice.customer_id;
    if (!isRealCustomer(id, customers)) continue;
    const daysLate = invoice.has_reminder
      ? Number(invoice.days_overdue)
      : Math.max(0, Number(invoice.days_overdue) - CUSTOMER_OVERDUE_AFTER_DAYS);
    const acc =
      byCustomer.get(id) ??
      ({
        id,
        name: invoice.customer_name ?? customers.get(id)?.name ?? "عميل غير محدد",
        lateCount: 0,
        lateAmount: 0,
        openAmount: 0,
        openCount: 0,
        maxDaysLate: 0,
        oldestDue: null,
        d90: 0,
      } satisfies LateAcc);
    acc.openAmount += Number(invoice.remaining);
    acc.openCount += 1;
    if (daysLate > 0) {
      acc.lateCount += 1;
      acc.lateAmount += Number(invoice.remaining);
      acc.maxDaysLate = Math.max(acc.maxDaysLate, daysLate);
      if (daysLate > 90) acc.d90 += Number(invoice.remaining);
      const effectiveDue = invoice.has_reminder
        ? invoice.due_date
        : addDays(invoice.due_date, CUSTOMER_OVERDUE_AFTER_DAYS);
      if (!acc.oldestDue || effectiveDue < acc.oldestDue) acc.oldestDue = effectiveDue;
    }
    byCustomer.set(id, acc);
  }

  const term = searchTerm(filters.search);
  const rows: Row[] = [];
  let lateAmount = 0;
  let d90 = 0;
  let daysSum = 0;
  for (const acc of byCustomer.values()) {
    if (acc.lateCount === 0) continue;
    const customer = customers.get(acc.id);
    if (!matches(term, acc.name, customer?.phone)) continue;
    const ledger = balanceById.get(acc.id);
    const creditLimit = customer?.creditLimit ?? null;
    const balance = Number(ledger?.closing_balance ?? 0);
    lateAmount += acc.lateAmount;
    d90 += acc.d90;
    daysSum += acc.maxDaysLate;
    rows.push({
      id: acc.id,
      customer_id: acc.id,
      customer_name: acc.name,
      phone: customer?.phone ?? null,
      risk_level: riskLevel(acc.maxDaysLate),
      late_invoice_count: acc.lateCount,
      overdue_amount: round2(acc.lateAmount),
      open_invoice_count: acc.openCount,
      open_amount: round2(acc.openAmount),
      max_days_late: acc.maxDaysLate,
      oldest_due_date: acc.oldestDue,
      overdue_90_plus: round2(acc.d90),
      closing_balance: round2(balance),
      credit_limit: creditLimit,
      over_limit_amount:
        creditLimit !== null && creditLimit > 0 && balance > creditLimit
          ? round2(balance - creditLimit)
          : 0,
      last_payment_at: ledger?.last_payment_at ?? null,
      days_since_last_payment: ledger?.days_since_last_payment ?? null,
    });
  }
  return {
    rows: sortReportRows(rows, sort.field ?? "overdue_amount", sort.order ?? "desc"),
    metrics: {
      lateCustomers: rows.length,
      overdueAmount: round2(lateAmount),
      overdue90Plus: round2(d90),
      averageMaxDaysLate: rows.length ? round2(daysSum / rows.length) : null,
    } as Record<string, number | null>,
    asOfDate: asOf,
  };
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
