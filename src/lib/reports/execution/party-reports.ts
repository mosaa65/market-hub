/**
 * تقارير الأطراف (العملاء والموردون) في الخادم: الأرصدة والأعمار والسندات
 * والفواتير المستحقة. الجلب من المصادر المسطحة، والحساب في
 * `calculations/party-ledger.ts`.
 */
import { BUSINESS_UTC_OFFSET_MINUTES, resolveDateRangeBoundaries, round2 } from "../rules";
import {
  AGING_BUCKETS,
  computePartyAging,
  computePartyBalances,
  daysBetween,
  invoiceRemaining,
  type PartyKind,
  type PartyLedgerEntry,
} from "./calculations/party-ledger";
import { sortReportRows } from "./contract";
import { fetchRowsByIds, fetchRowsKeyset } from "./fetch";
import { applyDateFilter, applyOneOrMany, statusIncluded } from "./filters";
import { searchTerm } from "./shared";

type AnyFilters = Record<string, any>;

/** يوم المنشأة (YYYY-MM-DD) للحظة مخزنة بتوقيت UTC. */
export function businessDateKey(iso: string): string {
  return new Date(Date.parse(iso) + BUSINESS_UTC_OFFSET_MINUTES * 60_000)
    .toISOString()
    .slice(0, 10);
}

export function todayBusinessDate(): string {
  return businessDateKey(new Date().toISOString());
}

const PARTY = {
  customer: {
    ledger: "customer_ledger_report_rows",
    idColumn: "customer_id",
    nameColumn: "customer_name",
    phoneColumn: "customer_phone",
    systemColumn: "customer_is_system",
    extraColumns: ["credit_limit"],
    idsFilter: "customerIds",
    idFilter: "customerId",
  },
  supplier: {
    ledger: "supplier_ledger_report_rows",
    idColumn: "supplier_id",
    nameColumn: "supplier_name",
    phoneColumn: "supplier_phone",
    systemColumn: "supplier_is_system",
    extraColumns: ["due_date"],
    idsFilter: "supplierIds",
    idFilter: "supplierId",
  },
} as const;

interface PartyInfo {
  name: string | null;
  phone: string | null;
  creditLimit: number | null;
}

/** حركات دفتر الطرف حتى نهاية الفترة، بالأعمدة اللازمة فقط. */
async function fetchLedger(supabase: any, kind: PartyKind, filters: AnyFilters, endIso: string) {
  const cfg = PARTY[kind];
  const rows = await fetchRowsKeyset<Record<string, any>>(supabase, {
    source: cfg.ledger,
    columns: [
      "ledger_entry_id",
      cfg.idColumn,
      cfg.nameColumn,
      cfg.phoneColumn,
      cfg.systemColumn,
      "entry_type",
      "reference_type",
      "debit",
      "credit",
      "occurred_at",
      ...cfg.extraColumns,
    ],
    key: "ledger_entry_id",
    apply: (query) => {
      query = query.lte("occurred_at", endIso);
      return applyOneOrMany(query, cfg.idColumn, filters[cfg.idsFilter], filters[cfg.idFilter]);
    },
    context: `${kind}Ledger`,
  });
  const info = new Map<string, PartyInfo>();
  const entries: PartyLedgerEntry[] = [];
  for (const row of rows) {
    const partyId = row[cfg.idColumn];
    if (!partyId) continue;
    if (!info.has(partyId)) {
      info.set(partyId, {
        name: row[cfg.nameColumn] ?? null,
        phone: row[cfg.phoneColumn] ?? null,
        creditLimit:
          row.credit_limit === null || row.credit_limit === undefined
            ? null
            : Number(row.credit_limit),
      });
    }
    entries.push({
      party_id: partyId,
      entry_type: row.entry_type,
      reference_type: row.reference_type,
      debit: row.debit,
      credit: row.credit,
      occurred_at: row.occurred_at,
      due_date: row.due_date ?? null,
    });
  }
  return { entries, info };
}

