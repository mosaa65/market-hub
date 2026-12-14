/**
 * Daily journal — pure view logic (no React, no Supabase).
 *
 * Turns the raw `journal_entries` + `journal_lines` payload into rows the
 * daily-journal screen, its print and its export all share, so the three can
 * never disagree on a total, a filter or an order.
 */

export interface JournalLine {
  debit: number | string | null;
  credit: number | string | null;
  memo: string | null;
  accounts: { code: string; name_ar: string } | null;
  partner_type?: string | null;
  partner_id?: string | null;
}

export interface JournalEntry {
  id: string;
  entry_number: string;
  entry_date: string;
  created_at: string;
  memo: string | null;
  status?: string | null;
  source_type: string | null;
  source_party_name?: string | null;
  journal_lines: JournalLine[] | null;
}

export interface JournalRow {
  id: string;
  entry: JournalEntry;
  debitLines: JournalLine[];
  creditLines: JournalLine[];
  debit: number;
  credit: number;
  /** debit − credit, rounded to 2 decimals. */
  difference: number;
  balanced: boolean;
}

export interface JournalTotals {
  count: number;
  debit: number;
  credit: number;
  difference: number;
  balanced: boolean;
  unbalancedCount: number;
}

export type JournalSortKey = "entry" | "source" | "debit" | "credit" | "amount" | "memo";

export interface JournalSort {
  key: JournalSortKey | string;
  direction: "asc" | "desc";
}

export interface JournalFilters {
  query?: string;
  /** `source_type` value; "" / undefined / "ALL" means any source. */
  source?: string;
  /** "POSTED" | "DRAFT"; empty means any status. */
  status?: string;
  /** "balanced" | "unbalanced"; empty means any. */
  balance?: string;
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const num = (value: number | string | null | undefined) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Manual entries have no source; they still need a stable filter key. */
export const MANUAL_SOURCE = "manual";

export function sourceKey(entry: Pick<JournalEntry, "source_type">): string {
  return entry.source_type || MANUAL_SOURCE;
}

export function buildJournalRows(entries: JournalEntry[]): JournalRow[] {
  return entries.map((entry) => {
    const lines = entry.journal_lines ?? [];
    const debitLines = lines.filter((line) => num(line.debit) > 0);
    const creditLines = lines.filter((line) => num(line.credit) > 0);
    const debit = round2(debitLines.reduce((sum, line) => sum + num(line.debit), 0));
    const credit = round2(creditLines.reduce((sum, line) => sum + num(line.credit), 0));
    const difference = round2(debit - credit);
    return {
      id: entry.id,
      entry,
      debitLines,
      creditLines,
      debit,
      credit,
      difference,
      balanced: Math.abs(difference) < 0.005,
    };
  });
}

export function journalTotals(rows: JournalRow[]): JournalTotals {
  const debit = round2(rows.reduce((sum, row) => sum + row.debit, 0));
  const credit = round2(rows.reduce((sum, row) => sum + row.credit, 0));
  const unbalancedCount = rows.filter((row) => !row.balanced).length;
  const difference = round2(debit - credit);
  return {
    count: rows.length,
    debit,
    credit,
    difference,
    balanced: unbalancedCount === 0 && Math.abs(difference) < 0.005,
    unbalancedCount,
  };
}

/** Normalises Arabic-Indic digits and case so "١٢" finds "12". */
function normalize(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .toLocaleLowerCase()
    .trim();
}

function accountText(lines: JournalLine[]): string[] {
  return lines.flatMap((line) => [
    line.accounts?.name_ar ?? "",
    line.accounts?.code ?? "",
    line.memo ?? "",
  ]);
}

export function filterJournalRows(
  rows: JournalRow[],
  filters: JournalFilters,
  sourceLabel: (source: string | null) => string = (s) => s ?? "",
): JournalRow[] {
  const terms = normalize(filters.query ?? "")
    .split(/\s+/)
    .filter(Boolean);
  const source = filters.source && filters.source !== "ALL" ? filters.source : "";

  return rows.filter((row) => {
    if (source && sourceKey(row.entry) !== source) return false;
    if (filters.status && (row.entry.status ?? "") !== filters.status) return false;
    if (filters.balance === "balanced" && !row.balanced) return false;
    if (filters.balance === "unbalanced" && row.balanced) return false;
    if (!terms.length) return true;
    const haystack = normalize(
      [
        row.entry.entry_number,
        row.entry.memo ?? "",
        sourceLabel(row.entry.source_type),
        String(row.debit),
        ...accountText(row.debitLines),
        ...accountText(row.creditLines),
      ].join(" "),
    );
    // Every word must match somewhere — "مبيعات 1200" narrows, never widens.
    return terms.every((term) => haystack.includes(term));
  });
}

export function journalSortValue(
  row: JournalRow,
  key: string,
  sourceLabel: (source: string | null) => string = (s) => s ?? "",
): string | number {
  switch (key) {
    case "entry":
      // Chronological: posting time first, entry number breaks ties.
      return `${row.entry.created_at}|${row.entry.entry_number}`;
    case "source":
      return sourceLabel(row.entry.source_type);
    case "debit":
      return row.debitLines[0]?.accounts?.code ?? "";
    case "credit":
      return row.creditLines[0]?.accounts?.code ?? "";
    case "amount":
      return row.debit;
    case "memo":
      return row.entry.memo ?? "";
    default:
      return "";
  }
}

export function sortJournalRows(
  rows: JournalRow[],
  sort: JournalSort | null,
  sourceLabel?: (source: string | null) => string,
): JournalRow[] {
  if (!sort) return rows;
  const factor = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = journalSortValue(a, sort.key, sourceLabel);
    const bv = journalSortValue(b, sort.key, sourceLabel);
    if (typeof av === "number" && typeof bv === "number") return (av - bv) * factor;
    return (
      String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: "base" }) *
      factor
    );
  });
}

/** Moves a YYYY-MM-DD key by whole days without passing through UTC. */
export function shiftDateKey(key: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return key;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** "الصندوق (1101) +2" — the first account and how many more share the side. */
export function summarizeAccounts(lines: JournalLine[], separator = "، "): string {
  if (!lines.length) return "—";
  return lines
    .map((line) => `${line.accounts?.name_ar ?? "—"} (${line.accounts?.code ?? "—"})`)
    .join(separator);
}
