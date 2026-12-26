/**
 * E2(ب) + E9 — رصيد الأوعية الرسمي من دفتر الأستاذ (عقد يونس Y11) ومطابقته
 * مع الكشف التشغيلي.
 *
 * قرار D3: المصدر الرسمي للرصيد هو دفتر الأستاذ. الكشف التشغيلي (الذي يُبنى
 * في المتصفح من جداول السندات) يبقى للتفاصيل فقط، ولا يشمل الرواتب
 * والمسحوبات والأرصدة الافتتاحية، فقد يختلف عن الأستاذ. هذه الدوال النقية:
 *
 *   - تجمع صفوف (وعاء، عملة) لكل وعاء بالمعرّف نفسه الذي تستعمله الشاشة.
 *   - تقارن صافي الكشف (بالعملة الأساسية) مع القيمة الدفترية للأستاذ، وتعيد
 *     حالة «مطابق / غير مطابق». الحساب المشترك بين أكثر من وعاء لا يُقارن،
 *     لأن رصيد الأستاذ للحساب كله لا للوعاء وحده.
 *   - لا تجمع أبداً مبلغين أصليين من عملتين مختلفتين؛ الإجمالي المشترك
 *     بالعملة الأساسية فقط.
 */

import type { VesselCurrencyBalance, VesselCurrencyTotal } from "@/lib/api/nest-client";

/** فرق التقريب المقبول بين المصدرين (بالعملة الأساسية). */
export const RECONCILE_TOLERANCE = 0.01;

export interface LedgerVesselCurrency {
  currencyCode: string;
  originalBalance: number;
  bookValueBase: number;
  currentValueBase: number | null;
}

export interface LedgerVesselSummary {
  /** المعرّف بصيغة الشاشة: `treasuryEntityId("cashbox"|"account", id)`. */
  vId: string;
  vesselId: string;
  branchId: string | null;
  accountCode: string;
  sharedAccount: boolean;
  /** مرتبة: الأساسية أولاً ثم أبجدياً. */
  currencies: LedgerVesselCurrency[];
  /** مجموع القيم الدفترية بالعملة الأساسية (جمع أساسي مسموح). */
  bookValueBase: number;
}

export type ReconcileStatus = "match" | "mismatch" | "shared" | "unavailable";

export interface VesselReconciliation {
  status: ReconcileStatus;
  /** صافي الأستاذ − صافي الكشف، بالعملة الأساسية. */
  difference: number;
}

const round2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;

function byBaseFirst(base: string) {
  return (a: { currencyCode: string }, b: { currencyCode: string }) => {
    if (a.currencyCode === base && b.currencyCode !== base) return -1;
    if (b.currencyCode === base && a.currencyCode !== base) return 1;
    return a.currencyCode.localeCompare(b.currencyCode);
  };
}

/** يحوّل نوع الوعاء في العقد إلى بادئة معرّف الشاشة. */
export function ledgerVesselKey(
  vesselType: VesselCurrencyBalance["vesselType"],
  vesselId: string,
  toEntityId: (kind: "cashbox" | "account", id: string) => string,
): string {
  return toEntityId(vesselType === "cashbox" ? "cashbox" : "account", vesselId);
}

/** يجمع صفوف Y11 حسب الوعاء. */
export function groupLedgerByVessel(
  balances: readonly VesselCurrencyBalance[],
  baseCurrency: string,
  toEntityId: (kind: "cashbox" | "account", id: string) => string,
): Map<string, LedgerVesselSummary> {
  const base = baseCurrency.trim().toUpperCase();
  const map = new Map<string, LedgerVesselSummary>();
  for (const row of balances) {
    const vId = ledgerVesselKey(row.vesselType, row.vesselId, toEntityId);
    const entry = map.get(vId) ?? {
      vId,
      vesselId: row.vesselId,
      branchId: row.branchId ?? null,
      accountCode: row.accountCode,
      sharedAccount: Boolean(row.sharedAccount),
      currencies: [],
      bookValueBase: 0,
    };
    const code = row.currencyCode.trim().toUpperCase();
    const existing = entry.currencies.find((c) => c.currencyCode === code);
    if (existing) {
      existing.originalBalance = round2(existing.originalBalance + Number(row.originalBalance));
      existing.bookValueBase = round2(existing.bookValueBase + Number(row.bookValueBase));
      existing.currentValueBase =
        existing.currentValueBase == null || row.currentValueBase == null
          ? null
          : round2(existing.currentValueBase + Number(row.currentValueBase));
    } else {
      entry.currencies.push({
        currencyCode: code,
        originalBalance: round2(Number(row.originalBalance)),
        bookValueBase: round2(Number(row.bookValueBase)),
        currentValueBase:
          row.currentValueBase == null ? null : round2(Number(row.currentValueBase)),
      });
    }
    entry.bookValueBase = round2(entry.bookValueBase + Number(row.bookValueBase));
    entry.sharedAccount = entry.sharedAccount || Boolean(row.sharedAccount);
    map.set(vId, entry);
  }
  for (const entry of map.values()) entry.currencies.sort(byBaseFirst(base));
  return map;
}

/**
 * يقارن صافي الكشف التشغيلي لوعاء مع رصيده في الأستاذ.
 * `ledger` غير معرَّف وتحميل الأستاذ ناجح = وعاء بلا قيود (رصيد صفر).
 */
export function reconcileVessel(
  registerNetBase: number,
  ledger: LedgerVesselSummary | undefined,
  ledgerAvailable: boolean,
): VesselReconciliation {
  if (!ledgerAvailable) return { status: "unavailable", difference: 0 };
  const ledgerBase = ledger?.bookValueBase ?? 0;
  const difference = round2(ledgerBase - round2(registerNetBase));
  if (ledger?.sharedAccount) return { status: "shared", difference };
  return {
    status: Math.abs(difference) <= RECONCILE_TOLERANCE ? "match" : "mismatch",
    difference,
  };
}

/** إجماليات الخزينة حسب العملة من الأستاذ، مرتبة بالأساسية أولاً، بلا الأصفار. */
export function ledgerCurrencyTotals(
  totals: readonly VesselCurrencyTotal[],
  baseCurrency: string,
): VesselCurrencyTotal[] {
  const base = baseCurrency.trim().toUpperCase();
  return totals
    .map((t) => ({ ...t, currencyCode: t.currencyCode.trim().toUpperCase() }))
    .filter((t) => Math.abs(t.originalBalance) > 0.005 || Math.abs(t.bookValueBase) > 0.005)
    .sort(byBaseFirst(base));
}

/** هل الوعاء ضمن الفرع المختار؟ الوعاء بلا فرع مشترك يظهر في كل الفروع (D9). */
export function vesselInBranch(
  vesselBranchId: string | null | undefined,
  branchId: string,
): boolean {
  if (branchId === "all") return true;
  return !vesselBranchId || vesselBranchId === branchId;
}
