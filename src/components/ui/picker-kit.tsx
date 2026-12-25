import { useCallback, useEffect, useState, type ReactNode, type RefObject } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowDownAZ, Clock, Flame, Hash, TrendingUp, X, type LucideIcon } from "lucide-react";
import { PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * Picker kit — السلوك الموحد لكل القوائم المنسدلة في النظام
 * (منقول حرفياً من قائمة العملاء والموردين PartyPicker):
 *
 *  • الجوال (< 640px): القائمة تُفتح لوحةً ثابتة أعلى الشاشة مع خلفية معتمة
 *    وزر إغلاق، بدل منبثقة تقفز فوق/تحت الحقل وتغطيها لوحة المفاتيح.
 *  • سطح المكتب: منبثقة أسفل الحقل، ارتفاعها = أقل من الحد الأقصى والمساحة
 *    المتاحة فعلياً (`--radix-popover-content-available-height`)، وتنقلب للأعلى
 *    عند الحاجة. الرأس والفرز والبحث ثابتة، والقائمة وحدها تتمرر.
 *  • عجلة الفأرة لا تتسرب للصفحة/النافذة خلف القائمة (`onWheel` + overscroll-contain).
 *  • فرز محفوظ لكل شاشة (المسار + نوع القائمة) بحبوب فوق البحث:
 *    الأكثر استخداماً، آخر استخدام، حسب الرمز، الأعلى رصيداً، أبجدي.
 */

/* ------------------------------------------------------------------ */
/* Viewport                                                            */
/* ------------------------------------------------------------------ */

export function useIsCompactViewport() {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(max-width: 639px)");
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return compact;
}

/* ------------------------------------------------------------------ */
/* Surface: desktop popover / mobile fixed panel                       */
/* ------------------------------------------------------------------ */

export interface PickerSurfaceProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  compact: boolean;
  /** عنوان مخفي لقارئ الشاشة في لوحة الجوال. */
  title: string;
  isArabic: boolean;
  /** يُركَّز عند الفتح (حقل البحث عادةً). */
  focusRef?: RefObject<HTMLElement | null>;
  /** عرض المنبثقة على سطح المكتب. */
  widthClassName?: string;
  /** أقصى ارتفاع على سطح المكتب قبل تقييده بالمساحة المتاحة. */
  maxHeight?: string;
  /** جهة الفتح المفضلة على سطح المكتب (تتبدل تلقائياً عند ضيق المساحة). */
  side?: "top" | "bottom";
  className?: string;
  /** خصائص إضافية لعنصر المنبثقة (مثل سمة تخطي التنقل). */
  contentProps?: Record<string, unknown>;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  children: ReactNode;
}

