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
