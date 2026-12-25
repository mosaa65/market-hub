/**
 * line-grid-navigation — التنقل بلوحة المفاتيح داخل جداول بنود المستندات.
 *
 * يُستخدم في كل جدول بنود (فاتورة البيع، فاتورة الشراء، المرتجعات، الأرصدة
 * الافتتاحية...) حتى يكون السلوك واحدًا في النظام كله:
 *
 *   ترتيب الخلايا في السطر:  الوحدة (إن كان للصنف أكثر من وحدة) ← الكمية ← السعر
 *   Enter              الخلية التالية، وبعد آخر خلية في السطر أول خلية في السطر التالي
 *   Shift+Enter        الخلية السابقة (والرجوع إلى السطر السابق)
 *   ← / →              الخلية المجاورة عندما يكون المؤشر على طرف القيمة أو القيمة كلها محددة
 *                      (اتجاه الصفحة محترم: في العربية ← تعني التالي)
 *   ↑ / ↓ على الوحدة   تغيير الوحدة كالمعتاد (لا نسرقها)
 *
 * طريقة الاستخدام: كل خلية تحمل `data-line-cell="unit|qty|price|amount"`
 * ورقم السطر `data-line-row`، والجدول يحمل `data-line-grid`. الترتيب يُقرأ من
 * الـ DOM، فعمود يُضاف لاحقًا يدخل التسلسل تلقائيًا بلا كود إضافي.
 */

import { arrowMovesTowardEnd, caretAtEdge } from "./caret";
import { formFields, navigationScope } from "./form-navigation";

export const LINE_GRID_ATTRIBUTE = "data-line-grid";
export const LINE_CELL_ATTRIBUTE = "data-line-cell";
export const LINE_ROW_ATTRIBUTE = "data-line-row";

export type LineCellKind = "unit" | "qty" | "price" | "amount";

/** خصائص تُفرد على عنصر الخلية. */
export function lineCellProps(row: number, cell: LineCellKind) {
  return { [LINE_CELL_ATTRIBUTE]: cell, [LINE_ROW_ATTRIBUTE]: row } as Record<
    string,
    string | number
  >;
}

function isUsable(el: HTMLElement): boolean {
  if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") return false;
  if (el instanceof HTMLInputElement && el.readOnly) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function gridOf(from: HTMLElement): HTMLElement | null {
  return from.closest<HTMLElement>(`[${LINE_GRID_ATTRIBUTE}]`);
}

export function lineCells(grid: HTMLElement): HTMLElement[] {
  return Array.from(grid.querySelectorAll<HTMLElement>(`[${LINE_CELL_ATTRIBUTE}]`)).filter(
    isUsable,
  );
}

function focusCellElement(el: HTMLElement) {
  el.focus();
  if (el instanceof HTMLInputElement) {
    try {
      el.select();
    } catch {
      /* بعض الحقول لا تدعم التحديد */
    }
  }
}

/** ينقل التركيز إلى الخلية المجاورة؛ يعيد false عند طرف الجدول. */
export function moveLineCell(from: HTMLElement, direction: 1 | -1): boolean {
  const grid = gridOf(from);
  if (!grid) return false;
  const cells = lineCells(grid);
  const index = cells.findIndex((c) => c === from || c.contains(from));
  if (index < 0) return false;
  const target = cells[index + direction];
  if (!target) return false;
  focusCellElement(target);
  return true;
}

/**
 * يركّز بداية السطر: الوحدة إن وُجد اختيار وحدات، وإلا الكمية، وإلا أول خلية.
 * يعيد false إن لم يجد السطر (فتستعمل الشاشة طريقتها القديمة).
 */
export function focusLineRowStart(grid: HTMLElement | null, row: number): boolean {
  if (!grid) return false;
  const rowCells = lineCells(grid).filter(
    (c) => c.getAttribute(LINE_ROW_ATTRIBUTE) === String(row),
  );
  if (rowCells.length === 0) return false;
  const start =
    rowCells.find((c) => c.getAttribute(LINE_CELL_ATTRIBUTE) === "unit") ??
    rowCells.find((c) => c.getAttribute(LINE_CELL_ATTRIBUTE) === "qty") ??
    rowCells[0];
  focusCellElement(start);
  return true;
}

/**
 * الخروج من الجدول رجوعًا: من أول خلية إلى آخر حقل قبل الجدول في نفس النطاق
 * (عادةً حقل البحث عن الأصناف، أو المستودع/الجهة إن كانت فوق الجدول).
 *
 * يُقرأ الترتيب من الـ DOM مثل بقية التنقل، فلا تحتاج الشاشة كودًا خاصًا.
 */
export function exitLineGridBackward(from: HTMLElement): boolean {
  const grid = gridOf(from);
  if (!grid) return false;
  const scope = navigationScope(grid);
  if (!scope) return false;
  const before = formFields(scope).filter(
    (field) =>
      !grid.contains(field) &&
      Boolean(grid.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_PRECEDING),
  );
  const target = before[before.length - 1];
  if (!target) return false;
  target.focus();
  if (target instanceof HTMLInputElement && target.type !== "number") {
    try {
      target.select();
    } catch {
      /* ignore */
    }
  }
  return true;
}

/** هل الخلية في أول سطر من الجدول (لـ ↑ من السطر الأول)؟ */
export function isFirstLineRow(cell: HTMLElement): boolean {
  const grid = gridOf(cell);
  if (!grid) return false;
  const own = cell.closest<HTMLElement>(`[${LINE_ROW_ATTRIBUTE}]`) ?? cell;
  const row = Number(own.getAttribute(LINE_ROW_ATTRIBUTE));
  if (!Number.isFinite(row)) return false;
  const rows = lineCells(grid)
    .map((c) => Number(c.getAttribute(LINE_ROW_ATTRIBUTE)))
    .filter((r) => Number.isFinite(r));
  return rows.length > 0 && row <= Math.min(...rows);
}

/**
 * يعالج مفاتيح التنقل لخلية بند. يعيد true إن تعامل مع الضغطة (ونقل التركيز)،
 * وإلا يترك الشاشة تكمل منطقها الخاص (الخروج للعميل، إضافة بند...).
 */
export function handleLineCellNavigation(event: {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  nativeEvent?: KeyboardEvent;
  preventDefault(): void;
  stopPropagation(): void;
  currentTarget: EventTarget;
}): boolean {
  const el = event.currentTarget as HTMLElement;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.nativeEvent?.isComposing) return false;

  if (event.key === "Enter") {
    const direction = event.shiftKey ? -1 : 1;
    const grid = gridOf(el);
    if (!grid) return false;
    const cells = lineCells(grid);
    const index = cells.findIndex((c) => c === el || c.contains(el));
    const target = cells[index + direction];
    // بعد آخر خلية في الجدول: نترك الشاشة تقرر (الانتقال للعميل مثلًا).
    if (!target) {
      if (direction === -1) {
        event.preventDefault();
        event.stopPropagation();
        // أول خلية: رجوعًا إلى ما قبل الجدول (حقل البحث عادةً).
        exitLineGridBackward(el);
        return true;
      }
      return false; // آخر خلية: الشاشة تكمل (الانتقال إلى العميل أو إضافة بند)
    }
    event.preventDefault();
    event.stopPropagation();
    focusCellElement(target);
    return true;
  }

  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    const grid = gridOf(el);
    if (!grid) return false;
    const rtl = getComputedStyle(grid).direction === "rtl";
    const forward = rtl ? event.key === "ArrowLeft" : event.key === "ArrowRight";
    // الأرقام تُعرض LTR داخل الحقل حتى في صفحة عربية، فطرف المؤشر يُحسب من القيمة.
    const towardEnd =
      el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? arrowMovesTowardEnd(el, event.key)
        : event.key === "ArrowRight";
    if (!caretAtEdge(el, towardEnd)) return false;
    if (!moveLineCell(el, forward ? 1 : -1)) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  return false;
}

