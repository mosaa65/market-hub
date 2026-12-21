"use client";

/**
 * رقم يتكيّف مع عرض مكانه.
 *
 * يعرض القيمة كاملة ما دامت تتسع في المساحة المتاحة. إذا تجاوزت العرض (مثل متوسط
 * فاتورة بكسر طويل 12,345.678912) يُختصر الكسر تلقائيًا إلى منزلة عشرية واحدة
 * (12,345.7) بدل أن يُقص الرقم بنقاط ويختفي أصله. القيمة الكاملة تبقى في التلميح.
 *
 * هذا هو المكوّن الموحد لأرقام بطاقات الملخصات: `VortexMetricCard` وبطاقات
 * الملفات الشخصية وغيرها تمر من هنا، فأي تعديل عليه ينعكس على النظام كله.
 */
import * as React from "react";
import { cn } from "@/lib/utils";
import { compactAmountText } from "@/lib/format-preferences";

export interface FitNumberProps {
  /** النص الرقمي المنسّق (بدون رمز العملة يفضَّل؛ يمرر الرمز عبر `suffix`). */
  value: string;
  /** لاحقة ثابتة بجانب الرقم مثل رمز العملة أو الوحدة — لا تُختصر ولا تُقص. */
  suffix?: React.ReactNode;
  /** عدد المنازل عند الاختصار. الافتراضي منزلة واحدة. */
  compactDecimals?: number;
  className?: string;
  valueClassName?: string;
  suffixClassName?: string;
}

export function FitNumber({
  value,
  suffix,
  compactDecimals = 1,
  className,
  valueClassName,
  suffixClassName,
}: FitNumberProps) {
  const outerRef = React.useRef<HTMLSpanElement>(null);
  const measureRef = React.useRef<HTMLSpanElement>(null);
  const suffixRef = React.useRef<HTMLSpanElement>(null);
  const compactValue = React.useMemo(
    () => compactAmountText(value, compactDecimals),
    [value, compactDecimals],
  );
  const canCompact = compactValue !== value;
  const [compact, setCompact] = React.useState(false);

  React.useLayoutEffect(() => {
    if (!canCompact) {
      setCompact(false);
      return;
    }
    const outer = outerRef.current;
    const measure = measureRef.current;
    if (!outer || !measure) return;

    const check = () => {
      const styles = window.getComputedStyle(outer);
      const gap = Number.parseFloat(styles.columnGap || "0") || 0;
      const suffixWidth = suffixRef.current ? suffixRef.current.offsetWidth + gap : 0;
      const available = outer.clientWidth - suffixWidth;
      const needed = measure.offsetWidth;
      setCompact(needed > available + 0.5);
    };

    check();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(check);
    observer.observe(outer);
    return () => observer.disconnect();
  }, [value, canCompact, suffix]);

  const shown = compact ? compactValue : value;

  return (
    <span
      ref={outerRef}
      className={cn("relative flex min-w-0 max-w-full items-baseline gap-1", className)}
      title={canCompact ? value : undefined}
    >
      <span dir="ltr" className={cn("min-w-0 truncate [unicode-bidi:isolate]", valueClassName)}>
        {shown}
      </span>
      {canCompact && (
        <span
          ref={measureRef}
          aria-hidden
          className={cn(
            "pointer-events-none invisible absolute start-0 top-0 whitespace-nowrap",
            valueClassName,
          )}
        >
          {value}
        </span>
      )}
      {suffix != null && suffix !== false && suffix !== "" && (
        <span ref={suffixRef} className={cn("shrink-0", suffixClassName)}>
          {suffix}
        </span>
      )}
    </span>
  );
}
