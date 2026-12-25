/**
 * useFormKeyboardNavigation — التنقل بين حقول النموذج بلوحة المفاتيح وحدها.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * لماذا هذا الملف
 * ════════════════════════════════════════════════════════════════════════════
 * في المحلات الحقيقية، الكاشير لا يستعمل الفأرة: يمسك لوحة المفاتيح ويترك يده
 * على الأرقام. الأسهم و Tab يجب أن تنقله من (العميل) إلى (المستودع) إلى
 * (طريقة الدفع) إلى (المدفوع) إلى (الملاحظة) بترتيب منطقي، وأن تبقى القيمة
 * في الحقل المحسوب حتى يغادرها.
 *
 * المشكلة القديمة: التنقل بالأسهم كان يعمل في بعض الحقول ولا يعمل في غيرها —
 * لأن كل شاشة كانت تكتب `onKeyDown` بنفسها (أو لا تكتبه). وحقل الأرقام هو
 * الأسوأ: فيه الأسهم تعدّل القيمة فعلاً، فلو أخذناها للانتقال بين الحقول
 * لكان الكاشير عدّل الكمية أو المبلغ دون أن يقصد.
 *
 * القواعد المعتمدة هنا — واحدة على كل الشاشات:
 *
 *   1. Tab / Shift+Tab (and Enter / Shift+Enter) تنتقل بين الحقول دائماً.
 *   2. الأسهم ←/→: في الحقول النصية تبقى للمؤشر (تحرير النص)، وفي الأزرار
 *      والقوائم والتبويبات تنتقل — فمن لا يستخدم الفأرة يصل لطريقة الدفع
 *      ثم للحقل التالي بلا رفع يده.
 *   3. الأسهم ↑/↓ في حقل NUMBER تعدّل القيمة كما هي العادة — لا نسرقها.
 *   4. Enter = "تالٍ": يثبّت القيمة وينتقل. على زر أو رابط، يتركه للمتصفح.
 *   5. Shift+Enter = "سابق".
 *   6. Escape = يُلغي التعديل في الحقل ويعيد القيمة إلى ما كانت قبل الكتابة
 *      (سلوك الحقول الأصلي في المتصفح)، ولا يقفز إلى حقل آخر.
 *
 * ⚠️ الأتوباص الأهم: لا شيء يعمل أثناء الكتابة:
 *   • داخل حقل إدخال: الأسهم الأفقية تبقى للمؤشر (تحرير النص).
 *   • أثناء تركيب حرف عربي (IME) نترك كل شيء للنظام.
 *   • الاختصارات العامة في التطبيق (F2/F4/F9 في الكاشير) لا تُعطَّل — هذا
 *     الملف لا يمسها، و`shouldHandleFormKey` يرفض فقط المفاتيح المتحركة.
 *
 * الطريقة: طبقة واحدة على مستوى الشاشة (event delegation) بدل عشرات
 * `onKeyDown` — فحقل يُضاف لاحقاً يدخل الترتيب تلقائياً بلا نسخ كود.
 */

const FORM_NAVIGATION_ATTRIBUTE = "data-form-nav";

/**
 * حقل البحث عن الأصناف في شاشة مستند (فاتورة، مشتريات، إنتاج، نقطة بيع...).
 *
 * يدخل ترتيب التنقل بلا `data-form-nav` حتى لا تسرق طبقة النموذج مفاتيحه
 * (Enter فيه يضيف صنفًا)، ويُعرَف به هدف «/» وهدف الرجوع من أول بند.
 */
export const DOCUMENT_FINDER_ATTRIBUTE = "data-document-finder";

/** يُوضع على النطاق الذي رُبطت به طبقة التنقل، فتعرف الطبقة العامة أنه مخدوم. */
export const FORM_NAVIGATION_ATTACHED_ATTRIBUTE = "data-form-nav-attached";

/**
 * A field that owns its keys itself (a combobox with an active option, a grid
 * cell with row navigation). The layer below must not steal Enter/arrows from
 * it — its own handler decides, and stops propagation when it has acted.
 *
 * Declared as an attribute rather than a special case so a new control opts
 * out without touching this file.
 */
export const FORM_NAVIGATION_SKIP_ATTRIBUTE = "data-form-nav-skip";

/**
 * Re-enables the shared navigation inside a skipped area — e.g. the purchase
 * cost rows sit inside the line-grid table (which owns its cells' keys), yet
 * their payment method and amount are ordinary fields that need Enter /
 * Shift+Enter like any other.
 */
export const FORM_NAVIGATION_ZONE_ATTRIBUTE = "data-form-nav-zone";

/** Does a control (or a wrapper) own its keys, so the shared layers must leave them? */
export function isNavigationSkipped(el: Element): boolean {
  const owner = el.closest(
    `[${FORM_NAVIGATION_SKIP_ATTRIBUTE}], [${FORM_NAVIGATION_ZONE_ATTRIBUTE}]`,
  );
  return Boolean(owner?.hasAttribute(FORM_NAVIGATION_SKIP_ATTRIBUTE));
}

