import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Boxes, Check, ChevronDown } from "lucide-react";
import { unitIcon } from "@/components/units/unit-icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { PickerHeader, PickerSurface, useIsCompactViewport } from "@/components/ui/picker-kit";
import { formatQuantity, money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";

export interface LineUnitOption {
  id: string | null;
  label: string;
  /** كم وحدة أساسية تساوي هذه الوحدة. */
  factor: number;
  /** سعر الوحدة المقترح (شراء أو بيع حسب الشاشة). */
  price: number;
  /** نص بديل لسطر المعامل (مثلاً أساس احتساب خدمة). */
  hint?: string;
}

const AVATARS = [
  "from-sky-500/90 to-sky-700/90",
  "from-violet-500/90 to-violet-700/90",
  "from-amber-500/90 to-amber-700/90",
  "from-emerald-500/90 to-emerald-700/90",
  "from-rose-500/90 to-rose-700/90",
];

/**
 * قائمة اختيار وحدة البند — بنفس تجربة قائمة «احتساب مادة التعبئة» في
 * المطحنة: زر مضغوط يفتح منبثقة على سطح المكتب ولوحة ثابتة على الجوال،
 * لكل وحدة أفاتار دائري ومعامل تحويلها وسعرها وعلامة ✓.
 *
 * تُفتح بالنقر أو المسافة أو Alt+↓، وتُختار الوحدة بالأسهم ثم Enter.
 */
export function LineUnitPicker({
  options,
  value,
  onChange,
  baseLabel,
  isRtl,
  title,
  ariaLabel,
  priceLabel,
  currency,
  onTriggerKeyDown,
  triggerProps,
  subtitle,
  triggerClassName,
  disabled,
}: {
  options: LineUnitOption[];
  value: string | null;
  onChange: (id: string | null) => void;
  baseLabel: string;
  isRtl: boolean;
  title: string;
  ariaLabel: string;
  priceLabel: string;
  /** عملة سعر الوحدة المعروض داخل القائمة. */
  currency?: string;
  onTriggerKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  triggerProps?: Record<string, string | number | boolean | undefined>;
  /** يستبدل سطر «الوحدة الأساسية» في رأس القائمة. */
  subtitle?: string;
  triggerClassName?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const compact = useIsCompactViewport();
  const currentIndex = Math.max(
    0,
    options.findIndex((o) => (o.id ?? "") === (value ?? "")),
  );
  const current = options[currentIndex];
  const CurrentIcon = unitIcon(current?.label ?? "");

  useEffect(() => {
    if (!open) {
      setActiveIndex(currentIndex);
      return;
    }
    const frame = requestAnimationFrame(() => optionRefs.current[activeIndex]?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, activeIndex, currentIndex]);

  function moveActiveOption(index: number) {
    if (options.length === 0) return;
    setActiveIndex(Math.max(0, Math.min(options.length - 1, index)));
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          disabled={disabled}
          {...triggerProps}
          onKeyDown={(event) => {
            if (event.altKey && event.key === "ArrowDown") {
              event.preventDefault();
              event.stopPropagation();
              setActiveIndex(currentIndex);
              setOpen(true);
              return;
            }
            if (
              (event.key === "ArrowDown" || event.key === "ArrowUp") &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.shiftKey
            ) {
              event.preventDefault();
              event.stopPropagation();
              const direction = event.key === "ArrowDown" ? 1 : -1;
              if (!open) {
                setActiveIndex(Math.max(0, Math.min(options.length - 1, currentIndex + direction)));
                setOpen(true);
              } else {
                moveActiveOption(activeIndex + direction);
              }
              return;
            }
            onTriggerKeyDown?.(event);
          }}
          className={cn(
            "inline-flex h-8 w-full min-w-0 cursor-pointer items-center gap-1 rounded-lg border border-border/70 bg-surface px-1.5 text-[11px] font-semibold text-foreground outline-none transition hover:border-primary/40 focus:border-primary/60 focus:ring-2 focus:ring-primary/15 disabled:cursor-not-allowed disabled:opacity-60",
            triggerClassName,
          )}
        >
          <CurrentIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-center">{current?.label ?? "—"}</span>
          <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden />
        </button>
      </PopoverTrigger>
      <PickerSurface
        open={open}
        onOpenChange={setOpen}
        compact={compact}
        title={title}
        isArabic={isRtl}
        widthClassName="w-[min(320px,calc(100vw-1rem))]"
      >
        <PickerHeader
          icon={<Boxes />}
          title={title}
          subtitle={
            subtitle ??
            (isRtl ? `الوحدة الأساسية: ${baseLabel || "—"}` : `Base unit: ${baseLabel || "—"}`)
          }
          count={options.length}
          compact={compact}
          isArabic={isRtl}
          onClose={() => setOpen(false)}
          toneClassName="from-sky-500/[0.12] via-sky-500/[0.05]"
          iconClassName="rounded-full border-sky-500/20 bg-sky-500/10 text-sky-600 dark:text-sky-300"
        />
        <div role="listbox" aria-label={title} className="space-y-1 p-1.5">
          {options.map((o, index) => {
            const Icon = unitIcon(o.label);
            const selected = index === currentIndex;
            const isBase = Number(o.factor) === 1;
            const hint = o.hint
              ? o.hint
              : isBase
                ? isRtl
                  ? "الوحدة الأساسية"
                  : "Base unit"
                : isRtl
                  ? `= ${toSystemDigits(formatQuantity(o.factor))} ${baseLabel}`
                  : `= ${formatQuantity(o.factor)} ${baseLabel}`;
            return (
              <button
                key={o.id ?? "base"}
                ref={(el) => {
                  optionRefs.current[index] = el;
                }}
                type="button"
                role="option"
                tabIndex={activeIndex === index ? 0 : -1}
                aria-selected={selected}
                onKeyDown={(event) => {
                  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    event.stopPropagation();
                    moveActiveOption(index + (event.key === "ArrowDown" ? 1 : -1));
                  } else if (event.key === "Home" || event.key === "End") {
                    event.preventDefault();
                    event.stopPropagation();
                    moveActiveOption(event.key === "Home" ? 0 : options.length - 1);
                  }
                }}
                onClick={() => {
                  onChange(o.id);
                  setOpen(false);
                  requestAnimationFrame(() => triggerRef.current?.focus());
                }}
                className={cn(
                  "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-inset",
                  selected
                    ? "border-primary/40 bg-primary/10"
                    : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06]",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br text-white shadow-xs ring-1 ring-black/5",
                    AVATARS[index % AVATARS.length],
                  )}
                >
                  <Icon className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-bold text-foreground">
                    {o.label}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">{hint}</span>
                </span>
                {o.price > 0 ? (
                  <span className="shrink-0 text-end">
                    <span className="block text-[10px] text-muted-foreground">{priceLabel}</span>
                    <span className="block font-mono text-[11px] font-bold text-foreground">
                      {toSystemDigits(money(o.price, currency))}
                    </span>
                  </span>
                ) : null}
                {selected && <Check className="size-4 shrink-0 text-primary" />}
              </button>
            );
          })}
        </div>
      </PickerSurface>
    </Popover>
  );
}
