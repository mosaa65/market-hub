import { normalizeForSearch } from "@/design/fuzzy";
import { ShortcutKeyBadge, usePrimaryShortcutTarget } from "@/components/ui/shortcut-key-badge";
import { useMemo, useState, useRef, useEffect } from "react";
import {
  ArrowDownAZ,
  CalendarPlus,
  Check,
  ChevronDown,
  Clock,
  Flame,
  History,
  PenLine,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Truck,
  UserRound,
  Wallet,
  X,
} from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  partySortLabel,
  sortParties,
  usePartyCreatedAt,
  usePartyUsage,
  usePersistedPartySort,
  type PartyEntity,
  type PartySortId,
} from "@/components/commerce/party-picker-sort";
import { useIsCompactViewport } from "@/components/ui/picker-kit";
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
import { moveFieldFocus } from "@/lib/keyboard/form-navigation";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  findRegisteredMatch,
  normalizeWalkInName,
  useWalkInNameSuggestions,
  walkInKey,
  type WalkInSuggestion,
} from "@/lib/parties/walk-in-names";

export type PartyOption = {
  id: string;
  name: string;
  is_system?: boolean | null;
  phone?: string | null;
  balance?: number | null;
  /** عملة الرصيد عندما لا يكون بالعملة الأساسية (أرصدة الدفتر الشخصي لكل عملة). */
  currencyCode?: string | null;
};

interface PartyPickerProps {
  options: PartyOption[];
  value: string;
  onChange: (value: string) => void;
  lang: string;
  label: string;
  emptyLabel?: string;
  className?: string;
  kind: "customer" | "supplier";
  autoFocus?: boolean;
  openOnFocus?: boolean;
  onSelectForward?: () => void;
  id?: string;
  /**
   * يُظهر خيار `emptyLabel` (مثل «كل العملاء») دائماً، حتى مع وجود الجهة النقدية.
   * يُستخدم حين يكون الحقل فلتراً اختيارياً لا طرفاً للمستند (شاشة المرتجعات).
   */
  alwaysShowEmpty?: boolean;
  /** وصف شارة الرصيد (مثل «المتبقي من راتب الشهر»). */
  balanceLabel?: string;
  /** الرصيد الموجب مستحق للطرف (موظف) فيظهر بالأخضر بدل لون المديونية. */
  invertBalanceTone?: boolean;
  /** نوع الجهة الفعلي لعدّاد الاستخدام وتاريخ الإضافة (الافتراضي = kind). */
  entity?: PartyEntity;
  /** مفتاح حفظ الفرز؛ الافتراضي المسار الحالي + نوع الجهة فيختلف لكل شاشة. */
  sortScope?: string;
  /** الفرز الافتراضي لهذه الشاشة قبل أن يختار المستخدم (مثلاً «debt» في سندات القبض). */
  defaultSort?: PartySortId;
  /** أنواع الفرز المتاحة (الافتراضي حسب نوع الجهة). */
  sortOptions?: PartySortId[];
  /**
   * الاسم العابر المكتوب على المستند (مع الجهة النقدية فقط).
   * تمرير `onWalkInNameChange` يفعّل كتابة اسم حر من خانة البحث نفسها.
   */
  walkInName?: string | null;
  onWalkInNameChange?: (name: string) => void;
}

const SORT_ICONS: Record<PartySortId, typeof Flame> = {
  usage: Flame,
  recent: Clock,
  debt: TrendingUp,
  credit: TrendingDown,
  newest: CalendarPlus,
  name: ArrowDownAZ,
};

/** شاشات التحصيل والسداد: الأولوية لمن عليه/له رصيد. */
const DEBT_FIRST_PATHS = /payments|treasury|voucher|receipt|debts|ledger|statement|collection/i;

/* ------------------------------------------------------------------ */
/* أفاتار دائري معبّر: حرف أول من الاسم + لون ثابت مشتق من الاسم        */
/* ------------------------------------------------------------------ */

/** لوحة ألوان جميلة وثابتة — نفس الاسم يعطي نفس اللون دائماً. */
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

/**
 * لون الجهة النقدية (عميل نقدي / مورد نقدي): أخضر زمردي موحّد يعبّر عن «نقد فوري».
 * بدونه كان لون كل منهما يُشتق من اسمه فيظهر المورد النقدي بلون مختلف عن العميل النقدي.
 */
const CASH_PARTY_COLOR = AVATAR_PALETTE[1];
const CASH_PARTY_NAME =
  /^\s*(?:عميل|مورد|زبون)\s+نقدي\s*$|^\s*(?:cash|walk-?in)(?:\s+(?:customer|supplier|party))?\s*$/i;

function isCashPartyName(name: string | null | undefined): boolean {
  return CASH_PARTY_NAME.test(name ?? "");
}