/** العناصر التي تُعتبر حقولاً قابلة للتنقل، بترتيب ظهورها في الصفحة. */
const FIELD_SELECTOR = [
  `input[${FORM_NAVIGATION_ATTRIBUTE}]`,
  `select[${FORM_NAVIGATION_ATTRIBUTE}]`,
  `textarea[${FORM_NAVIGATION_ATTRIBUTE}]`,
  `button[${FORM_NAVIGATION_ATTRIBUTE}]`,
  `input[${DOCUMENT_FINDER_ATTRIBUTE}]`,
  // خلايا جداول البنود (الكمية، السعر، الوحدة) — الرجوع من العميل يصل إلى آخر خلية.
  "input[data-line-cell]",
  "select[data-line-cell]",
].join(",");

/** عناصر لا يقفز إليها التنقل حتى لو وُسمت: معطّلة أو مخفية. */
function isFocusable(el: HTMLElement): boolean {
  if (el.hasAttribute("disabled")) return false;
  if (el.getAttribute("aria-disabled") === "true") return false;
  if (el.getAttribute("tabindex") === "-1" && el.tagName !== "INPUT") return false;
  if (el.tagName !== "BODY") {
    if (el.offsetParent === null) {
      if (typeof window !== "undefined") {
        const style = window.getComputedStyle(el);
        if (
          style.position !== "fixed" &&
          ((el.offsetWidth === 0 && el.offsetHeight === 0) || style.display === "none")
        ) {
          return false;
        }
      }
    }
  }
  return true;
}

/** The navigable fields of ONE form — never of the whole page. */
export function formFields(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FIELD_SELECTOR)).filter(isFocusable);
}

/**
 * The nearest element that marks a navigation scope.
 *
 * Scoped rather than page-wide on purpose: the POS renders the product grid,
 * the cart and the payment panel at once. Arrow keys in the search box must
 * walk the checkout block, not thirty product cards.
 */
export function navigationScope(from: HTMLElement | null): HTMLElement | null {
  const explicit = from?.closest<HTMLElement>("[data-form-nav-scope]");
  if (explicit) return explicit;
  const form = from?.closest<HTMLElement>("form");
  if (form) return form;
  const dialog = from?.closest<HTMLElement>("[role='dialog']");
  if (dialog) return dialog;
  const main = from?.closest<HTMLElement>("main");
  if (main) return main;
  return from?.ownerDocument.body ?? null;
}

type Direction = "next" | "previous";

/**
 * يربط نطاقًا بحقل خارجه عند الطرفين:
 *   data-form-nav-before="[data-party-picker]"  الرجوع من أول حقل يصل إليه
 *   data-form-nav-after="…"                      التقدم من آخر حقل يصل إليه
 *
 * مثال: في نقطة البيع العميل في رأس الشاشة، والدفع في نطاق مستقل أسفل
 * السلة. بدون الرابط كان الرجوع من «طريقة الدفع» يتوقف ولا يعود للعميل.
 */
export const FORM_NAVIGATION_BEFORE_ATTRIBUTE = "data-form-nav-before";
export const FORM_NAVIGATION_AFTER_ATTRIBUTE = "data-form-nav-after";

/**
 * مجموعة اختيارات (أزرار السبب، أزرار الوضع...): الأسهم تتحرك داخلها،
 * لكن Enter بعد الاختيار يخرج إلى أول حقل بعد المجموعة.
 */
export const FORM_NAVIGATION_GROUP_ATTRIBUTE = "data-form-nav-group";

function isLinkTargetUsable(el: HTMLElement): boolean {
  if (!isFocusable(el)) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0;
}

function focusFieldElement(target: HTMLElement) {
  target.focus();
  // A text field selects its content so the next keystroke replaces the value
  // instead of appending to it — this is what makes "type the amount" work
  // when the operator lands on a prefilled field.
  if (target instanceof HTMLInputElement && target.type !== "number") {
    try {
      target.select();
    } catch {
      /* ignore */
    }
  }
}

/** يتبع رابط الطرف (before/after) من أقرب نطاق يحمله. */
function followScopeLink(from: HTMLElement, direction: Direction): boolean {
  const attribute =
    direction === "previous" ? FORM_NAVIGATION_BEFORE_ATTRIBUTE : FORM_NAVIGATION_AFTER_ATTRIBUTE;
  const owner = from.closest<HTMLElement>(`[${attribute}]`);
  const selector = owner?.getAttribute(attribute);
  if (!owner || !selector) return false;
  let candidates: HTMLElement[] = [];
  try {
    candidates = Array.from(from.ownerDocument.querySelectorAll<HTMLElement>(selector));
  } catch {
    return false;
  }
  const target = candidates.find((el) => !owner.contains(el) && isLinkTargetUsable(el));
  if (!target) return false;
  focusFieldElement(target);
  return true;
}

/** Move focus by one field inside the scope (and across linked scope ends). */
export function moveFieldFocus(from: HTMLElement, direction: Direction): boolean {
  const scope = navigationScope(from);
  if (!scope) return false;
  const fields = formFields(scope);
  if (fields.length === 0) return followScopeLink(from, direction);
  let index = fields.indexOf(from);
  if (index === -1) {
    const parentField = fields.find((f) => f.contains(from));
    if (parentField) {
      index = fields.indexOf(parentField);
    } else {
      return followScopeLink(from, direction);
    }
  }
  const nextIndex = direction === "next" ? index + 1 : index - 1;
  if (nextIndex < 0 || nextIndex >= fields.length) return followScopeLink(from, direction);
  focusFieldElement(fields[nextIndex]);
  return true;
}

