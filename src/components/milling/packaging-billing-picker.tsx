import { useState } from "react";
import { Check, ChevronDown, Gift, Receipt } from "lucide-react";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { PickerHeader, PickerSurface, useIsCompactViewport } from "@/components/ui/picker-kit";
import { cn } from "@/lib/utils";

export type PackagingBilling = "BILLED" | "INCLUDED";

const OPTIONS: Array<{
  id: PackagingBilling;
  label: string;
  hint: string;
  icon: typeof Receipt;
  avatar: string;
}> = [
  {
    id: "BILLED",
    label: "مفوترة على العميل",
    hint: "تُضاف بنداً في فاتورة أجور الطحن بسعر البيع",
    icon: Receipt,
    avatar: "from-violet-500/90 to-violet-700/90",
  },
  {
    id: "INCLUDED",
    label: "ضمن الخدمة",
    hint: "مجانية للعميل — تكلفتها تُحمَّل على خدمة الطحن",
    icon: Gift,
    avatar: "from-emerald-500/90 to-emerald-700/90",
  },
];

/**
 * قائمة «طريقة احتساب مادة التعبئة» — بنفس تجربة قوائم النظام الموحدة
 * (قائمة الوحدات وطرق الدفع): زر مضغوط يفتح منبثقة على سطح المكتب ولوحة
 * ثابتة على الجوال، بخيارين لكل منهما أفاتار وشرح وعلامة ✓.
 */
export function PackagingBillingPicker({
  value,
  onChange,
  billingAllowed,
  disabled,
}: {
  value: PackagingBilling;
  onChange: (next: PackagingBilling) => void;
  billingAllowed: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const compact = useIsCompactViewport();
  const current = OPTIONS.find((o) => o.id === value) ?? OPTIONS[1];
  const CurrentIcon = current.icon;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label="طريقة احتساب مادة التعبئة"
          className={cn(
            "inline-flex h-8 min-w-[7.5rem] cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-[11px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50",
            value === "BILLED"
              ? "border-violet-500/35 bg-violet-500/[0.08] text-violet-700 hover:border-violet-500/55 dark:text-violet-300"
              : "border-emerald-500/30 bg-emerald-500/[0.07] text-emerald-700 hover:border-emerald-500/50 dark:text-emerald-300",
          )}
        >
          <CurrentIcon className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-start">
            {value === "BILLED" ? "مفوترة" : "ضمن الخدمة"}
          </span>
          <ChevronDown className="size-3 shrink-0 opacity-70" />
        </button>
      </PopoverTrigger>
      <PickerSurface
        open={open}
        onOpenChange={setOpen}
        compact={compact}
        title="طريقة احتساب مادة التعبئة"
        isArabic
        widthClassName="w-[min(320px,calc(100vw-1rem))]"
      >
        <PickerHeader
          icon={<Receipt />}
          title="احتساب مادة التعبئة"
          subtitle="هل تُفوتر على العميل أم ضمن الخدمة؟"
          count={OPTIONS.length}
          compact={compact}
          isArabic
          onClose={() => setOpen(false)}
          toneClassName="from-violet-500/[0.12] via-violet-500/[0.05]"
          iconClassName="rounded-full border-violet-500/20 bg-violet-500/10 text-violet-600 dark:text-violet-300"
        />
        <div role="listbox" className="space-y-1 p-1.5">
          {OPTIONS.map((o) => {
            const Icon = o.icon;
            const selected = o.id === value;
            const locked = o.id === "BILLED" && !billingAllowed;
            return (
              <button
                key={o.id}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={locked}
                onClick={() => {
                  onChange(o.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition disabled:cursor-not-allowed disabled:opacity-45",
                  selected
                    ? "border-primary/40 bg-primary/10"
                    : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06]",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br text-white shadow-xs ring-1 ring-black/5",
                    o.avatar,
                  )}
                >
                  <Icon className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-bold text-foreground">
                    {o.label}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {locked ? "متاحة فقط مع فاتورة أجور الطحن" : o.hint}
                  </span>
                </span>
                {selected && <Check className="size-4 shrink-0 text-primary" />}
              </button>
            );
          })}
        </div>
      </PickerSurface>
    </Popover>
  );
}
