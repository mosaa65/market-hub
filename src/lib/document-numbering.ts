/**
 * Central Document Numbering Engine — frontend counterpart.
 *
 * This file is the SINGLE place the UI learns how a document number is built.
 * It intentionally mirrors the SQL implementation in
 * `supabase/migrations/20261210000000_central_document_numbering_engine.sql`
 * (`fn_format_document_number`) so the live preview in Settings shows exactly
 * what the database will produce.
 *
 * It NEVER allocates a number. Allocation is atomic and server-side only.
 */

export type DocumentNumberingSection =
  | "sales"
  | "purchase"
  | "inventory"
  | "production"
  | "milling"
  | "receipts"
  | "payments"
  | "finance"
  | "general";

export type NumberingDatePart = "none" | "year" | "year_month" | "full";

export type NumberingResetPolicy = "never" | "yearly" | "monthly" | "daily";

export type NumberingScope = "global" | "company" | "branch" | "pos";

export interface DocumentNumberingRow {
  id: string;
  document_type: string;
  scope: NumberingScope;
  scope_id: string | null;
  section: string;
  label_ar: string;
  label_en: string;
  prefix: string;
  separator: string;
  format_tokens: string;
  padding: number;
  date_part: NumberingDatePart;
  reset_policy: NumberingResetPolicy;
  current_value: number;
  is_active: boolean;
}

/** Tokens the engine understands. Order matters only for the UI palette. */
export const NUMBERING_TOKENS = [
  { token: "{PREFIX}", labelAr: "البادئة", labelEn: "Prefix" },
  { token: "{YYYY}", labelAr: "السنة (4)", labelEn: "Year (4)" },
  { token: "{YY}", labelAr: "السنة (2)", labelEn: "Year (2)" },
  { token: "{MM}", labelAr: "الشهر", labelEn: "Month" },
  { token: "{DD}", labelAr: "اليوم", labelEn: "Day" },
  { token: "{SEQ}", labelAr: "التسلسل", labelEn: "Sequence" },
] as const;

/**
 * Padding options. 0 means "no padding at all" — the engine never forces
 * leading zeros unless the admin explicitly asks for them.
 */
export const PADDING_OPTIONS = [0, 2, 3, 4, 5, 6, 7, 8] as const;

/**
 * Ready-made formats. These are pure presets over the token system — there is
 * no separate "period" logic hidden behind them.
 */
export interface NumberingPreset {
  id: string;
  labelAr: string;
  labelEn: string;
  format: string;
}

export const NUMBERING_PRESETS: NumberingPreset[] = [
  { id: "seq", labelAr: "تسلسل فقط", labelEn: "Sequence only", format: "{SEQ}" },
  {
    id: "prefix_seq",
    labelAr: "بادئة + تسلسل",
    labelEn: "Prefix + sequence",
    format: "{PREFIX}-{SEQ}",
  },
  {
    id: "ym_seq",
    labelAr: "سنة-شهر + تسلسل",
    labelEn: "Year-Month + sequence",
    format: "{YYYY}-{MM}-{SEQ}",
  },
  {
    id: "ymd_seq",
    labelAr: "سنة-شهر-يوم + تسلسل",
    labelEn: "Year-Month-Day + sequence",
    format: "{YYYY}-{MM}-{DD}-{SEQ}",
  },
  {
    id: "prefix_ym_seq",
    labelAr: "بادئة + سنة-شهر + تسلسل",
    labelEn: "Prefix + year-month + sequence",
    format: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
  },
  {
    id: "prefix_ymd_seq",
    labelAr: "بادئة + سنة-شهر-يوم + تسلسل",
    labelEn: "Prefix + year-month-day + sequence",
    format: "{PREFIX}-{YYYY}-{MM}-{DD}-{SEQ}",
  },
  {
    id: "prefix_compact_seq",
    labelAr: "بادئة + سنةشهر مضغوط + تسلسل",
    labelEn: "Prefix + compact year-month + sequence",
    format: "{PREFIX}-{YYYY}{MM}-{SEQ}",
  },
];