function nameColorClass(name: string): string {
  if (isCashPartyName(name)) return CASH_PARTY_COLOR;
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

/**
 * لمسة خفيفة من لون أفاتار الجهة نفسه (خلفية/إطار/نص) لبطاقات تفاصيل العميل —
 * نفس ترتيب AVATAR_PALETTE حتى تطابق البطاقة لون أيقونة العميل تمامًا.
 */
const AVATAR_SOFT_PALETTE = [
  { surface: "border-sky-500/25 bg-sky-500/[0.06]", text: "text-sky-700 dark:text-sky-300" },
  {
    surface: "border-emerald-500/25 bg-emerald-500/[0.06]",
    text: "text-emerald-700 dark:text-emerald-300",
  },
  {
    surface: "border-violet-500/25 bg-violet-500/[0.06]",
    text: "text-violet-700 dark:text-violet-300",
  },
  {
    surface: "border-amber-500/25 bg-amber-500/[0.07]",
    text: "text-amber-700 dark:text-amber-300",
  },
  { surface: "border-rose-500/25 bg-rose-500/[0.06]", text: "text-rose-700 dark:text-rose-300" },
  { surface: "border-cyan-500/25 bg-cyan-500/[0.06]", text: "text-cyan-700 dark:text-cyan-300" },
  {
    surface: "border-fuchsia-500/25 bg-fuchsia-500/[0.06]",
    text: "text-fuchsia-700 dark:text-fuchsia-300",
  },
  { surface: "border-lime-500/30 bg-lime-500/[0.07]", text: "text-lime-700 dark:text-lime-300" },
] as const;

/** ألوان البطاقة المطابقة لأفاتار الجهة (نفس الاسم ← نفس اللون). */
export function partyToneClasses(name: string): { surface: string; text: string } {
  const index = AVATAR_PALETTE.indexOf(nameColorClass(name) as (typeof AVATAR_PALETTE)[number]);
  return AVATAR_SOFT_PALETTE[index < 0 ? 0 : index] ?? AVATAR_SOFT_PALETTE[0];
}

function nameInitial(name: string): string {
  const trimmed = (name || "").trim();
  return trimmed ? trimmed[0] : "؟";
}

export function PartyAvatar({ name, className }: { name: string; className?: string }) {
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

/**
 * أفاتار الاسم العابر: نفس لون الجهة النقدية (نقد فوري) مع إطار متقطّع
 * يميّزه بنظرة واحدة عن العملاء المسجّلين أصحاب الحسابات.
 */
export function WalkInAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br text-[11px] font-extrabold text-white shadow-sm outline-dashed outline-[1.5px] outline-offset-2 outline-emerald-500/60",
        CASH_PARTY_COLOR,
        className,
      )}
      aria-hidden="true"
    >
      {nameInitial(name)}
    </span>
  );
}

/** شارة «عابر» الموحّدة: اسم مكتوب على مستند نقدي بلا حساب. */
export function WalkInBadge({ lang, className }: { lang: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border border-dashed border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300",
        className,
      )}
      title={
        lang === "ar"
          ? "اسم مكتوب على مستند نقدي — بدون حساب أو رصيد"
          : "Typed name on a cash document — no account or balance"
      }
    >
      <PenLine className="size-2.5" />
      {lang === "ar" ? "عابر" : "Walk-in"}
    </span>
  );
}

function walkInUsageLabel(item: WalkInSuggestion, isArabic: boolean): string {
  const days = item.lastUsedAt
    ? Math.max(0, Math.floor((Date.now() - new Date(item.lastUsedAt).getTime()) / 86_400_000))
    : null;
  const when =
    days == null
      ? ""
      : days === 0
        ? isArabic
          ? "اليوم"
          : "today"
        : days === 1
          ? isArabic
            ? "أمس"
            : "yesterday"
          : isArabic
            ? `قبل ${toSystemDigits(days)} يوم`
            : `${days}d ago`;
  const uses = isArabic
    ? `${toSystemDigits(item.uses)} ${item.uses === 1 ? "مرة" : item.uses === 2 ? "مرتان" : "مرات"}`
    : `${item.uses}×`;
  return when ? `${uses} · ${isArabic ? "آخر مرة" : "last"} ${when}` : uses;
}

/** شارة الرصيد المُحسّنة: أيقونة محفظة + تدرّج لوني معبّر عن حالة الحساب. */
function BalanceChip({
  balance,
  lang,
  label,
  invertTone = false,
  currencyCode,
}: {
  balance: number;
  lang: string;
  currencyCode?: string | null;
  /** وصف الرصيد في التلميح (الافتراضي «رصيد الحساب»). */
  label?: string;
  /** يعكس الدلالة اللونية: الموجب «مستحق له» بالأخضر (رصيد راتب الموظف). */
  invertTone?: boolean;
}) {
  const positive = invertTone ? balance < 0 : balance > 0;
  const negative = invertTone ? balance > 0 : balance < 0;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums [unicode-bidi:isolate] shadow-2xs",
        positive
          ? "border-amber-400/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          : negative
            ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            : "border-border/70 bg-muted/60 text-muted-foreground",
      )}
      title={label ?? (lang === "ar" ? "رصيد الحساب" : "Account balance")}
    >
      <Wallet className="size-3 shrink-0 opacity-70" />
      {money(balance, currencyCode ?? undefined)}
    </span>
  );
}

