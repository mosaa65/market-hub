"use client";

/**
 * خيارات فلترة جاهزة بألوان وأيقونات النظام نفسها، حتى تظهر قائمة الفلترة
 * بنفس هوية منتقي طريقة الدفع وقائمة العملاء والموردين في كل الشاشات:
 *
 *  • طرق السداد: نفس أفاتار `PaymentMethodAvatar` وتدرّج عائلة الحساب،
 *    مجمّعة (صندوق ← آجل ← بنك ← محفظة ← بطاقة ← أخرى) مع شارة الكود.
 *  • حالات الفاتورة والسداد: نفس ألوان شارات الحالة في الجداول
 *    (أخضر مسددة، كهرماني جزئي، وردي آجل، برتقالي مرتجع جزئي…).
 *  • العملاء والموردون: نفس `PartyAvatar` الدائري بالحرف الأول ولون ثابت.
 */

import * as React from "react";
import {
  Ban,
  Banknote,
  CheckCircle2,
  CircleDollarSign,
  Coins,
  CreditCard,
  FilePen,
  FileText,
  Hourglass,
  Landmark,
  Layers,
  PieChart,
  Receipt,
  RotateCcw,
  Smartphone,
  Sparkles,
  Truck,
  Undo2,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { PaymentMethodAvatar } from "@/components/ui/payment-method/payment-method-select";
import { PartyAvatar } from "@/components/commerce/party-picker";
import {
  CATALOG_BY_LEGACY_VALUE,
  LEDGER_KIND_ACCOUNT_CODE,
  PAYMENT_METHOD_CATALOG,
  ledgerKindLabel,
  type LedgerKind,
} from "@/lib/payments/payment-methods";
import type { FilterOption, FilterPickerConfig } from "@/components/ui/table-toolbar";

/* ------------------------------------------------------------------ */
/* Payment methods                                                     */
/* ------------------------------------------------------------------ */

const KIND_ORDER: Array<LedgerKind | "SPLIT"> = [
  "CASH",
  "CREDIT",
  "BANK",
  "WALLET",
  "CARD",
  "OTHER",
  "SPLIT",
];

const KIND_ICON: Record<LedgerKind | "SPLIT", LucideIcon> = {
  CASH: Banknote,
  CREDIT: Coins,
  BANK: Landmark,
  WALLET: Smartphone,
  CARD: CreditCard,
  OTHER: Receipt,
  SPLIT: Sparkles,
};

function kindDescription(
  kind: LedgerKind | "SPLIT",
  isAr: boolean,
  party: "customer" | "supplier",
) {
  switch (kind) {
    case "CASH":
      return isAr ? "مستندات سُدّدت نقداً من الصندوق" : "Settled in cash";
    case "CREDIT":
      return party === "supplier"
        ? isAr
          ? "ذمة للمورد — لم يُدفع الآن"
          : "Owed to the supplier"
        : isAr
          ? "ذمم العميل — لا يُحصَّل الآن"
          : "On the customer's account";
    case "BANK":
      return isAr ? "تحويلات عبر الحساب البنكي" : "Via bank account";
    case "WALLET":
      return isAr ? "عبر المحفظة الإلكترونية" : "Via mobile wallet";
    case "CARD":
      return isAr ? "بطاقة / شبكة" : "Card / POS";
    case "SPLIT":
      return isAr ? "السداد بأكثر من طريقة واحدة" : "Paid with several methods";
    default:
      return isAr ? "طرق سداد أخرى" : "Other methods";
  }
}

function kindGroupLabel(kind: LedgerKind | "SPLIT", isAr: boolean) {
  if (kind === "SPLIT") return isAr ? "الدفع المركب" : "Split tender";
  return ledgerKindLabel(kind, isAr ? "ar" : "en");
}

function CodeBadge({ code }: { code: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-primary/25 bg-primary/10 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-primary shadow-2xs [unicode-bidi:isolate]">
      <Landmark className="size-2.5 shrink-0 opacity-75" aria-hidden />
      {code}
    </span>
  );
}

function ToneBadge({ tone, children }: { tone: "amber" | "fuchsia"; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-bold shadow-2xs",
        tone === "amber"
          ? "border-amber-400/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          : "border-fuchsia-400/30 bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300",
      )}
    >
      {children}
    </span>
  );
}