function matchesSearch(term: string, ...values: Array<string | null | undefined>) {
  if (!term) return true;
  const needle = term.toLowerCase();
  return values.some((value) => value && value.toLowerCase().includes(needle));
}

/** الأيام التي يُعد بعدها رصيد العميل متأخراً (لا تاريخ استحقاق في دفتر العملاء). */
export const CUSTOMER_OVERDUE_AFTER_DAYS = 30;

/** أرصدة الأطراف للفترة: افتتاحي، حركات حسب النوع، ختامي، وآخر سداد. */
export async function computePartyBalancesReport(
  supabase: any,
  kind: PartyKind,
  filters: AnyFilters,
  sort: { field?: string; order?: "asc" | "desc" } = {},
) {
  const { startIso, endIso } = resolveDateRangeBoundaries(filters.startDate, filters.endDate);
  const { entries, info } = await fetchLedger(supabase, kind, filters, endIso);
  const balances = computePartyBalances(
    entries,
    { startIso: filters.startDate ? startIso : null, endIso },
    kind,
  );
  const asOf = filters.endDate ?? todayBusinessDate();
  const aging = computePartyAging(entries, asOf, kind, { dateKey: businessDateKey });
  const term = searchTerm(filters.search);

  const rows = [] as Record<string, any>[];
  for (const balance of balances.values()) {
    const party = info.get(balance.partyId);
    if (!matchesSearch(term, party?.name, party?.phone)) continue;
    if (filters.nonZeroOnly && Math.abs(balance.closing) < 0.005) continue;
    const creditLimit = party?.creditLimit ?? null;
    const overLimit = creditLimit !== null && creditLimit > 0 && balance.closing > creditLimit;
    if (filters.overLimitOnly && !overLimit) continue;
    const partyAging = aging.get(balance.partyId);
    const overdue = partyAging
      ? kind === "customer"
        ? round2(
            partyAging.buckets.d31_60 + partyAging.buckets.d61_90 + partyAging.buckets.d90_plus,
          )
        : round2(
            partyAging.buckets.d1_30 +
              partyAging.buckets.d31_60 +
              partyAging.buckets.d61_90 +
              partyAging.buckets.d90_plus,
          )
      : 0;
    const lastPaymentDate = balance.lastPaymentAt ? businessDateKey(balance.lastPaymentAt) : null;
    rows.push({
      id: balance.partyId,
      [`${kind}_id`]: balance.partyId,
      [`${kind}_name`]: party?.name ?? (kind === "customer" ? "عميل غير محدد" : "مورد غير محدد"),
      phone: party?.phone ?? null,
      opening_balance: balance.opening,
      invoices: balance.invoices,
      returns: balance.returns,
      payments: balance.payments,
      adjustments: balance.adjustments,
      closing_balance: balance.closing,
      overdue_amount: overdue,
      last_payment_at: lastPaymentDate,
      days_since_last_payment: lastPaymentDate ? daysBetween(lastPaymentDate, asOf) : null,
      ...(kind === "customer"
        ? {
            credit_limit: creditLimit,
            over_limit_amount: overLimit ? round2(balance.closing - creditLimit!) : 0,
          }
        : {}),
      period_movements: balance.periodMovements,
    });
  }

  let opening = 0;
  let invoices = 0;
  let returns = 0;
  let payments = 0;
  let adjustments = 0;
  let closing = 0;
  let positive = 0;
  let overdueAmount = 0;
  let debtors = 0;
  for (const row of rows) {
    opening += row.opening_balance;
    invoices += row.invoices;
    returns += row.returns;
    payments += row.payments;
    adjustments += row.adjustments;
    closing += row.closing_balance;
    overdueAmount += row.overdue_amount;
    if (row.closing_balance > 0.005) {
      positive += row.closing_balance;
      debtors += 1;
    }
  }
  const due = round2(opening + invoices);
  const metrics: Record<string, number | null> = {
    openingBalance: round2(opening),
    invoices: round2(invoices),
    returns: round2(returns),
    payments: round2(payments),
    adjustments: round2(adjustments),
    closingBalance: round2(closing),
    overdueAmount: round2(overdueAmount),
    partyCount: rows.length,
    debtorCount: debtors,
    // نسبة ما سُدد مما كان مستحقاً خلال الفترة (الافتتاحي + الفواتير).
    collectionRate: due > 0 ? round2((payments / due) * 100) : null,
  };
  if (kind === "customer") {
    metrics.receivables = round2(positive);
    metrics.collected = round2(payments);
  } else {
    metrics.payables = round2(positive);
    metrics.paid = round2(payments);
  }
  return {
    rows: sortReportRows(rows, sort.field ?? "closing_balance", sort.order ?? "desc"),
    metrics,
  };
}

