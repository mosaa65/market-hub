/**
 * ProductChoiceMenu — قائمة اختيار بسيطة لرأس بطاقة الصنف (نوع الصنف، الحالة).
 * زر مضغوط يعرض الخيار الحالي بأيقونة دائرية ملوّنة، وعند فتحه قائمة قصيرة
 * لكل خيار فيها عنوان وسطر شرح، بدل أزرار متجاورة تزاحم الترويسة.
 */
import type { ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface ProductChoice<K extends string> {
  key: K;
  title: string;
  hint: string;
  icon: ReactNode;
  /** ألوان الدائرة: خلفية + نص. */
  tone: string;
}

export function ProductChoiceMenu<K extends string>({
  label,
  value,
  choices,
  onChange,
  isRtl,
  disabled,
  compactOnMobile = true,
}: {
  label: string;
  value: K;
  choices: ProductChoice<K>[];
  onChange: (key: K) => void;
  isRtl: boolean;
  disabled?: boolean;
  compactOnMobile?: boolean;
}) {
  const current = choices.find((c) => c.key === value) ?? choices[0];
  return (
    <DropdownMenu dir={isRtl ? "rtl" : "ltr"}>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`${label}: ${current.title}`}
        className={cn(
          "group inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-border/75 bg-card ps-1 pe-2.5 text-start shadow-xs transition hover:border-primary/35 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 data-[state=open]:border-primary/45 data-[state=open]:ring-2 data-[state=open]:ring-primary/15 disabled:opacity-50",
        )}
      >
        <span
          className={cn(
            "grid size-7 shrink-0 place-items-center rounded-full transition [&_svg]:size-3.5",
            current.tone,
          )}
        >
          {current.icon}
        </span>
        <span className={cn("min-w-0 leading-none", compactOnMobile && "hidden sm:block")}>
          <span className="block text-[9px] font-semibold text-muted-foreground">{label}</span>
          <span className="mt-0.5 block truncate text-[11px] font-black text-foreground">
            {current.title}
          </span>
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition group-data-[state=open]:rotate-180" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 rounded-2xl p-1.5 shadow-lg">
        <DropdownMenuLabel className="px-2 pb-1 pt-0.5 text-[10px] font-bold text-muted-foreground">
          {label}
        </DropdownMenuLabel>
        {choices.map((choice) => {
          const active = choice.key === value;
          return (
            <DropdownMenuItem
              key={choice.key}
              onSelect={() => onChange(choice.key)}
              className={cn(
                "cursor-pointer gap-2.5 rounded-xl px-2 py-2",
                active && "bg-primary/[0.06]",
              )}
            >
              <span
                className={cn(
                  "grid size-8 shrink-0 place-items-center rounded-full [&_svg]:size-4",
                  choice.tone,
                )}
              >
                {choice.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-bold text-foreground">{choice.title}</span>
                <span className="block text-[10px] leading-snug text-muted-foreground">
                  {choice.hint}
                </span>
              </span>
              {active && <Check className="size-4 shrink-0 text-primary" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
