/**
 * Vortex OmniSearch — البحث الشامل في رأس الصفحة (Ctrl/⌘ + K).
 *
 * - يفهم نية المستخدم (رقم فاتورة، هاتف، باركود، بادئة «عميل …»، «#»، «>») ولا يستعلم
 *   إلا ما يلزم، ويرتّب النتائج حسب جودة التطابق والنية وما اعتاد المستخدم فتحه.
 * - ذاكرة نتائج قصيرة: الرجوع بـ Backspace أو تكرار البحث فوري بلا شبكة.
 * - بطاقات الواجهات بأيقونات وألوان القائمة الجانبية نفسها، في دوائر.
 * - ثلاثة أحجام (صغير، قياسي، موسّع) مثل الحاسبة، تُحفظ لكل مستخدم.
 * - تنقّل كامل بالأسهم في الشبكة، Tab بين النطاقات، Enter يفتح ثم يترك الحقل
 *   (blur) حتى لا تُكتب اختصارات الواجهة التالية في حقل البحث.
 */
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUpLeft,
  Clock3,
  CornerDownLeft,
  History,
  LayoutGrid,
  Maximize2,
  Package,
  Rows3,
  Search,
  Sparkles,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { useBreakpoint } from "@/design/breakpoints";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { useModules } from "@/lib/modules";
import { useMillingMode, isRouteVisibleByMillingMode } from "@/lib/milling-mode";
import { canAccessRoute } from "@/lib/route-access";
import { cn } from "@/lib/utils";
import { searchRoutes, type RouteSearchEntry } from "@/lib/navigation";
import { normalizeSearchText } from "@/lib/navigation/route-search";
import { routeIcon, routeCategoryLabel } from "@/lib/navigation/route-icons";
import {
  OMNI_SCOPES,
  OmniResultCache,
  SCOPE_CATEGORIES,
  detectOmniIntent,
  frecencyBoost,
  matchQuality,
  moveInGrid,
  primaryCategory,
  rankResults,
  recordFrecency,
  type FrecencyStore,
  type GridKey,
  type OmniCategory,
  type OmniIntent,
  type OmniScope,
} from "@/lib/search/omnisearch-intent";
import { useOmnisearchTones } from "@/components/omnisearch/use-omnisearch-tones";
import {
  fetchOmniRecords,
  isAbortError,
  type OmniRecord,
} from "@/components/omnisearch/omnisearch-data";
import { omniStorage, OMNI_SIZES, type OmniSize } from "@/components/omnisearch/omnisearch-storage";
import type { SidebarTone } from "@/components/navigation/sidebar-theme";

const DEBOUNCE_MS = 140;
const recordCache = new OmniResultCache<OmniRecord[]>(40, 45_000);

/** معرف الواجهة التي تمثّل كل فئة بيانات (لونها وأيقونتها من القائمة الجانبية). */
const CATEGORY_ROUTE: Record<Exclude<OmniCategory, "nav">, string> = {
  invoice: "sales",
  purchase: "purchases",
  product: "products",
  customer: "customers",
  supplier: "suppliers",
  employee: "hr-employees",
};

const CATEGORY_LABEL: Record<OmniCategory, [string, string]> = {
  invoice: ["فواتير البيع", "Sales invoices"],
  purchase: ["فواتير الشراء", "Purchase invoices"],
  product: ["الأصناف", "Products"],
  customer: ["العملاء", "Customers"],
  supplier: ["الموردون", "Suppliers"],
  employee: ["الموظفون", "Employees"],
  nav: ["الواجهات", "Pages"],
};

const CATEGORY_SINGULAR: Record<OmniCategory, [string, string]> = {
  invoice: ["فاتورة بيع", "a sales invoice"],
  purchase: ["فاتورة شراء", "a purchase invoice"],
  product: ["صنف", "a product"],
  customer: ["عميل", "a customer"],
  supplier: ["مورد", "a supplier"],
  employee: ["موظف", "an employee"],
  nav: ["واجهة", "a page"],
};

const SCOPE_META: Record<OmniScope, { ar: string; en: string; routeId: string | null }> = {
  all: { ar: "الكل", en: "All", routeId: null },
  invoices: { ar: "الفواتير", en: "Invoices", routeId: "sales" },
  parties: { ar: "العملاء والموردون", en: "Parties", routeId: "customers" },
  products: { ar: "الأصناف", en: "Products", routeId: "products" },
  employees: { ar: "الموظفون", en: "Employees", routeId: "hr-employees" },
  nav: { ar: "الواجهات", en: "Pages", routeId: null },
};

const SIGNAL_LABEL: Partial<Record<OmniIntent["signal"], [string, string]>> = {
  "document-number": ["رقم مستند", "document number"],
  phone: ["رقم هاتف", "phone number"],
  barcode: ["باركود", "barcode"],
  "short-number": ["رقم", "number"],
};

const PINNED_ROUTE_IDS = ["sales-invoice", "purchase-invoice", "pos", "purchase-pos"];

/* ───────────────────────────── helpers ───────────────────────────── */