/** أعمار أرصدة الأطراف في تاريخ الاحتساب. */
export async function computePartyAgingReport(
  supabase: any,
  kind: PartyKind,
  filters: AnyFilters,
  sort: { field?: string; order?: "asc" | "desc" } = {},
) {
  const asOf = filters.asOfDate ?? filters.endDate ?? todayBusinessDate();
  const { endIso } = resolveDateRangeBoundaries(null, asOf);
  const { entries, info } = await fetchLedger(supabase, kind, filters, endIso);
  const aging = computePartyAging(entries, asOf, kind, { dateKey: businessDateKey });
  const term = searchTerm(filters.search);
  const minBalance = filters.minBalance === undefined ? null : Number(filters.minBalance);

  const rows = [] as Record<string, any>[];
  const totals: Record<string, number> = Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0]));
  let balanceTotal = 0;
  for (const item of aging.values()) {
    if (Math.abs(item.balance) < 0.005) continue;
    if (minBalance !== null && item.balance < minBalance) continue;
    const party = info.get(item.partyId);
    if (!matchesSearch(term, party?.name, party?.phone)) continue;
    rows.push({
      id: item.partyId,
      [`${kind}_id`]: item.partyId,
      [`${kind}_name`]: party?.name ?? (kind === "customer" ? "عميل غير محدد" : "مورد غير محدد"),
      phone: party?.phone ?? null,
      balance: item.balance,
      ...item.buckets,
      oldest_open_date: item.oldestOpenDate,
      max_days_overdue: item.maxDaysOverdue,
    });
    balanceTotal += item.balance;
    for (const bucket of AGING_BUCKETS) totals[bucket] += item.buckets[bucket];
  }
  const metrics: Record<string, number | null> = {
    balance: round2(balanceTotal),
    partyCount: rows.length,
    overdueAmount: round2(
      kind === "customer"
        ? totals.d31_60 + totals.d61_90 + totals.d90_plus
        : totals.d1_30 + totals.d31_60 + totals.d61_90 + totals.d90_plus,
    ),
  };
  for (const bucket of AGING_BUCKETS) metrics[bucket] = round2(totals[bucket]);
  return {
    rows: sortReportRows(rows, sort.field ?? "balance", sort.order ?? "desc"),
    metrics,
    asOfDate: asOf,
  };
}

