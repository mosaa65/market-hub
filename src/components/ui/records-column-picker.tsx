import * as React from "react";
import { Check, CheckCheck, Columns3, EyeOff, Lock, RotateCcw, Search, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { PickerSurface, useIsCompactViewport } from "@/components/ui/picker-kit";
import type { ColumnDefinition, ColumnVisibility } from "@/lib/records/column-registry";
import { useI18n } from "@/lib/i18n";

/**
 * "Visible columns" — مكون إظهار الأعمدة الموحد في النظام.
 *
 * المميزات:
 *  - فتح مرن بحسب المساحة المتاحة: يفتح للأعلى إذا كانت المساحة بالأسفل صغيرة،
 *    وللأسفل إذا كانت المساحة بالأعلى صغيرة، مع تقييد الارتفاع بمساحة الشاشة.
 *  - أقسام واضحة بعناوين بارزة (نص أبيض عريض على خلفية داكنة) مع شبكة ثنائية
 *    الأعمدة لسهولة المسح البصري.
 *  - إمكانية إظهار أو إخفاء قسم كامل دفعة واحدة، أو تبديل كل عمود على حدة،
 *    مع حماية الأعمدة الأساسية (Essential) بقفل يمنع إخفاءها.
 */
export interface RecordsColumnPickerProps {
  columns: ColumnDefinition[];
  visibility: ColumnVisibility;
  onToggle: (key: string) => void;
  onReset: () => void;
  className?: string;
}

export function RecordsColumnPicker({
  columns,
  visibility,
  onToggle,
  onReset,
  className,
}: RecordsColumnPickerProps) {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const [open, setOpen] = React.useState(false);
  const [preferredSide, setPreferredSide] = React.useState<"top" | "bottom">("bottom");
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  const groups = React.useMemo(() => {
    const map = new Map<string, ColumnDefinition[]>();
    for (const column of columns) {
      const key = isAr ? (column.groupAr ?? "") : (column.groupEn ?? "");
      const list = map.get(key) ?? [];
      list.push(column);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [columns, isAr]);

  const compact = useIsCompactViewport();
  const searchRef = React.useRef<HTMLInputElement>(null);
  const [query, setQuery] = React.useState("");
  const showSearch = columns.length > 6;
  const visibleCount = columns.filter((column) => visibility[column.key]).length;

  React.useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    if (typeof window !== "undefined" && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      setPreferredSide(spaceBelow < 360 && spaceAbove > spaceBelow ? "top" : "bottom");
    }
  }, [open]);

  const filteredGroups = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return groups;
    return groups
      .map(
        ([group, items]) =>
          [
            group,
            items.filter((column) =>
              `${column.labelAr} ${column.labelEn} ${group}`.toLowerCase().includes(q),
            ),
          ] as [string, ColumnDefinition[]],
      )
      .filter(([, items]) => items.length > 0);
  }, [groups, query]);

  const toggleGroup = (items: ColumnDefinition[], showAll: boolean) => {
    for (const col of items) {
      if (col.essential) continue;
      const current = Boolean(visibility[col.key]);
      if (showAll && !current) onToggle(col.key);
      if (!showAll && current) onToggle(col.key);
    }
  };

  const allToggleable = columns.filter((c) => !c.essential);
  const allVisible = allToggleable.every((c) => Boolean(visibility[c.key]));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          className={cn(
            "inline-flex size-9 shrink-0 items-center justify-center gap-1.5 rounded-full border text-xs font-medium shadow-[var(--shadow-control)] backdrop-blur-xl transition-colors sm:h-9 sm:w-auto sm:px-3",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-95",
            open
              ? "border-primary/45 bg-primary/12 text-primary"
              : "border-border/70 bg-surface/55 text-muted-foreground hover:border-primary/30 hover:bg-surface/85 hover:text-foreground",
            className,
          )}
          aria-label={t("records.columns")}
          title={t("records.columns")}
          aria-haspopup="dialog"
          aria-expanded={open}
        >
          <Columns3 className="size-3.5" aria-hidden />
          <span className="hidden sm:inline">{t("records.columns")}</span>
          <span className="hidden font-mono text-[10px] text-muted-foreground sm:inline">
            {visibleCount}/{columns.length}
          </span>
        </button>
      </PopoverTrigger>

      <PickerSurface
        open={open}
        onOpenChange={setOpen}
        compact={compact}
        side={preferredSide}
        title={t("records.columns.title")}
        isArabic={isAr}
        focusRef={showSearch ? searchRef : undefined}
        widthClassName="w-[min(30rem,calc(100vw-1rem))]"
        maxHeight="42rem"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-surface/50 px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-xs font-bold text-foreground">{t("records.columns.title")}</p>
              <span className="rounded-full bg-primary/12 px-2 py-0.5 font-mono text-[10px] font-bold text-primary">
                {visibleCount}/{columns.length}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
              {t("records.columns.hint")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {allToggleable.length > 0 && (
              <button
                type="button"
                onClick={() => toggleGroup(columns, !allVisible)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border/60 bg-background/70 px-2 py-1 text-[11px] font-semibold text-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
              >
                {allVisible ? (
                  <EyeOff className="size-3" aria-hidden />
                ) : (
                  <CheckCheck className="size-3" aria-hidden />
                )}
                <span>
                  {allVisible
                    ? isAr
                      ? "إخفاء الكل"
                      : "Hide all"
                    : isAr
                      ? "إظهار الكل"
                      : "Show all"}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onReset}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-surface-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <RotateCcw className="size-3" aria-hidden />
              {t("records.columns.reset")}
            </button>
            {compact ? (
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={isAr ? "إغلاق" : "Close"}
                className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            ) : null}
          </div>
        </div>

        {showSearch ? (
          <div className="shrink-0 border-b border-border/60 px-3 py-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={isAr ? "ابحث عن عمود أو قسم…" : "Search columns or sections…"}
                className="h-8 w-full rounded-lg border border-border/70 bg-surface/60 ps-8 pe-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              />
            </div>
          </div>
        ) : null}

        <div
          className="min-h-0 flex-1 touch-pan-y space-y-2.5 overflow-y-auto overscroll-contain p-2.5 custom-scrollbar"
          onWheel={(event) => event.stopPropagation()}
          onTouchMove={(event) => event.stopPropagation()}
          data-testid="records-column-picker-list"
        >
          {filteredGroups.length === 0 ? (
            <p className="px-2 py-8 text-center text-xs text-muted-foreground">
              {isAr ? "لا يوجد عمود مطابق" : "No matching column"}
            </p>
          ) : null}
          {filteredGroups.map(([group, items]) => {
            const toggleable = items.filter((c) => !c.essential);
            const groupAllVisible =
              toggleable.length > 0 && toggleable.every((c) => Boolean(visibility[c.key]));
            const groupVisibleCount = items.filter((c) => Boolean(visibility[c.key])).length;

            return (
              <div
                key={group || "__default"}
                className="overflow-hidden rounded-xl border border-border/70 bg-card/50 shadow-xs"
              >
                <div className="flex items-center justify-between gap-2 bg-slate-800 px-3 py-2 dark:bg-slate-900">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-xs font-extrabold tracking-wide text-white">
                      {group || (isAr ? "أعمدة عامة" : "General columns")}
                    </span>
                    <span className="rounded-full bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                      {groupVisibleCount}/{items.length}
                    </span>
                  </div>
                  {toggleable.length > 0 && (
                    <button
                      type="button"
                      onClick={() => toggleGroup(items, !groupAllVisible)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white/15 px-2 py-0.5 text-[10px] font-bold text-white transition-colors hover:bg-white/25"
                    >
                      {groupAllVisible ? (
                        <>
                          <EyeOff className="size-3" aria-hidden />
                          <span>{isAr ? "إخفاء القسم" : "Hide all"}</span>
                        </>
                      ) : (
                        <>
                          <CheckCheck className="size-3" aria-hidden />
                          <span>{isAr ? "إظهار القسم" : "Show all"}</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-1 p-1.5 sm:grid-cols-2">
                  {items.map((column) => {
                    const visible = Boolean(visibility[column.key]);
                    const label = isAr ? column.labelAr : column.labelEn;
                    return (
                      <button
                        key={column.key}
                        type="button"
                        role="switch"
                        aria-checked={visible}
                        disabled={column.essential}
                        onClick={() => onToggle(column.key)}
                        title={column.essential ? t("records.columns.locked") : label}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-start text-xs transition-colors",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                          column.essential
                            ? "cursor-default border-transparent bg-muted/40 opacity-75"
                            : visible
                              ? "cursor-pointer border-primary/25 bg-primary/8 font-semibold text-foreground hover:bg-primary/12"
                              : "cursor-pointer border-transparent text-muted-foreground hover:bg-surface-2 hover:text-foreground",
                        )}
                      >
                        <span
                          className={cn(
                            "grid size-4 shrink-0 place-items-center rounded border transition-colors",
                            visible
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background",
                          )}
                          aria-hidden
                        >
                          {visible ? <Check className="size-3" /> : null}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{label}</span>
                        {column.essential ? (
                          <Lock className="size-3 shrink-0 text-muted-foreground/70" aria-hidden />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </PickerSurface>
    </Popover>
  );
}
