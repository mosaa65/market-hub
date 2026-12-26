import { useState, type KeyboardEvent } from "react";
import { Boxes, Check, ChevronDown, Droplet, Layers, Package, Ruler, Scale } from "lucide-react";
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
}

const AVATARS = [
  "from-sky-500/90 to-sky-700/90",
  "from-violet-500/90 to-violet-700/90",
  "from-amber-500/90 to-amber-700/90",
  "from-emerald-500/90 to-emerald-700/90",
  "from-rose-500/90 to-rose-700/90",
];

/** أيقونة تقريبية من اسم الوحدة: كيس، قطمة/كرتون، كيلو، لتر... */
function unitIcon(label: string) {
  const l = label.toLowerCase();
  if (/كيس|شوال|جوال|bag|sack/.test(l)) return Package;
  if (/قطم|كرتون|صندوق|علب|باك|درزن|box|carton|pack|dozen/.test(l)) return Boxes;
  if (/كيلو|كجم|كغ|جرام|غرام|طن|رطل|kg|gram|ton/.test(l)) return Scale;
  if (/لتر|ليتر|جالون|برميل|liter|litre|gallon/.test(l)) return Droplet;
  if (/متر|سم|ياردة|meter|metre|cm/.test(l)) return Ruler;
  return Layers;
}

/**
 * قائمة اختيار وحدة البند — بنفس تجربة قائمة «احتساب مادة التعبئة» في
 * المطحنة: زر مضغوط يفتح منبثقة على سطح المكتب ولوحة ثابتة على الجوال،
 * لكل وحدة أفاتار دائري ومعامل تحويلها وسعرها وعلامة ✓.
 *
 * Enter والأسهم تبقى للتنقل بين خلايا الجدول؛ تُفتح القائمة بالنقر أو
 * المسافة أو Alt+↓.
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
  onTriggerKeyDown,
  triggerProps,
}: {
  options: LineUnitOption[];
  value: string | null;
  onChange: (id: string | null) => void;
  baseLabel: string;
  isRtl: boolean;
  title: string;
  ariaLabel: string;
  priceLabel: string;
  onTriggerKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  triggerProps?: Record<string, string | number | boolean | undefined>;
}) {
  const [open, setOpen] = useState(false);
  const compact = useIsCompactViewport();
  const currentIndex = Math.max(
    0,
    options.findIndex((o) => (o.id ?? "") === (value ?? "")),
  );
  const current = options[currentIndex];
  const CurrentIcon = unitIcon(current?.label ?? "");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          {...triggerProps}
          onKeyDown={(event) => {
            if (event.altKey && event.key === "ArrowDown") {
              event.preventDefault();
              setOpen(true);
              return;
            }
            onTriggerKeyDown?.(event);
          }}
          className="inline-flex h-8 w-full min-w-0 cursor-pointer items-center gap-1 rounded-lg border border-border/70 bg-surface px-1.5 text-[11px] font-semibold text-foreground outline-none transition hover:border-primary/40 focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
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
            isRtl ? `الوحدة الأساسية: ${baseLabel || "—"}` : `Base unit: ${baseLabel || "—"}`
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
            const hint = isBase
              ? isRtl
                ? "الوحدة الأساسية"
                : "Base unit"
              : isRtl
                ? `= ${toSystemDigits(formatQuantity(o.factor))} ${baseLabel}`
                : `= ${formatQuantity(o.factor)} ${baseLabel}`;
            return (
              <button
                key={o.id ?? "base"}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(o.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition",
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
                      {toSystemDigits(money(o.price))}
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