/** سجل السندات (قبض العملاء أو صرف الموردين). */
export async function computeVoucherRegister(
  supabase: any,
  kind: PartyKind,
  filters: AnyFilters,
  sort: { field?: string; order?: "asc" | "desc" } = {},
) {
  const isCustomer = kind === "customer";
  const rows = await fetchRowsKeyset<Record<string, any>>(supabase, {
    source: isCustomer ? "customer_receipt_register" : "supplier_payment_register",
    columns: [
      "payment_id",
      isCustomer ? "receipt_number" : "voucher_number",
      "payment_date",
      "created_at",
      ...(isCustomer
        ? ["transaction_type", "invoice_id", "invoice_number", "payment_reference"]
        : []),
      `${kind}_id`,
      `${kind}_name`,
      "amount",
      "payment_method",
      "cashbox_id",
      "cashbox_name_ar",
      "bank_account_id",
      "bank_account_name_ar",
      "currency_code",
      "exchange_rate",
      "original_amount",
      "created_by",
      "created_by_name",
      isCustomer ? "note" : "notes",
    ],
    key: "payment_id",
    apply: (query) => {
      // payment_date عمود تاريخ (لا لحظة)، فيُقارن بيوم الفترة مباشرة.
      if (filters.startDate) query = query.gte("payment_date", filters.startDate);
      if (filters.endDate) query = query.lte("payment_date", filters.endDate);
      query = applyOneOrMany(
        query,
        `${kind}_id`,
        filters[PARTY[kind].idsFilter],
        filters[PARTY[kind].idFilter],
      );
      query = applyOneOrMany(
        query,
        "payment_method",
        filters.paymentMethods,
        filters.paymentMethod,
      );
      query = applyOneOrMany(query, "cashbox_id", filters.cashboxIds, filters.cashboxId);
      query = applyOneOrMany(
        query,
        "bank_account_id",
        filters.bankAccountIds,
        filters.bankAccountId,
      );
      query = applyOneOrMany(query, "created_by", filters.userIds, filters.userId);
      return query;
    },
    context: isCustomer ? "CustomerReceipts" : "SupplierPayments",
  });
  const term = searchTerm(filters.search);
  const out: Record<string, any>[] = [];
  let total = 0;
  const byMethod = new Map<string, number>();
  for (const row of rows) {
    const number = row.receipt_number ?? row.voucher_number ?? null;
    if (
      !matchesSearch(term, number, row.payment_reference, row[`${kind}_name`], row.invoice_number)
    )
      continue;
    // سند الرد للعميل يُطرح من المقبوض.
    const sign = isCustomer && row.transaction_type === "refund" ? -1 : 1;
    const amount = round2(sign * Number(row.amount ?? 0));
    total += amount;
    const method = row.payment_method ?? "other";
    byMethod.set(method, round2((byMethod.get(method) ?? 0) + amount));
    out.push({
      ...row,
      id: row.payment_id,
      voucher_number: number,
      amount,
      account_name: row.cashbox_name_ar ?? row.bank_account_name_ar ?? null,
    });
  }
  const metrics: Record<string, number | null> = {
    voucherCount: out.length,
    totalAmount: round2(total),
  };
  for (const [method, amount] of byMethod) metrics[`method:${method}`] = amount;
  if (isCustomer) metrics.collected = round2(total);
  else metrics.paid = round2(total);
  return {
    rows: sortReportRows(out, sort.field ?? "payment_date", sort.order ?? "desc"),
    metrics,
  };
}

/**
 * الفواتير المستحقة والمتأخرة: المتبقي = الإجمالي − المدفوع.
 * تاريخ الاستحقاق: موعد السداد المعلّق في `payment_due_reminders` للعملاء،
 * و`due_date` لقيد الفاتورة في دفتر المورد، وإلا تاريخ الفاتورة (فالتأخير = عمرها).
 */
