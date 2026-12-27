/**
 * QuantityInput — حقل الكميات الموحد للنظام كامل.
 *
 * البروتوكول المتفق عليه لحقول الأرقام في Market Hub:
 *
 *  1. **لا عجلة ماوس:** الإدخال `type="text"` مع `inputMode="decimal"`، لذلك
 *     المتصفح لا يطبق سلوك spinner/wheel الأصلي إطلاقًا (لا زيادة ولا نقصان
 *     عند تمرير المؤشر فوق الحقل).
 *  2. **أزرار الزيادة/النقصان تبقى كما هي** في شاشاتها (`QuantityStepper`،
 *     `VortexNumberInput`، أزرار POS...) — هذا المكون للحقل وحده، ويمكن تمرير
 *     `suffix` / `icon` لإبقاء الوحدة أو الرمز بجانب الكتابة.
 *  3. **فاصلة آلاف اختيارية** أثناء الكتابة (`groupThousands`) مع حفظ موضع
 *     المؤشر — مفيدة للكميات الكبيرة (الأكياس، الأكياس × 50).
 *  4. **أرقام عربية:** `١٢٣٤` و `۱۲۳۴` تُطهَّر تلقائيًا عبر `sanitizeNumericString`.
 *  5. **القيمة المخزّنة رقم `number | null`** ولا `NaN` أبدًا؛ التركيز يحدد
 *     النص والحفظ عند الخروج يحسم الكسر والحدود.
 *
 *   <QuantityInput
 *     value={qty}                 // number | null
 *     onValueChange={setQty}
 *     decimals={3}                // 0 = أعداد صحيحة فقط
 *     min={0}
 *     max={stock}
 *     unit="كجم"
 *     groupThousands
 *     liveParseDelay={250}        // live أثناء الكتابة (تحديث الإجماليات)
 *   />
 */
import * as React from "react";
import { cn } from "@/lib/utils";
import { FieldInput, type FieldInputProps } from "./input";
import { parseNumber, sanitizeNumericString } from "@/design/number";
import { moveFieldFocus, isNavigationSkipped } from "@/lib/keyboard/form-navigation";

export interface QuantityInputProps extends Omit<
  FieldInputProps,
  "type" | "value" | "onChange" | "onValueChange" | "inputMode"
> {
  /** القيمة الفعلية المخزنة: رقم أو null للحقل الفارغ. */
  value: number | null;
  /** تُستدعى بالقيمة المطهّرة: أثناء الكتابة (عبر `liveParseDelay`) وعند الخروج. */
  onValueChange: (value: number | null) => void;
  /** عدد خانات الكسر المسموح (الافتراضي 3). 0 = أعداد صحيحة فقط. */
  decimals?: number;
  /** حدود تُطبق عند الكتابة وعند مغادرة الحقل. */
  min?: number;
  max?: number;
  /** فاصلة آلاف أثناء الكتابة (1,234,567). الافتراضي false للحقول الكثيفة. */
  groupThousands?: boolean;
  /** خانات الكسر الظاهرة عند مغادرة الحقل (افتراضي = decimals). */
  displayDecimals?: number;
  /** التعامل مع الحقل الفارغ كصفر بدل null (مفيد في صفوف الفواتير). */
  emptyAsZero?: boolean;
  /** وحدة القياس تُعرض داخل الحقل (كجم، شوال، طن...). */
  unit?: string;
  /** تأخير تحديث القيمة الرقمية أثناء الكتابة بالمللي ثانية (افتراضي 250). */
  liveParseDelay?: number;
}

/** عدد الأرقام الصريحة داخل سلسلة نصية (لحفظ موضع المؤشر). */
function countDigits(s: string): number {
  let n = 0;
  for (const ch of s) if (ch >= "0" && ch <= "9") n += 1;
  return n;
}