/** Date shortcuts are presets over the tokens, not a parallel code path. */
export const DATE_PART_PRESETS: { id: NumberingDatePart; labelAr: string; labelEn: string }[] = [
  { id: "none", labelAr: "بدون تاريخ", labelEn: "No date" },
  { id: "year", labelAr: "YYYY", labelEn: "YYYY" },
  { id: "year_month", labelAr: "YYYY-MM", labelEn: "YYYY-MM" },
  { id: "full", labelAr: "YYYY-MM-DD", labelEn: "YYYY-MM-DD" },
];

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Split a format string into the ordered list of parts (tokens + literals). */
export function parseFormatParts(format: string): string[] {
  if (!format) return [];
  return format.match(/\{[A-Z]+\}|[^{}]+/g) ?? [];
}

/** True when the format actually consumes a given token. */
export function formatHasToken(format: string, token: string): boolean {
  return parseFormatParts(format).includes(token);
}

/** Apply a date preset by rewriting the date tokens inside a format string. */
export function applyDatePreset(format: string, datePart: NumberingDatePart): string {
  const dateTokens = ["{YYYY}", "{YY}", "{MM}", "{DD}"];
  const parts = parseFormatParts(format).filter((p) => !dateTokens.includes(p));

  const insert: string[] =
    datePart === "year"
      ? ["{YYYY}"]
      : datePart === "year_month"
        ? ["{YYYY}", "-", "{MM}"]
        : datePart === "full"
          ? ["{YYYY}", "-", "{MM}", "-", "{DD}"]
          : [];

  if (insert.length === 0) return parts.join("");

  const seqIndex = parts.indexOf("{SEQ}");
  if (seqIndex === -1) return [...parts, "-", ...insert].join("");
  return [...parts.slice(0, seqIndex), "-", ...insert, "-", ...parts.slice(seqIndex)].join("");
}

/** Detect which preset (if any) a format matches, so the preset picker works. */
export function detectPreset(format: string): string | null {
  const normalised = format.replace(/\s+/g, "");
  const match = NUMBERING_PRESETS.find((p) => p.format.replace(/\s+/g, "") === normalised);
  return match ? match.id : null;
}

export interface FormatOptions {
  prefix: string;
  format: string;
  padding: number;
  separator?: string;
  at?: Date;
}

export type FormattedSegmentKind =
  "prefix" | "year" | "month" | "day" | "seq" | "separator" | "literal";

export interface FormattedNumberSegment {
  kind: FormattedSegmentKind;
  value: string;
}

function resolveSeparator(separator?: string): string {
  return separator && separator.length > 0 ? separator : "-";
}

function formatSeq(sequence: number, padding: number): string {
  const safePadding = Math.max(0, Math.min(padding || 0, 8));
  return safePadding > 0 && String(sequence).length < safePadding
    ? String(sequence).padStart(safePadding, "0")
    : String(sequence);
}

/**
 * Pure formatter — the TypeScript twin of the SQL function (`fn_format_document_number`).
 *
 *   {SEQ}                        prefix INV, seq 1               -> "1"
 *   {PREFIX}-{SEQ}               prefix INV, sep "-", seq 125    -> "INV-125"
 *   {PREFIX}-{SEQ}               prefix INV, sep "/", seq 125    -> "INV/125"
 *   {YYYY}-{MM}-{DD}-{SEQ}       sep "-", seq 125                -> "2026-10-08-125"
 */
