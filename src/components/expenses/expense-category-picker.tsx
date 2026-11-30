import { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Landmark,
  RefreshCw,
  Sparkles,
  Tag,
  Tags,
} from "lucide-react";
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
import { moveFieldFocus } from "@/lib/keyboard/form-navigation";
import type { ExpenseLookupCategory } from "@/lib/expenses/types";

export interface ExpenseCategoryPickerProps {
  categories: ExpenseLookupCategory[];
  value: string;
  onChange: (value: string) => void;
  lang: string;
  label: string;
  emptyLabel?: string;
  className?: string;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  invalid?: boolean;
  disabled?: boolean;
}

/* ------------------------------------------------------------------ */
/* أفاتار دائري معبّر: حرف أول من اسم التصنيف + لون ثابت مشتق من الاسم */
/* ------------------------------------------------------------------ */

const AVATAR_PALETTE = [
  "from-sky-500/90 to-blue-600/90",
  "from-emerald-500/90 to-teal-600/90",
  "from-violet-500/90 to-purple-600/90",
  "from-amber-500/90 to-orange-600/90",
  "from-rose-500/90 to-pink-600/90",
  "from-cyan-500/90 to-sky-600/90",
  "from-fuchsia-500/90 to-violet-600/90",
  "from-lime-500/90 to-green-600/90",
] as const;

function nameColorClass(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

function nameInitial(name: string): string {
  const trimmed = (name || "").trim();
  return trimmed ? trimmed[0] : "؟";
}

function categoryDisplayName(category: ExpenseLookupCategory, isArabic: boolean): string {
  if (isArabic) return (category.name_ar || category.name || "").trim();
  return (category.name || category.name_ar || "").trim();
}

export function CategoryAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br text-[11px] font-extrabold text-white shadow-sm ring-1 ring-black/5",
        nameColorClass(name),
        className,
      )}
      aria-hidden="true"
    >
      {nameInitial(name)}
    </span>
  );
}

/** شارة رمز الحساب المحاسبي المرتبط بالتصنيف (مكافئة لشارة الرصيد في قائمة العملاء). */
function AccountChip({
  accountCode,
  accountMapped,
  isArabic,
}: {
  accountCode?: string | null;
  accountMapped: boolean;
  isArabic: boolean;
}) {
  if (!accountMapped) {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-700 shadow-2xs dark:text-amber-300"
        title={isArabic ? "غير مربوط بحساب في دليل الحسابات" : "Not mapped to an account"}
      >
        <AlertCircle className="size-3 shrink-0 opacity-80" />
        {isArabic ? "غير مربوط" : "Unlinked"}
      </span>
    );
  }

  if (!accountCode) return null;

  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-primary/25 bg-primary/10 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-primary shadow-2xs [unicode-bidi:isolate]"
      title={isArabic ? "رمز الحساب المحاسبي" : "Chart account code"}
    >
      <Landmark className="size-3 shrink-0 opacity-75" />
      {accountCode}
    </span>
  );
}