/** تجميع آلاف مع الحفاظ على الكسر كما يكتبه المستخدم (بحد `decimals`). */
function groupTyped(raw: string, decimals: number): string {
  const cleaned = sanitizeNumericString(raw);
  if (!cleaned || cleaned === "-" || cleaned === ".") return cleaned;
  const negative = cleaned.startsWith("-");
  const body = negative ? cleaned.slice(1) : cleaned;
  const dot = body.indexOf(".");
  const intPart = dot === -1 ? body : body.slice(0, dot);
  const fracPart = dot === -1 ? "" : body.slice(dot + 1);
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  let frac = "";
  if (decimals > 0 && fracPart !== "") frac = "." + fracPart.slice(0, decimals);
  else if (decimals > 0 && dot !== -1 && fracPart === "") frac = ".";
  return (negative ? "-" : "") + grouped + frac;
}

/** إعادة ضبط المؤشر بعد التجميع بحيث يبقى بعد نفس الرقم الذي كان بعده. */
function restoreCaret(el: HTMLInputElement, digitsBefore: number) {
  const text = el.value;
  let seen = 0;
  let target = text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch >= "0" && ch <= "9") {
      seen += 1;
      if (seen > digitsBefore) {
        target = i;
        break;
      }
    }
  }
  try {
    el.setSelectionRange(target, target);
  } catch {
    /* بعض المتصفحات لا تسمح بالتحديد أثناء التحويل — تجاهل */
  }
}