/** cmdk item value for the pinned system party (trimmed, as cmdk stores it). */
function pinnedItemValue(option: PartyOption): string {
  return `${option.name} __default__`.trim();
}

/** cmdk item value for a regular party (trimmed, as cmdk stores it). */
function regularItemValue(option: PartyOption): string {
  return `${option.name} ${option.phone ?? ""} ${option.balance ?? ""}`.trim();
}

/**
 * Avatar of the system cash party: the same coloured circle with the name's
 * first letter used in the field, so the list and the field look identical.
 */
function SystemPartyIcon({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br font-extrabold text-white shadow-xs ring-1 ring-black/5",
        CASH_PARTY_COLOR,
        className,
      )}
      aria-hidden="true"
    >
      {nameInitial(name)}
    </span>
  );
}

function partyCommandFilter(value: string, search: string): number {
  if (!search) return 1;
  const normVal = normalizeForSearch(value);
  const normSearch = normalizeForSearch(search);
  if (!normSearch) return 1;
  if (normVal.includes(normSearch)) return 1;

  const searchTokens = normSearch.split(" ").filter(Boolean);
  const valTokens = normVal.split(" ").filter(Boolean);
  const allMatch = searchTokens.every((st) =>
    valTokens.some((vt) => vt.includes(st) || vt.startsWith(st)),
  );
  if (allMatch) return 0.85;
  return 0;
}