/**
 * ↑ / ↓ داخل حقول الإدخال (الكمية، السعر، المبلغ…): ينتقل إلى الخلية نفسها في
 * السطر السابق/التالي كما في جدول فاتورة المبيعات. القوائم المنسدلة (الوحدة)
 * لا تُسرق أسهمها. ↑ من السطر الأول يعود إلى ما قبل الجدول (حقل البحث عادةً).
 * يعيد true إن تعامل مع الضغطة.
 */
export function handleLineVerticalNavigation(event: {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  nativeEvent?: KeyboardEvent;
  preventDefault(): void;
  stopPropagation(): void;
  currentTarget: EventTarget;
}): boolean {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  if (event.nativeEvent?.isComposing) return false;
  const el = event.currentTarget as HTMLElement;
  if (el instanceof HTMLSelectElement) return false;
  if (el instanceof HTMLInputElement && el.type === "date") return false;
  const grid = gridOf(el);
  if (!grid) return false;
  const own = el.closest<HTMLElement>(`[${LINE_CELL_ATTRIBUTE}]`) ?? el;
  const kind = own.getAttribute(LINE_CELL_ATTRIBUTE);
  const row = Number(own.getAttribute(LINE_ROW_ATTRIBUTE));
  if (!kind || !Number.isFinite(row)) return false;
  const direction = event.key === "ArrowDown" ? 1 : -1;
  const cells = lineCells(grid);
  const rows = Array.from(
    new Set(
      cells
        .map((c) => Number(c.getAttribute(LINE_ROW_ATTRIBUTE)))
        .filter((r) => Number.isFinite(r)),
    ),
  ).sort((a, b) => a - b);
  const pos = rows.indexOf(row);
  const nextRow = rows[pos + direction];
  if (nextRow === undefined) {
    if (direction === -1) {
      event.preventDefault();
      event.stopPropagation();
      exitLineGridBackward(el);
      return true;
    }
    return false;
  }
  const inRow = cells.filter((c) => Number(c.getAttribute(LINE_ROW_ATTRIBUTE)) === nextRow);
  // نفس العمود؛ وإن كان للسطر الآخر عدد خلايا مختلف من النوع نفسه نختار الموضع نفسه.
  const sameKindHere = cells.filter(
    (c) =>
      Number(c.getAttribute(LINE_ROW_ATTRIBUTE)) === row &&
      c.getAttribute(LINE_CELL_ATTRIBUTE) === kind,
  );
  const ordinal = Math.max(
    0,
    sameKindHere.findIndex((c) => c === own || c.contains(el)),
  );
  const sameKind = inRow.filter((c) => c.getAttribute(LINE_CELL_ATTRIBUTE) === kind);
  const target =
    sameKind[Math.min(ordinal, sameKind.length - 1)] ??
    inRow.find((c) => c.getAttribute(LINE_CELL_ATTRIBUTE) === "qty") ??
    inRow[0];
  if (!target) return false;
  event.preventDefault();
  event.stopPropagation();
  focusCellElement(target);
  return true;
}
