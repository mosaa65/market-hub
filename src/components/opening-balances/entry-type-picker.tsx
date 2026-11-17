/**
 * OpeningKindDropdown — اختيار نوع القيد الافتتاحي.
 *
 * هذا هو **نفس المكوّن** الذي كان في شاشة سجل الأرصدة الافتتاحية قبل نقل الفلترة
 * إلى اللوحة الموحّدة: زرٌ يعرض النوع المختار مع أيقونته، ونافذة منبثقة
 * (`Popover`) تسرد كل الأنواع بعلامة ✓ على المختار.
 *
 * سبب استخراجه هنا:
 *  1. شاشات إنشاء القيد (الموردين والعملاء / الصندوق والبنوك والمحافظ /
 *     الالتزامات الأخرى ورأس المال) تحتاج اختيار النوع عند الدخول، وكانت
 *     تستخدم `<select>` أصلياً لا يعرض أيقونة ولا اسم الحساب، فتختلف عن السجل
 *     شكلاً وسلوكاً.
 *  2. سلوك واحد لكل الشاشات: نفس القائمة، نفس الأيقونات، نفس الترتيب.
 *
 * `size="lg"` هو الحجم المكبّر لحقول شاشة الإنشاء، والافتراضي `sm` هو نفس زر
 * شريط أدوات السجل.
 */
import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface OpeningKindOption {
  id: string;
  label: string;
  icon: React.ReactNode;
  /** سطر توضيحي أسفل الاسم في القائمة (اسم الحساب المحاسبي عادة). */
  hint?: string;
}

interface OpeningKindDropdownProps {
  options: OpeningKindOption[];
  value: string;
  onChange: (value: string) => void;
  /** aria-label للزر وللقائمة. */
  label?: string;
  /** حجم الحقل: `lg` مكبّر لحقول الإنشاء، `sm` لشريط أدوات السجل. */
  size?: "sm" | "lg";
  disabled?: boolean;
  className?: string;
}

export function OpeningKindDropdown({
  options,
  value,
  onChange,
  label = "نوع القيد",
  size = "sm",
  disabled = false,
  className,
}: OpeningKindDropdownProps) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.id === value) ?? options[0];
  const large = size === "lg";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={label}
          disabled={disabled}
          className={cn(
            "inline-flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-lg border font-semibold transition",
            large
              ? "h-12 justify-between border-border/70 bg-surface px-3 text-sm text-foreground shadow-xs hover:border-primary/45 hover:bg-primary/[0.04]"
              : "h-8 justify-between border-border/70 bg-surface-2 px-2.5 text-xs text-muted-foreground hover:bg-surface-3 hover:text-foreground",
            !large && value !== "all" && "border-primary/45 bg-primary/12 text-primary",
            disabled && "cursor-not-allowed opacity-60",
            className,
          )}
        >
          <span className={cn("flex min-w-0 items-center gap-1.5", !large && "justify-start")}>
            <span
              className={cn(
                "grid shrink-0 place-items-center",
                large && "size-7 rounded-md bg-primary/10 text-primary",
              )}
            >
              {current?.icon}
            </span>
            <span className={cn("truncate", large && "text-sm font-bold")}>
              {current?.label ?? label}
            </span>
          </span>
          <ChevronDown
            className={cn(
              "shrink-0 transition-transform",
              large ? "size-4 text-muted-foreground" : "h-3.5 w-3.5",
              open && "rotate-180",
            )}
            aria-hidden
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        collisionPadding={{ top: 12, bottom: 12, left: 12, right: 12 }}
        className={cn(
          "rounded-2xl border border-border/60 bg-popover/95 p-1.5 shadow-xl backdrop-blur-2xl",
          large ? "w-[min(20rem,calc(100vw-1rem))]" : "w-56",
        )}
      >
        <div
          className="flex max-h-72 flex-col gap-0.5 overflow-y-auto custom-scrollbar"
          role="listbox"
          aria-label={label}
        >
          {options.map((option) => {
            const selected = option.id === value;
            return (
              <button
                key={option.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(option.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-xl border border-transparent text-start transition-colors",
                  large ? "px-2.5 py-2 text-sm" : "px-2.5 py-2 text-xs",
                  selected
                    ? "border-primary/25 bg-primary/10 font-bold text-primary"
                    : "text-foreground hover:border-border/60 hover:bg-surface-2/60",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0">{option.icon}</span>
                  <span className="min-w-0">
                    <span className="block truncate">{option.label}</span>
                    {option.hint && (
                      <span className="block truncate text-[10px] font-normal text-muted-foreground">
                        {option.hint}
                      </span>
                    )}
                  </span>
                </span>
                {selected ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