/**
 * يُغني أي قائمة `{ value, label }` لطرق السداد (قيم `legacyValue` المخزّنة في
 * المستندات) بالأيقونة والمجموعة والوصف وشارة الحساب، ويرتّبها بترتيب العائلات.
 */
export function enrichPaymentMethodOptions(
  options: ReadonlyArray<{ value: string; label: string }>,
  isAr: boolean,
  party: "customer" | "supplier" = "customer",
): FilterOption[] {
  const enriched = options.map((option) => {
    const def = CATALOG_BY_LEGACY_VALUE.get(option.value);
    const isSplit = option.value === "split";
    const kind: LedgerKind | "SPLIT" = isSplit
      ? "SPLIT"
      : def?.isCreditTerm
        ? "CREDIT"
        : (def?.ledgerKind ?? (option.value === "card" ? "CARD" : "OTHER"));
    const GroupIcon = KIND_ICON[kind];
    const code =
      def?.defaultAccountCode ??
      (kind !== "SPLIT" && kind !== "CREDIT" ? LEDGER_KIND_ACCOUNT_CODE[kind] : null);
    const badge =
      kind === "SPLIT" ? (
        <ToneBadge tone="fuchsia">{isAr ? "مجزأ" : "Split"}</ToneBadge>
      ) : kind === "CREDIT" ? (
        <ToneBadge tone="amber">{ledgerKindLabel("CREDIT", isAr ? "ar" : "en")}</ToneBadge>
      ) : code ? (
        <CodeBadge code={code} />
      ) : undefined;
    return {
      kind,
      option: {
        value: option.value,
        label: option.label,
        description: kindDescription(kind, isAr, party),
        icon: (
          <PaymentMethodAvatar
            methodId={def?.id ?? option.value}
            iconKey={def?.iconKey ?? option.value}
            ledgerKind={kind === "SPLIT" ? undefined : kind}
            isSplit={isSplit}
            className="size-8"
          />
        ),
        group: kindGroupLabel(kind, isAr),
        groupIcon: <GroupIcon aria-hidden />,
        badge,
        keywords: `${option.value} ${def?.nameAr ?? ""} ${def?.nameEn ?? ""} ${code ?? ""}`,
      } satisfies FilterOption,
    };
  });
  return enriched
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.index - b.index)
    .map((entry) => entry.option);
}

/** كل طرق الكتالوج (بقيمتها المخزّنة) كخيارات فلترة غنية. */
export function catalogPaymentMethodFilterOptions(
  isAr: boolean,
  opts: { includeSplit?: boolean; party?: "customer" | "supplier" } = {},
): FilterOption[] {
  const unique = new Map<string, { value: string; label: string }>();
  for (const method of PAYMENT_METHOD_CATALOG) {
    if (method.legacyValue === "split" && !opts.includeSplit) continue;
    if (method.legacyValue === "split" && method.id !== "split") continue;
    if (unique.has(method.legacyValue)) continue;
    unique.set(method.legacyValue, {
      value: method.legacyValue,
      label: isAr ? method.nameAr : (method.nameEn ?? method.nameAr),
    });
  }
  return enrichPaymentMethodOptions(Array.from(unique.values()), isAr, opts.party);
}

export function paymentMethodPicker(isAr: boolean, title?: string): FilterPickerConfig {
  return {
    title: title ?? (isAr ? "طريقة السداد" : "Payment method"),
    subtitle: isAr ? "اختر طريقة الدفع أو الصندوق أو البنك" : "Pick a method, cashbox or bank",
    icon: <Wallet />,
    searchPlaceholder: isAr
      ? "ابحث عن طريقة دفع، صندوق، بنك، أو حساب..."
      : "Search method, cashbox, bank...",
    allDescription: isAr ? "كل طرق السداد" : "All payment methods",
  };
}

/* ------------------------------------------------------------------ */
/* Invoice & payment statuses                                          */
/* ------------------------------------------------------------------ */

type StatusMeta = {
  gradient: string;
  icon: LucideIcon;
  group: "payment" | "document";
  ar: string;
  en: string;
  hintAr: string;
  hintEn: string;
};

