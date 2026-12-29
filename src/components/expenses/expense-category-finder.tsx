import * as React from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CornerDownLeft,
  Landmark,
  Search,
  SearchX,
  Settings2,
} from "lucide-react";
import { Link } from "@tanstack/react-router";

import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import { FinderLoadingRows } from "@/components/documents/finder-loading-rows";
import { CategoryAvatar } from "@/components/expenses/expense-category-picker";
import type { ExpenseLookupCategory } from "@/lib/expenses/types";

/**
 * ExpenseCategoryFinder — إضافة بنود المصروف بالبحث، بنفس محرّك وشكل باحث
 * الأصناف في إنشاء فاتورة المبيعات والأرصدة الافتتاحية:
 *
 *   • حقل واحد دائم أعلى المستند، والنتائج تنسدل تحته (أقرب ٥٠ ثم تحميل تدريجي).
 *   • ↑/↓ للتنقل، Enter يضيف البند، Esc يغلق، Tab ينتقل إلى أول بند.
 *   • Enter في بحث فارغ والقائمة مغلقة يقفز إلى مصدر الصرف (إكمال المستند بلا فأرة).
 *   • كل بند بأيقونته ولونه الثابتين (كهرباء، إيجار، وقود…) وشارة حسابه.
 *   • بلا كتابة تظهر البنود الأكثر استخدامًا أولًا.
 */
export interface ExpenseCategoryFinderProps {
  categories: ExpenseLookupCategory[];
  isRtl: boolean;
  disabled?: boolean;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  onPick: (category: ExpenseLookupCategory) => void;
  onTabForward?: () => void;
  /** Enter في حقل فارغ (والقائمة مغلقة): الانتقال لما بعد البنود. */
  onEmptyEnter?: () => void;
  inputRef?: React.Ref<HTMLInputElement>;
  limit?: number;
  className?: string;
}

function displayName(category: ExpenseLookupCategory, isRtl: boolean) {
  return (
    (isRtl ? category.name_ar || category.name : category.name || category.name_ar) ?? ""
  ).trim();
}

