import * as React from "react";
import { Check, Columns3, Lock, RotateCcw, Search, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { PickerSurface, useIsCompactViewport } from "@/components/ui/picker-kit";
import type { ColumnDefinition, ColumnVisibility } from "@/lib/records/column-registry";
import { useI18n } from "@/lib/i18n";

/**
 * "Visible columns" — one picker for every records screen (plan §9.1).
 *
 * It is driven entirely by a `ColumnRegistry`, so a screen supplies data and
 * nothing else. Three behaviours are enforced here rather than trusted to the
 * caller:
 *
 *  - Essential columns render locked with a padlock and cannot be switched off,
 *    so "hide the name column" is not a state the app can reach.
 *  - Reset restores the registry defaults and clears the stored preference.
 *  - The panel is a Popover (not a modal), because choosing columns is a
 *    side-task: the list must stay visible while you toggle a field.
 *
 * التمرير (إصلاح emad-fi-98): كانت القائمة بارتفاع ثابت `60vh` داخل منبثقة
 * بلا حدّ لارتفاعها، فإذا فُتحت قرب أسفل الشاشة خرج جزؤها السفلي عن الشاشة
 * ولم تتمرر العجلة داخلها. الآن تستخدم المنبثقة نفس سطح القوائم الموحّد
 * (`PickerSurface`): ارتفاعها مقيّد بالمساحة المتاحة فعلياً، الرأس والبحث
 * ثابتان والقائمة وحدها تتمرر، وعجلة الفأرة واللمس لا يتسربان للصفحة.
 * وعلى الجوال تُفتح لوحةً ثابتة أعلى الشاشة. ومع كثرة الأعمدة يظهر حقل بحث.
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
  const showSearch = columns.length > 8;
  const visibleCount = columns.filter((column) => visibility[column.key]).length;

  React.useEffect(() => {
    if (!open) setQuery("");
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

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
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
        title={t("records.columns.title")}
        isArabic={isAr}
        focusRef={showSearch ? searchRef : undefined}
        widthClassName="w-[min(20rem,calc(100vw-1rem))]"
        maxHeight="34rem"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-border/60 px-3 py-2">
          <div className="min-w-0">
            <p className="text-xs font-bold">{t("records.columns.title")}</p>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
              {t("records.columns.hint")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onReset}
              className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-surface-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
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
          <div className="shrink-0 border-b border-border/60 p-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={isAr ? "ابحث عن عمود…" : "Search columns…"}
                className="h-8 w-full rounded-lg border border-border/70 bg-surface/60 ps-8 pe-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              />
            </div>
          </div>
        ) : null}

        <div
          className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain p-1.5 custom-scrollbar"
          onWheel={(event) => event.stopPropagation()}
          onTouchMove={(event) => event.stopPropagation()}
          data-testid="records-column-picker-list"
        >
          {filteredGroups.length === 0 ? (
            <p className="px-2 py-6 text-center text-[11px] text-muted-foreground">
              {isAr ? "لا يوجد عمود مطابق" : "No matching column"}
            </p>
          ) : null}
          {filteredGroups.map(([group, items]) => (
            <div key={group || "__default"} className="mb-2 last:mb-0">
              {group ? (
                <div className="sticky top-0 z-[1] bg-popover/95 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground backdrop-blur">
                  {group}
                </div>
              ) : null}
              <div className="space-y-0.5">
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
                        "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-start text-xs transition-colors",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                        column.essential
                          ? "cursor-default opacity-70"
                          : "hover:bg-surface-2 cursor-pointer",
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-4 shrink-0 place-items-center rounded border transition-colors",
                          visible
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border",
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
          ))}
        </div>
      </PickerSurface>
    </Popover>
  );
}
