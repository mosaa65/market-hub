/**
 * تجميع البيانات المالية من دفتر الأستاذ العام.
 *
 * القاعدة الأساسية:
 *  - أي استعلام على `journal_lines` يُقرأ على صفحات (`range`) حتى النهاية
 *    بترتيب حتمي (`id`) حتى لا يقتطع PostgREST النتائج بصمت عند حد 1000 صف.
 *  - قائمة الدخل تستبعد قيود الإقفال السنوي (`fiscal_year_close`) وعكسها،
 *    وتُبقي القيود `POSTED` و`REVERSED` ليطابق صافي الربح ميزان المراجعة.
 */

const DEFAULT_PAGE_SIZE = 1000;
const DEFAULT_MAX_ROWS = 250_000;

export interface PagedQueryResult<T> {
  rows: T[];
  truncated: boolean;
}

export async function fetchAllPagedRows<T>(
  buildPageQuery: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  options?: { pageSize?: number; maxRows?: number },
): Promise<PagedQueryResult<T>> {
  const pageSize = options?.pageSize ?? DEFAULT_PAGE_SIZE;
  const maxRows = options?.maxRows ?? DEFAULT_MAX_ROWS;
  const rows: T[] = [];

  for (let from = 0; from < maxRows; from += pageSize) {
    const to = from + pageSize - 1;
    const { data, error } = await buildPageQuery(from, to);
    if (error) {
      throw new Error(error.message);
    }
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < pageSize) {
      return { rows, truncated: false };
    }
  }

  return { rows, truncated: true };
}

export interface IncomeStatementLineInput {
  debit: number | string | null;
  credit: number | string | null;
  accounts: {
    code: string;
    name_ar: string;
    account_type: string;
  } | null;
  journal_entries: {
    source_type: string | null;
  } | null;
}

export interface IncomeStatementSummary {
  revenue: number;
  cogs: number;
  grossProfit: number;
  operatingExpenses: number;
  netProfit: number;
}

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export function aggregateIncomeStatement(
  lines: readonly IncomeStatementLineInput[],
): IncomeStatementSummary {
  const byAccount = new Map<
    string,
    { code: string; account_type: string; debit: number; credit: number }
  >();

  for (const line of lines) {
    const source = line.journal_entries?.source_type;
    if (source === "fiscal_year_close" || source === "fiscal_year_close_reversal") continue;
    if (!line.accounts) continue;

    const code = line.accounts.code;
    const prev = byAccount.get(code) ?? {
      code,
      account_type: line.accounts.account_type,
      debit: 0,
      credit: 0,
    };
    prev.debit += Number(line.debit ?? 0);
    prev.credit += Number(line.credit ?? 0);
    byAccount.set(code, prev);
  }

  let revenue = 0;
  let cogs = 0;
  let operatingExpenses = 0;
  for (const acc of byAccount.values()) {
    if (acc.account_type === "REVENUE") {
      revenue += acc.credit - acc.debit;
    } else if (acc.account_type === "EXPENSE") {
      if (acc.code === "5111") {
        cogs += acc.debit - acc.credit;
      } else {
        operatingExpenses += acc.debit - acc.credit;
      }
    }
  }

  revenue = round2(revenue);
  cogs = round2(cogs);
  operatingExpenses = round2(operatingExpenses);
  const grossProfit = round2(revenue - cogs);
  const netProfit = round2(grossProfit - operatingExpenses);

  return { revenue, cogs, grossProfit, operatingExpenses, netProfit };
}

export interface BalanceSheetAccountNode {
  id: string;
  code: string;
  name_ar: string;
  account_type: string;
  parent_id?: string | null;
  is_active?: boolean | null;
}

export interface BalanceSheetJournalLine {
  account_id: string;
  debit: number | string | null;
  credit: number | string | null;
}

