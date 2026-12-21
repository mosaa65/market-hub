"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * AutoFitText — يعرض المبلغ كاملًا داخل مساحته دون قصّ ودون تغيير حجم البطاقة.
 *
 * المبالغ المالية قد تحمل حتى 9 منازل عشرية (دقة التخزين)، وكلها مهمة؛ لذلك
 * لا نستخدم `truncate` على الأرقام. بدلًا من ذلك يقيس المكوّن العرض الطبيعي
 * للنص ويصغّر حجم الخط تدريجيًا حتى يتسع في السطر الواحد:
 *
 * - الارتفاع ثابت (`1.25em` من حجم الخط الأساسي) فلا يتغير طول البطاقة.
 * - التصغير نسبي (em) فيحترم أحجام الشاشات المختلفة (text-base / sm:text-2xl...).
 * - يُعاد القياس عند تغيّر عرض الحاوية (ResizeObserver) أو تغيّر القيمة أو تحميل الخطوط.
 * - عند التصغير يظهر المبلغ الكامل أيضًا في تلميح `title`.
 *
 * الاستخدام: ضع أحجام الخط الأساسية على `className` كما لو كان نصًا عاديًا.
 *   <AutoFitText className="text-2xl font-black font-mono">{amount}</AutoFitText>
 */
export interface AutoFitTextProps extends Omit<React.HTMLAttributes<HTMLSpanElement>, "children"> {
  children: React.ReactNode;
  /** أصغر نسبة تصغير مسموحة قبل السماح بالالتفاف لسطر ثانٍ (افتراضي 0.4). */
  minScale?: number;
  /** نص التلميح عند التصغير؛ افتراضيًا نص المحتوى نفسه. */
  fullText?: string;
  /** صنف إضافي للنص الداخلي. */
  innerClassName?: string;
}

const useIsoLayoutEffect = typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

function textOf(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (React.isValidElement(node)) {
    return textOf((node.props as { children?: React.ReactNode }).children);
  }
  return "";
}

/**
 * المساحة المتاحة فعلًا = عرض محتوى الأب ناقص الإخوة (مثل رمز العملة) والفواصل.
 * نقيس من الأب لا من العنصر نفسه حتى يبقى العنصر بعرض محتواه (فيلاصقه رمز
 * العملة) ومع ذلك يكبر الخط من جديد عندما تتسع البطاقة.
 */
function availableWidth(el: HTMLElement): number {
  const parent = el.parentElement;
  if (!parent) return el.clientWidth;
  const cs = getComputedStyle(parent);
  let width =
    parent.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
  const isRowFlex =
    (cs.display === "flex" || cs.display === "inline-flex") &&
    !cs.flexDirection.startsWith("column");
  if (isRowFlex) {
    const gap = parseFloat(cs.columnGap) || 0;
    let siblings = 0;
    for (const child of Array.from(parent.children)) {
      if (child === el) continue;
      const pos = getComputedStyle(child).position;
      if (pos === "absolute" || pos === "fixed") continue;
      siblings += (child as HTMLElement).getBoundingClientRect().width + gap;
    }
    width -= siblings;
  }
  return Math.max(0, Math.floor(width));
}

export function AutoFitText({
  children,
  className,
  innerClassName,
  minScale = 0.4,
  fullText,
  style,
  ...rest
}: AutoFitTextProps) {
  const outerRef = React.useRef<HTMLSpanElement>(null);
  const measureRef = React.useRef<HTMLSpanElement>(null);
  const [scale, setScale] = React.useState(1);
  const [overflowing, setOverflowing] = React.useState(false);
  const scaleRef = React.useRef(1);
  const text = fullText ?? textOf(children);

  const measure = React.useCallback(() => {
    const outer = outerRef.current;
    const probe = measureRef.current;
    if (!outer || !probe) return;
    const available = availableWidth(outer);
    if (available <= 0) return;
    // نسخة مخفية بالحجم الأساسي وبلا التفاف تعطي العرض الطبيعي دائمًا،
    // فلا تتأثر بالتصغير أو الالتفاف الحالي (لا حلقات قياس).
    const natural = probe.getBoundingClientRect().width;
    if (natural <= 0) return;
    // هامش أمان بسيط لتفادي قصّ آخر بكسل بسبب التقريب.
    const fit = Math.min(1, (available - 1) / natural);
    const next = Math.max(minScale, Math.floor(fit * 1000) / 1000);
    const stillOverflowing = fit < minScale;
    if (Math.abs(next - scaleRef.current) > 0.004) {
      scaleRef.current = next;
      setScale(next);
    }
    setOverflowing(stillOverflowing);
  }, [minScale]);

  useIsoLayoutEffect(() => {
    measure();
  }, [measure, text]);

  React.useEffect(() => {
    const outer = outerRef.current;
    if (!outer) return;
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    ro?.observe(outer);
    if (outer.parentElement) ro?.observe(outer.parentElement);
    // الخطوط المخصصة (font-mono) قد تُحمّل بعد الرسم الأول فتغيّر العرض.
    if (typeof document !== "undefined" && document.fonts?.ready) {
      document.fonts.ready.then(schedule).catch(() => undefined);
    }
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      ro?.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [measure]);

  const shrunk = scale < 0.999;

  return (
    <span
      ref={outerRef}
      {...rest}
      title={shrunk || overflowing ? text : rest.title}
      className={cn(
        "relative flex min-w-0 max-w-full shrink items-center overflow-hidden",
        overflowing ? "h-auto" : "h-[1.25em]",
        className,
      )}
      style={style}
    >
      <span
        ref={measureRef}
        aria-hidden
        dir="ltr"
        className={cn(
          "pointer-events-none invisible absolute start-0 top-0 inline-block whitespace-nowrap leading-[1.15] tabular-nums",
          innerClassName,
        )}
      >
        {children}
      </span>
      <span
        dir="ltr"
        className={cn(
          "inline-block leading-[1.15] [unicode-bidi:isolate] tabular-nums",
          overflowing ? "whitespace-normal break-all" : "whitespace-nowrap",
          innerClassName,
        )}
        style={{ fontSize: shrunk ? `${scale}em` : undefined }}
      >
        {children}
      </span>
    </span>
  );
}
