import { useMemo, useRef, useState } from "react";
import { BookOpen, Check, ChevronDown, Landmark, Layers, Sparkles, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { money } from "@/lib/format";

export interface AccountOption {
  id?: string;
  code: string;
  name_ar: string;
  name_en?: string | null;
  parent_id?: string | null;
  is_postable?: boolean;
  is_group?: boolean;
  category?: string;
  balance?: number;
  usage_count?: number;
}

const AVATAR_PALETTE = [
  "from-sky-500/90 to-blue-600/90",
  "from-emerald-500/90 to-teal-600/90",
  "from-violet-500/90 to-purple-600/90",
  "from-amber-500/90 to-orange-600/90",
  "from-rose-500/90 to-pink-600/90",
  "from-cyan-500/90 to-sky-600/90",
  "from-indigo-500/90 to-blue-700/90",
] as const;

function nameColorClass(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length] ?? AVATAR_PALETTE[0];
}

function nameInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? (trimmed[0] ?? "ح") : "ح";
}

function AccountCodeChip({ code }: { code: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-primary/25 bg-primary/10 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-primary shadow-2xs [unicode-bidi:isolate]">
      <Landmark className="size-3 shrink-0 opacity-75" />
      {code}
    </span>
  );
}

export function accountCategoryLabel(code: string, lang = "ar"): string {
  const prefix = code.trim().slice(0, 1);
  if (prefix === "1") return lang === "ar" ? "أصول" : "Assets";
  if (prefix === "2") return lang === "ar" ? "التزامات" : "Liabilities";
  if (prefix === "3") return lang === "ar" ? "حقوق ملكية" : "Equity";
  if (prefix === "4") return lang === "ar" ? "إيرادات" : "Revenue";
  if (prefix === "5") return lang === "ar" ? "مصروفات" : "Expenses";
  return lang === "ar" ? "حساب عام" : "General Account";
}

export interface AccountPickerProps {
  accounts: AccountOption[];
  value: string;
  onChange: (code: string) => void;
  lang?: string;
  className?: string;
}