export function PartyPicker({
  options,
  value,
  onChange,
  lang,
  label,
  emptyLabel,
  className = "",
  kind,
  autoFocus = false,
  openOnFocus = false,
  onSelectForward,
  id,
  alwaysShowEmpty = false,
  balanceLabel,
  invertBalanceTone = false,
  entity: entityProp,
  sortScope,
  defaultSort,
  sortOptions,
  walkInName,
  onWalkInNameChange,
}: PartyPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  /** The row the keyboard cursor is on (cmdk's controlled value). */
  const [activeItem, setActiveItem] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const pointerFocusRef = useRef(false);
  /** التركيز يعود إلى الزر بعد إغلاق القائمة (Escape) — لا نعيد فتحها. */
  const returnFocusRef = useRef(false);
  const isArabic = lang === "ar";
  const selected = options.find((option) => option.id === value);
  // ── الاسم العابر: يُكتب في خانة البحث نفسها ويُحجز على الجهة النقدية ──
  const cashParty = options.find((option) => option.is_system);
  const walkInEnabled = Boolean(onWalkInNameChange && cashParty);
  const activeWalkIn = walkInEnabled && selected?.is_system ? normalizeWalkInName(walkInName) : "";
  const fallbackLabel = emptyLabel ?? (isArabic ? "اختر جهة" : "Select party");
  const PartyIcon = kind === "customer" ? UserRound : Truck;
  const compact = useIsCompactViewport();

  // ── الفرز ──
  const entity: PartyEntity = entityProp ?? kind;
  const allowedSorts = useMemo<PartySortId[]>(
    () =>
      sortOptions ??
      (entity === "employee"
        ? ["usage", "recent", "name"]
        : entity === "personal"
          ? ["usage", "debt", "credit", "recent", "name"]
          : ["usage", "debt", "credit", "recent", "newest", "name"]),
    [sortOptions, entity],
  );
  const [scopePath, setScopePath] = useState("");
  useEffect(() => {
    if (typeof window !== "undefined") setScopePath(window.location.pathname);
  }, []);
  const fallbackSort: PartySortId =
    defaultSort ??
    (entity !== "employee" && DEBT_FIRST_PATHS.test(sortScope ?? scopePath) ? "debt" : "usage");
  const [sort, setSort] = usePersistedPartySort(
    sortScope ?? `${entity}:${scopePath || "default"}${id ? `:${id}` : ""}`,
    allowedSorts.includes(fallbackSort) ? fallbackSort : allowedSorts[0],
    allowedSorts,
  );
  const { usage, record: recordUsage, refresh: refreshUsage } = usePartyUsage(entity);
  const createdAt = usePartyCreatedAt(entity, open && sort === "newest");
  const walkInHistory = useWalkInNameSuggestions(kind, walkInEnabled && open);
  const typedName = normalizeWalkInName(search);
  const registeredMatch = useMemo(
    () => (typedName ? findRegisteredMatch(typedName, options) : undefined),
    [typedName, options],
  );
  const walkInSuggestions = useMemo(() => {
    const list = walkInHistory.data ?? [];
    if (!search.trim()) return list.slice(0, 5);
    return list.filter((item) => partyCommandFilter(item.name, search) > 0).slice(0, 6);
  }, [walkInHistory.data, search]);
  const typedIsSuggestion = walkInSuggestions.some((item) => item.key === walkInKey(typedName));
  const showWalkInCompose = walkInEnabled && typedName.length >= 2 && !typedIsSuggestion;
  /**
   * Where the cursor starts when the list opens: on the party already chosen,
   * otherwise on the system cash party (the default for a counter sale).
   */
  const initialActiveItem = (): string => {
    const current = options.find((option) => option.id === value);
    if (current) return current.is_system ? pinnedItemValue(current) : regularItemValue(current);
    if (alwaysShowEmpty && emptyLabel) return `__empty__ ${emptyLabel}`;
    const cashParty = options.find((option) => option.is_system);
    return cashParty ? pinnedItemValue(cashParty) : "";
  };

  const setPickerOpen = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setSearch("");
    } else {
      refreshUsage();
      setActiveItem(initialActiveItem());
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  };

  // Bring the pre-selected row into view once the list has rendered.
  useEffect(() => {
    if (!open || search) return;
    const frame = requestAnimationFrame(() => {
      listRef.current
        ?.querySelector<HTMLElement>('[cmdk-item][aria-selected="true"]')
        ?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!autoFocus) return;
    const timer = window.setTimeout(() => {
      triggerRef.current?.focus();
      if (openOnFocus) {
        setPickerOpen(true);
      }
    }, 50);
    return () => window.clearTimeout(timer);
  }, [autoFocus, openOnFocus]);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement !== searchInputRef.current) {
        searchInputRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [open, options]);

  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if (e.key !== "*" || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const trigger = triggerRef.current;
      if (!trigger || trigger.disabled || trigger.offsetParent === null) return;

      const target = e.target as HTMLElement | null;
      if (target instanceof HTMLTextAreaElement) return;
      if (
        target instanceof HTMLInputElement &&
        target.type !== "number" &&
        target.inputMode !== "numeric" &&
        target.inputMode !== "decimal" &&
        !target.readOnly
      ) {
        return;
      }

      const visibleCustomers = Array.from(
        document.querySelectorAll<HTMLElement>('[data-party-picker="customer"]'),
      ).filter((el) => el.offsetParent !== null);
      const visibleAll = Array.from(
        document.querySelectorAll<HTMLElement>("[data-party-picker]"),
      ).filter((el) => el.offsetParent !== null);
      const primary = visibleCustomers[0] ?? visibleAll[0];
      if (primary !== trigger) return;

      e.preventDefault();
      trigger.focus();
      setPickerOpen(true);
    };

    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, []);

  // الشارة «*» تظهر فقط على المنتقي الذي سيفتحه الاختصار فعلًا.
  const showShortcutBadge = usePrimaryShortcutTarget(triggerRef, () => {
    const visible = (selector: string) =>
      Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
        (el) => el.offsetParent !== null,
      );
    return visible('[data-party-picker="customer"]')[0] ?? visible("[data-party-picker]")[0];
  });

  // A system cash party is the explicit counterpart for the blank/walk-in
  // choice. Showing both creates two entries that perform the same role.
  const showEmptyItem = Boolean(
    emptyLabel && (alwaysShowEmpty || !options.some((option) => option.is_system)),
  );

  /**
   * The seeded system party (عميل نقدي / مورد نقدي) is pinned to the TOP of the
   * list and rendered as its own card instead of as one more customer row.
   *
   * It is not a customer in the same sense as the rest — it is the "no name"
   * party every counter sale is booked to, so it must be found first and never
   * be mistaken for someone's account. Pinning it also means the operator does
   * not have to search for a specific name to get the default.
   */
  const { pinned, regular } = useMemo(() => {
    const pinnedOptions = options.filter((option) => option.is_system);
    const rest = sortParties(
      options.filter((option) => !option.is_system),
      sort,
      usage,
      createdAt.data,
    );
    return { pinned: pinnedOptions, regular: rest };
  }, [options, sort, usage, createdAt.data]);
  const isPinnedSelected = Boolean(selected?.is_system) && !activeWalkIn;

  /** لا شيء في القائمة يطابق البحث ⇒ Enter يكتب الاسم العابر مباشرة. */
  const nothingMatches = useMemo(() => {
    if (!search.trim()) return false;
    const hit = (v: string) => partyCommandFilter(v, search) > 0;
    return (
      !pinned.some((o) => hit(pinnedItemValue(o))) &&
      !regular.some((o) => hit(regularItemValue(o))) &&
      walkInSuggestions.length === 0
    );
  }, [search, pinned, regular, walkInSuggestions]);

  const moveForward = () => {
    if (onSelectForward) {
      setTimeout(() => {
        onSelectForward();
      }, 60);
      return;
    }
    if (triggerRef.current) {
      const trigger = triggerRef.current;
      setTimeout(() => {
        if (trigger.isConnected) moveFieldFocus(trigger, "next");
      }, 60);
    }
  };

  const selectWalkIn = (name: string) => {
    const clean = normalizeWalkInName(name);
    if (!clean || !cashParty || !onWalkInNameChange) return;
    onChange(cashParty.id);
    onWalkInNameChange(clean);
    setPickerOpen(false);
    moveForward();
  };

  const select = (nextValue: string) => {
    recordUsage(nextValue);
    onChange(nextValue);
    if (onWalkInNameChange && walkInName) onWalkInNameChange("");
    setPickerOpen(false);
    if (onSelectForward) {
      setTimeout(() => {
        onSelectForward();
      }, 60);
      return;
    }
    /*
     * نقل التركيز إلى الحقل التالي (طريقة الدفع) فور الاختيار
     */
    if (triggerRef.current) {
      const trigger = triggerRef.current;
      setTimeout(() => {
        if (trigger.isConnected) {
          moveFieldFocus(trigger, "next");
        }
      }, 60);
    }
  };

  const emptyItem = showEmptyItem ? (
    <>
      <CommandItem
        value={`__empty__ ${emptyLabel}`}
        onSelect={() => select("")}
        className={`mb-1 min-h-11 gap-2.5 rounded-xl px-2.5 py-2 ring-1 ring-inset ${!value ? "bg-primary/[0.09] text-primary ring-primary/25" : "ring-transparent"}`}
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
          <UserRound className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{emptyLabel}</span>
        <Check className={`size-4 ${value ? "opacity-0" : "opacity-100"}`} />
      </CommandItem>
      <CommandSeparator className="bg-border/50" />
    </>
  ) : null;

  const walkInGroup =
    walkInEnabled && walkInSuggestions.length > 0 ? (
      <CommandGroup
        heading={
          <span className="flex items-center gap-1 text-[10px] font-semibold text-emerald-700/90 dark:text-emerald-300/90">
            <History className="size-3" />
            {isArabic ? "أسماء عابرة سابقة" : "Previous walk-in names"}
            <span className="font-normal text-muted-foreground">
              {isArabic ? "· نقدي بلا حساب" : "· cash, no account"}
            </span>
          </span>
        }
        className="mt-1 border-t border-border/50 p-0 pt-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-items]]:space-y-1"
      >
        {walkInSuggestions.map((item) => {
          const active = Boolean(activeWalkIn) && walkInKey(activeWalkIn) === item.key;
          return (
            <CommandItem
              key={item.key}
              value={`__walkin__ ${item.name}`}
              onSelect={() => selectWalkIn(item.name)}
              className={cn(
                "min-h-12 gap-2.5 rounded-xl px-2.5 py-2 ring-1 ring-inset transition-colors",
                active
                  ? "bg-emerald-500/[0.09] ring-emerald-500/30"
                  : "ring-transparent hover:bg-emerald-500/[0.05] data-[selected=true]:bg-emerald-500/[0.07]",
              )}
            >
              <WalkInAvatar name={item.name} className="size-8" />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-xs font-semibold text-foreground">
                    {item.name}
                  </span>
                  <WalkInBadge lang={lang} />
                </span>
                <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                  {walkInUsageLabel(item, isArabic)}
                </span>
              </span>
              <Check
                className={`size-4 shrink-0 text-emerald-600 ${active ? "opacity-100" : "opacity-0"}`}
              />
            </CommandItem>
          );
        })}
      </CommandGroup>
    ) : null;

  const walkInVerb =
    kind === "supplier"
      ? isArabic
        ? "شراء نقدي باسم"
        : "Cash purchase as"
      : isArabic
        ? "بيع نقدي باسم"
        : "Cash sale as";

  const walkInCompose = showWalkInCompose ? (
    <div className="shrink-0 border-t border-border/60 bg-gradient-to-t from-emerald-500/[0.06] to-transparent p-2">
      <button
        type="button"
        tabIndex={-1}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => selectWalkIn(typedName)}
        className="group flex w-full items-center gap-2.5 rounded-xl border border-dashed border-emerald-500/45 bg-background/70 px-2.5 py-2 text-start transition hover:border-emerald-500/70 hover:bg-emerald-500/[0.08] active:scale-[0.99]"
      >
        <WalkInAvatar name={typedName} className="size-8 text-xs" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-bold text-foreground">
            {walkInVerb}{" "}
            <span className="text-emerald-700 dark:text-emerald-300">«{typedName}»</span>
          </span>
          <span
            className={cn(
              "mt-0.5 block truncate text-[10px]",
              registeredMatch
                ? "font-semibold text-amber-700 dark:text-amber-300"
                : "text-muted-foreground",
            )}
          >
            {registeredMatch
              ? kind === "supplier"
                ? isArabic
                  ? "يوجد مورد مسجّل بنفس الاسم — اختره من القائمة إن كان له حساب"
                  : "A registered supplier has this name — pick it to use their account"
                : isArabic
                  ? "يوجد عميل مسجّل بنفس الاسم — اختره من القائمة إن كان له حساب"
                  : "A registered customer has this name — pick it to use their account"
              : isArabic
                ? "نقدي فقط · لا يُفتح له حساب ولا يُسجَّل عليه رصيد"
                : "Cash only · no account, no balance"}
          </span>
        </span>
        <kbd className="hidden shrink-0 rounded-md border border-border/70 bg-muted/70 px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground sm:inline">
          {nothingMatches ? "Enter" : "Alt+Enter"}
        </kbd>
      </button>
    </div>
  ) : null;

  const panel = (
    <>
      {/* الهدر: تدرّج أنيق بلون الـ primary يتلاشى تدريجياً بعد الهدر — بلا رمادي */}
      <div className="flex shrink-0 items-center justify-between border-b border-border/70 bg-gradient-to-b from-primary/[0.12] via-primary/[0.05] to-transparent px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/15 bg-primary/10 text-primary">
            <PartyIcon className="size-4.5" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold text-foreground">{label}</span>
            <span className="block text-[11px] text-muted-foreground">
              {walkInEnabled
                ? isArabic
                  ? "اختر من القائمة أو اكتب اسماً عابراً"
                  : "Pick from the list or type a walk-in name"
                : isArabic
                  ? "اختر من القائمة أو ابحث"
                  : "Select or search"}
            </span>
          </span>
        </div>
        <span className="flex shrink-0 items-center gap-1.5">
          <span className="rounded-full border border-border/70 bg-background/80 px-2 py-1 text-[10px] font-medium text-muted-foreground">
            {options.length}
          </span>
          {compact && (
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="grid size-8 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
              aria-label={isArabic ? "إغلاق" : "Close"}
            >
              <X className="size-4" />
            </button>
          )}
        </span>
      </div>
      {/* فرز القائمة — فوق البحث، ويُحفظ لهذه الشاشة */}
      <div
        role="radiogroup"
        aria-label={isArabic ? "ترتيب القائمة" : "Sort list"}
        className="flex shrink-0 gap-1.5 overflow-x-auto overscroll-x-contain border-b border-border/60 px-2.5 py-2 [scrollbar-width:none]"
      >
        {allowedSorts.map((sortId) => {
          const active = sort === sortId;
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
                setSort(sortId);
                setActiveItem("");
                listRef.current?.scrollTo({ top: 0 });
                searchInputRef.current?.focus();
              }}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold transition",
                active
                  ? "border-primary/40 bg-primary text-primary-foreground shadow-sm shadow-primary/20"
                  : "border-border/70 bg-background/70 text-muted-foreground hover:border-primary/30 hover:text-foreground",
              )}
            >
              <Icon className="size-3" />
              {partySortLabel(sortId, entity, isArabic)}
            </button>
          );
        })}
      </div>
      <Command
        dir={isArabic ? "rtl" : "ltr"}
        filter={partyCommandFilter}
        shouldFilter={true}
        value={activeItem}
        onValueChange={setActiveItem}
        className="flex min-h-0 flex-1 flex-col rounded-none bg-transparent"
      >
        <CommandInput
          ref={searchInputRef}
          value={search}
          onValueChange={setSearch}
          autoFocus
          maxLength={walkInEnabled ? 80 : undefined}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              showWalkInCompose &&
              (e.altKey || nothingMatches) &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              e.stopPropagation();
              selectWalkIn(typedName);
            }
          }}
          placeholder={
            walkInEnabled
              ? isArabic
                ? "ابحث أو اكتب اسماً عابراً..."
                : "Search or type a walk-in name..."
              : isArabic
                ? "ابحث بالاسم أو الهاتف..."
                : "Search name or phone..."
          }
          className="h-11 text-xs"
        />
        <CommandList
          ref={listRef}
          className="max-h-none min-h-0 flex-1 overscroll-contain p-1.5 custom-scrollbar"
        >
          {/* خيار «كل العملاء» كفلتر: أول القائمة قبل الجهة النقدية */}
          {alwaysShowEmpty && emptyItem}
          {pinned.length > 0 && (
            <>
              <CommandGroup
                heading={
                  <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-primary/80">
                    <Sparkles className="size-3" />
                    {isArabic ? "الجهة الافتراضية" : "Default party"}
                  </span>
                }
                className="mb-1 p-0 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-items]]:space-y-1"
              >
                {pinned.map((option) => {
                  const active = value === option.id && !activeWalkIn;
                  return (
                    <CommandItem
                      key={option.id}
                      value={pinnedItemValue(option)}
                      onSelect={() => select(option.id)}
                      className={`flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition ${
                        active
                          ? "border-primary/40 bg-primary/10"
                          : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]"
                      }`}
                    >
                      <SystemPartyIcon name={option.name} className="size-8 text-xs" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-bold text-foreground">
                          {option.name}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {kind === "supplier"
                            ? isArabic
                              ? "شراء فوري نقدي — بدون رصيد آجل"
                              : "Walk-in cash purchase — no credit"
                            : isArabic
                              ? "بيع فوري نقدي — لا يُسجَّل عليه دين"
                              : "Walk-in cash sale — cannot carry debt"}
                        </span>
                      </span>
                      <Check
                        className={`size-4 shrink-0 text-primary ${active ? "opacity-100" : "opacity-0"}`}
                      />
                    </CommandItem>
                  );
                })}
              </CommandGroup>
              <CommandSeparator className="my-1 bg-border/50" />
            </>
          )}
          <CommandEmpty className="py-8 text-xs text-muted-foreground">
            {showWalkInCompose
              ? isArabic
                ? "لا يوجد مطابق في القائمة — اضغط Enter لكتابة الاسم على الفاتورة"
                : "No match — press Enter to use this name on the document"
              : isArabic
                ? "لا توجد نتائج مطابقة"
                : "No matching results"}
          </CommandEmpty>
          {showEmptyItem && !alwaysShowEmpty && emptyItem}
          {regular.length > 0 && (
            <CommandGroup
              heading={
                pinned.length > 0 ? (
                  <span className="text-[10px] font-semibold text-muted-foreground">
                    {isArabic ? "بقية العملاء" : "Other parties"}
                  </span>
                ) : undefined
              }
              className="p-0 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-items]]:space-y-1"
            >
              {regular.map((option) => {
                const active = value === option.id;
                const balance = option.balance != null ? Number(option.balance) : null;
                return (
                  <CommandItem
                    key={option.id}
                    value={regularItemValue(option)}
                    onSelect={() => select(option.id)}
                    className={`min-h-14 items-start gap-2.5 rounded-xl px-2.5 py-2 ring-1 ring-inset transition-colors ${active ? "bg-primary/[0.09] text-foreground ring-primary/25 shadow-[0_1px_4px_oklch(0_0_0/0.05)]" : "ring-transparent hover:bg-primary/[0.04]"}`}
                  >
                    {/* أفاتار دائري معبّر بلون مشتق من اسم العميل */}
                    <PartyAvatar name={option.name} className="mt-0.5 size-8" />
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block truncate text-xs font-semibold ${active ? "text-primary" : ""}`}
                      >
                        {option.name}
                      </span>
                      <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[10px] text-muted-foreground">
                        <span className="min-w-0 flex-1 truncate">
                          {option.phone || (isArabic ? "بدون هاتف" : "No phone")}
                        </span>
                        {balance != null && balance !== 0 && (
                          <>
                            {/* فاصل عمودي أنيق بين الهاتف والرصيد */}
                            <span
                              className="h-2.5 w-px shrink-0 rounded bg-border/80"
                              aria-hidden="true"
                            />
                            <BalanceChip
                              balance={balance}
                              lang={lang}
                              label={balanceLabel}
                              invertTone={invertBalanceTone}
                              currencyCode={option.currencyCode}
                            />
                          </>
                        )}
                      </span>
                    </span>
                    <Check
                      className={`mt-1 size-4 shrink-0 text-primary ${active ? "opacity-100" : "opacity-0"}`}
                    />
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}
          {/* الأسماء العابرة السابقة دائمًا في آخر القائمة: لا تزاحم العملاء المسجلين،
              وتبقى قابلة للبحث وتظهر نتائجها عند كتابة جزء من الاسم. */}
          {walkInGroup}
        </CommandList>
      </Command>
      {walkInCompose}
    </>
  );

  return (
    <Popover open={open} onOpenChange={setPickerOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          id={id}
          type="button"
          autoFocus={autoFocus}
          variant="outline"
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          data-form-nav
          data-party-picker={kind}
          aria-keyshortcuts={showShortcutBadge ? "*" : undefined}
          title={
            showShortcutBadge
              ? isArabic
                ? "اختصار الفتح: * من أي مكان"
                : "Shortcut: press * anywhere"
              : undefined
          }
          onPointerDown={() => {
            pointerFocusRef.current = true;
            requestAnimationFrame(() => {
              pointerFocusRef.current = false;
            });
          }}
          onFocus={() => {
            // Keyboard navigation opens the chooser. Pointer clicks keep the
            // normal click-to-toggle behavior.
            if (openOnFocus && !pointerFocusRef.current && !returnFocusRef.current) {
              setPickerOpen(true);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (onSelectForward && selected) {
                onSelectForward();
                return;
              }
              if (selected) {
                moveFieldFocus(e.currentTarget, "next");
              } else {
                setPickerOpen(true);
              }
              return;
            }
            if ([" ", "ArrowDown", "ArrowUp"].includes(e.key)) {
              e.preventDefault();
              setPickerOpen(true);
            }
          }}
          className={cn(
            "group relative h-10 min-w-0 w-full justify-between items-center gap-2 rounded-2xl border border-border/70 bg-background/80 px-2.5 text-start shadow-xs transition hover:border-primary/40 hover:bg-primary/[0.035]",
            className,
          )}
        >
          {showShortcutBadge && <ShortcutKeyBadge keyLabel="*" tone="primary" />}
          {/* الجانب الأيمن: الأفاتار + اسم العميل/المورد موزون في المنتصف تماماً دون أي تشويش */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {activeWalkIn ? (
              <WalkInAvatar name={activeWalkIn} className="size-7 text-[11px]" />
            ) : selected?.is_system ? (
              <SystemPartyIcon name={selected.name} className="size-7 text-[11px]" />
            ) : selected ? (
              <PartyAvatar name={selected.name} className="size-7 text-[11px]" />
            ) : (
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                <PartyIcon className="size-4" />
              </span>
            )}
            <span className="truncate text-xs font-bold text-foreground leading-normal">
              {activeWalkIn || selected?.name || fallbackLabel}
            </span>
          </div>

          {/* الجانب الأيسر: شارة افتراضي (للجهة النقدية بدون رصيد) أو الرصيد للعملاء العاديين + سهم منسدل أنيق */}
          <div className="flex shrink-0 items-center gap-1.5">
            {activeWalkIn ? (
              <WalkInBadge lang={lang} />
            ) : isPinnedSelected ? (
              <span className="rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary shadow-2xs">
                {isArabic ? "افتراضي" : "Default"}
              </span>
            ) : (
              selected?.balance != null &&
              (Number(selected.balance) !== 0 || invertBalanceTone) && (
                <BalanceChip
                  balance={Number(selected.balance)}
                  lang={lang}
                  label={balanceLabel}
                  invertTone={invertBalanceTone}
                  currencyCode={selected.currencyCode}
                />
              )
            )}
            <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2/70 text-muted-foreground/80 transition-colors group-hover:bg-muted group-hover:text-foreground">
              <ChevronDown
                className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")}
              />
            </span>
          </div>
        </Button>
      </PopoverTrigger>
      {!compact && (
        <PopoverContent
          side="bottom"
          align={isArabic ? "end" : "start"}
          sideOffset={5}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            searchInputRef.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            // Escape يعيد التركيز إلى الزر دون إعادة فتح القائمة (openOnFocus)،
            // ومغادرة القائمة بـ Tab/Shift+Enter تُبقي التركيز حيث انتقل.
            e.preventDefault();
            const active = document.activeElement;
            if (!active || active === document.body) {
              returnFocusRef.current = true;
              triggerRef.current?.focus();
              returnFocusRef.current = false;
            }
          }}
          collisionPadding={{ top: 12, bottom: 12, left: 12, right: 12 }}
          sticky="always"
          avoidCollisions
          onWheel={(e) => e.stopPropagation()}
          className="flex max-h-[min(32rem,var(--radix-popover-content-available-height,70dvh))] w-[min(380px,calc(100vw-1rem))] flex-col overflow-hidden rounded-2xl border-border/70 bg-popover p-0 shadow-2xl"
        >
          {panel}
        </PopoverContent>
      )}
      {compact && (
        <DialogPrimitive.Root open={open} onOpenChange={setPickerOpen}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-[80] bg-black/40 backdrop-blur-[1px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
            <DialogPrimitive.Content
              aria-describedby={undefined}
              onOpenAutoFocus={(e) => {
                e.preventDefault();
                searchInputRef.current?.focus();
              }}
              onCloseAutoFocus={(e) => {
                // Escape يعيد التركيز إلى الزر دون إعادة فتح القائمة (openOnFocus)،
                // ومغادرة القائمة بـ Tab/Shift+Enter تُبقي التركيز حيث انتقل.
                e.preventDefault();
                const active = document.activeElement;
                if (!active || active === document.body) {
                  returnFocusRef.current = true;
                  triggerRef.current?.focus();
                  returnFocusRef.current = false;
                }
              }}
              className="fixed inset-x-2 top-2 z-[81] flex max-h-[calc(100dvh-1rem)] flex-col overflow-hidden rounded-2xl border border-border/70 bg-popover text-popover-foreground shadow-2xl outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-top-4"
              dir={isArabic ? "rtl" : "ltr"}
            >
              <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>
              {panel}
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      )}
    </Popover>
  );
}