export async function computeDueInvoices(
  supabase: any,
  kind: PartyKind,
  filters: AnyFilters,
  sort: { field?: string; order?: "asc" | "desc" } = {},
) {
  const isCustomer = kind === "customer";
  const asOf = filters.asOfDate ?? todayBusinessDate();
  const invoices = await fetchRowsKeyset<Record<string, any>>(supabase, {
    source: isCustomer ? "sales_invoice_register" : "purchase_invoice_register",
    columns: [
      "invoice_id",
      "invoice_number",
      "created_at",
      "status",
      "payment_status",
      `${kind}_id`,
      `${kind}_name`,
      "warehouse_name",
      "total",
      "paid",
      "currency_code",
    ],
    key: "invoice_id",
    apply: (query) => {
      // الفلترة في قاعدة البيانات: غير المسددة كلياً فقط.
      query = query.in("payment_status", ["unpaid", "partial"]);
      query = applyDateFilter(query, filters);
      return applyOneOrMany(
        query,
        `${kind}_id`,
        filters[PARTY[kind].idsFilter],
        filters[PARTY[kind].idFilter],
      );
    },
    context: isCustomer ? "CustomerDueInvoices" : "SupplierDueInvoices",
  });
  const open = invoices.filter(
    (row) =>
      statusIncluded(row.status, { ...filters, statuses: undefined, status: undefined }) &&
      invoiceRemaining(row) > 0,
  );

  // تاريخ الاستحقاق: موعد التذكير المعلّق للعميل، و`due_date` في دفتر المورد للفاتورة.
  const dueByInvoice = new Map<string, string>();
  const reminderByInvoice = new Map<string, Record<string, any>>();
  const ids = open.map((row) => row.invoice_id);
  if (isCustomer) {
    const reminders = await fetchRowsByIds<Record<string, any>>(supabase, {
      source: "payment_due_reminders",
      columns: ["id", "due_date", "status", "reminded_count", "last_reminded_at"],
      idColumn: "sales_invoice_id",
      ids,
      context: "CustomerDueReminders",
    });
    for (const reminder of reminders) {
      if (reminder.status !== "pending") continue;
      const existing = reminderByInvoice.get(reminder.sales_invoice_id);
      if (!existing || reminder.due_date < existing.due_date)
        reminderByInvoice.set(reminder.sales_invoice_id, reminder);
    }
    for (const [invoiceId, reminder] of reminderByInvoice)
      dueByInvoice.set(invoiceId, String(reminder.due_date).slice(0, 10));
  } else {
    const ledger = await fetchRowsByIds<Record<string, any>>(supabase, {
      source: "supplier_ledger_report_rows",
      columns: ["ledger_entry_id", "reference_type", "due_date"],
      idColumn: "reference_id",
      ids,
      context: "SupplierDueDates",
    });
    for (const row of ledger) {
      if (row.reference_type !== "purchase_invoice" || !row.due_date) continue;
      const due = String(row.due_date).slice(0, 10);
      const existing = dueByInvoice.get(row.reference_id);
      if (!existing || due < existing) dueByInvoice.set(row.reference_id, due);
    }
  }

  const term = searchTerm(filters.search);
  const rows: Record<string, any>[] = [];
  let overdue = 0;
  let dueThisWeek = 0;
  let remainingTotal = 0;
  for (const row of open) {
    if (!matchesSearch(term, row.invoice_number, row[`${kind}_name`])) continue;
    const reminder = reminderByInvoice.get(row.invoice_id);
    const dueDate = dueByInvoice.get(row.invoice_id) ?? businessDateKey(row.created_at);
    const daysOverdue = Math.max(0, daysBetween(dueDate, asOf));
    if (filters.overdueOnly && daysOverdue <= 0) continue;
    if (filters.dueFrom && dueDate < filters.dueFrom) continue;
    if (filters.dueTo && dueDate > filters.dueTo) continue;
    const remaining = invoiceRemaining(row);
    remainingTotal += remaining;
    if (daysOverdue > 0) overdue += remaining;
    const daysToDue = daysBetween(asOf, dueDate);
    if (daysToDue >= 0 && daysToDue <= 7) dueThisWeek += remaining;
    rows.push({
      id: row.invoice_id,
      invoice_id: row.invoice_id,
      invoice_number: row.invoice_number,
      created_at: row.created_at,
      [`${kind}_id`]: row[`${kind}_id`],
      [`${kind}_name`]: row[`${kind}_name`],
      warehouse_name: row.warehouse_name,
      due_date: dueDate,
      total: round2(Number(row.total ?? 0)),
      paid: round2(Number(row.paid ?? 0)),
      remaining,
      days_overdue: daysOverdue,
      payment_status: row.payment_status,
      has_reminder: Boolean(reminder),
      reminded_count: reminder?.reminded_count ?? 0,
      last_reminded_at: reminder?.last_reminded_at ?? null,
    });
  }
  return {
    rows: sortReportRows(rows, sort.field ?? "days_overdue", sort.order ?? "desc"),
    metrics: {
      invoiceCount: rows.length,
      remaining: round2(remainingTotal),
      overdueAmount: round2(overdue),
      dueThisWeek: round2(dueThisWeek),
    } as Record<string, number | null>,
    asOfDate: asOf,
  };
}