const STATUS_META: Record<string, StatusMeta> = {
  paid: {
    gradient: "from-emerald-500/90 to-teal-600/90",
    icon: CheckCircle2,
    group: "payment",
    ar: "مسددة بالكامل",
    en: "Fully paid",
    hintAr: "سُدّد المبلغ كاملاً",
    hintEn: "Settled in full",
  },
  partial: {
    gradient: "from-amber-500/90 to-orange-500/90",
    icon: PieChart,
    group: "payment",
    ar: "دفع جزئي",
    en: "Partial payment",
    hintAr: "سُدّد جزء والباقي متبقٍّ",
    hintEn: "Part paid, balance due",
  },
  unpaid: {
    gradient: "from-rose-500/90 to-pink-600/90",
    icon: Hourglass,
    group: "payment",
    ar: "غير مسددة (آجل)",
    en: "Unpaid",
    hintAr: "لم يُسدَّد شيء — على الحساب",
    hintEn: "Nothing paid yet",
  },
  partial_return: {
    gradient: "from-orange-500/90 to-amber-600/90",
    icon: Undo2,
    group: "document",
    ar: "مرتجع جزئي",
    en: "Partial return",
    hintAr: "أُرجع جزء من الأصناف",
    hintEn: "Some items returned",
  },
  returned: {
    gradient: "from-violet-500/90 to-purple-600/90",
    icon: RotateCcw,
    group: "document",
    ar: "مرتجعة بالكامل",
    en: "Fully returned",
    hintAr: "أُرجعت كل الأصناف",
    hintEn: "All items returned",
  },
  fully_returned: {
    gradient: "from-violet-500/90 to-purple-600/90",
    icon: RotateCcw,
    group: "document",
    ar: "مرتجعة بالكامل",
    en: "Fully returned",
    hintAr: "أُرجعت كل الأصناف",
    hintEn: "All items returned",
  },
  standalone: {
    gradient: "from-sky-500/90 to-blue-600/90",
    icon: FileText,
    group: "document",
    ar: "مرتجع مباشر",
    en: "Direct return",
    hintAr: "مرتجع بدون فاتورة مرتبطة",
    hintEn: "No linked invoice",
  },
  cancelled: {
    gradient: "from-zinc-400/90 to-zinc-600/90",
    icon: Ban,
    group: "document",
    ar: "ملغاة",
    en: "Cancelled",
    hintAr: "فاتورة ملغاة لا تؤثر على الأرصدة",
    hintEn: "No effect on balances",
  },
  draft: {
    gradient: "from-slate-400/90 to-slate-600/90",
    icon: FilePen,
    group: "document",
    ar: "مسودة",
    en: "Draft",
    hintAr: "لم تُعتمد بعد",
    hintEn: "Not posted yet",
  },
};

export function StatusAvatar({ status, className }: { status: string; className?: string }) {
  const meta = STATUS_META[status];
  const Icon = meta?.icon ?? CircleDollarSign;
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br text-white shadow-xs ring-1 ring-black/5",
        meta?.gradient ?? "from-slate-500/90 to-zinc-600/90",
        className,
      )}
    >
      <Icon className="size-3.5" />
    </span>
  );
}

/**
 * خيارات حالة الفاتورة والسداد بألوان شارات الجدول. تُمرَّر القيم بالترتيب
 * المطلوب، ويمكن تجاوز الاسم بـ `labels`.
 */
export function invoiceStatusFilterOptions(
  values: readonly string[],
  isAr: boolean,
  labels: Partial<Record<string, string>> = {},
): FilterOption[] {
  const groupLabel = (group: StatusMeta["group"]) =>
    group === "payment"
      ? isAr
        ? "حالة السداد"
        : "Payment status"
      : isAr
        ? "حالة الفاتورة"
        : "Document status";
  return values.map((value) => {
    const meta = STATUS_META[value];
    const group = meta?.group ?? "document";
    return {
      value,
      label: labels[value] ?? (meta ? (isAr ? meta.ar : meta.en) : value),
      description: meta ? (isAr ? meta.hintAr : meta.hintEn) : undefined,
      icon: <StatusAvatar status={value} />,
      group: groupLabel(group),
      groupIcon: group === "payment" ? <CircleDollarSign aria-hidden /> : <Layers aria-hidden />,
    };
  });
}