export function formatDocumentNumber(sequence: number, options: FormatOptions): string {
  const { prefix = "", format = "{SEQ}", padding = 0 } = options;
  const sep = resolveSeparator(options.separator);
  const at = options.at ?? new Date();
  const seqText = formatSeq(sequence, padding);

  let result = format || "{SEQ}";
  result = result.split("{PREFIX}").join(prefix);
  result = result.split("{YYYY}").join(String(at.getFullYear()));
  result = result.split("{YY}").join(pad2(at.getFullYear() % 100));
  result = result.split("{MM}").join(pad2(at.getMonth() + 1));
  result = result.split("{DD}").join(pad2(at.getDate()));
  result = result.split("{SEQ}").join(seqText);

  // Mirror SQL fn_format_document_number: normalize canonical "-" separators to chosen separator.
  if (sep !== "-") {
    result = result.split("-").join(sep);
  }

  // Collapse runs of the separator (an empty prefix or unused token leaves one behind)
  // and trim the edges, exactly like the SQL implementation.
  const escaped = sep.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  result = result.replace(new RegExp(`${escaped}{2,}`, "g"), sep);
  result = result.replace(new RegExp(`^${escaped}+|${escaped}+$`, "g"), "");

  result = result.trim();
  return result || seqText;
}

/**
 * Break a formatted document number into color-coded segments for the live UI preview.
 * Joining the returned segment values reproduces `formatDocumentNumber` output.
 */
export function segmentDocumentNumber(
  sequence: number,
  options: FormatOptions,
): FormattedNumberSegment[] {
  const { prefix = "", format = "{SEQ}", padding = 0 } = options;
  const sep = resolveSeparator(options.separator);
  const at = options.at ?? new Date();
  const seqText = formatSeq(sequence, padding);
  const parts = parseFormatParts(format || "{SEQ}");

  const raw: FormattedNumberSegment[] = [];

  for (const part of parts) {
    if (part === "{PREFIX}") {
      const value = sep !== "-" ? prefix.split("-").join(sep) : prefix;
      if (value) raw.push({ kind: "prefix", value });
    } else if (part === "{YYYY}") {
      raw.push({ kind: "year", value: String(at.getFullYear()) });
    } else if (part === "{YY}") {
      raw.push({ kind: "year", value: pad2(at.getFullYear() % 100) });
    } else if (part === "{MM}") {
      raw.push({ kind: "month", value: pad2(at.getMonth() + 1) });
    } else if (part === "{DD}") {
      raw.push({ kind: "day", value: pad2(at.getDate()) });
    } else if (part === "{SEQ}") {
      raw.push({ kind: "seq", value: seqText });
    } else {
      const normalized = sep !== "-" ? part.split("-").join(sep) : part;
      const isOnlySep = normalized === sep || normalized.split(sep).every((s) => s === "");
      if (normalized) {
        raw.push({
          kind: isOnlySep ? "separator" : "literal",
          value: isOnlySep ? sep : normalized,
        });
      }
    }
  }

  // Collapse adjacent separators and trim leading/trailing separators to mirror SQL behavior.
  const collapsed: FormattedNumberSegment[] = [];
  for (const seg of raw) {
    if (seg.kind === "separator") {
      if (collapsed.length === 0) continue;
      if (collapsed[collapsed.length - 1]?.kind === "separator") continue;
    }
    collapsed.push(seg);
  }
  while (collapsed.length > 0 && collapsed[collapsed.length - 1]?.kind === "separator") {
    collapsed.pop();
  }

  return collapsed.length > 0 ? collapsed : [{ kind: "seq", value: seqText }];
}

export type NumberingFormatSource = Pick<
  DocumentNumberingRow,
  "prefix" | "format_tokens" | "padding" | "separator"
>;

/** Build a live preview for one configuration row. */
export function previewDocumentNumber(
  row: NumberingFormatSource,
  sequence: number,
  at: Date = new Date(),
): string {
  return formatDocumentNumber(sequence, {
    prefix: row.prefix,
    format: row.format_tokens,
    padding: row.padding,
    separator: row.separator,
    at,
  });
}

/** Build color-coded segments for one configuration row. */
export function previewDocumentNumberSegments(
  row: NumberingFormatSource,
  sequence: number,
  at: Date = new Date(),
): FormattedNumberSegment[] {
  return segmentDocumentNumber(sequence, {
    prefix: row.prefix,
    format: row.format_tokens,
    padding: row.padding,
    separator: row.separator,
    at,
  });
}