export function ExpenseCategoryFinder({
  categories,
  isRtl,
  disabled,
  loading = false,
  error = false,
  onRetry,
  onPick,
  onTabForward,
  onEmptyEnter,
  inputRef: externalInputRef,
  limit = 50,
  className,
}: ExpenseCategoryFinderProps) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const setInputRef = React.useCallback(
    (el: HTMLInputElement | null) => {
      inputRef.current = el;
      if (typeof externalInputRef === "function") externalInputRef(el);
      else if (externalInputRef)
        (externalInputRef as React.MutableRefObject<HTMLInputElement | null>).current = el;
    },
    [externalInputRef],
  );
  const listRef = React.useRef<HTMLUListElement | null>(null);
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [visibleLimit, setVisibleLimit] = React.useState(limit);

  /** الأكثر استخدامًا أولًا، ثم المربوط بحساب، ثم ترتيب الإعداد. */
  const ordered = React.useMemo(
    () =>
      [...categories].sort(
        (a, b) =>
          Number(b.usage_count ?? 0) - Number(a.usage_count ?? 0) ||
          Number(Boolean(b.account_id)) - Number(Boolean(a.account_id)) ||
          Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0),
      ),
    [categories],
  );

  const matches = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter((category) =>
      fuzzyMatch(
        [
          category.name_ar,
          category.name,
          category.account_code,
          category.account_name_ar,
          category.account_name,
        ]
          .filter(Boolean)
          .join(" "),
        q,
      ),
    );
  }, [ordered, query]);

  React.useEffect(() => setVisibleLimit(limit), [query, limit, open]);
  const results = React.useMemo(() => matches.slice(0, visibleLimit), [matches, visibleLimit]);

  React.useEffect(() => {
    setActiveIndex((i) => (i >= results.length ? Math.max(0, results.length - 1) : i));
  }, [results.length]);

  React.useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-option-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open, results.length]);

  const pick = React.useCallback(
    (category: ExpenseLookupCategory) => {
      onPick(category);
      setQuery("");
      setOpen(false);
      setActiveIndex(0);
    },
    [onPick],
  );

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (["Enter", "ArrowDown", "ArrowUp", "Escape"].includes(event.key)) event.stopPropagation();

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex((i) => {
        const next = Math.min(i + 1, Math.max(0, matches.length - 1));
        if (next >= visibleLimit - 4 && visibleLimit < matches.length) {
          setVisibleLimit((v) => Math.min(matches.length, v + limit));
        }
        return next;
      });
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (open) setOpen(false);
      else setQuery("");
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (!query.trim() && !open && onEmptyEnter) {
        onEmptyEnter();
        return;
      }
      if (!open) {
        setOpen(true);
        return;
      }
      const target = results[activeIndex] ?? results[0];
      if (target) pick(target);
      return;
    }
    if (event.key === "Tab" && !event.shiftKey && onTabForward) {
      event.preventDefault();
      setOpen(false);
      onTabForward();
    }
  }

  const placeholder = isRtl
    ? "ابحث عن بند المصروف بالاسم أو رمز الحساب… ( / )"
    : "Search expense item by name or account code… ( / )";
  const optionId = (index: number) => `expense-finder-option-${index}`;

  return (
    <div className={cn("relative", className)}>
      <div
        className={cn(
          "flex h-11 items-center gap-2.5 rounded-xl border bg-surface px-3.5 transition",
          open
            ? "border-primary/60 ring-4 ring-primary/10"
            : "border-border/80 hover:border-border",
          disabled && "opacity-60",
        )}
      >
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={setInputRef}
          data-document-finder=""
          data-form-nav-skip
          data-expense-finder
          value={query}
          disabled={disabled}
          dir={isRtl ? "rtl" : "ltr"}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIndex(0);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={handleKeyDown}
          role="combobox"
          aria-expanded={open}
          aria-controls="expense-finder-results"
          aria-autocomplete="list"
          aria-activedescendant={open && results[activeIndex] ? optionId(activeIndex) : undefined}
          aria-label={placeholder}
          placeholder={placeholder}
          autoComplete="off"
          className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
        />
        {query ? (
          <span className="hidden shrink-0 rounded-md border border-border/60 bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
            {toSystemDigits(results.length)} / {toSystemDigits(matches.length)}
          </span>
        ) : (
          <span className="hidden shrink-0 rounded-md border border-border/60 bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
            {toSystemDigits(categories.length)}
          </span>
        )}
        <kbd className="hidden shrink-0 items-center gap-0.5 rounded-md border border-border/70 bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline-flex">
          <CornerDownLeft className="size-2.5" />
          {isRtl ? "إضافة" : "add"}
        </kbd>
      </div>

      {open && (
        <div
          onMouseDown={(e) => e.preventDefault()}
          className="absolute inset-x-0 top-[calc(100%+6px)] z-30 origin-top overflow-hidden rounded-xl border border-border/80 bg-popover/98 shadow-2xl backdrop-blur-xl animate-in fade-in-0 zoom-in-[0.98] slide-in-from-top-1 duration-150"
        >
          {results.length === 0 && loading ? (
            <FinderLoadingRows
              isRtl={isRtl}
              label={isRtl ? "جارٍ تحميل بنود المصروفات…" : "Loading expense items…"}
            />
          ) : results.length === 0 && error ? (
            <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
              <span className="grid size-10 place-items-center rounded-full bg-rose-500/10 text-rose-600 ring-1 ring-rose-500/20">
                <AlertCircle className="size-4.5" />
              </span>
              <p className="text-xs font-semibold text-foreground">
                {isRtl ? "تعذّر تحميل بنود المصروفات" : "Could not load expense items"}
              </p>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="rounded-full border border-border/70 bg-surface px-3 py-1 text-[11px] font-bold text-primary hover:bg-primary/10"
                >
                  {isRtl ? "إعادة المحاولة" : "Retry"}
                </button>
              )}
            </div>
          ) : results.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 px-4 py-6 text-center animate-in fade-in-0 zoom-in-95 duration-200">
              <span className="grid size-10 place-items-center rounded-full bg-muted/70 text-muted-foreground ring-1 ring-border/60">
                <SearchX className="size-4.5" />
              </span>
              <p className="text-xs font-semibold text-foreground">
                {isRtl ? "لا يوجد بند مطابق" : "No matching expense item"}
              </p>
              <Link
                to="/expenses/setup"
                search={{
                  section: "categories",
                  create: false,
                  costCenterId: undefined,
                  categoryId: undefined,
                }}
                className="mt-1 inline-flex items-center gap-1 rounded-full border border-border/70 bg-surface px-3 py-1 text-[11px] font-bold text-primary hover:bg-primary/10"
              >
                <Settings2 className="size-3" />
                {isRtl ? "إدارة بنود المصروفات" : "Manage expense items"}
              </Link>
            </div>
          ) : (
            <ul
              ref={listRef}
              id="expense-finder-results"
              role="listbox"
              aria-label={isRtl ? "بنود المصروفات" : "Expense items"}
              onWheel={(e) => e.stopPropagation()}
              onScroll={(e) => {
                const el = e.currentTarget;
                if (
                  visibleLimit < matches.length &&
                  el.scrollTop + el.clientHeight >= el.scrollHeight - 48
                ) {
                  setVisibleLimit((v) => Math.min(matches.length, v + limit));
                }
              }}
              className="max-h-[min(22rem,50dvh)] overflow-y-auto overscroll-contain p-1.5 custom-scrollbar"
            >
              {results.map((category, index) => {
                const active = index === activeIndex;
                const name = displayName(category, isRtl);
                const accountName = isRtl
                  ? category.account_name_ar || category.account_name
                  : category.account_name || category.account_name_ar;
                const mapped = Boolean(category.account_id);
                const uses = Number(category.usage_count ?? 0);
                return (
                  <li
                    key={category.id}
                    id={optionId(index)}
                    data-option-index={index}
                    role="option"
                    aria-selected={active}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(category)}
                    style={index < 8 ? { animationDelay: `${index * 18}ms` } : undefined}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors animate-in fade-in-0 slide-in-from-top-1 fill-mode-both duration-200",
                      active ? "bg-primary/10" : "hover:bg-surface-2/70",
                    )}
                  >
                    <CategoryAvatar
                      name={name}
                      category={category}
                      className={cn(
                        "size-9 transition-transform duration-200",
                        active && "scale-105 ring-2 ring-primary/40",
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {name}
                        </span>
                        {mapped && category.account_code ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-primary/20 bg-primary/[0.07] px-1 font-mono text-[10px] text-primary [unicode-bidi:isolate]">
                            <Landmark className="size-2.5" />
                            {category.account_code}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {mapped ? (
                          accountName || (isRtl ? "حساب مصروف مرتبط" : "Linked expense account")
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400">
                            <AlertCircle className="size-3" />
                            {isRtl
                              ? "غير مربوط بحساب — يُرسل للاعتماد فقط"
                              : "Not linked — approval only"}
                          </span>
                        )}
                      </div>
                    </div>
                    {uses > 0 && (
                      <span className="shrink-0 text-end text-[10px] text-muted-foreground">
                        <span className="block font-mono text-xs font-bold tabular-nums text-foreground">
                          {toSystemDigits(uses)}
                        </span>
                        {isRtl ? "استخدام" : "uses"}
                      </span>
                    )}
                    {active && (
                      <CornerDownLeft className="size-3.5 shrink-0 text-primary" aria-hidden />
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/30 px-3 py-1.5 text-[10px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <ArrowUp className="size-2.5" />
              <ArrowDown className="size-2.5" />
              {isRtl ? "تنقّل" : "move"}
            </span>
            <span className="inline-flex items-center gap-1">
              <CornerDownLeft className="size-2.5" />
              {isRtl ? "إضافة البند" : "add line"}
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border/70 bg-surface px-1">Esc</kbd>
              {isRtl ? "إغلاق" : "close"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
