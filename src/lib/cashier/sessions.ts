/**
 * جلسات الكاشير — بند E8 (واجهة فوق M7).
 *
 * القراءة من الجداول مباشرة (RLS: القراءة للطاقم)، والكتابة عبر endpoints الخادم
 * فقط (ADR-002): فتح الجلسة بعهدة لكل عملة، إغلاقها بعدّ لكل عملة، واعتماد المدير.
 *
 * قاعدة العرض: كل عملة لها متوقعها وفعليها وفرقها؛ لا تُجمع مبالغ عملات مختلفة
 * في رقم واحد أبداً.
 */
import { supabase } from "@/integrations/supabase/client";
import { normalizeCurrencyCode } from "@/lib/payments/vessel-currency";

const db = supabase as any;

export type CashierSessionStatus = "OPEN" | "CLOSED" | "APPROVED";

export interface CashierSessionLine {
  currency_code: string;
  opening_float: number;
  counted_qty: number | null;
}

export interface CashierSessionVariance {
  currency_code: string;
  expected: number;
  counted: number;
  variance: number;
}

export interface CashierSession {
  id: string;
  session_number: string;
  cashbox_id: string;
  cashier_id: string;
  status: CashierSessionStatus;
  opened_at: string;
  closed_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  note: string | null;
  cashbox?: { id: string; name_ar: string; code: string | null } | null;
  lines: CashierSessionLine[];
  variances: CashierSessionVariance[];
}

const SESSION_SELECT =
  "id, session_number, cashbox_id, cashier_id, status, opened_at, closed_at, approved_by, approved_at, note, " +
  "cashbox:cashboxes(id, name_ar, code), " +
  "lines:cashier_session_lines(currency_code, opening_float, counted_qty), " +
  "variances:cashier_session_variances(currency_code, expected, counted, variance)";

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function normalizeSession(row: any): CashierSession {
  return {
    ...row,
    lines: ((row?.lines ?? []) as any[]).map((l) => ({
      currency_code: String(l.currency_code).trim().toUpperCase(),
      opening_float: num(l.opening_float),
      counted_qty: l.counted_qty == null ? null : num(l.counted_qty),
    })),
    variances: ((row?.variances ?? []) as any[]).map((v) => ({
      currency_code: String(v.currency_code).trim().toUpperCase(),
      expected: num(v.expected),
      counted: num(v.counted),
      variance: num(v.variance),
    })),
  } as CashierSession;
}

export async function fetchCashierSessions(
  filter: {
    status?: CashierSessionStatus | "ALL";
    cashboxId?: string | null;
    limit?: number;
  } = {},
): Promise<CashierSession[]> {
  let query = db
    .from("cashier_sessions")
    .select(SESSION_SELECT)
    .order("opened_at", { ascending: false })
    .limit(filter.limit ?? 200);
  if (filter.status && filter.status !== "ALL") query = query.eq("status", filter.status);
  if (filter.cashboxId) query = query.eq("cashbox_id", filter.cashboxId);
  const { data, error } = await query;
  if (error) throw new Error(`تعذّر تحميل جلسات الكاشير: ${error.message}`);
  return ((data ?? []) as any[]).map(normalizeSession);
}

export async function fetchCashierSession(sessionId: string): Promise<CashierSession | null> {
  const { data, error } = await db
    .from("cashier_sessions")
    .select(SESSION_SELECT)
    .eq("id", sessionId)
    .maybeSingle();
  if (error) throw new Error(`تعذّر تحميل الجلسة: ${error.message}`);
  return data ? normalizeSession(data) : null;
}

