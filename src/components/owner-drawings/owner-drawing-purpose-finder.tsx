import * as React from "react";
import { ArrowDown, ArrowUp, Check, CornerDownLeft, Search, SearchX } from "lucide-react";

import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import {
  OWNER_DRAWING_PURPOSES,
  OWNER_DRAWING_PURPOSE_META,
  type OwnerDrawingPurpose,
} from "@/lib/owner-drawings/purposes";
import {
  OwnerDrawingPurposeAvatar,
  purposeVisual,
} from "@/components/owner-drawings/owner-drawing-purpose-icon";

/**
 * OwnerDrawingPurposeFinder — باحث أغراض السحب الشخصي بنفس تصميم وسرعة
 * `ExpenseCategoryFinder` وباحث أصناف المبيعات والأرصدة الافتتاحية:
 *
 *   • حقل بحث واحد دائم أعلى المستند، النتائج تنسدل فورًا مع أيقونات وألوان مميزة.
 *   • ↑/↓ للتنقل، Enter لاختيار الغرض، Esc للإغلاق/المسح، Tab للانتقال لحقل المبلغ.
 *   • Enter في حقل بحث فارغ والقائمة مغلقة ينقل التركيز لمصدر الصرف (إكمال بلا فأرة).
 */
export interface OwnerDrawingPurposeFinderProps {
  selectedPurpose: OwnerDrawingPurpose | null;
  isRtl: boolean;
  disabled?: boolean;
  onPick: (purpose: OwnerDrawingPurpose) => void;
  onTabForward?: () => void;
  onEmptyEnter?: () => void;
  inputRef?: React.Ref<HTMLInputElement>;
  className?: string;
}

export function OwnerDrawingPurposeFinder({
  selectedPurpose,
  isRtl,
  disabled,
  onPick,
  onTabForward,
  onEmptyEnter,
  inputRef: externalInputRef,
  className,
}: OwnerDrawingPurposeFinderProps) {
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

  const matches = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [...OWNER_DRAWING_PURPOSES];
    return OWNER_DRAWING_PURPOSES.filter((purpose) => {
      const meta = OWNER_DRAWING_PURPOSE_META[purpose];
      return fuzzyMatch([meta.ar, meta.en, meta.hintAr, meta.hintEn, purpose].join(" "), q);
    });
  }, [query]);

  React.useEffect(() => {
    setActiveIndex((i) => (i >= matches.length ? Math.max(0, matches.length - 1) : i));
  }, [matches.length]);

  React.useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-option-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open, matches.length]);

  const pick = React.useCallback(
    (purpose: OwnerDrawingPurpose) => {
      onPick(purpose);
      setQuery("");
      setOpen(false);
      setActiveIndex(0);
    },
    [onPick],
  );

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (["Enter", "ArrowDown", "ArrowUp", "Escape"].includes(event.key)) {
      event.stopPropagation();
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex((i) => Math.min(i + 1, Math.max(0, matches.length - 1)));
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
      const target = matches[activeIndex] ?? matches[0];
      if (target) pick(target);
      return;
    }
    if (event.key === "Tab" && !event.shiftKey && onTabForward) {
      event.preventDefault();
      setOpen(false);
      onTabForward();
    }
  }

  const placeholder = selectedPurpose
    ? isRtl
      ? "ابحث لتغيير غرض السحب… ( F2 )"
      : "Search to change purpose… ( F2 )"
    : isRtl
      ? "ابحث عن غرض السحب (مصروف البيت، سكن، تعليم، علاج…) ( F2 )"
      : "Search drawing purpose (household, housing, education…) ( F2 )";

  const optionId = (index: number) => `drawing-purpose-option-${index}`;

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
          data-drawing-finder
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
          aria-controls="drawing-purpose-results"
          aria-autocomplete="list"
          aria-activedescendant={open && matches[activeIndex] ? optionId(activeIndex) : undefined}
          aria-label={placeholder}
          placeholder={placeholder}
          autoComplete="off"
          className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
        />
        <span className="hidden shrink-0 rounded-md border border-border/60 bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
          {query
            ? `${toSystemDigits(matches.length)} / ${toSystemDigits(OWNER_DRAWING_PURPOSES.length)}`
            : toSystemDigits(OWNER_DRAWING_PURPOSES.length)}
        </span>
        <kbd className="hidden shrink-0 items-center gap-0.5 rounded-md border border-border/70 bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline-flex">
          <CornerDownLeft className="size-2.5" />
          {isRtl ? (selectedPurpose ? "تبديل" : "إضافة") : selectedPurpose ? "swap" : "add"}
        </kbd>
      </div>

      {open && (
        <div
          onMouseDown={(e) => e.preventDefault()}
          className="absolute inset-x-0 top-[calc(100%+6px)] z-30 origin-top overflow-hidden rounded-xl border border-border/80 bg-popover/98 shadow-2xl backdrop-blur-xl animate-in fade-in-0 zoom-in-[0.98] slide-in-from-top-1 duration-150"
        >
          {matches.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 px-4 py-6 text-center animate-in fade-in-0 zoom-in-95 duration-200">
              <span className="grid size-10 place-items-center rounded-full bg-muted/70 text-muted-foreground ring-1 ring-border/60">
                <SearchX className="size-4.5" />
              </span>
              <p className="text-xs font-semibold text-foreground">
                {isRtl ? "لا يوجد غرض مطابق للبحث" : "No matching purpose"}
              </p>
              <button
                type="button"
                onClick={() => pick("OTHER")}
                className="mt-1 inline-flex items-center gap-1 rounded-full border border-border/70 bg-surface px-3 py-1 text-[11px] font-bold text-primary transition hover:bg-primary/10"
              >
                {isRtl ? "اختيار «أخرى»" : 'Select "Other"'}
              </button>
            </div>
          ) : (
            <ul
              ref={listRef}
              id="drawing-purpose-results"
              role="listbox"
              aria-label={isRtl ? "أغراض المسحوبات" : "Drawing purposes"}
              onWheel={(e) => e.stopPropagation()}
              className="max-h-[min(22rem,50dvh)] overflow-y-auto overscroll-contain p-1.5 custom-scrollbar"
            >
              {matches.map((purpose, index) => {
                const meta = OWNER_DRAWING_PURPOSE_META[purpose];
                const visual = purposeVisual(purpose);
                const active = index === activeIndex;
                const isSelected = selectedPurpose === purpose;
                return (
                  <li
                    key={purpose}
                    id={optionId(index)}
                    data-option-index={index}
                    role="option"
                    aria-selected={active}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(purpose)}
                    style={index < 8 ? { animationDelay: `${index * 16}ms` } : undefined}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors animate-in fade-in-0 slide-in-from-top-1 fill-mode-both duration-150",
                      active ? "bg-primary/10" : "hover:bg-surface-2/70",
                    )}
                  >
                    <OwnerDrawingPurposeAvatar
                      purpose={purpose}
                      className={cn(
                        "size-9 transition-transform duration-150",
                        active && "scale-105 ring-2 ring-primary/35",
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {isRtl ? meta.ar : meta.en}
                        </span>
                        {isSelected ? (
                          <span
                            className={cn(
                              "inline-flex shrink-0 items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[9px] font-bold",
                              visual.tint,
                            )}
                          >
                            <Check className="size-2.5" />
                            {isRtl ? "مختار" : "Selected"}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {isRtl ? meta.hintAr : meta.hintEn}
                      </p>
                    </div>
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
              {isRtl ? "اختيار البند" : "select"}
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
