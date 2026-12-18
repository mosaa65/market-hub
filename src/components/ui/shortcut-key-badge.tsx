import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * ShortcutKeyBadge — مفتاح صغير يجلس على حدّ الحقل في الزاوية العليا اليسرى
 * (مثل عنوان الـ fieldset)، ليعرف المستخدم اختصار فتح القائمة دون أن يأخذ أي
 * مساحة من الحقل نفسه.
 *
 * يوضع داخل عنصر `relative` (زر القائمة). لا يستقبل نقرات، ويختفي على الجوال
 * حيث لا توجد لوحة مفاتيح فعلية.
 */
const TONES = {
  primary:
    "border-primary/35 text-primary shadow-[0_1px_0_0_color-mix(in_oklab,var(--color-primary)_30%,transparent)]",
  emerald:
    "border-emerald-500/40 text-emerald-600 dark:text-emerald-300 shadow-[0_1px_0_0_rgb(16_185_129/0.3)]",
  amber:
    "border-amber-500/40 text-amber-600 dark:text-amber-300 shadow-[0_1px_0_0_rgb(245_158_11/0.3)]",
} as const;

export function ShortcutKeyBadge({
  keyLabel,
  tone = "primary",
  className,
}: {
  keyLabel: string;
  tone?: keyof typeof TONES;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute -top-[7px] left-3 z-10 hidden h-3.5 min-w-3.5 select-none items-center justify-center rounded-[4px] border bg-background px-[3px] font-mono text-[10px] font-bold leading-none md:inline-flex",
        "opacity-80 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100",
        TONES[tone],
        className,
      )}
    >
      <span className={cn(keyLabel === "*" && "translate-y-[2px] text-[12px]")}>{keyLabel}</span>
    </span>
  );
}

/**
 * هل هذا الزر هو الذي سيستجيب للاختصار الآن؟ (أول زر ظاهر من نوعه)
 * حتى لا تظهر الشارة على زرّين بينما الاختصار يفتح واحدًا فقط.
 */
export function usePrimaryShortcutTarget(
  ref: React.RefObject<HTMLElement | null>,
  pickPrimary: () => HTMLElement | undefined,
): boolean {
  const [isPrimary, setIsPrimary] = React.useState(false);
  const pickRef = React.useRef(pickPrimary);
  pickRef.current = pickPrimary;

  React.useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = ref.current;
        setIsPrimary(Boolean(el && pickRef.current() === el));
      });
    };
    update();
    window.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
    };
  }, [ref]);

  return isPrimary;
}