/** جلسة المستخدم المفتوحة (جلسة مفتوحة واحدة لكل كاشير — D7). */
export async function fetchMyOpenSession(userId: string): Promise<CashierSession | null> {
  const { data, error } = await db
    .from("cashier_sessions")
    .select(SESSION_SELECT)
    .eq("cashier_id", userId)
    .eq("status", "OPEN")
    .order("opened_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`تعذّر التحقق من جلستك المفتوحة: ${error.message}`);
  return data ? normalizeSession(data) : null;
}

/* ───────────────────────────── دوال نقية ───────────────────────────── */

export interface CurrencyAmountDraft {
  currencyCode: string | null | undefined;
  amount: number | string | null | undefined;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

function amountOf(raw: CurrencyAmountDraft["amount"]): number | null {
  if (raw == null || (typeof raw === "string" && raw.trim() === "")) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * عهدة الفتح: عملة فريدة لكل سطر ومبلغ غير سالب. يُرجع الحمولة أو سبب المنع.
 * عهدة صفرية مقبولة (صندوق يبدأ فارغاً) لكن يجب ذكر عملة واحدة على الأقل.
 */
export function buildOpeningFloats(
  rows: ReadonlyArray<CurrencyAmountDraft>,
  lang: "ar" | "en" = "ar",
):
  | { ok: true; floats: Array<{ currencyCode: string; amount: number }> }
  | { ok: false; message: string } {
  const seen = new Set<string>();
  const floats: Array<{ currencyCode: string; amount: number }> = [];
  for (const row of rows) {
    const ccy = normalizeCurrencyCode(row.currencyCode);
    if (!ccy) {
      return {
        ok: false,
        message:
          lang === "ar" ? "اختر عملة كل سطر في العهدة" : "Pick a currency for every float line",
      };
    }
    if (seen.has(ccy)) {
      return {
        ok: false,
        message:
          lang === "ar" ? `العملة ${ccy} مكررة في العهدة` : `${ccy} is listed twice in the float`,
      };
    }
    seen.add(ccy);
    const amount = amountOf(row.amount) ?? 0;
    if (amount < 0) {
      return {
        ok: false,
        message: lang === "ar" ? "مبلغ العهدة لا يكون سالباً" : "Float cannot be negative",
      };
    }
    floats.push({ currencyCode: ccy, amount: round2(amount) });
  }
  if (floats.length === 0) {
    return {
      ok: false,
      message:
        lang === "ar" ? "أضف عملة واحدة على الأقل للعهدة" : "Add at least one float currency",
    };
  }
  return { ok: true, floats };
}

/**
 * عدّ الإغلاق: يجب أن يغطي كل عملات العهدة (قاعدة الخادم)، وكل عدّ مُدخل صراحةً —
 * لا نعتبر الحقل الفارغ صفراً حتى لا يُسجَّل عجز وهمي.
 */
export function buildClosingCounts(
  sessionCurrencies: ReadonlyArray<string>,
  rows: ReadonlyArray<CurrencyAmountDraft>,
  lang: "ar" | "en" = "ar",
):
  | { ok: true; counts: Array<{ currencyCode: string; countedQty: number }> }
  | { ok: false; message: string } {
  const byCcy = new Map<string, number | null>();
  for (const row of rows) {
    const ccy = normalizeCurrencyCode(row.currencyCode);
    if (!ccy) continue;
    if (byCcy.has(ccy)) {
      return {
        ok: false,
        message: lang === "ar" ? `العملة ${ccy} مكررة في العدّ` : `${ccy} counted twice`,
      };
    }
    byCcy.set(ccy, amountOf(row.amount));
  }
  for (const raw of sessionCurrencies) {
    const ccy = normalizeCurrencyCode(raw);
    if (!ccy) continue;
    if (byCcy.get(ccy) == null) {
      return {
        ok: false,
        message:
          lang === "ar"
            ? `أدخل المبلغ المعدود بعملة ${ccy} (اكتب 0 إن كان الصندوق خالياً منها)`
            : `Enter the counted ${ccy} amount (type 0 if none)`,
      };
    }
  }
  const counts: Array<{ currencyCode: string; countedQty: number }> = [];
  for (const [ccy, value] of byCcy) {
    if (value == null) continue;
    if (value < 0) {
      return {
        ok: false,
        message: lang === "ar" ? "المبلغ المعدود لا يكون سالباً" : "Count cannot be negative",
      };
    }
    counts.push({ currencyCode: ccy, countedQty: round2(value) });
  }
  return { ok: true, counts };
}

export type VarianceKind = "balanced" | "shortage" | "overage";

export function varianceKind(variance: number): VarianceKind {
  const v = round2(variance);
  if (v === 0) return "balanced";
  return v < 0 ? "shortage" : "overage";
}

/** ملخص الجلسة: عملات بعجز وعملات بزيادة — دون جمع مبالغ عملات مختلفة. */
export function summarizeVariances(variances: ReadonlyArray<CashierSessionVariance>): {
  balanced: boolean;
  shortages: string[];
  overages: string[];
} {
  const shortages: string[] = [];
  const overages: string[] = [];
  for (const v of variances) {
    const kind = varianceKind(v.variance);
    if (kind === "shortage") shortages.push(v.currency_code);
    if (kind === "overage") overages.push(v.currency_code);
  }
  return { balanced: shortages.length === 0 && overages.length === 0, shortages, overages };
}

/** عملات الجلسة كما فُتحت (ترتيب ثابت: الأساسية أولاً ثم أبجدياً). */
export function sessionCurrencies(
  session: Pick<CashierSession, "lines">,
  baseCurrency?: string | null,
): string[] {
  const base = normalizeCurrencyCode(baseCurrency);
  const list = Array.from(new Set(session.lines.map((l) => l.currency_code)));
  return list.sort((a, b) => (a === base ? -1 : b === base ? 1 : a.localeCompare(b)));
}

export const SESSION_STATUS_LABEL: Record<CashierSessionStatus, { ar: string; en: string }> = {
  OPEN: { ar: "مفتوحة", en: "Open" },
  CLOSED: { ar: "مغلقة — بانتظار الاعتماد", en: "Closed — awaiting approval" },
  APPROVED: { ar: "معتمدة", en: "Approved" },
};