/** يجب أن يُعرض داخل `<Popover>` بعد `<PopoverTrigger>`. */
export function PickerSurface({
  open,
  onOpenChange,
  compact,
  title,
  isArabic,
  focusRef,
  widthClassName = "w-[min(380px,calc(100vw-1rem))]",
  maxHeight = "32rem",
  side = "bottom",
  className,
  contentProps,
  onEscapeKeyDown,
  children,
}: PickerSurfaceProps) {
  const focus = (e: Event) => {
    e.preventDefault();
    focusRef?.current?.focus();
  };

  if (!compact) {
    return (
      <PopoverContent
        side={side}
        align={isArabic ? "end" : "start"}
        sideOffset={5}
        onOpenAutoFocus={focus}
        onEscapeKeyDown={onEscapeKeyDown}
        collisionPadding={{ top: 12, bottom: 12, left: 12, right: 12 }}
        sticky="always"
        avoidCollisions
        onWheel={(e) => e.stopPropagation()}
        style={{
          maxHeight: `min(${maxHeight}, var(--radix-popover-content-available-height, 70dvh))`,
        }}
        className={cn(
          "flex flex-col overflow-hidden rounded-2xl border-border/70 bg-popover p-0 shadow-2xl",
          widthClassName,
          className,
        )}
        {...contentProps}
      >
        {children}
      </PopoverContent>
    );
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[80] bg-black/40 backdrop-blur-[1px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={focus}
          onEscapeKeyDown={onEscapeKeyDown}
          onWheel={(e) => e.stopPropagation()}
          className="fixed inset-x-2 top-2 z-[81] flex max-h-[calc(100dvh-1rem)] flex-col overflow-hidden rounded-2xl border border-border/70 bg-popover text-popover-foreground shadow-2xl outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-top-4"
          dir={isArabic ? "rtl" : "ltr"}
          {...contentProps}
        >
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/* ------------------------------------------------------------------ */
/* Header                                                              */
/* ------------------------------------------------------------------ */

export interface PickerHeaderProps {
  icon?: ReactNode;
  title: ReactNode;
  subtitle: ReactNode;
  count: ReactNode;
  compact: boolean;
  isArabic: boolean;
  onClose: () => void;
  /** أصناف التدرج ولون الأيقونة (الافتراضي primary). */
  toneClassName?: string;
  iconClassName?: string;
}

export function PickerHeader({
  icon,
  title,
  subtitle,
  count,
  compact,
  isArabic,
  onClose,
  toneClassName = "from-primary/[0.12] via-primary/[0.05]",
  iconClassName = "rounded-full border-primary/15 bg-primary/10 text-primary",
}: PickerHeaderProps) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-gradient-to-b to-transparent px-3.5 py-2",
        toneClassName,
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {icon ? (
          <span
            className={cn(
              "grid size-9 shrink-0 place-items-center border [&_svg]:size-4.5",
              iconClassName,
            )}
          >
            {icon}
          </span>
        ) : null}
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold text-foreground">{title}</span>
          <span className="block truncate text-[11px] text-muted-foreground">{subtitle}</span>
        </span>
      </div>
      <span className="flex shrink-0 items-center gap-1.5">
        <span className="rounded-full border border-border/70 bg-background/80 px-2 py-1 font-mono text-[10px] font-medium tabular-nums text-muted-foreground">
          {count}
        </span>
        {compact && (
          <button
            type="button"
            onClick={onClose}
            className="grid size-8 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
            aria-label={isArabic ? "إغلاق" : "Close"}
          >
            <X className="size-4" />
          </button>
        )}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sorting                                                             */
/* ------------------------------------------------------------------ */

export type PickerSortId = "usage" | "recent" | "code" | "balance" | "name";

/** تظهر حبوب الفرز عندما تكفي الخيارات لأن يكون للفرز معنى. */
export const PICKER_SORT_MIN_OPTIONS = 6;

const SORT_ICONS: Record<PickerSortId, LucideIcon> = {
  usage: Flame,
  recent: Clock,
  code: Hash,
  balance: TrendingUp,
  name: ArrowDownAZ,
};

export function pickerSortLabel(id: PickerSortId, isArabic: boolean): string {
  switch (id) {
    case "usage":
      return isArabic ? "الأكثر استخداماً" : "Most used";
    case "recent":
      return isArabic ? "آخر استخدام" : "Recent";
    case "code":
      return isArabic ? "حسب الرمز" : "By code";
    case "balance":
      return isArabic ? "الأعلى رصيداً" : "Top balance";
    case "name":
      return isArabic ? "أبجدي" : "A–Z";
  }
}

const safeStorage = () => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

export type PickerUsageMap = Record<string, { c: number; t: number }>;
const usageKey = (entity: string) => `picker:usage:${entity}`;

function readUsage(entity: string): PickerUsageMap {
  const raw = safeStorage()?.getItem(usageKey(entity));
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** عدّاد الاستخدام على هذا الجهاز: يُقرأ عند الفتح ويُحدَّث عند كل اختيار. */
export function usePickerUsage(entity: string) {
  const [usage, setUsage] = useState<PickerUsageMap>({});
  const refresh = useCallback(() => setUsage(readUsage(entity)), [entity]);
  useEffect(refresh, [refresh]);
  const record = useCallback(
    (id: string) => {
      if (!id) return;
      const map = readUsage(entity);
      const prev = map[id];
      map[id] = { c: (prev?.c ?? 0) + 1, t: Date.now() };
      const next = Object.fromEntries(
        Object.entries(map)
          .sort((a, b) => b[1].t - a[1].t)
          .slice(0, 500),
      );
      safeStorage()?.setItem(usageKey(entity), JSON.stringify(next));
      setUsage(next);
    },
    [entity],
  );
  return { usage, record, refresh };
}

/**
 * الفرز المحفوظ لهذه الشاشة. المفتاح الافتراضي = نوع القائمة + المسار الحالي
 * (+ معرّف الحقل) فيختلف الفرز من شاشة لأخرى.
 */
export function usePickerSort(
  entity: string,
  fallback: PickerSortId,
  allowed: PickerSortId[],
  scope?: string,
) {
  const [path, setPath] = useState("");
  useEffect(() => {
    if (typeof window !== "undefined") setPath(window.location.pathname);
  }, []);
  const storageKey = `picker:sort:${scope ?? `${entity}:${path || "default"}`}`;
  const safeFallback = allowed.includes(fallback) ? fallback : (allowed[0] ?? "name");
  const [sort, setSortState] = useState<PickerSortId>(safeFallback);
  const allowedKey = allowed.join(",");
  useEffect(() => {
    const saved = safeStorage()?.getItem(storageKey) as PickerSortId | null;
    setSortState(saved && allowed.includes(saved) ? saved : safeFallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, safeFallback, allowedKey]);
  const setSort = useCallback(
    (next: PickerSortId) => {
      setSortState(next);
      safeStorage()?.setItem(storageKey, next);
    },
    [storageKey],
  );
  return [sort, setSort] as const;
}

export interface PickerSortAccessors<T> {
  id: (item: T) => string;
  name: (item: T) => string;
  code?: (item: T) => string | null | undefined;
  balance?: (item: T) => number | null | undefined;
  /** عدد استخدامات مسجّل في الخادم يُضاف لعدّاد الجهاز. */
  serverUsage?: (item: T) => number | null | undefined;
}

/** فرز مستقر: عند التعادل يبقى الترتيب الأصلي للقائمة. */
export function sortPickerItems<T>(
  items: T[],
  sort: PickerSortId,
  usage: PickerUsageMap,
  get: PickerSortAccessors<T>,
): T[] {
  const indexed = items.map((item, index) => ({ item, index }));
  const byName = (a: T, b: T) => (get.name(a) || "").localeCompare(get.name(b) || "", "ar");
  const count = (item: T) =>
    (usage[get.id(item)]?.c ?? 0) + (Number(get.serverUsage?.(item) ?? 0) || 0);
  const time = (item: T) => usage[get.id(item)]?.t ?? 0;
  const cmp = (a: T, b: T): number => {
    switch (sort) {
      case "usage":
        return count(b) - count(a) || time(b) - time(a);
      case "recent":
        return time(b) - time(a);
      case "code":
        return (get.code?.(a) ?? "").localeCompare(get.code?.(b) ?? "", "en", { numeric: true });
      case "balance":
        return (
          Math.abs(Number(get.balance?.(b) ?? 0) || 0) -
          Math.abs(Number(get.balance?.(a) ?? 0) || 0)
        );
      case "name":
        return byName(a, b);
    }
  };
  return indexed.sort((a, b) => cmp(a.item, b.item) || a.index - b.index).map((x) => x.item);
}

export interface PickerSortChipsProps {
  allowed: PickerSortId[];
  value: PickerSortId;
  onChange: (sort: PickerSortId) => void;
  isArabic: boolean;
  /** بعد تغيير الفرز: إعادة التمرير للأعلى وإرجاع التركيز للبحث. */
  onAfterChange?: () => void;
  labels?: Partial<Record<PickerSortId, string>>;
}

export function PickerSortChips({
  allowed,
  value,
  onChange,
  isArabic,
  onAfterChange,
  labels,
}: PickerSortChipsProps) {
  return (
    <div
      role="radiogroup"
      aria-label={isArabic ? "ترتيب القائمة" : "Sort list"}
      className="flex shrink-0 gap-1.5 overflow-x-auto overscroll-x-contain border-b border-border/60 px-2.5 py-2 [scrollbar-width:none]"
    >
      {allowed.map((sortId) => {
        const active = value === sortId;
        const Icon = SORT_ICONS[sortId];
        return (
          <button
            key={sortId}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onChange(sortId);
              onAfterChange?.();
            }}
            className={cn(
              "inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold transition",
              active
                ? "border-primary/40 bg-primary text-primary-foreground shadow-sm shadow-primary/20"
                : "border-border/70 bg-background/70 text-muted-foreground hover:border-primary/30 hover:text-foreground",
            )}
          >
            <Icon className="size-3" />
            {labels?.[sortId] ?? pickerSortLabel(sortId, isArabic)}
          </button>
        );
      })}
    </div>
  );
}

/** أصناف القائمة القابلة للتمرير داخل اللوحة (تملأ المساحة المتبقية فقط). */
export const PICKER_LIST_CLASS =
  "max-h-none min-h-0 flex-1 overscroll-contain p-1.5 custom-scrollbar";
/** أصناف Command حتى يتمدد داخل اللوحة المرنة. */
export const PICKER_COMMAND_CLASS = "flex min-h-0 flex-1 flex-col rounded-none bg-transparent";
