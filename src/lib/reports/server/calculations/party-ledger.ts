/**
 * حسابات دفاتر العملاء والموردين في الخادم (R4، R5): الأرصدة والأعمار.
 *
 * منطق صِرف بلا قاعدة بيانات حتى يُختبر محاسبياً. المبالغ تُجمع بالهللة (أعداد
 * صحيحة) فلا يتراكم خطأ الكسور، وتتحقق المعادلتان بالبناء:
 *   الافتتاحي + الفواتير − المرتجعات − المدفوعات ± التسويات = الختامي
 *   مجموع شرائح الأعمار = الرصيد
 */

export type PartyKind = "customer" | "supplier";
export type LedgerMovement = "invoices" | "returns" | "payments" | "adjustments";

export interface PartyLedgerEntry {
  party_id: string;
  entry_type?: string | null;
  reference_type?: string | null;
  debit?: unknown;
  credit?: unknown;
  occurred_at: string;
  /** تاريخ الاستحقاق (دفتر الموردين). */
  due_date?: string | null;
}

const toCents = (value: unknown): number => {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const fromCents = (cents: number): number => cents / 100;

/**
 * تصنيف الحركة بنفس قواعد كشوفات الحساب حتى يطابق التقرير الكشف:
 * - العميل (`statements/adapters/customer.ts`): sale فاتورة، payment سداد، return مرتجع،
 *   وما عداها (adjustment، credit، opening…) تسوية.
 * - المورد (`statements/adapters/supplier.ts`): نوع المرجع أولاً ثم `entry_type`.
 * الرصيد الافتتاحي المرحّل داخل الفترة تسوية حتى تبقى المعادلة مغلقة.
 */
export function classifyLedgerEntry(
  entryType: string | null | undefined,
  referenceType?: string | null,
  kind: PartyKind = "customer",
): LedgerMovement {
  const type = String(entryType ?? "")
    .trim()
    .toUpperCase();
  const reference = String(referenceType ?? "")
    .trim()
    .toLowerCase();
  if (kind === "customer") {
    if (reference === "opening_balance") return "adjustments";
    if (type === "SALE") return "invoices";
    if (type === "PAYMENT") return "payments";
    if (type === "RETURN") return "returns";
    return "adjustments";
  }
  if (reference === "purchase_invoice" || type === "PURCHASE_INVOICE") return "invoices";
  if (
    reference === "supplier_payment" ||
    reference === "supplier_refund" ||
    reference === "purchase_invoice_payment" ||
    type === "PAYMENT" ||
    type === "ADVANCE"
  )
    return "payments";
  if (reference === "purchase_return" || type === "RETURN" || type === "PURCHASE_RETURN")
    return "returns";
  return "adjustments";
}

/** أثر الحركة على رصيد الطرف بالهللة: العميل مدين − دائن، المورد دائن − مدين. */
export function ledgerDeltaCents(entry: PartyLedgerEntry, kind: PartyKind): number {
  const debit = toCents(entry.debit);
  const credit = toCents(entry.credit);
  return kind === "customer" ? debit - credit : credit - debit;
}

export interface PartyBalance {
  partyId: string;
  opening: number;
  invoices: number;
  returns: number;
  payments: number;
  adjustments: number;
  closing: number;
  periodMovements: number;
  lastPaymentAt: string | null;
}

/**
 * الأرصدة لكل طرف. الحركات قبل `startIso` تكوّن الافتتاحي، وحتى `endIso` الختامي.
 * الحركات بعد نهاية الفترة تُتجاهل.
 */
export function computePartyBalances(
  entries: Iterable<PartyLedgerEntry>,
  period: { startIso?: string | null; endIso?: string | null },
  kind: PartyKind,
): Map<string, PartyBalance> {
  type Acc = {
    opening: number;
    invoices: number;
    returns: number;
    payments: number;
    adjustments: number;
    moves: number;
    lastPaymentAt: string | null;
  };
  const accs = new Map<string, Acc>();
  // مقارنة باللحظة لا بالنص: PostgREST يعيد «+00:00» والحدود بصيغة «Z».
  const startMs = period.startIso ? Date.parse(period.startIso) : -Infinity;
  const endMs = period.endIso ? Date.parse(period.endIso) : Infinity;
  for (const entry of entries) {
    if (!entry.party_id) continue;
    const at = Date.parse(entry.occurred_at);
    if (at > endMs) continue;
    let acc = accs.get(entry.party_id);
    if (!acc) {
      acc = {
        opening: 0,
        invoices: 0,
        returns: 0,
        payments: 0,
        adjustments: 0,
        moves: 0,
        lastPaymentAt: null,
      };
      accs.set(entry.party_id, acc);
    }
    const delta = ledgerDeltaCents(entry, kind);
    const movement = classifyLedgerEntry(entry.entry_type, entry.reference_type, kind);
    if (movement === "payments" && (!acc.lastPaymentAt || at > Date.parse(acc.lastPaymentAt)))
      acc.lastPaymentAt = entry.occurred_at;
    if (at < startMs) {
      acc.opening += delta;
      continue;
    }
    acc.moves += 1;
    // المرتجعات والمدفوعات تُعرض موجبة وتُطرح؛ التسويات بإشارتها.
    if (movement === "invoices") acc.invoices += delta;
    else if (movement === "returns") acc.returns -= delta;
    else if (movement === "payments") acc.payments -= delta;
    else acc.adjustments += delta;
  }
  const out = new Map<string, PartyBalance>();
  for (const [partyId, acc] of accs) {
    const closing = acc.opening + acc.invoices - acc.returns - acc.payments + acc.adjustments;
    out.set(partyId, {
      partyId,
      opening: fromCents(acc.opening),
      invoices: fromCents(acc.invoices),
      returns: fromCents(acc.returns),
      payments: fromCents(acc.payments),
      adjustments: fromCents(acc.adjustments),
      closing: fromCents(closing),
      periodMovements: acc.moves,
      lastPaymentAt: acc.lastPaymentAt,
    });
  }
  return out;
}

export const AGING_BUCKETS = ["current", "d1_30", "d31_60", "d61_90", "d90_plus"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export interface PartyAging {
  partyId: string;
  balance: number;
  buckets: Record<AgingBucket, number>;
  /** تاريخ أقدم حركة لم يغطّها السداد. */
  oldestOpenDate: string | null;
  /** أيام التأخير لأقدم حركة مفتوحة. */
  maxDaysOverdue: number;
}

/** فرق الأيام بين تاريخين (YYYY-MM-DD أو ISO)، بتقويم UTC. */
export function daysBetween(fromDate: string, toDate: string): number {
  const a = Date.UTC(+fromDate.slice(0, 4), +fromDate.slice(5, 7) - 1, +fromDate.slice(8, 10));
  const b = Date.UTC(+toDate.slice(0, 4), +toDate.slice(5, 7) - 1, +toDate.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

export function agingBucketFor(daysOverdue: number): AgingBucket {
  if (daysOverdue <= 0) return "current";
  if (daysOverdue <= 30) return "d1_30";
  if (daysOverdue <= 60) return "d31_60";
  if (daysOverdue <= 90) return "d61_90";
  return "d90_plus";
}

/**
 * أعمار الرصيد بطريقة «الوارد أولاً يُسدد أولاً»: السداد يغطي أقدم الحركات، فالرصيد
 * المتبقي يتكون من أحدث الحركات المدينة (للعميل) أو الدائنة (للمورد). يُعمَّر كل جزء
 * من تاريخ استحقاقه إن وُجد (`due_date`) وإلا من تاريخ الحركة.
 *
 * الرصيد الدائن (لصالح الطرف) يوضع كله في «جارٍ» بإشارته، فيبقى المجموع = الرصيد.
 */
export function computePartyAging(
  entries: Iterable<PartyLedgerEntry>,
  asOfDate: string,
  kind: PartyKind,
  options: { dateKey?: (iso: string) => string } = {},
): Map<string, PartyAging> {
  const dateKey = options.dateKey ?? ((iso: string) => iso.slice(0, 10));
  const asOfKey = asOfDate.slice(0, 10);
  const byParty = new Map<string, { balance: number; increases: PartyLedgerEntry[] }>();
  for (const entry of entries) {
    if (!entry.party_id) continue;
    if (dateKey(entry.occurred_at) > asOfKey) continue;
    let acc = byParty.get(entry.party_id);
    if (!acc) {
      acc = { balance: 0, increases: [] };
      byParty.set(entry.party_id, acc);
    }
    const delta = ledgerDeltaCents(entry, kind);
    acc.balance += delta;
    if (delta > 0) acc.increases.push(entry);
  }

  const out = new Map<string, PartyAging>();
  for (const [partyId, acc] of byParty) {
    const buckets: Record<AgingBucket, number> = {
      current: 0,
      d1_30: 0,
      d31_60: 0,
      d61_90: 0,
      d90_plus: 0,
    };
    let oldestOpenDate: string | null = null;
    let maxDaysOverdue = 0;
    if (acc.balance <= 0) {
      buckets.current = acc.balance;
    } else {
      let remaining = acc.balance;
      const newestFirst = [...acc.increases].sort(
        (a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at),
      );
      for (const entry of newestFirst) {
        if (remaining <= 0) break;
        const piece = Math.min(remaining, ledgerDeltaCents(entry, kind));
        remaining -= piece;
        const reference = entry.due_date ? entry.due_date.slice(0, 10) : dateKey(entry.occurred_at);
        const days = daysBetween(reference, asOfKey);
        buckets[agingBucketFor(days)] += piece;
        oldestOpenDate = dateKey(entry.occurred_at);
        maxDaysOverdue = Math.max(maxDaysOverdue, days);
      }
      // لا يحدث إلا مع بيانات ناقصة: ما لم يُغطَّ يُعد أقدم شريحة.
      if (remaining > 0) buckets.d90_plus += remaining;
    }
    out.set(partyId, {
      partyId,
      balance: fromCents(acc.balance),
      buckets: Object.fromEntries(
        AGING_BUCKETS.map((bucket) => [bucket, fromCents(buckets[bucket])]),
      ) as Record<AgingBucket, number>,
      oldestOpenDate,
      maxDaysOverdue,
    });
  }
  return out;
}

/** المتبقي على فاتورة = الإجمالي − المدفوع (لا يقل عن صفر). */
export function invoiceRemaining(row: { total?: unknown; paid?: unknown }): number {
  return Math.max(0, fromCents(toCents(row.total) - toCents(row.paid)));
}
