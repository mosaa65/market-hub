/**
 * إجماليات مسودة القيد — تُحسب مرة واحدة لكل الشاشات.
 *
 * القاعدة: الطرف الافتراضي للسطر يأتي من طبيعته المحاسبية (ذمم العملاء والصندوق
 * والبنك والأصول مدينة، وما عداها دائنة)، ويغلب عليه `side` إن حُدد صراحةً
 * (الدفعات المقدمة والمسحوبات).
 *
 * `autoCapital` هو المبلغ الذي سيُضيفه الخادم على حـ/ 3111 عند الحفظ ليوازن
 * القيد؛ الشاشة تعرضه فقط، ولا تُضيفه للسطور محلياً — حتى يبقى الحساب
 * الموازن في مكان واحد (الخادم) ولا يتكرر سطر رأس المال في مسودة قديمة.
 */
import { useMemo } from "react";
import type { OpeningLineDraft } from "@/lib/opening-balances";

const DEBIT_NATURED = ["RECEIVABLE", "CASH", "BANK", "ASSET", "STOCK", "CURRENT_ASSET"];

export function computeDraftTotals(lines: OpeningLineDraft[]) {
  let debit = 0;
  let credit = 0;
  for (const line of lines) {
    const isDebit = line.side === "DEBIT" || (!line.side && DEBIT_NATURED.includes(line.section));
    if (isDebit) debit += Number(line.amount) || 0;
    else credit += Number(line.amount) || 0;
  }
  const diff = Math.round((debit - credit) * 100) / 100;
  return { debit, credit, diff, autoCapital: Math.abs(diff) };
}

export function useOpeningDraftTotals(lines: OpeningLineDraft[]) {
  return useMemo(() => {
    const { debit, credit, diff, autoCapital } = computeDraftTotals(lines);
    return { totals: { debit, credit, diff }, autoCapital };
  }, [lines]);
}