/** يميّز الجزء المطابق من النص مع احترام التطبيع العربي (أ=ا، ة=ه…). */
function Highlight({ text, term }: { text: string; term: string }) {
  const needle = normalizeSearchText(term);
  if (!needle || !text) return <>{text}</>;
  let norm = "";
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const n = /\s/.test(ch) ? " " : normalizeSearchText(ch);
    for (let k = 0; k < n.length; k++) {
      norm += n[k];
      map.push(i);
    }
  }
  let idx = norm.indexOf(needle);
  let len = needle.length;
  if (idx === -1) {
    const token = needle.split(" ").sort((a, b) => b.length - a.length)[0];
    if (!token || token.length < 2) return <>{text}</>;
    idx = norm.indexOf(token);
    len = token.length;
    if (idx === -1) return <>{text}</>;
  }
  const start = map[idx];
  const end = map[idx + len - 1] + 1;
  return (
    <>
      {text.slice(0, start)}
      <mark className="rounded-[3px] bg-primary/20 text-foreground">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

function ToneDisc({
  icon: Icon,
  tone,
  className,
  iconClassName,
  active,
}: {
  icon: LucideIcon;
  tone: SidebarTone;
  active?: boolean;
  className?: string;
  iconClassName?: string;
}) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-full ring-1 ring-inset ring-black/[0.04] transition-transform duration-200 group-hover:scale-105 dark:ring-white/[0.06]",
        active ? tone.boxActive : tone.box,
        className,
      )}
    >
      <Icon className={cn("size-4", iconClassName)} strokeWidth={2.2} />
    </span>
  );
}

function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-border/70 bg-surface-2/80 px-1 font-mono text-[10px] font-semibold text-muted-foreground shadow-2xs",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/* ───────────────────────────── result card ───────────────────────────── */

type CardModel =
  | { kind: "record"; key: string; record: OmniRecord; tone: SidebarTone; icon: LucideIcon }
  | { kind: "nav"; key: string; entry: RouteSearchEntry; tone: SidebarTone; icon: LucideIcon };

interface CardProps {
  model: CardModel;
  index: number;
  selected: boolean;
  featured?: boolean;
  dense: boolean;
  term: string;
  isAr: boolean;
  delay: number;
  onSelect: (model: CardModel, to?: string) => void;
  onHover: (index: number) => void;
}

const ResultCard = memo(function ResultCard({
  model,
  index,
  selected,
  featured,
  dense,
  term,
  isAr,
  delay,
  onSelect,
  onHover,
}: CardProps) {
  const isRecord = model.kind === "record";
  const title = isRecord ? model.record.title : isAr ? model.entry.titleAr : model.entry.titleEn;
  const subtitle = isRecord
    ? model.record.subtitle
    : isAr
      ? model.entry.descriptionAr
      : model.entry.descriptionEn;
  const label = isRecord
    ? CATEGORY_SINGULAR[model.record.category][isAr ? 0 : 1]
    : routeCategoryLabel(model.entry.category, isAr);
  const discSize = featured ? "size-11" : dense ? "size-8" : "size-9";

  let leading: ReactNode;
  if (isRecord && model.record.avatarName) {
    leading = <PartyAvatar name={model.record.avatarName} className={cn(discSize, "text-xs")} />;
  } else if (isRecord && model.record.category === "product" && model.record.imageUrl) {
    leading = (
      <span className={cn("shrink-0 overflow-hidden rounded-full ring-1 ring-border/60", discSize)}>
        <img src={model.record.imageUrl} alt="" loading="lazy" className="size-full object-cover" />
      </span>
    );
  } else {
    leading = (
      <ToneDisc
        icon={isRecord && model.record.category === "product" ? Package : model.icon}
        tone={model.tone}
        active={selected}
        className={discSize}
        iconClassName={featured ? "size-5" : dense ? "size-3.5" : "size-4"}
      />
    );
  }

  return (
    <div
      role="option"
      id={`omni-opt-${index}`}
      aria-selected={selected}
      data-omni-index={index}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onSelect(model)}
      onMouseMove={() => !selected && onHover(index)}
      style={{ animationDelay: `${delay}ms` } as CSSProperties}
      className={cn(
        "group relative flex min-w-0 cursor-pointer items-center gap-3 rounded-2xl border transition-[background-color,border-color,box-shadow] duration-150",
        "animate-in fade-in-0 slide-in-from-bottom-1 fill-mode-both duration-300 ease-out motion-reduce:animate-none",
        featured ? "px-3.5 py-3" : dense ? "px-2.5 py-1.5" : "px-3 py-2.5",
        selected
          ? cn("border-border/70 shadow-sm", model.tone.row)
          : "border-border/40 bg-surface/50 hover:border-border/80 hover:bg-surface",
      )}
    >
      {/* مؤشر الحافة — نفس مؤشر الصفحة المفتوحة في القائمة الجانبية */}
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-2.5 start-0 w-[3px] rounded-full transition-all duration-200",
          model.tone.bar,
          selected ? "opacity-100" : "scale-y-0 opacity-0",
        )}
      />
      {leading}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <p
            className={cn(
              "truncate font-bold text-foreground",
              featured ? "text-[15px]" : "text-[13px]",
            )}
          >
            {isRecord &&
            (model.record.category === "invoice" || model.record.category === "purchase") ? (
              <bdi dir="ltr" className="font-mono tracking-tight">
                <Highlight text={title} term={term} />
              </bdi>
            ) : (
              <Highlight text={title} term={term} />
            )}
          </p>
          {!dense && (
            <span
              className={cn(
                "hidden shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold sm:inline",
                model.tone.box,
                model.tone.text,
              )}
            >
              {label}
            </span>
          )}
        </div>
        {subtitle && (!dense || isRecord) && (
          <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
            <Highlight text={subtitle} term={term} />
          </p>
        )}
      </div>

      {isRecord && model.record.meta && (
        <span
          dir="ltr"
          className={cn(
            "shrink-0 font-mono text-[12px] font-bold tabular-nums",
            model.record.metaTone === "negative"
              ? "text-destructive"
              : model.record.metaTone === "positive"
                ? "text-success"
                : "text-foreground/80",
          )}
        >
          {model.record.meta}
        </span>
      )}

      {isRecord && model.record.actions && (selected || featured) && (
        <div className="hidden shrink-0 items-center gap-1 sm:flex">
          {model.record.actions.map((a) => (
            <button
              key={a.to}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                onSelect(model, a.to);
              }}
              className="rounded-full border border-border/60 bg-background/70 px-2 py-0.5 text-[10.5px] font-bold text-muted-foreground transition hover:border-primary/40 hover:text-primary"
              title={isAr ? `${a.label} (Alt+Enter)` : `${a.label} (Alt+Enter)`}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}

      <span
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-full transition-all duration-150",
          selected ? cn("opacity-100", model.tone.text) : "opacity-0 group-hover:opacity-60",
        )}
        aria-hidden
      >
        {isRecord ? (
          <CornerDownLeft className="size-3.5 rtl:-scale-x-100" />
        ) : (
          <ArrowUpLeft className="size-3.5 ltr:-scale-x-100" />
        )}
      </span>
    </div>
  );
});

