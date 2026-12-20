/**
 * keyboard-bridge — طبقة تنقل عامة واحدة فوق كل الشاشات.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * لماذا
 * ════════════════════════════════════════════════════════════════════════════
 * التنقل للأمام كان يعمل في أغلب الشاشات، والرجوع لا: كل منتقٍ (العميل،
 * المورد، طريقة الدفع، المستودع) وكل حقل مبلغ يكتب `onKeyDown` خاصًا يعامل
 * Enter على أنه «التالي» ويتجاهل Shift. ومن داخل قائمة منبثقة مفتوحة لا
 * طريق للخروج إلى الحقل السابق أصلًا، لأن القائمة مرسومة خارج النموذج.
 *
 * هذه الطبقة تُركّب مرة واحدة على مستوى المستند (مرحلة الالتقاط، قبل أي
 * معالج في الشاشة) وتوحّد القواعد:
 *
 *   Shift+Enter        الحقل السابق — من أي حقل موسوم (`data-form-nav`)،
 *                      حتى لو كان زر منتقٍ أو حقل مبلغ له Enter خاص.
 *   Shift+Enter / Shift+Tab داخل قائمة منبثقة (عملاء، موردون، طرق دفع...)
 *                      تُغلق القائمة دون تغيير الاختيار وتعود للحقل السابق.
 *   Tab داخل القائمة   تُغلق القائمة وتنتقل للحقل التالي (الاختيار كما هو).
 *   Shift+Enter أو ↑   في أول بند من جدول البنود: رجوع إلى ما قبل الجدول
 *                      (حقل البحث عن الأصناف عادةً).
 *   «/»                من أي مكان في شاشة مستند: إلى حقل البحث عن الأصناف
 *                      الأقرب (الشاشة التي فيها بحثان — الإنتاج — تختار بحث
 *                      القسم الذي فيه المؤشر).
 *
 * ما لا تلمسه: الكتابة، Enter للأمام (تبقى لكل شاشة)، مربعات النص متعددة
 * الأسطر، التركيب العربي (IME)، والحقول الموسومة `data-form-nav-skip` التي
 * تدير مفاتيحها بنفسها (جداول البنود وحقول البحث).
 */

import { isDocumentFinderSlash } from "./document-shortcuts";
import { DOCUMENT_FINDER_ATTRIBUTE, isNavigationSkipped, moveFieldFocus } from "./form-navigation";
import {
  LINE_CELL_ATTRIBUTE,
  LINE_GRID_ATTRIBUTE,
  exitLineGridBackward,
  isFirstLineRow,
} from "./line-grid-navigation";

const POPPER_WRAPPER = "[data-radix-popper-content-wrapper]";
const PICKER_LIST = "[cmdk-root], [role='listbox']";

function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  return getComputedStyle(el).visibility !== "hidden";
}

/** النوافذ الحاجبة المفتوحة (لا تُحسب القوائم المنبثقة الصغيرة). */
function openModalDialogs(doc: Document): HTMLElement[] {
  return Array.from(
    doc.querySelectorAll<HTMLElement>(
      "[role='dialog'][aria-modal='true'], [role='dialog'][data-state='open'], [role='alertdialog'][data-state='open']",
    ),
  ).filter((dialog) => !dialog.closest(POPPER_WRAPPER) && isVisible(dialog));
}

/** الزر الذي فتح القائمة المنبثقة التي فيها `target` (إن كانت قائمة اختيار). */
export function popupTrigger(target: HTMLElement): HTMLElement | null {
  const wrapper = target.closest<HTMLElement>(POPPER_WRAPPER);
  if (!wrapper) return null;
  if (!wrapper.querySelector(PICKER_LIST)) return null;
  const doc = target.ownerDocument;

  for (let node: HTMLElement | null = target; node && node !== wrapper.parentElement;) {
    if (node.id) {
      const trigger = doc.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(node.id)}"]`);
      if (trigger) return trigger.hasAttribute("data-form-nav") ? trigger : null;
    }
    node = node.parentElement;
  }
  const expanded = Array.from(
    doc.querySelectorAll<HTMLElement>("[data-form-nav][aria-expanded='true']"),
  ).filter(isVisible);
  return expanded[expanded.length - 1] ?? null;
}