export function invoiceStatusPicker(isAr: boolean, title?: string): FilterPickerConfig {
  return {
    title: title ?? (isAr ? "حالة الفاتورة والسداد" : "Invoice & payment status"),
    subtitle: isAr
      ? "اعرض الفواتير حسب حالة السداد أو المرتجع"
      : "Filter by payment or return state",
    icon: <CircleDollarSign />,
    searchPlaceholder: isAr ? "ابحث عن حالة..." : "Search status...",
    allDescription: isAr ? "كل الحالات" : "All statuses",
  };
}

/* ------------------------------------------------------------------ */
/* Customers & suppliers                                               */
/* ------------------------------------------------------------------ */

export interface PartyFilterSource {
  id: string;
  name: string;
  phone?: string | null;
  is_system?: boolean | null;
}

export function partyFilterOptions(
  parties: readonly PartyFilterSource[],
  kind: "customer" | "supplier",
  isAr: boolean,
): FilterOption[] {
  const cashGroup = isAr ? "نقدي" : "Cash";
  const mainGroup =
    kind === "customer" ? (isAr ? "العملاء" : "Customers") : isAr ? "الموردون" : "Suppliers";
  const GroupIcon = kind === "customer" ? Users : Truck;
  const seen = new Set<string>();
  const system: FilterOption[] = [];
  const regular: FilterOption[] = [];
  for (const party of parties) {
    if (!party.id || seen.has(party.id)) continue;
    seen.add(party.id);
    const name = party.name || "—";
    const option: FilterOption = {
      value: party.id,
      label: name,
      description:
        party.phone ||
        (party.is_system
          ? isAr
            ? "جهة نقدية — بدون حساب آجل"
            : "Cash party"
          : kind === "customer"
            ? isAr
              ? "عميل"
              : "Customer"
            : isAr
              ? "مورد"
              : "Supplier"),
      icon: <PartyAvatar name={name} className="size-8 text-xs" />,
      group: party.is_system ? cashGroup : mainGroup,
      groupIcon: party.is_system ? <Banknote aria-hidden /> : <GroupIcon aria-hidden />,
      keywords: party.phone ?? "",
    };
    (party.is_system ? system : regular).push(option);
  }
  regular.sort((a, b) => a.label.localeCompare(b.label, "ar"));
  return [...system, ...regular];
}

export function partyPicker(kind: "customer" | "supplier", isAr: boolean): FilterPickerConfig {
  const customer = kind === "customer";
  return {
    title: customer ? (isAr ? "العميل" : "Customer") : isAr ? "المورد" : "Supplier",
    subtitle: customer
      ? isAr
        ? "اعرض مستندات عميل محدد"
        : "Show one customer's documents"
      : isAr
        ? "اعرض مستندات مورد محدد"
        : "Show one supplier's documents",
    icon: customer ? <UserRound /> : <Truck />,
    searchPlaceholder: customer
      ? isAr
        ? "ابحث باسم العميل أو رقم الهاتف..."
        : "Search customer name or phone..."
      : isAr
        ? "ابحث باسم المورد أو رقم الهاتف..."
        : "Search supplier name or phone...",
    allDescription: customer
      ? isAr
        ? "كل العملاء"
        : "All customers"
      : isAr
        ? "كل الموردين"
        : "All suppliers",
  };
}

/* ------------------------------------------------------------------ */
/* Generic icon options (warehouses, refund channels…)                 */
/* ------------------------------------------------------------------ */

export function iconFilterOptions(
  options: ReadonlyArray<{ value: string; label: string; description?: string }>,
  Icon: LucideIcon,
  gradient = "from-sky-500/90 to-blue-600/90",
): FilterOption[] {
  return options.map((option) => ({
    ...option,
    icon: (
      <span
        aria-hidden
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br text-white shadow-xs ring-1 ring-black/5",
          gradient,
        )}
      >
        <Icon className="size-3.5" />
      </span>
    ),
  }));
}
