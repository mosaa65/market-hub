/**
 * تصدير «كشف أرصدة الحبوب والنواتج» كتقرير مطبوع (UnifiedDocumentData) وكرسالة واتساب.
 *
 * يعتمد على نفس التجميعات المعروضة في الشاشة (بعد الفلاتر والبحث) حتى يطابق
 * التقرير ما يراه المستخدم تماماً. لا يحمل قيماً مالية: الأمانات أوزان وأكياس فقط.
 */
import type { CustodyStatementRow } from "@/lib/milling";
import type {
  CustomerBalanceAggregate,
  ItemBalanceAggregate,
} from "@/components/milling/milling-balance-details-sheet";
import type { DocumentLine, UnifiedDocumentData } from "@/lib/templates/types";

export type BalancesReportScope = "items" | "customers" | "detailed";

const EPS = 0.0005;

const fmt = (n: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(Math.abs(n) < EPS ? 0 : n);

const qty = (bags: number, kg: number) => {
  const parts: string[] = [];
  if (Math.abs(bags) > EPS) parts.push(`${fmt(bags)} كيس`);
  if (Math.abs(kg) > EPS) parts.push(`${fmt(kg)} كجم`);
  return parts.length ? parts.join(" · ") : "0";
};

const SCOPE_TITLES: Record<BalancesReportScope, string> = {
  items: "حسب الصنف",
  customers: "حسب العميل",
  detailed: "تفصيلي (عميل × صنف × مستودع)",
};

export interface BalancesReportInput {
  scope: BalancesReportScope;
  filterLabel: string;
  searchTerm?: string;
  items: ItemBalanceAggregate[];
  customers: CustomerBalanceAggregate[];
  rows: CustodyStatementRow[];
  /** أقصى عدد أسطر في رسالة واتساب قبل الاختصار */
  whatsappLimit?: number;
}

export interface BalancesReport {
  doc: UnifiedDocumentData;
  whatsappText: string;
}

export function buildMillingBalancesReport(input: BalancesReportInput): BalancesReport {
  const { scope, filterLabel, searchTerm, items, customers, rows } = input;
  const limit = input.whatsappLimit ?? 40;
  const now = new Date();

  let lines: DocumentLine[] = [];
  let waLines: string[] = [];
  const totals = { bags: 0, kg: 0, negatives: 0, count: 0 };

  if (scope === "items") {
    lines = items.map((it) => ({
      product: it.itemName,
      code: it.sku || undefined,
      qty: it.netRemainingBags,
      unit: "كيس",
      note: `${it.isRaw ? "حبوب خام" : "ناتج"} | الصافي: ${qty(it.netRemainingBags, it.netRemainingKg)} | وارد ${fmt(it.totalReceivedBags)} · منصرف ${fmt(it.totalIssuedBags)} | ${it.customerCount} عميل${it.negativeCount > 0 ? ` | ⚠ ${it.negativeCount} رصيد سالب` : ""}`,
    }));
    waLines = items.map(
      (it) =>
        `${it.negativeCount > 0 ? "🔴" : it.isRaw ? "🌾" : "📦"} *${it.itemName}*: ${qty(it.netRemainingBags, it.netRemainingKg)} (${it.customerCount} عميل)`,
    );
    for (const it of items) {
      totals.bags += it.netRemainingBags;
      totals.kg += it.netRemainingKg;
      totals.negatives += it.negativeCount;
    }
    totals.count = items.length;
  } else if (scope === "customers") {
    lines = customers.map((c) => ({
      product: c.customerName,
      qty: c.netRemainingBags,
      unit: "كيس",
      note: `خام: ${qty(c.rawBags, c.rawKg)} | نواتج: ${qty(c.outputBags, c.outputKg)} | ${c.itemCount} صنف${c.negativeCount > 0 ? ` | ⚠ سالب: ${qty(c.negativeBags, c.negativeKg)}` : ""}`,
    }));
    waLines = customers.map(
      (c) =>
        `${c.negativeCount > 0 ? "🔴" : "👤"} *${c.customerName}*: خام ${qty(c.rawBags, c.rawKg)} · نواتج ${qty(c.outputBags, c.outputKg)}`,
    );
    for (const c of customers) {
      totals.bags += c.netRemainingBags;
      totals.kg += c.netRemainingKg;
      totals.negatives += c.negativeCount;
    }
    totals.count = customers.length;
  } else {
    lines = rows.map((r) => {
      const bags = Number(r.remaining_bags ?? 0);
      const kg = Number(r.remaining_kg ?? 0);
      const neg = bags < -EPS || kg < -EPS;
      return {
        product: `${r.customer_name_ar} — ${r.item_name_ar}`,
        code: r.sku || undefined,
        qty: bags,
        unit: "كيس",
        note: `${r.warehouse_name_ar} | وارد ${qty(Number(r.received_bags ?? 0), Number(r.received_kg ?? 0))} · منصرف ${qty(Number(r.issued_bags ?? 0), Number(r.issued_kg ?? 0))} | الرصيد ${qty(bags, kg)}${neg ? " | ⚠ سالب" : ""}`,
      };
    });
    waLines = rows.map((r) => {
      const bags = Number(r.remaining_bags ?? 0);
      const kg = Number(r.remaining_kg ?? 0);
      const neg = bags < -EPS || kg < -EPS;
      return `${neg ? "🔴" : "▫️"} ${r.customer_name_ar} · ${r.item_name_ar}: ${qty(bags, kg)}`;
    });
    for (const r of rows) {
      const bags = Number(r.remaining_bags ?? 0);
      const kg = Number(r.remaining_kg ?? 0);
      totals.bags += bags;
      totals.kg += kg;
      if (bags < -EPS || kg < -EPS) totals.negatives += 1;
    }
    totals.count = rows.length;
  }

  const summary = `عدد السجلات: ${totals.count} | صافي الأرصدة: ${qty(totals.bags, totals.kg)}${totals.negatives > 0 ? ` | أرصدة سالبة: ${totals.negatives}` : ""}`;
  const scopeNote = `المنظور: ${SCOPE_TITLES[scope]} | الفلتر: ${filterLabel}${searchTerm?.trim() ? ` | بحث: «${searchTerm.trim()}»` : ""}`;

  const doc: UnifiedDocumentData = {
    docType: "mill_document",
    title: `كشف أرصدة الحبوب والنواتج — ${SCOPE_TITLES[scope]}`,
    number: `BAL-${now.toISOString().slice(0, 10).replace(/-/g, "")}`,
    date: now.toISOString(),
    partyLabel: "نطاق الكشف:",
    partyName: filterLabel,
    movementType: "أمانات العملاء",
    status: totals.negatives > 0 ? "يتضمن أرصدة سالبة" : "أرصدة منتظمة",
    lines,
    subtotal: 0,
    total: 0,
    paid: 0,
    balance: 0,
    notes: `${scopeNote}\n${summary}`,
  } as UnifiedDocumentData;

  const shown = waLines.slice(0, limit);
  const rest = waLines.length - shown.length;
  const whatsappText = [
    "🌾 *كشف أرصدة الحبوب والنواتج*",
    `🗓 ${now.toLocaleDateString("ar-EG-u-nu-latn", { year: "numeric", month: "2-digit", day: "2-digit" })} · ${SCOPE_TITLES[scope]} · ${filterLabel}`,
    "━━━━━━━━━━━━",
    ...shown,
    ...(rest > 0 ? [`… و${rest} سجل آخر (راجع التقرير المطبوع)`] : []),
    "━━━━━━━━━━━━",
    `📊 ${summary}`,
  ].join("\n");

  return { doc, whatsappText };
}