export interface BalanceSheetSummary {
  cashOnHand: number;
  receivables: number;
  otherReceivables: number;
  inventoryValue: number;
  otherCurrentAssets: number;
  fixedAssets: number;
  otherAssets: number;
  totalAssets: number;
  payables: number;
  customerAdvances: number;
  accruedLiabilities: number;
  vatPayable: number;
  otherLiabilities: number;
  totalLiabilities: number;
  capital: number;
  retainedEarnings: number;
  otherEquity: number;
  currentNetProfit: number;
  equity: number;
  totalLiabilitiesAndEquity: number;
  difference: number;
  inactiveWithBalanceCount: number;
}

function resolveGroupChain(accounts: readonly BalanceSheetAccountNode[]): Map<string, Set<string>> {
  const byId = new Map<string, BalanceSheetAccountNode>();
  const byCode = new Map<string, BalanceSheetAccountNode>();
  for (const acc of accounts) {
    byId.set(acc.id, acc);
    byCode.set(acc.code.trim(), acc);
  }

  const cache = new Map<string, Set<string>>();
  for (const acc of accounts) {
    const ancestors = new Set<string>();
    let cur: BalanceSheetAccountNode | undefined = acc;
    let guard = 0;
    while (cur && guard < 12) {
      guard += 1;
      const code = cur.code.trim();
      if (ancestors.has(code)) break;
      ancestors.add(code);
      if (cur.parent_id && byId.has(cur.parent_id)) {
        cur = byId.get(cur.parent_id);
      } else {
        const inferred =
          code.length === 4 && !code.endsWith("00")
            ? `${code.slice(0, 2)}00`
            : code.length > 4
              ? code.slice(0, 4)
              : null;
        cur = inferred && byCode.has(inferred) ? byCode.get(inferred) : undefined;
      }
    }
    cache.set(acc.id, ancestors);
  }
  return cache;
}

/**
 * احتساب الميزانية العمومية من دفتر الأستاذ وشجرة الحسابات (C2 + C3).
 *
 * - يصنّف الحسابات عبر شجرة `parent_id` مع معالجة صريحة للحسابات ذات الطبيعة
 *   الخاصة (1132 سلف موردين، 1316 ضريبة مدخلات، 1317 وسيط مشتريات، 1321 أمانات،
 *   1221/1231/1232 ذمم وسلف، 2121 دفعات مقدمة من العملاء).
 * - يدرج الحسابات غير النشطة التي ما زال لها رصيد ولا يسقطها.
 * - يدرج صافي ربح/خسارة الفترة غير المقفلة (REVENUE - EXPENSE) ضمن حقوق الملكية.
 */