export function ExpenseCategoryPicker({
  categories,
  value,
  onChange,
  lang,
  label,
  emptyLabel,
  className = "",
  loading = false,
  error = false,
  onRetry,
  invalid = false,
  disabled = false,
}: ExpenseCategoryPickerProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const isArabic = lang === "ar";

  const selected = useMemo(
    () => categories.find((category) => category.id === value),
    [categories, value],
  );
  const selectedName = selected ? categoryDisplayName(selected, isArabic) : "";
  const fallbackLabel =
    emptyLabel ?? (isArabic ? "اختر تصنيف المصروف..." : "Select expense category...");

  /**
   * عند وجود عدد كبير من التصنيفات، نبرز الأكثر استخداماً في أعلى القائمة
   * (مثل قسم الجهة الافتراضية في قائمة العملاء) لتسهيل الوصول السريع مع منع التكرار.
   */
  const { frequent, regular } = useMemo(() => {
    if (categories.length < 6) {
      return { frequent: [] as ExpenseLookupCategory[], regular: categories };
    }
    const topUsed = [...categories]
      .filter((category) => Number(category.usage_count ?? 0) > 0)
      .sort((a, b) => Number(b.usage_count ?? 0) - Number(a.usage_count ?? 0))
      .slice(0, 3);
    const frequentIds = new Set(topUsed.map((category) => category.id));
    const rest = categories.filter((category) => !frequentIds.has(category.id));
    return { frequent: topUsed, regular: rest };
  }, [categories]);

  const select = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
    if (triggerRef.current) {
      /*
       * الاختيار ينقل التركيز للحقل التالي في *نطاق النموذج* (نموذج التنقل العام).
       * شاشة الإنتاج تريد سلسلة Enter الخاصة بها (بند ← مبلغ ← … ← زر الترحيل)،
       * ولذلك تُعلّم حاويتها بـ data-cost-focus-next فنتجاوز التنقل العام.
       */
      const scope = triggerRef.current.closest<HTMLElement>("[data-cost-focus-next]");
      if (scope) return;
      requestAnimationFrame(() => {
        moveFieldFocus(triggerRef.current!, "next");
      });
    }
  };

  const renderCategoryItem = (category: ExpenseLookupCategory) => {
    const active = value === category.id;
    const displayName = categoryDisplayName(category, isArabic);
    const accountName = category.account_name_ar || category.account_name || "";
    const accountMapped = Boolean(category.account_id);
    const searchKeywords = [
      displayName,
      category.name,
      category.name_ar ?? "",
      category.account_code ?? "",
      accountName,
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <CommandItem
        key={category.id}
        value={searchKeywords}
        onSelect={() => select(category.id)}
        className={cn(
          "min-h-14 cursor-pointer items-start gap-2.5 rounded-xl px-2.5 py-2 ring-1 ring-inset transition-colors",
          active
            ? "bg-primary/[0.09] text-foreground ring-primary/25 shadow-[0_1px_4px_oklch(0_0_0/0.05)]"
            : "ring-transparent hover:bg-primary/[0.04]",
        )}
      >
        <CategoryAvatar name={displayName} className="mt-0.5 size-8" />
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate text-xs font-semibold", active && "text-primary")}>
            {displayName}
          </span>
          <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[10px] text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">
              {accountMapped
                ? accountName || (isArabic ? "حساب مصروف مرتبط" : "Linked expense account")
                : isArabic
                  ? "غير مربوط بحساب — يلزم الربط من الإعدادات"
                  : "Not linked to an account"}
            </span>
            <span className="h-2.5 w-px shrink-0 rounded bg-border/80" aria-hidden="true" />
            <AccountChip
              accountCode={category.account_code}
              accountMapped={accountMapped}
              isArabic={isArabic}
            />
          </span>
        </span>
        <Check
          className={cn("mt-1 size-4 shrink-0 text-primary", active ? "opacity-100" : "opacity-0")}
        />
      </CommandItem>
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          role="combobox"
          disabled={disabled || loading}
          aria-label={label}
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          data-form-nav
          onKeyDown={(e) => {
            if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) {
              e.preventDefault();
              setOpen(true);
            }
          }}
          className={cn(
            "group h-10 min-w-0 w-full justify-between items-center gap-2 rounded-2xl border border-primary/20 bg-primary/[0.035] px-2.5 text-start shadow-xs transition hover:border-primary/50 hover:bg-primary/[0.07]",
            invalid && "border-destructive/60 bg-destructive/[0.03] hover:border-destructive",
            className,
          )}
        >
          {/* الجانب الأيمن: الأفاتار الدائري + اسم التصنيف */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className={cn(
                "grid size-7 shrink-0 place-items-center overflow-hidden rounded-full text-[11px] font-extrabold text-white shadow-xs ring-1 ring-black/5",
                selected
                  ? `${nameColorClass(selectedName)} bg-gradient-to-br`
                  : error
                    ? "bg-destructive/15 text-destructive"
                    : "bg-primary/10 text-primary",
              )}
            >
              {selected ? (
                nameInitial(selectedName)
              ) : error ? (
                <AlertCircle className="size-4" />
              ) : (
                <Tag className="size-4" />
              )}
            </span>
            <span
              className={cn(
                "truncate text-xs leading-normal",
                selected
                  ? "font-bold text-foreground"
                  : error
                    ? "font-semibold text-destructive"
                    : "font-semibold text-muted-foreground",
              )}
            >
              {loading
                ? isArabic
                  ? "جارٍ تحميل التصنيفات..."
                  : "Loading categories..."
                : error && categories.length === 0
                  ? isArabic
                    ? "تعذر تحميل التصنيفات — اضغط لإعادة المحاولة"
                    : "Failed to load — click to retry"
                  : selected
                    ? selectedName
                    : fallbackLabel}
            </span>
          </div>

          {/* الجانب الأيسر: شارة الحساب المرتبط + سهم منسدل أنيق */}
          <div className="flex shrink-0 items-center gap-1.5">
            {selected ? (
              <AccountChip
                accountCode={selected.account_code}
                accountMapped={Boolean(selected.account_id)}
                isArabic={isArabic}
              />
            ) : null}
            <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2/70 text-muted-foreground/80 transition-colors group-hover:bg-muted group-hover:text-foreground">
              <ChevronDown
                className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")}
              />
            </span>
          </div>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align={isArabic ? "end" : "start"}
        sideOffset={5}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          searchInputRef.current?.focus();
        }}
        collisionPadding={{ top: 12, bottom: 12, left: 12, right: 12 }}
        sticky="always"
        avoidCollisions
        className="max-h-[min(28rem,70dvh)] w-[min(380px,calc(100vw-1rem))] overflow-hidden rounded-2xl border-border/70 bg-popover p-0 shadow-2xl"
      >
        {/* الهدر المتدرج المطابق لقائمة العملاء في نقطة البيع */}
        <div className="flex items-center justify-between border-b border-border/70 bg-gradient-to-b from-primary/[0.12] via-primary/[0.05] to-transparent px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/15 bg-primary/10 text-primary">
              <Tags className="size-4.5" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-bold text-foreground">{label}</span>
              <span className="block text-[11px] text-muted-foreground">
                {isArabic
                  ? "اختر من القائمة أو ابحث بالاسم أو رمز الحساب"
                  : "Select or search by name or account code"}
              </span>
            </span>
          </div>
          <span className="shrink-0 rounded-full border border-border/70 bg-background/80 px-2 py-1 font-mono text-[10px] font-medium tabular-nums text-muted-foreground">
            {categories.length}
          </span>
        </div>

        <Command
          dir={isArabic ? "rtl" : "ltr"}
          className="rounded-none bg-transparent"
          /*
           * Enter بعد اختيار بند (يُغلق قائمة cmdk) ينقل التركيز لخطوة السلسلة:
           * المبلغ ← طريقة السداد ← البيان ← بند الإنتاج التالي ← زر الترحيل.
           * النتقال العام لهذا المكوّن معطّل في سياق data-cost-focus-next.
           */
          onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
            if (e.key !== "Enter" || open) return;
            e.preventDefault();
            if (value) moveFieldFocus(triggerRef.current ?? (e.target as HTMLElement), "next");
          }}
        >
          <CommandInput
            ref={searchInputRef}
            autoFocus
            placeholder={
              isArabic
                ? "ابحث باسم التصنيف أو رمز الحساب (مثال: 5316)..."
                : "Search category or account code..."
            }
            className="h-11 text-xs"
          />
          <CommandList className="max-h-[min(22rem,48dvh)] p-1.5">
            {error && categories.length === 0 ? (
              <div className="flex flex-col items-center gap-2.5 px-3 py-6 text-center">
                <span className="grid size-9 place-items-center rounded-full bg-destructive/10 text-destructive">
                  <AlertCircle className="size-4" />
                </span>
                <p className="text-xs font-medium text-destructive">
                  {isArabic ? "تعذر تحميل تصنيفات المصروفات" : "Could not load expense categories"}
                </p>
                {onRetry ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onRetry()}
                    className="h-8 gap-1.5 rounded-xl text-xs"
                  >
                    <RefreshCw className="size-3.5" />
                    {isArabic ? "إعادة المحاولة" : "Retry"}
                  </Button>
                ) : null}
              </div>
            ) : loading && categories.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                {isArabic ? "جارٍ تحميل التصنيفات..." : "Loading categories..."}
              </div>
            ) : (
              <>
                <CommandEmpty className="py-8 text-center text-xs text-muted-foreground">
                  {categories.length === 0
                    ? isArabic
                      ? "لا توجد تصنيفات مصروفات مفعّلة حالياً"
                      : "No active expense categories found"
                    : isArabic
                      ? "لا توجد تصنيفات مطابقة للبحث"
                      : "No matching categories"}
                </CommandEmpty>

                {value ? (
                  <>
                    <CommandItem
                      value="__clear__ مسح الاختيار"
                      onSelect={() => select("")}
                      className="mb-1 min-h-10 cursor-pointer gap-2.5 rounded-xl px-2.5 py-1.5 text-muted-foreground hover:text-foreground"
                    >
                      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                        <Tag className="size-3.5" />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-medium">
                        {isArabic ? "إلغاء اختيار التصنيف" : "Clear selection"}
                      </span>
                    </CommandItem>
                    <CommandSeparator className="my-1 bg-border/50" />
                  </>
                ) : null}

                {frequent.length > 0 ? (
                  <CommandGroup
                    heading={
                      <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-primary/80">
                        <Sparkles className="size-3" />
                        {isArabic ? "الأكثر استخداماً" : "Most used"}
                      </span>
                    }
                    className="mb-1 p-0 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-items]]:space-y-1"
                  >
                    {frequent.map(renderCategoryItem)}
                  </CommandGroup>
                ) : null}

                {frequent.length > 0 && regular.length > 0 ? (
                  <CommandSeparator className="my-1 bg-border/50" />
                ) : null}

                {regular.length > 0 ? (
                  <CommandGroup
                    heading={
                      frequent.length > 0 ? (
                        <span className="text-[10px] font-semibold text-muted-foreground">
                          {isArabic ? "بقية التصنيفات" : "Other categories"}
                        </span>
                      ) : undefined
                    }
                    className="p-0 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-items]]:space-y-1"
                  >
                    {regular.map(renderCategoryItem)}
                  </CommandGroup>
                ) : null}
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
