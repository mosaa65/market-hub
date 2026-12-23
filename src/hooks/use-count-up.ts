import { useEffect, useMemo, useRef, useState } from "react";
import { formatNumericParts, parseNumericText, type NumericTextParts } from "@/lib/animated-number";
import { toSystemDigits } from "@/lib/format-preferences";

/**
 * useCountUp — يحرّك رقمًا من قيمته السابقة إلى القيمة الجديدة بمنحنى تباطؤ
 * ناعم (ease-out). أول ظهور يبدأ من الصفر، وكل تحديث لاحق ينطلق من الرقم
 * المعروض حاليًا فلا "يقفز" الرقم عند إعادة التحميل.
 *
 *  • يحترم `prefers-reduced-motion`: يعرض القيمة النهائية فورًا.
 *  • أثناء `paused` (التحميل) يبقى الرقم المعروض كما هو بلا وميض.
 *  • القيمة النهائية تُعاد كما هي تمامًا (بلا تقريب) عند انتهاء الحركة.
 */
export function useCountUp(target: number, { duration = 900, paused = false } = {}) {
  const safeTarget = Number.isFinite(target) ? target : 0;
  const [display, setDisplay] = useState(0);
  const displayRef = useRef(0);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    if (paused) return;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const from = displayRef.current;
    if (reduced || from === safeTarget || typeof requestAnimationFrame === "undefined") {
      displayRef.current = safeTarget;
      setDisplay(safeTarget);
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      // easeOutExpo: انطلاقة سريعة ثم استقرار هادئ على القيمة.
      const eased = progress >= 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      const next = progress >= 1 ? safeTarget : from + (safeTarget - from) * eased;
      displayRef.current = next;
      setDisplay(next);
      if (progress < 1) frameRef.current = requestAnimationFrame(step);
    };
    frameRef.current = requestAnimationFrame(step);
    return () => {
      if (frameRef.current != null) cancelAnimationFrame(frameRef.current);
    };
  }, [safeTarget, duration, paused]);

  return { value: display, settled: !paused && display === safeTarget };
}

/** عدد المنازل العشرية الحقيقية في الرقم (بحد أقصى 4) لعرض متسق أثناء الحركة. */
export function fractionDigitsOf(value: number, max = 4): number {
  if (!Number.isFinite(value) || Number.isInteger(value)) return 0;
  const text = Math.abs(value).toFixed(max).replace(/0+$/, "");
  const dot = text.indexOf(".");
  if (dot < 0) return 0;
  // الأرقام الكسرية تُعرض بمنزلتين على الأقل كما يعرضها منسّق النظام النهائي.
  return Math.max(2, Math.min(max, text.length - dot - 1));
}

/**
 * useAnimatedNumericText — نفس حركة العدّاد لكن لنص منسّق جاهز
 * («12,500.50 ر.ي»، «٣٤ فاتورة»، «75%»). يحفظ البادئة واللاحقة ونمط الأرقام
 * وعدد المنازل، وعند الاستقرار يعيد النص الأصلي حرفيًا.
 *
 *  • `active` = هل النص يُدار بالحركة (رقم واحد واضح، أو جارٍ التحميل بعد رقم سابق).
 *  • أثناء `paused` (التحميل) يبقى آخر رقم معروض ثابتًا بلا شريط تحميل.
 *  • النصوص غير الرقمية تُعرض كما هي و`active=false`.
 */
export function useAnimatedNumericText(
  text: string,
  { enabled = true, paused = false, duration = 900 } = {},
): { text: string; active: boolean } {
  const parts = useMemo(() => (enabled ? parseNumericText(text) : null), [enabled, text]);
  const lastPartsRef = useRef<NumericTextParts | null>(null);
  if (parts) lastPartsRef.current = parts;
  const shape = parts ?? lastPartsRef.current;
  const hold = paused || !parts;
  const { value, settled } = useCountUp(parts?.value ?? 0, { duration, paused: hold });

  if (!enabled) return { text, active: false };
  if (parts && settled) return { text, active: true };
  if (parts) return { text: formatNumericParts(parts, value), active: true };
  // لا رقم في النص: أثناء التحميل نبقي آخر رقم ظاهرًا، وإلا نعرض النص كما هو.
  if (paused) {
    return {
      text: shape ? formatNumericParts(shape, value) : toSystemDigits(String(Math.round(value))),
      active: true,
    };
  }
  return { text, active: false };
}
