/**
 * `src/lib/records/filter-rows.ts`
 *
 * The "instant list" pattern used by the Products register — extracted so every
 * records screen (invoices, returns, suppliers…) filters and sorts exactly the
 * same way, with exactly the same responsiveness guarantees.
 *
 * Why this exists
 * ---------------
 * The products screen filters *synchronously inside `useMemo`* over the rows it
 * already has, and the search box is *not debounced*. That combination is what
 * makes it feel instant: typing runs a pure, single-pass function in the same
 * tick, and the operator sees the list change under the keystroke.
 *
 * The finance screens (sales / purchases / returns) took a slower road:
 *  - a debounced search field (150–250 ms before anything happens at all),
 *  - *plus* a server round-trip for every keystroke (`cleanSearch` is part of
 *    the query key, so each settled debounce refetches the page and the summary),
 *  - *plus* the same work again on the client when the page arrives.
 *  Three sequential phases per keystroke is where the "lag" comes from.
 *
 * This module gives those screens the products recipe in two pieces:
 *
 *  1. `prepareRows` — one O(n) pass that resolves every *expensive* derived
 *     field a row needs (status breakdown, localized labels, timestamps) exactly
 *     once per row, and stores it in a `PreparedRow`. This is what removes the
 *     `resolveInvoiceStatusBreakdown(inv)` calls that were repeated three to
 *     four times per row, per render.
 *
 *  2. `applyFilterAndSort` — one O(n) filter + one O(n log n) sort over the
 *     prepared rows, never recomputing a derived value inside a comparator.
 */

import { parseLocalDateEnd, parseLocalDateStart } from "@/lib/sales/sales-filters";

export interface PreparedRow<T> {
  row: T;
  /** Parsed `created_at` (ms). 0 when unparsable. */
  timeMs: number;
  /** Canonical searchable text, already lower-cased and digit-normalized. */
  haystack: string;
  /** Numeric fields a comparator may need, computed once. */
  numbers: Record<string, number>;
  /** Extra precomputed comparison keys (localized labels, status codes…). */
  keys: Record<string, string>;
}

export interface PrepareRowsOptions<T> {
  /** Fields a search term is matched against. */
  searchFields: (row: T) => (string | null | undefined)[];
  /** Numeric values needed by sorting. */
  numbers?: (row: T) => Record<string, number>;
  /** String/label values needed by sorting (already localized). */
  keys?: (row: T) => Record<string, string>;
  /** Date source for date-range filters and the `timeMs` field. */
  dateField?: (row: T) => string | null | undefined;
  /** Defaults to `String(value).toLowerCase()` per field, joined by `\u0001`. */
  normalize?: (value: string) => string;
}

function defaultNormalize(value: string): string {
  return value.toLowerCase();
}

/**
 * Single pass over the rows: derived values are computed once and reused by
 * both the filter and the sort. Any field the caller does not ask for is simply
 * absent from `numbers`/`keys`.
 */
export function prepareRows<T>(
  rows: readonly T[],
  options: PrepareRowsOptions<T>,
): PreparedRow<T>[] {
  const normalize = options.normalize ?? defaultNormalize;
  const prepared: PreparedRow<T>[] = new Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const searchFields = options.searchFields(row);
    let haystack = "";
    for (let f = 0; f < searchFields.length; f++) {
      const value = searchFields[f];
      if (!value) continue;
      haystack += (haystack ? "\u0001" : "") + normalize(value);
    }
    const rawDate = options.dateField ? options.dateField(row) : null;
    prepared[i] = {
      row,
      timeMs: rawDate ? Date.parse(rawDate) || 0 : 0,
      haystack,
      numbers: options.numbers ? options.numbers(row) : {},
      keys: options.keys ? options.keys(row) : {},
    };
  }
  return prepared;
}

export interface NumericRange {
  from?: string | null;
  to?: string | null;
}

/**
 * True when `timeMs` falls inside a local `from`/`to` date range (inclusive days).
 */
export function withinDateRange(timeMs: number, range: NumericRange | null | undefined): boolean {
  if (!range) return true;
  if (range.from) {
    const fromMs =
      parseLocalDateStart(range.from)?.getTime() ?? Date.parse(`${range.from}T00:00:00`);
    if (!Number.isNaN(fromMs) && timeMs < fromMs) return false;
  }
  if (range.to) {
    const toMs = parseLocalDateEnd(range.to)?.getTime() ?? Date.parse(`${range.to}T23:59:59.999`);
    if (!Number.isNaN(toMs) && timeMs > toMs) return false;
  }
  return true;
}

export type SortDirection = "asc" | "desc";

export interface SortSpec {
  /** A prepared key name (`keys`) or numeric name (`numbers`). */
  key: string;
  direction: SortDirection;
}

export interface FilterAndSortOptions<T> {
  /** Normalized search query (already lower-cased / digit-normalized). */
  query?: string;
  /** Row-level predicate applied before search. */
  predicate?: (prepared: PreparedRow<T>) => boolean;
  /** Date range over `timeMs`. */
  dateRange?: NumericRange | null;
  /** Comparators, by key. A key with no comparator falls through to the next sort. */
  comparators: Record<string, (a: PreparedRow<T>, b: PreparedRow<T>) => number>;
  /** Ordered sort specs — the first key whose comparator exists wins. */
  sort: SortSpec | null;
  /** Applied when `sort` has no matching comparator. */
  fallback?: (a: PreparedRow<T>, b: PreparedRow<T>) => number;
}

/**
 * Filter + sort in two linear passes. `prepared` must come from `prepareRows`.
 *
 * The sort is a *stable* TimSort on the precomputed values, so a comparator can
 * never call `new Date()`, `localeCompare` on a fresh label, or a domain
 * resolver — that is the difference between "instant" and "one frame per row".
 */
export function applyFilterAndSort<T>(
  prepared: readonly PreparedRow<T>[],
  options: FilterAndSortOptions<T>,
): T[] {
  const q = (options.query ?? "").trim();
  const range = options.dateRange ?? null;
  const predicate = options.predicate;

  const matched: PreparedRow<T>[] = [];
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i];
    if (predicate && !predicate(item)) continue;
    if (range && !withinDateRange(item.timeMs, range)) continue;
    if (q && item.haystack.indexOf(q) === -1) continue;
    matched.push(item);
  }

  if (options.sort) {
    const comparator = options.comparators[options.sort.key];
    if (comparator) {
      const dir = options.sort.direction === "asc" ? 1 : -1;
      matched.sort((a, b) => comparator(a, b) * dir);
      return matched.map((item) => item.row);
    }
  }
  if (options.fallback) {
    matched.sort(options.fallback);
  }
  return matched.map((item) => item.row);
}
