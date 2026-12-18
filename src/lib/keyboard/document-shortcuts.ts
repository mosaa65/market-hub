/**
 * document-shortcuts — اختصار «/» لحقل البحث عن الأصناف في شاشات المستندات.
 *
 * بخلاف «/» في صفحات القوائم (slash-search.ts)، هنا «/» يعمل من أي مكان في
 * المستند تقريبًا: من حقل كمية أو سعر أو مبلغ، من قائمة الوحدة، من طريقة الدفع
 * أو قائمة العملاء المفتوحة — ولا يكتب «/» في الحقل.
 *
 * يبقى «/» حرفًا عاديًا فقط حيث يُكتب نص حر فعلًا: الملاحظات والأسماء
 * والتواريخ (`data-slash-keep`) وحقل البحث نفسه.
 */

export const SLASH_KEEP_ATTRIBUTE = "data-slash-keep";

export function isDocumentFinderSlash(
  event: KeyboardEvent,
  finderRoot?: HTMLElement | null,
): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false;
  if (event.key !== "/" && event.code !== "NumpadDivide") return false;

  const target = event.target instanceof HTMLElement ? event.target : null;
  if (!target) return true;
  if (finderRoot?.contains(target)) return false;
  if (target.closest(`[${SLASH_KEEP_ATTRIBUTE}]`)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return false;

  if (target instanceof HTMLInputElement) {
    if (target.type === "number") return true;
    if (target.inputMode === "decimal" || target.inputMode === "numeric") return true;
    // بحث داخل قائمة منسدلة (العملاء، طرق الدفع، الوحدات...)
    if (target.getAttribute("role") === "combobox" || target.closest("[cmdk-root]")) return true;
    return false; // نص حر: «/» يُكتب كما هو
  }
  return true; // قائمة، زر، خيار...
}
