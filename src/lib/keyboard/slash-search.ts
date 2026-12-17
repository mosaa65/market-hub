/**
 * slash-search — قواعد اختصار «/» لحقول البحث داخل الواجهات.
 *
 * «/» يخص بحث الصفحة الحالية فقط، و Ctrl+K يخص البحث الشامل في الهيدر.
 * المشكلة: أكثر من حقل بحث يسجّل مستمعًا على window، فقد يفوز حقل مخفي أو
 * حقل خارج النافذة المفتوحة أو حقل في الهيدر. القواعد هنا موحدة لكل الحقول:
 *   • لا شيء أثناء الكتابة في حقل أو قائمة أو محرر.
 *   • أول حقل يلتقط الضغطة يمنع الباقين (`defaultPrevented`).
 *   • الحقل يجب أن يكون ظاهرًا ومفعّلًا وليس داخل الهيدر.
 *   • إن كانت نافذة منبثقة مفتوحة فالحقل يجب أن يكون داخلها.
 */

export const HEADER_SEARCH_ATTRIBUTE = "data-header-search";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.matches("input, textarea, select, [role='combobox'], [role='textbox']")
  );
}

export function isSlashShortcut(event: KeyboardEvent): boolean {
  return (
    event.key === "/" &&
    !event.defaultPrevented &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.isComposing &&
    !isEditableTarget(event.target) &&
    !isEditableTarget(document.activeElement)
  );
}

/** هل يصلح هذا الحقل لاستقبال «/» الآن؟ */
export function canReceiveSlashFocus(input: HTMLInputElement | null): input is HTMLInputElement {
  if (!input || input.disabled || !input.isConnected) return false;
  if (input.closest(`[${HEADER_SEARCH_ATTRIBUTE}], [inert], [aria-hidden='true']`)) return false;
  const rect = input.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  if (getComputedStyle(input).visibility === "hidden") return false;
  const dialogs = Array.from(
    document.querySelectorAll<HTMLElement>(
      "[role='dialog'][aria-modal='true'], [role='dialog'][data-state='open']",
    ),
  );
  if (dialogs.length > 0 && !dialogs.some((dialog) => dialog.contains(input))) return false;
  return true;
}

/** يركّز الحقل إن كانت الضغطة «/» صالحة؛ يعيد true إن تعامل معها. */
export function handleSlashFocus(event: KeyboardEvent, input: HTMLInputElement | null): boolean {
  if (!isSlashShortcut(event) || !canReceiveSlashFocus(input)) return false;
  event.preventDefault();
  input.focus();
  input.select?.();
  return true;
}
