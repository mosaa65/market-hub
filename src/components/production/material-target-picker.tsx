/**
 * MaterialTargetPicker — اختيار الناتج الذي يتحمل تكلفة مادة مصروفة.
 *
 * «مشتركة» (الافتراضي): تتوزع تكلفة المادة على كل النواتج بالوزن.
 * «مخصّصة»: تذهب تكلفتها لنواتج محددة فقط — مثل أكياس قطمة 25 لناتج القطمة،
 * أو حبوب بر الحصان لمطحون الحصان حتى لا يتحمل مطحون الخريف تكلفة الحبوب الأغلى.
 */
import * as React from "react";
import { Check, GitFork, Share2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface TargetOption {
  productId: string;
  name: string;
  hint?: string | null;
}

export function MaterialTargetPicker({
  value,
  options,
  onChange,
  isRtl = true,
  disabled,
}: {
  value: string[];
  options: TargetOption[];
  onChange: (next: string[]) => void;
  isRtl?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const valid = value.filter((id) => options.some((o) => o.productId === id));
  const shared = valid.length === 0;
  const names = valid
    .map((id) => options.find((o) => o.productId === id)?.name)
    .filter(Boolean) as string[];

  const toggle = (id: string) => {
    const set = new Set(valid);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    // اختيار كل النواتج = مشتركة؛ نعيدها فارغة حتى تبقى الحالة واحدة.
    const next = Array.from(set);
    onChange(next.length >= options.length ? [] : next);
  };

  const label = shared
    ? isRtl
      ? "مشتركة على كل النواتج"
      : "Shared by all outputs"
    : names.length === 1
      ? names[0]
      : isRtl
        ? `${names.length} نواتج`
        : `${names.length} outputs`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled || options.length < 2}
          title={
            options.length < 2
              ? isRtl
                ? "أضف أكثر من ناتج لتخصيص تكلفة المادة"
                : "Add more than one output to target this cost"
              : isRtl
                ? "من يتحمل تكلفة هذه المادة؟"
                : "Which outputs absorb this cost?"
          }
          className={cn(
            "inline-flex max-w-[26ch] items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-default disabled:opacity-70",
            shared
              ? "border-border/70 bg-surface-2/70 text-muted-foreground hover:border-primary/40 hover:text-foreground"
              : "border-primary/30 bg-primary/10 text-primary hover:bg-primary/15",
          )}
        >
          {shared ? (
            <Share2 className="size-3 shrink-0" />
          ) : (
            <GitFork className="size-3 shrink-0" />
          )}
          <span className="truncate">{shared ? label : `${isRtl ? "لـ" : "→"} ${label}`}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        className="w-64 p-1.5"
        dir={isRtl ? "rtl" : "ltr"}
      >
        <p className="px-2 pb-1.5 pt-1 text-[11px] font-bold text-foreground">
          {isRtl ? "من يتحمل تكلفة هذه المادة؟" : "Which outputs absorb this cost?"}
        </p>
        <button
          type="button"
          onClick={() => {
            onChange([]);
            setOpen(false);
          }}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs transition hover:bg-muted",
            shared && "bg-primary/5 text-primary",
          )}
        >
          <Share2 className="size-3.5 shrink-0" />
          <span className="flex-1">
            <span className="block font-semibold">
              {isRtl ? "مشتركة على كل النواتج" : "Shared by all outputs"}
            </span>
            <span className="block text-[10px] text-muted-foreground">
              {isRtl ? "تتوزع بالوزن (كجم)" : "Split by weight (kg)"}
            </span>
          </span>
          {shared && <Check className="size-3.5 shrink-0" />}
        </button>
        <div className="my-1 h-px bg-border/60" />
        <div className="max-h-56 overflow-y-auto">
          {options.map((o) => {
            const checked = valid.includes(o.productId);
            return (
              <button
                key={o.productId}
                type="button"
                onClick={() => toggle(o.productId)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs transition hover:bg-muted",
                  checked && "text-primary",
                )}
              >
                <span
                  className={cn(
                    "grid size-4 shrink-0 place-items-center rounded border",
                    checked ? "border-primary bg-primary text-primary-foreground" : "border-border",
                  )}
                >
                  {checked && <Check className="size-3" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{o.name}</span>
                  {o.hint && (
                    <span className="block text-[10px] text-muted-foreground">{o.hint}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