/** تقريب القيمة إلى عدد محدد من الخانات العشرية دون أخطاء الفاصلة العائمة. */
function roundTo(n: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

export const QuantityInput = React.forwardRef<HTMLInputElement, QuantityInputProps>(
  (
    {
      value,
      onValueChange,
      decimals = 3,
      min,
      max,
      groupThousands = false,
      displayDecimals,
      emptyAsZero = false,
      unit,
      liveParseDelay = 250,
      containerClassName,
      className,
      suffix,
      onBlur,
      onFocus,
      ...props
    },
    ref,
  ) => {
    const shownDecimals = displayDecimals ?? decimals;

    const formatStored = React.useCallback(
      (n: number | null): string => {
        if (n == null) return "";
        const fixed = roundTo(n, shownDecimals);
        return groupThousands
          ? new Intl.NumberFormat("en-US", {
              maximumFractionDigits: shownDecimals,
              useGrouping: true,
            }).format(fixed)
          : String(fixed);
      },
      [shownDecimals, groupThousands],
    );

    const clamp = React.useCallback(
      (n: number | null): number | null => {
        if (n == null) return emptyAsZero ? 0 : null;
        let out = n;
        if (min != null && out < min) out = min;
        if (max != null && out > max) out = max;
        return roundTo(out, decimals);
      },
      [min, max, decimals, emptyAsZero],
    );

    const [text, setText] = React.useState(() => formatStored(value));
    /**
     * `editing` = «كتب المستخدم في الحقل منذ التركيز»، لا مجرد التركيز (نفس AmountInput).
     * كان التركيز وحده يجمّد المزامنة: كتابة الأكياس ثم Enter ينقل التركيز إلى حقل الوزن
     * قبل وصول الوزن المحسوب، فيبقى الوزن القديم ظاهراً ثم يُعاد إرساله عند المغادرة
     * ويمسح الوزن الصحيح — فتُحتسب الأجور والديزل والمخزون على وزن خاطئ.
     */
    const editing = React.useRef(false);
    const valueRef = React.useRef(value);
    valueRef.current = value;
    const inputRef = React.useRef<HTMLInputElement | null>(null);
    const pendingCaret = React.useRef<number | null>(null);
    const lastEmitted = React.useRef<number | null>(value);
    const parseTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

    // مزامنة من الخارج — لا نقاتل المستخدم أثناء الكتابة.
    React.useEffect(() => {
      if (editing.current) return;
      if (value === lastEmitted.current) return;
      lastEmitted.current = value;
      setText(formatStored(value));
      const el = inputRef.current;
      if (el && typeof document !== "undefined" && document.activeElement === el) {
        requestAnimationFrame(() => {
          if (document.activeElement === el && !editing.current) {
            try {
              el.select();
            } catch {
              /* ignore */
            }
          }
        });
      }
    }, [value, formatStored]);

    // استعادة موضع المؤشر بعد إعادة الرسم بالنص المجمع.
    React.useLayoutEffect(() => {
      if (pendingCaret.current == null) return;
      const el = inputRef.current;
      if (el) restoreCaret(el, pendingCaret.current);
      pendingCaret.current = null;
    }, [text]);

    React.useEffect(
      () => () => {
        if (parseTimer.current) clearTimeout(parseTimer.current);
      },
      [],
    );

    const emit = (n: number | null) => {
      lastEmitted.current = n;
      onValueChange(n);
    };

    const commitValue = (raw: string) => {
      if (parseTimer.current) {
        clearTimeout(parseTimer.current);
        parseTimer.current = null;
      }
      const committed = clamp(parseNumber(raw));
      emit(committed);
      setText(formatStored(committed));
    };

    return (
      <FieldInput
        data-form-nav=""
        {...props}
        ref={(el) => {
          inputRef.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref && typeof ref === "object")
            (ref as React.RefObject<HTMLInputElement>).current = el as HTMLInputElement;
        }}
        // لا spinner ولا استجابة لعجلة الماوس: DOM نصي + لوحة أرقام عشرية.
        type="decimal"
        dir="ltr"
        value={text}
        suffix={suffix}
        // الرقم بخط مالي واضح ومتمركز في المنتصف مع حشو أفقي متوازن
        className={cn(
          !suffix && !props.prefixText && !props.icon && "px-2",
          "text-center [text-align:center] [direction:ltr] font-semibold tabular-nums tracking-tight transition-all duration-150",
          className,
        )}
        containerClassName={containerClassName}
        onFocus={(e) => {
          editing.current = false;
          try {
            e.currentTarget.select();
          } catch {
            /* ignore */
          }
          onFocus?.(e);
        }}
        onBlur={(e) => {
          const typed = editing.current;
          editing.current = false;
          if (!typed && !parseTimer.current && !(emptyAsZero && valueRef.current == null)) {
            // لم يُكتب شيء منذ التركيز: نعرض القيمة الخارجية الحالية ولا نُعيد إرسال نص قديم.
            lastEmitted.current = valueRef.current;
            setText(formatStored(valueRef.current));
            onBlur?.(e);
            return;
          }
          commitValue(text);
          onBlur?.(e);
        }}
        onChange={(e) => {
          // التقاط موضع المؤشر قبل التنقية/التجميع.
          const caret = e.target.selectionStart ?? undefined;
          if (caret != null) {
            pendingCaret.current = countDigits(e.target.value.slice(0, caret));
          }
        }}
        onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
          if (e.key === "Enter" && (editing.current || parseTimer.current)) {
            commitValue((e.target as HTMLInputElement).value);
            editing.current = false;
          }
          props.onKeyDown?.(e);
          if (e.key === "Enter" && !e.defaultPrevented) {
            const input = e.target as HTMLInputElement;
            if (isNavigationSkipped(input)) {
              return;
            }
            if (!input.hasAttribute("data-form-nav")) {
              input.blur();
            } else {
              const moved = moveFieldFocus(input, e.shiftKey ? "previous" : "next");
              if (moved) {
                e.preventDefault();
                e.stopPropagation();
              }
            }
          }
        }}
        onValueChange={(next) => {
          editing.current = true;
          const shown = groupThousands ? groupTyped(next, decimals) : sanitizeNumericString(next);
          setText(shown);

          // تحديث مؤجل للقيمة الرقمية: المستخدم يكتب "5." ولا نريد قفزًا في المؤشر.
          if (parseTimer.current) clearTimeout(parseTimer.current);
          const parsed = parseNumber(shown);
          parseTimer.current = setTimeout(() => {
            parseTimer.current = null;
            emit(clamp(parsed));
          }, liveParseDelay);
        }}
      />
    );
  },
);
QuantityInput.displayName = "QuantityInput";