export function computeBalanceSheet(
  accounts: readonly BalanceSheetAccountNode[],
  lines: readonly BalanceSheetJournalLine[],
): BalanceSheetSummary {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const chains = resolveGroupChain(accounts);

  const totalsByAccountId = new Map<string, { debit: number; credit: number }>();
  for (const line of lines) {
    const prev = totalsByAccountId.get(line.account_id) ?? { debit: 0, credit: 0 };
    prev.debit += Number(line.debit ?? 0);
    prev.credit += Number(line.credit ?? 0);
    totalsByAccountId.set(line.account_id, prev);
  }

  let cashOnHand = 0;
  let receivables = 0;
  let otherReceivables = 0;
  let inventoryValue = 0;
  let otherCurrentAssets = 0;
  let fixedAssets = 0;
  let otherAssets = 0;

  let payables = 0;
  let customerAdvances = 0;
  let accruedLiabilities = 0;
  let vatPayable = 0;
  let otherLiabilities = 0;

  let capital = 0;
  let retainedEarnings = 0;
  let otherEquity = 0;

  let totalRevenue = 0;
  let totalExpense = 0;
  let inactiveWithBalanceCount = 0;

  for (const [accountId, sums] of totalsByAccountId.entries()) {
    const acc = byId.get(accountId);
    if (!acc) continue;

    const netDebit = sums.debit - sums.credit;
    const isDebitNatural = acc.account_type === "ASSET" || acc.account_type === "EXPENSE";
    const natural = isDebitNatural ? netDebit : -netDebit;
    if (Math.abs(natural) < 0.005) continue;

    if (acc.is_active === false) {
      inactiveWithBalanceCount += 1;
    }

    const code = acc.code.trim();
    const ancestors = chains.get(accountId) ?? new Set<string>([code]);

    if (acc.account_type === "REVENUE") {
      totalRevenue += natural;
      continue;
    }
    if (acc.account_type === "EXPENSE") {
      totalExpense += natural;
      continue;
    }

    if (acc.account_type === "ASSET") {
      if (
        code === "1132" ||
        code === "1221" ||
        code === "1231" ||
        code === "1232" ||
        (ancestors.has("1200") && code !== "1211")
      ) {
        otherReceivables += natural;
      } else if (code === "1211") {
        receivables += natural;
      } else if (ancestors.has("1100")) {
        cashOnHand += natural;
      } else if (code === "1316" || code === "1317" || code === "1321") {
        otherCurrentAssets += natural;
      } else if (ancestors.has("1300") || (code >= "1311" && code <= "1315")) {
        inventoryValue += natural;
      } else if (
        ancestors.has("1400") ||
        ancestors.has("1500") ||
        code.startsWith("14") ||
        code.startsWith("15")
      ) {
        fixedAssets += natural;
      } else {
        otherAssets += natural;
      }
      continue;
    }

    if (acc.account_type === "LIABILITY") {
      if (code === "2111") {
        payables += natural;
      } else if (code === "2121" || (ancestors.has("2100") && code !== "2111")) {
        customerAdvances += natural;
      } else if (ancestors.has("2200") || code.startsWith("22")) {
        accruedLiabilities += natural;
      } else if (ancestors.has("2300") || code.startsWith("23")) {
        vatPayable += natural;
      } else {
        otherLiabilities += natural;
      }
      continue;
    }

    if (acc.account_type === "EQUITY") {
      if (
        ancestors.has("3100") ||
        code === "3111" ||
        code === "3211" ||
        code.startsWith("31") ||
        code.startsWith("32")
      ) {
        capital += natural;
      } else if (ancestors.has("3900") || code.startsWith("39")) {
        retainedEarnings += natural;
      } else {
        otherEquity += natural;
      }
    }
  }

  cashOnHand = round2(cashOnHand);
  receivables = round2(receivables);
  otherReceivables = round2(otherReceivables);
  inventoryValue = round2(inventoryValue);
  otherCurrentAssets = round2(otherCurrentAssets);
  fixedAssets = round2(fixedAssets);
  otherAssets = round2(otherAssets);
  const totalAssets = round2(
    cashOnHand +
      receivables +
      otherReceivables +
      inventoryValue +
      otherCurrentAssets +
      fixedAssets +
      otherAssets,
  );

  payables = round2(payables);
  customerAdvances = round2(customerAdvances);
  accruedLiabilities = round2(accruedLiabilities);
  vatPayable = round2(vatPayable);
  otherLiabilities = round2(otherLiabilities);
  const totalLiabilities = round2(
    payables + customerAdvances + accruedLiabilities + vatPayable + otherLiabilities,
  );

  capital = round2(capital);
  retainedEarnings = round2(retainedEarnings);
  otherEquity = round2(otherEquity);
  const currentNetProfit = round2(totalRevenue - totalExpense);
  const equity = round2(capital + retainedEarnings + otherEquity + currentNetProfit);
  const totalLiabilitiesAndEquity = round2(totalLiabilities + equity);
  const difference = round2(totalAssets - totalLiabilitiesAndEquity);

  return {
    cashOnHand,
    receivables,
    otherReceivables,
    inventoryValue,
    otherCurrentAssets,
    fixedAssets,
    otherAssets,
    totalAssets,
    payables,
    customerAdvances,
    accruedLiabilities,
    vatPayable,
    otherLiabilities,
    totalLiabilities,
    capital,
    retainedEarnings,
    otherEquity,
    currentNetProfit,
    equity,
    totalLiabilitiesAndEquity,
    difference,
    inactiveWithBalanceCount,
  };
}