/** حقل البحث عن الأصناف الأقرب إلى موضع المؤشر. */
export function nearestDocumentFinder(
  from: HTMLElement | null,
  doc: Document,
): HTMLInputElement | null {
  const dialogs = openModalDialogs(doc);
  const finders = Array.from(
    doc.querySelectorAll<HTMLInputElement>(`input[${DOCUMENT_FINDER_ATTRIBUTE}]`),
  ).filter(
    (input) =>
      !input.disabled &&
      isVisible(input) &&
      !input.closest("[inert], [aria-hidden='true']") &&
      (dialogs.length === 0 || dialogs.some((dialog) => dialog.contains(input))),
  );
  if (finders.length <= 1) return finders[0] ?? null;

  // من داخل قائمة منبثقة: نبدأ من الزر الذي فتحها (القائمة خارج الشاشة في الـ DOM).
  let node: HTMLElement | null = (from && popupTrigger(from)) || from;
  while (node) {
    const current = node;
    const hit = finders.find((finder) => current.contains(finder));
    if (hit) return hit;
    node = node.parentElement;
  }
  return finders[0];
}

function focusField(el: HTMLElement) {
  el.focus();
  if (el instanceof HTMLInputElement && el.type !== "number") {
    try {
      el.select();
    } catch {
      /* ignore */
    }
  }
}

function plainModifiers(event: KeyboardEvent) {
  return !event.ctrlKey && !event.metaKey && !event.altKey;
}

function consume(event: KeyboardEvent) {
  event.preventDefault();
  event.stopPropagation();
}

export function handleBridgeKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return false;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (!target) return false;
  const doc = target.ownerDocument;

  /* ── «/» إلى بحث الأصناف ─────────────────────────────────────────────── */
  if (event.key === "/" || event.code === "NumpadDivide") {
    const finder = nearestDocumentFinder(target, doc);
    if (finder && isDocumentFinderSlash(event, finder)) {
      consume(event);
      focusField(finder);
      return true;
    }
    return false;
  }

  if (!plainModifiers(event)) return false;
  if (target instanceof HTMLTextAreaElement || target.isContentEditable) return false;

  const backEnter = event.key === "Enter" && event.shiftKey;

  /* ── داخل قائمة اختيار منبثقة ────────────────────────────────────────── */
  const trigger = popupTrigger(target);
  if (trigger) {
    if (event.key === "Tab" || backEnter) {
      const direction = event.shiftKey ? "previous" : "next";
      consume(event);
      // نقل التركيز خارج القائمة يغلقها (dismiss عند مغادرة التركيز) بلا تغيير الاختيار.
      if (!moveFieldFocus(trigger, direction)) trigger.focus();
      return true;
    }
    return false;
  }

  /* ── أول بند في جدول البنود: رجوع إلى ما قبل الجدول ───────────────────── */
  const cell = target.closest<HTMLElement>(`[${LINE_CELL_ATTRIBUTE}]`);
  if (cell && cell.closest(`[${LINE_GRID_ATTRIBUTE}]`)) {
    const grid = cell.closest<HTMLElement>(`[${LINE_GRID_ATTRIBUTE}]`)!;
    const cells = Array.from(grid.querySelectorAll<HTMLElement>(`[${LINE_CELL_ATTRIBUTE}]`)).filter(
      (c) => !c.hasAttribute("disabled") && isVisible(c),
    );
    const isFirstCell = cells[0] === cell;
    const upFromFirstRow =
      event.key === "ArrowUp" &&
      !event.shiftKey &&
      target instanceof HTMLInputElement &&
      isFirstLineRow(cell);
    if ((backEnter && isFirstCell) || upFromFirstRow) {
      if (exitLineGridBackward(cell)) {
        consume(event);
        return true;
      }
    }
    return false;
  }

  /* ── Shift+Enter = السابق، في أي حقل موسوم ───────────────────────────── */
  if (backEnter) {
    const field = target.closest<HTMLElement>("[data-form-nav]");
    if (!field) return false;
    if (isNavigationSkipped(field)) return false;
    if (moveFieldFocus(field, "previous")) {
      consume(event);
      return true;
    }
    // أول حقل: لا رجوع، ولا نترك Shift+Enter يُفعّل الزر أو يتقدم.
    consume(event);
    return true;
  }

  return false;
}

/** يركّب الطبقة على المستند؛ يعيد دالة الإزالة. */
export function installKeyboardBridge(doc: Document = document): () => void {
  const handler = (event: KeyboardEvent) => {
    handleBridgeKey(event);
  };
  doc.addEventListener("keydown", handler, true);
  return () => doc.removeEventListener("keydown", handler, true);
}