/* ───────────────────────────── main ───────────────────────────── */

interface Section {
  key: string;
  title: string;
  icon?: LucideIcon;
  tone?: SidebarTone;
  cards: CardModel[];
  featured?: boolean;
}

export const VortexHeaderOmnisearch = memo(function VortexHeaderOmnisearch({
  onFocusChange,
}: {
  onFocusChange?: (focused: boolean) => void;
}) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const { isModuleEnabled } = useModules();
  const { user, roles, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  const userId = user?.id ?? null;
  const { mode: millingMode } = useMillingMode();
  const breakpoint = useBreakpoint();
  const isMobile = breakpoint === "xs";
  const isTablet = breakpoint === "sm" || breakpoint === "md";
  const isDesktop = !isMobile && !isTablet;
  const { toneFor, recentIds } = useOmnisearchTones();

  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [records, setRecords] = useState<OmniRecord[]>([]);
  const [recordsFor, setRecordsFor] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [scope, setScope] = useState<OmniScope>("all");
  const [size, setSizeState] = useState<OmniSize>(() => omniStorage.readSize(userId));
  const [recentQueries, setRecentQueries] = useState<string[]>(() =>
    omniStorage.readRecent(userId),
  );
  const [lastLatency, setLastLatency] = useState<{ ms: number; cached: boolean } | null>(null);
  const frecencyRef = useRef<FrecencyStore>(omniStorage.readFrecency(userId));

  useEffect(() => {
    setSizeState(omniStorage.readSize(userId));
    setRecentQueries(omniStorage.readRecent(userId));
    frecencyRef.current = omniStorage.readFrecency(userId);
  }, [userId]);

  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [anchorRect, setAnchorRect] = useState<{ top: number; left: number; width: number } | null>(
    null,
  );

  const setSize = useCallback(
    (next: OmniSize) => {
      setSizeState(next);
      omniStorage.writeSize(userId, next);
    },
    [userId],
  );

  /* ── فهرس الواجهات المسموحة ── */
  const routeFilters = useMemo(
    () => ({
      isModuleEnabled,
      isVisibleByMillingMode: (path: string) => isRouteVisibleByMillingMode(path, millingMode),
      canAccess: (entry: RouteSearchEntry) =>
        canAccessRoute(entry.path, { roles, isPlatformAdmin, isPlatformSuperadmin }),
    }),
    [isModuleEnabled, millingMode, roles, isPlatformAdmin, isPlatformSuperadmin],
  );
  const routeIndex = useMemo(() => searchRoutes("", isAr, routeFilters), [isAr, routeFilters]);
  const routeById = useMemo(() => new Map(routeIndex.map((r) => [r.id, r])), [routeIndex]);

  // مفتاح أولي ثابت: لا يعيد الجلب لمجرد تغيّر مرجع دوال الصلاحيات بين الرسمات.
  const accessKey = ["/sales", "/purchases", "/inventory", "/hr/employees"]
    .map((path) => (routeIndex.some((r) => r.path === path) ? "1" : "0"))
    .join("");
  const access = useMemo(
    () => ({
      sales: accessKey[0] === "1",
      purchases: accessKey[1] === "1",
      inventory: accessKey[2] === "1",
      employees: accessKey[3] === "1",
    }),
    [accessKey],
  );

  const availableScopes = useMemo(
    () =>
      OMNI_SCOPES.filter((s) => {
        if (s === "invoices") return access.sales || access.purchases;
        if (s === "employees") return access.employees;
        return true;
      }),
    [access],
  );

  const intent = useMemo(() => detectOmniIntent(query, scope), [query, scope]);

  /* ── أعمدة الشبكة ── */
  const columns = isMobile
    ? 1
    : isTablet
      ? size === "compact"
        ? 1
        : 2
      : size === "compact"
        ? 1
        : size === "standard"
          ? 2
          : 3;
  const perCategory = size === "compact" ? 4 : size === "standard" ? 6 : 12;

  /* ── موضع اللوحة على سطح المكتب: يُقاس قبل الرسم، فلا قفزة من اليسار ── */
  const measureAnchor = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    if (size === "expanded") {
      const width = Math.min(1120, vw - 48);
      setAnchorRect({ top: rect.bottom + 10, left: Math.round((vw - width) / 2), width });
      return;
    }
    const width =
      size === "compact"
        ? Math.min(Math.max(Math.min(rect.width, 600), 480), vw - 24)
        : Math.min(Math.max(rect.width, 780), vw - 24);
    let left = isAr ? rect.right - width : rect.left;
    left = Math.max(12, Math.min(left, vw - width - 12));
    setAnchorRect((prev) =>
      prev && prev.top === rect.bottom + 8 && prev.left === left && prev.width === width
        ? prev
        : { top: rect.bottom + 8, left, width },
    );
  }, [isAr, size]);

  useLayoutEffect(() => {
    if (!isOpen || !isDesktop) {
      setAnchorRect(null);
      return;
    }
    measureAnchor();
    const el = containerRef.current;
    const ro =
      typeof ResizeObserver !== "undefined" && el ? new ResizeObserver(measureAnchor) : null;
    if (ro && el) ro.observe(el);
    window.addEventListener("resize", measureAnchor);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measureAnchor);
    };
  }, [isOpen, isDesktop, measureAnchor]);

  /* ── فتح/إغلاق ── */
  const open = useCallback(() => {
    setIsOpen(true);
    onFocusChange?.(true);
  }, [onFocusChange]);

  const close = useCallback(
    (opts?: { clear?: boolean }) => {
      setIsOpen(false);
      setScope("all");
      if (opts?.clear) setQuery("");
      inputRef.current?.blur();
      onFocusChange?.(false);
    },
    [onFocusChange],
  );

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (containerRef.current?.contains(t) || dropdownRef.current?.contains(t)) return;
      close();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [isOpen, close]);

  // Ctrl/⌘ + K — e.code حتى يعمل مع لوحة المفاتيح العربية («ن»).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isK = e.code === "KeyK" || e.key?.toLowerCase() === "k" || e.key === "ن";
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && isK) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        open();
        requestAnimationFrame(() => {
          inputRef.current?.focus();
          inputRef.current?.select();
        });
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [open]);

  /* ── جلب السجلات: debounce قصير + cache + إلغاء الطلب القديم ── */
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const dataFetch = intent.fetch.filter((c) => c !== "nav");
  const minLength = intent.scope ? 1 : intent.signal === "document-number" ? 1 : 2;
  const fetchKey =
    intent.term.length >= minLength && dataFetch.length > 0
      ? `${lang}|${dataFetch.join(",")}|${intent.signal}|${normalizeSearchText(intent.term)}`
      : "";

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    const seq = ++seqRef.current;
    if (!fetchKey) {
      setRecords([]);
      setRecordsFor("");
      setIsLoading(false);
      return;
    }
    const cached = recordCache.get(fetchKey);
    if (cached) {
      setRecords(cached);
      setRecordsFor(fetchKey);
      setIsLoading(false);
      setLastLatency({ ms: 0, cached: true });
      return;
    }
    setIsLoading(true);
    const handle = window.setTimeout(async () => {
      const controller = new AbortController();
      abortRef.current = controller;
      const started = performance.now();
      try {
        const rows = await fetchOmniRecords(intent, access, isAr, controller.signal);
        if (seq !== seqRef.current) return;
        recordCache.set(fetchKey, rows);
        setRecords(rows);
        setRecordsFor(fetchKey);
        setLastLatency({ ms: Math.round(performance.now() - started), cached: false });
      } catch (err) {
        if (isAbortError(err) || seq !== seqRef.current) return;
        console.warn("[Omnisearch] search failed:", err);
        setRecords([]);
        setRecordsFor(fetchKey);
      } finally {
        if (seq === seqRef.current) setIsLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(handle);
      abortRef.current?.abort();
    };
    // intent مشتق من fetchKey؛ لا نعيد الجلب لتغيّر مرجعه فقط.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey, access]);

  /* ── بناء الأقسام ── */
  const navCards = useCallback(
    (entries: RouteSearchEntry[]): CardModel[] =>
      entries.map((entry) => ({
        kind: "nav",
        key: `nav-${entry.id}`,
        entry,
        tone: toneFor(entry),
        icon: routeIcon(entry.id),
      })),
    [toneFor],
  );

  const recordCard = useCallback(
    (record: OmniRecord): CardModel => {
      const entry = routeById.get(record.routeId);
      return {
        kind: "record",
        key: record.id,
        record,
        tone: toneFor(
          entry ?? { id: record.routeId, category: "sales" as RouteSearchEntry["category"] },
        ),
        icon: routeIcon(record.routeId),
      };
    },
    [routeById, toneFor],
  );

  const hasQuery = query.trim().length > 0;
  const allowed = SCOPE_CATEGORIES[intent.scope ?? scope];

  const { sections, flat, counts, likelyCategory } = useMemo(() => {
    const out: Section[] = [];
    const counts: Partial<Record<OmniScope, number>> = {};

    if (!hasQuery) {
      const pinned = PINNED_ROUTE_IDS.map((id) => routeById.get(id)).filter(
        Boolean,
      ) as RouteSearchEntry[];
      if (pinned.length)
        out.push({
          key: "quick",
          title: isAr ? "إجراءات سريعة" : "Quick actions",
          icon: Zap,
          cards: navCards(pinned),
        });
      const recents = recentIds
        .map((id) => routeById.get(id))
        .filter((e): e is RouteSearchEntry => Boolean(e) && !PINNED_ROUTE_IDS.includes(e!.id))
        .slice(0, size === "expanded" ? 9 : 6);
      const fill = recents.length
        ? recents
        : routeIndex
            .filter((r) => !PINNED_ROUTE_IDS.includes(r.id))
            .slice(0, size === "compact" ? 4 : 6);
      out.push({
        key: "recent-pages",
        title: recents.length
          ? isAr
            ? "آخر الواجهات"
            : "Recent pages"
          : isAr
            ? "واجهات مقترحة"
            : "Suggested pages",
        icon: Clock3,
        cards: navCards(fill),
      });
    } else {
      const fresh = recordsFor === fetchKey ? records : [];
      const ranked = rankResults(fresh, intent, frecencyRef.current).filter((r) =>
        allowed.includes(r.category),
      );

      // الواجهات: نحترم ترتيب سجل المسارات (يعرف المرادفات)، ونرفع ما اعتاد المستخدم فتحه.
      let navRanked: { entry: RouteSearchEntry; score: number; titleQ: number }[] = [];
      if (intent.fetch.includes("nav") && intent.navTerm) {
        navRanked = searchRoutes(intent.navTerm, isAr, routeFilters)
          .map((entry, idx) => ({
            entry,
            score: 100 - idx * 3 + frecencyBoost(frecencyRef.current, `nav-${entry.id}`),
            titleQ: matchQuality(intent.navTerm, entry.titleAr, entry.titleEn),
          }))
          .sort((a, b) => b.score - a.score);
      }

      // عدّادات النطاقات
      for (const s of OMNI_SCOPES) {
        if (s === "all") counts.all = ranked.length + navRanked.length;
        else if (s === "nav") counts.nav = navRanked.length;
        else counts[s] = ranked.filter((r) => SCOPE_CATEGORIES[s].includes(r.category)).length;
      }

      // أفضل نتيجة
      const bestRecord = ranked[0];
      const bestNav = navRanked[0];
      let featured: CardModel | null = null;
      // «أفضل نتيجة» فقط عندما يكون التطابق قويًا فعلًا (اسم يبدأ بالنص أو رقم مطابق).
      const navStrong = bestNav && bestNav.titleQ >= 80 ? bestNav : undefined;
      if (
        bestRecord &&
        bestRecord.score >= 70 &&
        (!navStrong || bestRecord.score >= navStrong.titleQ)
      ) {
        featured = recordCard(bestRecord);
      } else if (navStrong) {
        featured = navCards([navStrong.entry])[0];
      }
      if (featured && ranked.length + navRanked.length > 1) {
        out.push({
          key: "best",
          title: isAr ? "أفضل نتيجة" : "Top hit",
          icon: Sparkles,
          cards: [featured],
          featured: true,
        });
      } else featured = null;

      const groups = new Map<OmniCategory, OmniRecord[]>();
      for (const r of ranked) {
        if (featured?.key === r.id) continue;
        const list = groups.get(r.category) ?? [];
        if (list.length < perCategory) list.push(r);
        groups.set(r.category, list);
      }
      for (const [category, list] of groups) {
        if (!list.length) continue;
        const routeId = CATEGORY_ROUTE[category as Exclude<OmniCategory, "nav">];
        const entry = routeById.get(routeId);
        out.push({
          key: category,
          title: CATEGORY_LABEL[category][isAr ? 0 : 1],
          icon: routeIcon(routeId),
          tone: toneFor(
            entry ?? { id: routeId, category: "sales" as RouteSearchEntry["category"] },
          ),
          cards: list.map(recordCard),
        });
      }
      const navList = navRanked
        .filter((n) => featured?.key !== `nav-${n.entry.id}`)
        .slice(0, perCategory + 2)
        .map((n) => n.entry);
      if (navList.length)
        out.push({
          key: "nav",
          title: CATEGORY_LABEL.nav[isAr ? 0 : 1],
          icon: LayoutGrid,
          cards: navCards(navList),
        });
    }

    const flat = out.flatMap((s) => s.cards);
    const likelyCategory = hasQuery
      ? primaryCategory(
          intent,
          flat.map((c) => ({ category: c.kind === "nav" ? "nav" : c.record.category })),
        )
      : null;
    return { sections: out, flat, counts, likelyCategory };
  }, [
    hasQuery,
    records,
    recordsFor,
    fetchKey,
    intent,
    allowed,
    isAr,
    routeFilters,
    routeById,
    routeIndex,
    recentIds,
    navCards,
    recordCard,
    toneFor,
    perCategory,
    size,
  ]);

  useEffect(() => setSelectedIndex(0), [query, scope]);
  useEffect(() => {
    if (selectedIndex >= flat.length) setSelectedIndex(Math.max(0, flat.length - 1));
  }, [flat.length, selectedIndex]);

  // إبقاء البطاقة المحددة ظاهرة
  useEffect(() => {
    if (!isOpen) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-omni-index="${selectedIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, isOpen]);

  /* ── التنفيذ ── */
  const go = useCallback(
    (to: string) => {
      const [pathname, search] = to.split("?");
      if (search)
        navigate({
          to: pathname,
          search: Object.fromEntries(new URLSearchParams(search)),
        } as never);
      else navigate({ to: pathname } as never);
    },
    [navigate],
  );

  const handleSelect = useCallback(
    (model: CardModel, overrideTo?: string) => {
      const id = model.key;
      const category: OmniCategory = model.kind === "nav" ? "nav" : model.record.category;
      frecencyRef.current = recordFrecency(frecencyRef.current, id, category);
      omniStorage.writeFrecency(userId, frecencyRef.current);
      if (query.trim()) setRecentQueries(omniStorage.pushRecent(userId, query));
      const to = overrideTo ?? (model.kind === "nav" ? model.entry.path : model.record.to);
      // نترك الحقل قبل الانتقال حتى تذهب لوحة المفاتيح إلى الواجهة لا إلى البحث.
      close({ clear: true });
      go(to);
    },
    [close, go, query, userId],
  );

  const cycleScope = (dir: 1 | -1) => {
    const list = availableScopes;
    const i = list.indexOf(intent.scope ?? scope);
    setScope(list[(i + dir + list.length) % list.length]);
  };

  const sectionSizes = useMemo(() => sections.map((s) => s.cards.length), [sections]);

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const input = e.currentTarget;
    const caretAtEdge =
      !input.value ||
      (input.selectionStart === input.value.length && input.selectionEnd === input.value.length);

    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) open();
      setSelectedIndex((i) => moveInGrid(sectionSizes, columns, i, e.key as GridKey, isAr));
      return;
    }
    if (
      (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
      columns > 1 &&
      caretAtEdge &&
      flat.length
    ) {
      e.preventDefault();
      setSelectedIndex((i) => moveInGrid(sectionSizes, columns, i, e.key as GridKey, isAr));
      return;
    }
    if ((e.key === "PageDown" || e.key === "PageUp") && flat.length) {
      e.preventDefault();
      setSelectedIndex(e.key === "PageDown" ? flat.length - 1 : 0);
      return;
    }
    if (e.key === "Tab" && isOpen && availableScopes.length > 1) {
      e.preventDefault();
      cycleScope(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.altKey && /^Digit[123]$/.test(e.code) && isDesktop) {
      e.preventDefault();
      setSize(OMNI_SIZES[Number(e.code.slice(5)) - 1]);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const current = flat[selectedIndex];
      if (current) {
        const alt =
          e.altKey && current.kind === "record" ? current.record.actions?.[0]?.to : undefined;
        handleSelect(current, alt);
      } else {
        // لا نتيجة: نترك الحقل على أي حال حتى لا يبتلع اختصارات الواجهة.
        close();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (query) setQuery("");
      else close();
    }
  };

  /* ── العرض ── */
  const panelReady = isOpen && (!isDesktop || anchorRect !== null);
  const gridCols = columns === 1 ? "grid-cols-1" : columns === 2 ? "grid-cols-2" : "grid-cols-3";
  const dense = size === "compact" && isDesktop;
  const showSkeleton = hasQuery && isLoading && flat.length === 0;
  const showEmpty =
    hasQuery && !isLoading && flat.length === 0 && (recordsFor === fetchKey || !fetchKey);
  const termForHighlight = intent.term || intent.navTerm;
  const signalLabel = SIGNAL_LABEL[intent.signal];
  const activeScope = intent.scope ?? scope;

  let runningIndex = 0;

  const panel = (
    <div
      ref={dropdownRef}
      dir={isAr ? "rtl" : "ltr"}
      role="listbox"
      aria-label={isAr ? "نتائج البحث" : "Search results"}
      style={
        isDesktop && anchorRect
          ? { top: anchorRect.top, left: anchorRect.left, width: anchorRect.width }
          : undefined
      }
      className={cn(
        "fixed z-[1000] flex flex-col overflow-hidden rounded-[22px] border border-border/70 bg-popover/95 text-popover-foreground shadow-[0_24px_60px_-20px_rgba(0,0,0,0.35)] backdrop-blur-2xl",
        "origin-top animate-in fade-in-0 zoom-in-[0.98] slide-in-from-top-1 duration-200 ease-out motion-reduce:animate-none",
        size === "expanded" && isDesktop ? "max-h-[min(82dvh,860px)]" : "max-h-[min(72dvh,640px)]",
        !isDesktop && "inset-x-2.5 top-[calc(4rem+env(safe-area-inset-top,0px)+4px)]",
      )}
    >
      {/* شريط التحميل */}
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden transition-opacity",
          isLoading ? "opacity-100" : "opacity-0",
        )}
      >
        <div className="h-full w-1/3 animate-[omni-progress_1.1s_ease-in-out_infinite] rounded-full bg-primary/70" />
      </div>

      {/* النطاقات + الحجم */}
      <div className="flex items-center gap-2 border-b border-border/50 px-2.5 py-2">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {availableScopes.map((s) => {
            const meta = SCOPE_META[s];
            const active = activeScope === s;
            const entry = meta.routeId ? routeById.get(meta.routeId) : undefined;
            const tone = entry ? toneFor(entry) : null;
            const Icon = s === "all" ? Search : s === "nav" ? LayoutGrid : routeIcon(meta.routeId!);
            const count = hasQuery ? counts[s] : undefined;
            return (
              <button
                key={s}
                type="button"
                title={isAr ? meta.ar : meta.en}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setScope(s);
                  inputRef.current?.focus();
                }}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-full py-1 pe-2.5 ps-1 text-[11.5px] font-bold transition-all duration-150",
                  active
                    ? "bg-foreground text-background shadow-sm"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "grid size-5 place-items-center rounded-full",
                    active
                      ? "bg-background/15 text-background"
                      : tone
                        ? cn(tone.box, tone.text)
                        : "bg-surface-2 text-muted-foreground",
                  )}
                >
                  <Icon className="size-3" strokeWidth={2.4} />
                </span>
                {((!dense && !isMobile) || active) && (isAr ? meta.ar : meta.en)}
                {count !== undefined && count > 0 && (
                  <span
                    className={cn("tabular-nums text-[10px]", active ? "opacity-70" : "opacity-60")}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {!isMobile && (
          <div
            className="flex shrink-0 items-center rounded-full border border-border/60 bg-surface/70 p-0.5"
            role="radiogroup"
            aria-label={isAr ? "حجم البحث" : "Search size"}
          >
            {(isTablet ? (["compact", "standard"] as OmniSize[]) : OMNI_SIZES).map((s, i) => {
              const Icon = s === "compact" ? Rows3 : s === "standard" ? LayoutGrid : Maximize2;
              const label = isAr
                ? { compact: "صغير", standard: "قياسي", expanded: "موسّع" }[s]
                : { compact: "Compact", standard: "Standard", expanded: "Expanded" }[s];
              return (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={size === s}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setSize(s)}
                  title={`${label} (Alt+${i + 1})`}
                  className={cn(
                    "grid size-7 place-items-center rounded-full transition-all duration-150",
                    size === s
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* تلميح النية */}
      {hasQuery && likelyCategory && (intent.likely.length > 0 || signalLabel) && (
        <div className="flex items-center gap-1.5 px-3.5 pt-2 text-[11.5px] text-muted-foreground animate-in fade-in-0 duration-200">
          <Sparkles className="size-3.5 text-primary" />
          <span>
            {isAr ? "يبدو أنك تبحث عن " : "Looks like you're after "}
            <b className="font-bold text-foreground">
              {CATEGORY_SINGULAR[likelyCategory][isAr ? 0 : 1]}
            </b>
            {signalLabel && (
              <span className="opacity-80">
                {isAr ? ` — ${signalLabel[0]}` : ` — ${signalLabel[1]}`}
              </span>
            )}
          </span>
        </div>
      )}

      {/* المحتوى */}
      <div
        ref={listRef}
        className="custom-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-2.5"
      >
        {!hasQuery && recentQueries.length > 0 && (
          <div className="animate-in fade-in-0 duration-200">
            <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] font-bold text-muted-foreground">
              <History className="size-3.5" />
              {isAr ? "عمليات بحث سابقة" : "Recent searches"}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {recentQueries.map((q) => (
                <span
                  key={q}
                  className="group inline-flex items-center gap-1 rounded-full border border-border/60 bg-surface/60 py-1 pe-1 ps-2.5 text-[12px] font-semibold text-foreground/85 transition hover:border-primary/40"
                >
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setQuery(q)}
                  >
                    {q}
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setRecentQueries(omniStorage.removeRecent(userId, q))}
                    className="grid size-4 place-items-center rounded-full text-muted-foreground opacity-60 hover:bg-surface-2 hover:opacity-100"
                    aria-label={isAr ? "حذف" : "Remove"}
                  >
                    <X className="size-2.5" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        {showSkeleton && (
          <div className={cn("grid gap-1.5", gridCols)}>
            {Array.from({ length: columns * 2 }).map((_, i) => (
              <div
                key={i}
                className="flex items-center gap-3 rounded-2xl border border-border/30 px-3 py-2.5"
              >
                <span className="size-9 animate-pulse rounded-full bg-surface-2" />
                <span className="flex-1 space-y-1.5">
                  <span className="block h-3 w-2/3 animate-pulse rounded bg-surface-2" />
                  <span className="block h-2.5 w-1/3 animate-pulse rounded bg-surface-2/70" />
                </span>
              </div>
            ))}
          </div>
        )}

        {sections.map((section) => {
          const start = runningIndex;
          runningIndex += section.cards.length;
          const SectionIcon = section.icon;
          return (
            <section key={section.key}>
              <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] font-bold text-muted-foreground">
                {SectionIcon &&
                  (section.tone ? (
                    <span
                      className={cn(
                        "grid size-4.5 place-items-center rounded-full",
                        section.tone.box,
                        section.tone.text,
                      )}
                    >
                      <SectionIcon className="size-2.5" strokeWidth={2.6} />
                    </span>
                  ) : (
                    <SectionIcon className="size-3.5" />
                  ))}
                {section.title}
                {!section.featured && section.cards.length > 1 && (
                  <span className="tabular-nums opacity-60">{section.cards.length}</span>
                )}
              </div>
              <div className={cn("grid gap-1.5", section.featured ? "grid-cols-1" : gridCols)}>
                {section.cards.map((card, i) => {
                  const index = start + i;
                  return (
                    <ResultCard
                      key={card.key}
                      model={card}
                      index={index}
                      selected={index === selectedIndex}
                      featured={section.featured}
                      dense={dense}
                      term={termForHighlight}
                      isAr={isAr}
                      delay={Math.min(index, 14) * 18}
                      onSelect={handleSelect}
                      onHover={setSelectedIndex}
                    />
                  );
                })}
              </div>
            </section>
          );
        })}

        {showEmpty && (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center animate-in fade-in-0 zoom-in-95 duration-200">
            <span className="grid size-12 place-items-center rounded-full bg-surface-2 text-muted-foreground">
              <Search className="size-5" />
            </span>
            <p className="text-sm font-bold text-foreground">
              {isAr ? `لا نتائج لـ «${query.trim()}»` : `No results for “${query.trim()}”`}
            </p>
            <p className="max-w-sm text-[12px] text-muted-foreground">
              {activeScope !== "all"
                ? isAr
                  ? "جرّب نطاق «الكل» أو اكتب جزءًا من الاسم أو الرقم."
                  : "Try the “All” scope or type part of the name or number."
                : isAr
                  ? "اكتب جزءًا من الاسم أو رقم الفاتورة أو الهاتف أو الباركود."
                  : "Type part of a name, invoice number, phone or barcode."}
            </p>
            {activeScope !== "all" && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setScope("all")}
                className="mt-1 rounded-full bg-primary/10 px-3 py-1 text-[12px] font-bold text-primary hover:bg-primary/15"
              >
                {isAr ? "ابحث في الكل" : "Search everything"}
              </button>
            )}
          </div>
        )}
      </div>

      {/* التذييل */}
      {!isMobile && (
        <div className="flex items-center justify-between gap-3 border-t border-border/50 bg-surface/40 px-3.5 py-1.5 text-[10.5px] text-muted-foreground">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
              {columns > 1 && (
                <>
                  <Kbd>←</Kbd>
                  <Kbd>→</Kbd>
                </>
              )}
              {isAr ? "تنقّل" : "Move"}
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd>
              {isAr ? "فتح" : "Open"}
            </span>
            <span className="hidden items-center gap-1 lg:flex">
              <Kbd>Tab</Kbd>
              {isAr ? "النطاق" : "Scope"}
            </span>
            <span className="flex items-center gap-1">
              <Kbd>Esc</Kbd>
              {isAr ? "إغلاق" : "Close"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {!hasQuery ? (
              <span className="hidden xl:inline">
                {isAr
                  ? "جرّب: ‎#120‎ للفواتير، ‎>‎ للواجهات، «عميل أحمد»"
                  : "Try: #120 invoices, > pages, “customer Ali”"}
              </span>
            ) : (
              lastLatency &&
              !isLoading && (
                <span className="flex items-center gap-1 tabular-nums">
                  <Zap className="size-3 text-primary" />
                  {lastLatency.cached ? (isAr ? "فوري" : "instant") : `${lastLatency.ms}ms`}
                </span>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div
      ref={containerRef}
      data-header-search=""
      className={cn(
        "relative min-w-0 max-w-none",
        isMobile && !isOpen
          ? "w-10 flex-none"
          : isTablet
            ? "w-full min-w-[180px] flex-1"
            : "w-full flex-1",
      )}
    >
      {isMobile && !isOpen ? (
        <button
          type="button"
          onClick={() => {
            open();
            window.setTimeout(() => inputRef.current?.focus(), 30);
          }}
          aria-label={isAr ? "فتح البحث الذكي" : "Open smart search"}
          title={isAr ? "البحث الذكي" : "Smart search"}
          className="grid size-10 place-items-center rounded-full border border-border/60 bg-surface text-muted-foreground transition hover:border-primary/40 hover:bg-primary/10 hover:text-primary active:scale-95"
        >
          <Search className="size-4" />
        </button>
      ) : (
        <div
          className={cn(
            "group relative flex h-10 w-full items-center gap-2.5 rounded-full border bg-surface/90 px-3.5 text-sm transition-[border-color,box-shadow,background-color] duration-200",
            isOpen
              ? "border-primary/60 bg-surface shadow-md shadow-primary/10 ring-2 ring-primary/20"
              : "border-border/60 hover:border-ring/40 hover:bg-surface",
          )}
        >
          <Search
            className={cn(
              "h-4 w-4 shrink-0 transition-colors",
              isOpen
                ? "stroke-[2.5] text-primary"
                : "text-muted-foreground group-hover:text-foreground",
            )}
          />
          {intent.scope && (
            <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10.5px] font-bold text-primary">
              {isAr ? SCOPE_META[intent.scope].ar : SCOPE_META[intent.scope].en}
            </span>
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            role="combobox"
            aria-expanded={isOpen}
            aria-autocomplete="list"
            aria-activedescendant={isOpen && flat.length ? `omni-opt-${selectedIndex}` : undefined}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            onChange={(e) => {
              setQuery(e.target.value);
              if (!isOpen) open();
            }}
            onFocus={() => {
              if (!isOpen) open();
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              isMobile
                ? isAr
                  ? "بحث..."
                  : "Search..."
                : isTablet
                  ? isAr
                    ? "ابحث: فاتورة، عميل، منتج..."
                    : "Search invoice, customer..."
                  : isAr
                    ? "ابحث عن فاتورة، عميل، منتج، مورد، موظف أو واجهة..."
                    : "Search invoices, products, customers, pages..."
            }
            className="h-full min-w-0 flex-1 bg-transparent text-sm font-medium text-foreground placeholder:truncate placeholder:text-muted-foreground/75 focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              aria-label={isAr ? "مسح" : "Clear"}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : isMobile && isOpen ? (
            <button
              type="button"
              onClick={() => close()}
              className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              title={isAr ? "إغلاق البحث" : "Close search"}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                open();
                inputRef.current?.focus();
              }}
              title={isAr ? "اختصار البحث: Ctrl + K" : "Search shortcut: Ctrl + K"}
              className="hidden shrink-0 select-none items-center gap-1 rounded-md border border-border/80 bg-surface-2/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground shadow-2xs transition-all hover:border-primary/50 hover:text-foreground lg:inline-flex"
            >
              <span className="opacity-80">Ctrl</span>
              <span className="font-bold">K</span>
            </button>
          )}
        </div>
      )}

      {panelReady &&
        typeof document !== "undefined" &&
        createPortal(
          <>
            {size === "expanded" && isDesktop && (
              <div
                className="fixed inset-0 z-[999] bg-background/40 backdrop-blur-[2px] animate-in fade-in-0 duration-200"
                onMouseDown={() => close()}
                aria-hidden
              />
            )}
            {panel}
          </>,
          document.body,
        )}
    </div>
  );
});
