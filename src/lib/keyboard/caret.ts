/**
 * caret — هل المؤشر على طرف القيمة في اتجاه السهم المضغوط؟
 *
 * الأسهم الأفقية داخل حقل نصي تحرّك المؤشر. نسمح لها بالانتقال إلى الحقل
 * المجاور فقط عندما لا يبقى للمؤشر مكان يتحرك إليه في ذلك الاتجاه، أو عندما
 * تكون القيمة كلها محددة (وهو حال الحقل لحظة الوصول إليه)، أو الحقل فارغ.
 * بهذا يكون السهم «يدفعك خارج الحقل» من الجهة التي تضغطها — مثل Excel.
 */

/** حروف عربية/عبرية (بدون الأرقام الهندية) — وجودها يجعل القيمة RTL بصريًا. */
const STRONG_RTL =
  /[\u0590-\u05FF\u0620-\u065F\u066E-\u06EF\u06FA-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

/** هل تتحرك القيمة بصريًا من اليسار إلى اليمين؟ الأرقام وحدها دائمًا LTR. */
export function valueIsVisuallyLtr(el: HTMLInputElement | HTMLTextAreaElement): boolean {
  if (!STRONG_RTL.test(el.value)) return true;
  return getComputedStyle(el).direction !== "rtl";
}

/** السهم → «نحو نهاية القيمة» أم «نحو بدايتها» داخل هذا الحقل. */
export function arrowMovesTowardEnd(
  el: HTMLInputElement | HTMLTextAreaElement,
  key: "ArrowLeft" | "ArrowRight",
): boolean {
  return valueIsVisuallyLtr(el) ? key === "ArrowRight" : key === "ArrowLeft";
}

export function caretAtEdge(el: HTMLElement, towardEnd: boolean): boolean {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return true;
  if (el.value.length === 0) return true;
  let start: number | null = null;
  let end: number | null = null;
  try {
    start = el.selectionStart;
    end = el.selectionEnd;
  } catch {
    return true; // number وغيره: لا مؤشر قابل للقراءة
  }
  if (start == null || end == null) return true;
  const length = el.value.length;
  if (start === 0 && end === length) return true;
  if (start !== end) return false;
  return towardEnd ? end === length : start === 0;
}

/** أنواع حقول تستعمل الأسهم الأفقية لنفسها (أجزاء التاريخ، أزرار الاختيار). */
const OWN_ARROW_TYPES = new Set([
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
  "radio",
  "range",
]);

export function inputOwnsHorizontalArrows(el: HTMLElement): boolean {
  return el instanceof HTMLInputElement && OWN_ARROW_TYPES.has(el.type);
}
