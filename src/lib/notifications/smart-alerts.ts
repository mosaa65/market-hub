/**
 * مولّدات التنبيهات الذكية الإضافية (دوال نقية قابلة للاختبار):
 * 1) قرب انتهاء صلاحية الدفعات أو انتهاؤها
 * 2) الأصناف الراكدة دون حركة منذ مدة محددة
 * 3) فروقات جلسات الصندوق أو انخفاض/سالب أرصدة الصناديق
 * 4) تعديلات وإلغاءات الفواتير الحساسة من سجل التدقيق
 */

import type { AlertKind, AlertSeverity } from "./alert-filters";

export interface SmartAlertDraft {
  id: string;
  kind: AlertKind;
  title: string;
  sub: string;
  meta?: string;
  severity: AlertSeverity;
  actionUrl: string;
  actionSearch?: Record<string, string>;
  actionLabel: string;
  date?: string;
  productId?: string;
}

export interface BatchRowInput {
  id: string;
  product_id: string;
  batch_number: string;
  expiry_date: string | null;
  quantity: number;
  updated_at?: string | null;
}

export interface ProductNameInput {
  id: string;
  name: string;
  name_ar?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface CashierSessionInput {
  id: string;
  session_number: string;
  closed_at?: string | null;
  opened_at?: string | null;
  cashbox?: { id?: string; name_ar?: string | null; code?: string | null } | null;
  variances?: Array<{
    currency_code: string;
    expected: number;
    counted: number;
    variance: number;
  }>;
}

export interface CashboxInput {
  id: string;
  name_ar: string;
  name_en?: string | null;
  account_id: string | null;
  is_active?: boolean;
}

export interface AuditLogInput {
  id: string;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  created_at: string;
  payload?: Record<string, unknown> | null;
}

function dayDiff(fromDay: string, toDay: string): number | null {
  const f = Date.parse(`${fromDay.slice(0, 10)}T00:00:00Z`);
  const t = Date.parse(`${toDay.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(f) || !Number.isFinite(t)) return null;
  return Math.round((t - f) / (24 * 60 * 60 * 1000));
}

export function buildBatchExpiryAlerts(
  batches: readonly BatchRowInput[],
  productsById: ReadonlyMap<string, ProductNameInput>,
  options: { today: string; warningDays: number; isAr: boolean; formatNum?: (n: number) => string },
): SmartAlertDraft[] {
  const { today, isAr } = options;
  const warningDays = Math.max(1, options.warningDays || 30);
  const fmt = options.formatNum ?? ((n) => String(n));
  const out: SmartAlertDraft[] = [];

  for (const b of batches) {
    const qty = Number(b.quantity ?? 0);
    if (qty <= 0 || !b.expiry_date) continue;
    const expiryDay = b.expiry_date.slice(0, 10);
    const daysLeft = dayDiff(today, expiryDay);
    if (daysLeft === null || daysLeft > warningDays) continue;

    const prod = productsById.get(b.product_id);
    const prodName = prod ? (isAr ? prod.name_ar || prod.name : prod.name) : b.batch_number;
    const expired = daysLeft < 0;
    const daysAbs = Math.abs(daysLeft);

    out.push({
      id: `batch-exp-${b.id}`,
      kind: "expiry",
      productId: b.product_id,
      title: isAr
        ? `${prodName} — دفعة ${b.batch_number}`
        : `${prodName} — Batch ${b.batch_number}`,
      sub: expired
        ? isAr
          ? `منتهية الصلاحية منذ ${fmt(daysAbs)} يوم (تاريخ الانتهاء: ${expiryDay}) — الكمية المتبقية (${fmt(qty)})`
          : `Expired ${daysAbs} day(s) ago (${expiryDay}) — remaining qty (${qty})`
        : daysLeft === 0
          ? isAr
            ? `تنتهي صلاحية هذه الدفعة اليوم (${expiryDay}) — الكمية (${fmt(qty)})`
            : `Expires today (${expiryDay}) — qty (${qty})`
          : isAr
            ? `تنتهي صلاحية الدفعة خلال ${fmt(daysLeft)} يوم (${expiryDay}) — الكمية (${fmt(qty)})`
            : `Expires in ${daysLeft} day(s) (${expiryDay}) — qty (${qty})`,
      meta: isAr ? `${fmt(qty)} وحدة` : `${qty} units`,
      severity: expired || daysLeft <= 7 ? "danger" : "warn",
      date: expiryDay,
      actionUrl: "/batches",
      actionLabel: isAr ? "مراجعة الدفعات" : "Review batches",
    });
  }

  return out;
}

export function buildStagnantProductAlerts(
  products: readonly ProductNameInput[],
  stockMap: ReadonlyMap<string, number>,
  lastActivityMap: ReadonlyMap<string, string>,
  options: {
    today: string;
    stagnantDays?: number;
    isAr: boolean;
    formatNum?: (n: number) => string;
  },
): SmartAlertDraft[] {
  const { today, isAr } = options;
  const threshold = Math.max(7, options.stagnantDays ?? 60);
  const fmt = options.formatNum ?? ((n) => String(n));
  const out: SmartAlertDraft[] = [];

  for (const p of products) {
    const qty = stockMap.get(p.id) ?? 0;
    if (qty <= 0) continue;
    const rawDate = lastActivityMap.get(p.id) ?? p.updated_at ?? p.created_at;
    if (!rawDate) continue;
    const lastDay = rawDate.slice(0, 10);
    const idleDays = dayDiff(lastDay, today);
    if (idleDays === null || idleDays < threshold) continue;

    const name = isAr ? p.name_ar || p.name : p.name;
    out.push({
      id: `stagnant-${p.id}`,
      kind: "stagnant",
      productId: p.id,
      title: name,
      sub: isAr
        ? `صنف راكد دون حركة صرف/بيع منذ ${fmt(idleDays)} يوماً — رصيد متوفر (${fmt(qty)})`
        : `No movement for ${idleDays} day(s) — stock on hand (${qty})`,
      meta: isAr ? `${fmt(idleDays)} يوم` : `${idleDays}d`,
      severity: idleDays >= 90 ? "warn" : "info",
      date: lastDay,
      actionUrl: "/inventory",
      actionLabel: isAr ? "مراجعة المخزون" : "Review stock",
    });
  }

  return out;
}

export function buildCashAlerts(
  sessions: readonly CashierSessionInput[],
  cashboxes: readonly CashboxInput[],
  accountBalances: ReadonlyMap<string, number>,
  options: {
    lowBalanceThreshold?: number;
    isAr: boolean;
    formatMoney?: (amount: number) => string;
    today?: string;
    toLocalDay?: (date: Date) => string;
  },
): SmartAlertDraft[] {
  const { isAr } = options;
  const threshold = options.lowBalanceThreshold ?? 500;
  const fmtMoney = options.formatMoney ?? ((n) => n.toFixed(2));
  const out: SmartAlertDraft[] = [];

  const toDay = (val?: string | null): string | undefined => {
    if (!val) return undefined;
    const trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const d = new Date(trimmed);
    if (Number.isNaN(d.getTime())) return undefined;
    return options.toLocalDay ? options.toLocalDay(d) : d.toISOString().slice(0, 10);
  };

  // 1) فروقات جلسات الكاشير (لكل عملة منفصلة دون جمع عملات مختلفة)
  for (const s of sessions) {
    const nonZero = (s.variances ?? []).filter((v) => Math.abs(Number(v.variance ?? 0)) > 0.01);
    if (nonZero.length === 0) continue;
    const boxName = s.cashbox?.name_ar?.trim() || (isAr ? "صندوق الكاشير" : "Cashbox");
    const hasShortage = nonZero.some((v) => Number(v.variance) < 0);
    const details = nonZero
      .map((v) => {
        const val = Number(v.variance);
        const sign = val < 0 ? (isAr ? "عجز" : "Short") : isAr ? "زيادة" : "Over";
        return `${sign} ${Math.abs(val).toFixed(2)} ${v.currency_code}`;
      })
      .join(" · ");
    const first = nonZero[0];
    out.push({
      id: `cash-var-${s.id}`,
      kind: "cash_variance",
      title: isAr
        ? `فرق جرد صندوق: ${boxName} (${s.session_number})`
        : `Cash variance: ${boxName} (${s.session_number})`,
      sub: details,
      meta: `${Number(first.variance) < 0 ? "-" : "+"}${Math.abs(Number(first.variance)).toFixed(2)} ${first.currency_code}`,
      severity: hasShortage ? "danger" : "warn",
      date: toDay(s.closed_at ?? s.opened_at),
      actionUrl: `/cashier-sessions/${s.id}`,
      actionLabel: isAr ? "مراجعة الجلسة" : "Review session",
    });
  }

  // 2) أرصدة الصناديق السالبة أو المنخفضة
  for (const c of cashboxes) {
    if (c.is_active === false || !c.account_id) continue;
    if (!accountBalances.has(c.account_id)) continue;
    const balance = Number(accountBalances.get(c.account_id) ?? 0);
    if (balance > threshold) continue;
    const isNegative = balance < 0;
    const label = isAr ? c.name_ar : c.name_en || c.name_ar;
    out.push({
      id: `cash-low-${c.id}`,
      kind: "cash_low",
      title: isNegative
        ? isAr
          ? `رصيد صندوق سالب: ${label}`
          : `Negative cashbox balance: ${label}`
        : isAr
          ? `انخفاض رصيد الصندوق: ${label}`
          : `Low cashbox balance: ${label}`,
      sub: isNegative
        ? isAr
          ? "رصيد الصندوق أقل من الصفر — يُرجى مراجعة السندات والترحيل"
          : "Cashbox balance is below zero — review vouchers and postings"
        : isAr
          ? `الرصيد الحالي (${fmtMoney(balance)}) أقل من أو يساوي الحد التنبيهي (${fmtMoney(threshold)})`
          : `Current balance (${fmtMoney(balance)}) is at or below alert threshold (${fmtMoney(threshold)})`,
      meta: fmtMoney(balance),
      severity: isNegative ? "danger" : "warn",
      date: options.today,
      actionUrl: "/treasury/cashboxes",
      actionLabel: isAr ? "فتح الصناديق" : "Open cashboxes",
    });
  }

  return out;
}

const INVOICE_ENTITY_KEYWORDS = ["invoice", "sales_return", "purchase_return"];
const CRITICAL_ACTIONS = ["cancel", "void", "delete", "reverse", "destroy"];
const SENSITIVE_ACTIONS = [...CRITICAL_ACTIONS, "update", "edit", "refund", "adjust"];

export function buildSensitiveInvoiceAuditAlerts(
  logs: readonly AuditLogInput[],
  options: { isAr: boolean; toLocalDay?: (date: Date) => string },
): SmartAlertDraft[] {
  const { isAr } = options;
  const out: SmartAlertDraft[] = [];

  for (const log of logs) {
    const entity = String(log.entity_type ?? "").toLowerCase();
    const action = String(log.action ?? "").toLowerCase();
    const isInvoiceEntity = INVOICE_ENTITY_KEYWORDS.some((kw) => entity.includes(kw));
    if (!isInvoiceEntity) continue;
    const isSensitive = SENSITIVE_ACTIONS.some((kw) => action.includes(kw));
    if (!isSensitive) continue;

    const isCritical = CRITICAL_ACTIONS.some((kw) => action.includes(kw));
    const payload = log.payload && typeof log.payload === "object" ? log.payload : null;
    const invNo =
      typeof payload?.invoice_number === "string"
        ? payload.invoice_number
        : typeof payload?.return_number === "string"
          ? payload.return_number
          : log.entity_id
            ? log.entity_id.slice(0, 8)
            : "";

    const actionAr = action.includes("cancel")
      ? "إلغاء"
      : action.includes("void")
        ? "إبطال"
        : action.includes("delete") || action.includes("destroy")
          ? "حذف"
          : action.includes("reverse")
            ? "عكس"
            : action.includes("refund")
              ? "استرداد"
              : "تعديل";

    const entityAr = entity.includes("purchase")
      ? entity.includes("return")
        ? "مرتجع شراء"
        : "فاتورة شراء"
      : entity.includes("return")
        ? "مرتجع بيع"
        : "فاتورة بيع";

    const d = new Date(log.created_at);
    const date = Number.isNaN(d.getTime())
      ? undefined
      : options.toLocalDay
        ? options.toLocalDay(d)
        : d.toISOString().slice(0, 10);

    const reason =
      typeof payload?.reason === "string" && payload.reason.trim()
        ? payload.reason.trim()
        : typeof payload?.note === "string" && payload.note.trim()
          ? payload.note.trim()
          : "";

    out.push({
      id: `audit-${log.id}`,
      kind: "invoice_audit",
      title: isAr
        ? `${actionAr} ${entityAr}${invNo ? ` #${invNo}` : ""}`
        : `${log.action} on ${log.entity_type}${invNo ? ` #${invNo}` : ""}`,
      sub: reason
        ? isAr
          ? `السبب: ${reason}`
          : `Reason: ${reason}`
        : isAr
          ? "إجراء حساس مسجّل في سجل التدقيق يستدعي المراجعة"
          : "Sensitive action logged in audit trail requiring review",
      severity: isCritical ? "danger" : "warn",
      date,
      actionUrl: "/audit",
      actionLabel: isAr ? "سجل التدقيق" : "Audit log",
    });
  }

  return out;
}