export function AccountPicker({
  accounts,
  value,
  onChange,
  lang = "ar",
  className,
}: AccountPickerProps) {
  const [open, setOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selected = useMemo(
    () => accounts.find((account) => account.code === value),
    [accounts, value],
  );

  const { frequent, regular } = useMemo(() => {
    if (accounts.length < 5) {
      return { frequent: [] as AccountOption[], regular: accounts };
    }
    const top = [...accounts]
      .sort((a, b) => (b.usage_count ?? 0) - (a.usage_count ?? 0))
      .slice(0, 3);
    const topCodes = new Set(top.map((a) => a.code));
    return {
      frequent: top,
      regular: accounts.filter((a) => !topCodes.has(a.code)),
    };
  }, [accounts]);

  const select = (nextCode: string) => {
    onChange(nextCode);
    setOpen(false);
  };

  const renderAccountItem = (account: AccountOption) => {
    const active = value === account.code;
    const isGroup = account.is_group || account.is_postable === false;
    const catLabel = account.category ?? accountCategoryLabel(account.code, lang);
    const groupTag = isGroup ? (lang === "ar" ? "حساب تجميعي" : "Group") : "";
    const keywords = [
      account.name_ar,
      account.name_en ?? "",
      account.code,
      catLabel,
      groupTag,
    ].join(" ");

    return (
      <CommandItem
        key={account.code}
        value={keywords}
        onSelect={() => select(account.code)}
        className={cn(
          "min-h-14 cursor-pointer items-start gap-2.5 rounded-xl px-2.5 py-2 ring-1 ring-inset transition-colors",
          active
            ? "bg-primary/[0.1] text-foreground ring-primary/30 shadow-xs"
            : "ring-transparent hover:bg-primary/[0.05]",
        )}
      >
        <span
          className={cn(
            "mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br text-[11px] font-extrabold text-primary-foreground shadow-sm ring-1 ring-border/20",
            nameColorClass(account.name_ar),
          )}
          aria-hidden="true"
        >
          {nameInitial(account.name_ar)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className={cn("truncate text-xs font-bold", active && "text-primary")}>
              {account.name_ar}
            </span>
            <AccountCodeChip code={account.code} />
          </span>
          <span className="mt-1 flex min-w-0 items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <span className="flex min-w-0 items-center gap-1.5 truncate">
              <span className="truncate">{catLabel}</span>
              {isGroup ? (
                <span className="shrink-0 rounded border border-primary/25 bg-primary/10 px-1.5 py-0 text-[9px] font-semibold text-primary">
                  {groupTag}
                </span>
              ) : null}
            </span>
            {account.balance !== undefined ? (
              <span
                className="inline-flex shrink-0 items-center gap-1 font-mono tabular-nums text-foreground/75"
                dir="ltr"
              >
                <Wallet className="size-2.5 opacity-70" />
                {money(Math.abs(account.balance))}
              </span>
            ) : null}
          </span>
        </span>
        <Check
          className={cn(
            "mt-1.5 size-4 shrink-0 text-primary",
            active ? "opacity-100" : "opacity-0",
          )}
        />
      </CommandItem>
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-label={lang === "ar" ? "اختيار الحساب المحاسبي" : "Select account"}
          aria-expanded={open}
          className={cn(
            "group h-10 min-w-0 w-full justify-between items-center gap-2 rounded-2xl border border-primary/25 bg-primary/[0.04] px-2.5 text-start shadow-xs transition hover:border-primary/50 hover:bg-primary/[0.08]",
            className,
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className={cn(
                "grid size-7 shrink-0 place-items-center rounded-full text-[11px] font-extrabold shadow-xs ring-1 ring-border/20",
                selected
                  ? `${nameColorClass(selected.name_ar)} bg-gradient-to-br text-primary-foreground`
                  : "bg-primary/15 text-primary",
              )}
            >
              {selected ? nameInitial(selected.name_ar) : <Layers className="size-3.5" />}
            </span>
            <span
              className={cn(
                "truncate text-xs leading-normal",
                selected ? "font-bold text-foreground" : "font-semibold text-muted-foreground",
              )}
            >
              {selected
                ? selected.name_ar
                : lang === "ar"
                  ? "كل الحسابات (دليل الحسابات)"
                  : "All accounts"}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {selected ? <AccountCodeChip code={selected.code} /> : null}
            <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-muted/60 text-muted-foreground transition-colors group-hover:bg-muted group-hover:text-foreground">
              <ChevronDown
                className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")}
              />
            </span>
          </div>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={6}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          searchInputRef.current?.focus();
        }}
        className="max-h-[min(30rem,72dvh)] w-[min(400px,calc(100vw-1rem))] overflow-hidden rounded-2xl border-border/80 bg-popover p-0 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-border/70 bg-gradient-to-b from-primary/[0.14] via-primary/[0.05] to-transparent px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/20 bg-primary/10 text-primary">
              <BookOpen className="size-4" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-bold text-foreground">
                {lang === "ar" ? "قائمة الحسابات" : "Chart of Accounts"}
              </span>
              <span className="block text-[11px] text-muted-foreground">
                {lang === "ar"
                  ? "ابحث باسم الحساب أو الرمز أو التصنيف"
                  : "Search by account name, code or category"}
              </span>
            </span>
          </div>
          <span className="shrink-0 rounded-full border border-border/70 bg-background/80 px-2.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-muted-foreground">
            {accounts.length}
          </span>
        </div>

        <Command dir={lang === "ar" ? "rtl" : "ltr"} className="rounded-none bg-transparent">
          <CommandInput
            ref={searchInputRef}
            placeholder={
              lang === "ar"
                ? "ابحث بالاسم أو رمز الحساب (مثال: 1101 أو الصندوق)..."
                : "Search name or code..."
            }
            className="h-11 text-xs"
          />
          <CommandList className="max-h-[min(22rem,50dvh)] p-1.5">
            <CommandEmpty className="py-8 text-center text-xs text-muted-foreground">
              {lang === "ar" ? "لا توجد حسابات مطابقة للبحث" : "No matching accounts found"}
            </CommandEmpty>

            <CommandItem
              value="كل الحسابات all accounts"
              onSelect={() => select("")}
              className={cn(
                "mb-1 min-h-11 cursor-pointer gap-2.5 rounded-xl px-2.5 py-2 ring-1 ring-inset transition-colors",
                !value
                  ? "bg-primary/[0.1] text-foreground ring-primary/30"
                  : "ring-transparent text-muted-foreground hover:bg-primary/[0.05] hover:text-foreground",
              )}
            >
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                <Layers className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1 truncate text-xs font-semibold">
                {lang === "ar" ? "عرض كل الحسابات" : "Show all accounts"}
              </span>
              <Check
                className={cn("size-4 shrink-0 text-primary", !value ? "opacity-100" : "opacity-0")}
              />
            </CommandItem>

            <CommandSeparator className="my-1.5 bg-border/60" />

            {frequent.length > 0 ? (
              <CommandGroup
                heading={
                  <span className="flex items-center gap-1.5 text-[10px] font-semibold text-primary/85">
                    <Sparkles className="size-3" />
                    {lang === "ar" ? "الأكثر حركة" : "Most active"}
                  </span>
                }
                className="mb-1 p-0 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-items]]:space-y-1"
              >
                {frequent.map(renderAccountItem)}
              </CommandGroup>
            ) : null}

            {frequent.length > 0 && regular.length > 0 ? (
              <CommandSeparator className="my-1.5 bg-border/60" />
            ) : null}

            {regular.length > 0 ? (
              <CommandGroup
                heading={
                  <span className="text-[10px] font-semibold text-muted-foreground">
                    {lang === "ar" ? "بقية الحسابات" : "Other accounts"}
                  </span>
                }
                className="p-0 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-items]]:space-y-1"
              >
                {regular.map(renderAccountItem)}
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