/** Enter بعد اختيار من مجموعة: إلى أول حقل بعد المجموعة كلها. */
export function moveFocusPastGroup(from: HTMLElement): boolean {
  const group = from.closest<HTMLElement>(`[${FORM_NAVIGATION_GROUP_ATTRIBUTE}]`);
  if (!group) return moveFieldFocus(from, "next");
  const scope = navigationScope(from);
  if (!scope) return false;
  const fields = formFields(scope);
  let last = -1;
  fields.forEach((field, i) => {
    if (group.contains(field)) last = i;
  });
  const target = last >= 0 ? fields[last + 1] : undefined;
  if (!target) return followScopeLink(from, "next");
  focusFieldElement(target);
  return true;
}

/** First text field of the scope, for "start typing anywhere" recovery. */
function firstTextField(from: HTMLElement): HTMLElement | null {
  const scope = navigationScope(from);
  if (!scope) return null;
  return (
    formFields(scope).find(
      (el) =>
        el instanceof HTMLInputElement &&
        ["text", "number", "search", "tel", "email", "date"].includes(el.type),
    ) ?? null
  );
}

/**
 * Is this key press meant for TEXT ENTRY rather than navigation?
 *
 * Everything the hook must ignore is listed here and nowhere else, so the
 * rule is auditable: modifier combinations, F-keys, IME composition, and the
 * horizontal arrows while the caret is inside an editable field.
 */
export function shouldHandleFormKey(
  event: KeyboardEvent,
  active: HTMLElement | null,
  scope?: HTMLElement | null,
): boolean {
  if (event.isComposing || event.keyCode === 229) return false; // IME mid-composition
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (/^F\d{1,2}$/.test(event.key)) return false;

  const isEditable =
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active?.isContentEditable === true;

  switch (event.key) {
    case "Enter":
      // Only an editable field can "advance"; on a button Enter activates it.
      return isEditable;
    case "Escape":
      // Reverting the field's own value is the browser's job. Navigating away
      // here would throw the operator into an unrelated field mid-correction.
      return false;
    case "ArrowLeft":
    case "ArrowRight": {
      // In a text field both horizontal arrows move the caret (RTL or LTR), so
      // neither may navigate there. In a SELECT, button or tab they navigate.
      return !(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement);
    }
    case "ArrowUp":
    case "ArrowDown":
      // A number input uses the vertical arrows to step its value; a select
      // uses them to change the option. Both are the browser's job.
      return false;
    default:
      return false;
  }
}

/**
 * Attach the form-navigation layer to a scope for the lifetime of a screen.
 *
 * Returns a detach function. The listener is on the CAPTURE phase so the POS
 * page's own global F-key handler (a bubble listener on `window`) is never
 * affected and Enter on the submit button still submits.
 */
export function attachFormNavigation(scope: HTMLElement): () => void {
  const handler = (event: KeyboardEvent) => {
    const active = document.activeElement as HTMLElement | null;
    if (!active || !scope.contains(active)) return;
    // Only the innermost navigation scope owns the key. A dialog (add customer /
    // supplier, …) rendered inside a screen that has its own scope used to get
    // the key twice: the outer capture listener moved name → phone, then the
    // dialog's own listener moved phone → the third field.
    if (event.defaultPrevented) return;
    const owner = active.closest(`[${FORM_NAVIGATION_ATTACHED_ATTRIBUTE}]`);
    if (owner && owner !== scope) return;

    // A control that manages its own keys keeps them entirely (see the
    // attribute's comment). Checked on the element and on any wrapper, so a
    // combobox can mark its outer box instead of every inner input.
    if (isNavigationSkipped(active)) return;

    // Escape is deliberately NOT intercepted: the browser reverts the field's
    // pending edit and leaves focus where it is (see rule 6 above).
    if (!shouldHandleFormKey(event, active, scope)) return;

    if (event.key === "Enter") {
      // A button or link must keep its native activation.
      if (active.tagName === "BUTTON" || active.tagName === "A") return;
      const moved = moveFieldFocus(active, event.shiftKey ? "previous" : "next");
      if (moved) event.preventDefault();
      return;
    }

    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      const isRtlScope = getComputedStyle(scope).direction === "rtl";
      const forward = isRtlScope ? event.key === "ArrowLeft" : event.key === "ArrowRight";
      const moved = moveFieldFocus(active, forward ? "next" : "previous");
      if (moved) event.preventDefault();
    }
  };

  scope.addEventListener("keydown", handler, true);
  scope.setAttribute(FORM_NAVIGATION_ATTACHED_ATTRIBUTE, "");
  return () => {
    scope.removeEventListener("keydown", handler, true);
    scope.removeAttribute(FORM_NAVIGATION_ATTACHED_ATTRIBUTE);
  };
}
