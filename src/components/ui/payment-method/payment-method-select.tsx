"use client";

import { ShortcutKeyBadge, usePrimaryShortcutTarget } from "@/components/ui/shortcut-key-badge";
import { normalizeForSearch } from "@/design/fuzzy";
import * as React from "react";
import {
  AlertCircle,
  Banknote,
  Check,
  ChevronDown,
  Coins,
  CreditCard,
  Hash,
  Landmark,
  Layers,
  Search,
  Smartphone,
  Sparkles,
  UserRound,
  Wallet,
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
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import {
  PICKER_COMMAND_CLASS,
  PICKER_LIST_CLASS,
  PICKER_SORT_MIN_OPTIONS,
  PickerHeader,
  PickerSortChips,
  PickerSurface,
  sortPickerItems,
  useIsCompactViewport,
  usePickerSort,
  usePickerUsage,
  type PickerSortId,
} from "@/components/ui/picker-kit";
import { moveFieldFocus } from "@/lib/keyboard/form-navigation";
import { useI18n } from "@/lib/i18n";
import {
  LEDGER_KIND_ACCOUNT_CODE,
  ledgerKindLabel,
  paymentMethodIcon,
  paymentMethodIconAsset,
  paymentReferenceLabel,
  paymentUiText,
  type LedgerKind,
  type PaymentContext,
} from "@/lib/payments/payment-methods";
import type { ResolvedPaymentMethod } from "@/hooks/use-payment-methods";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { todayKey } from "@/lib/time/business-date";

/**
 * لوحة ألوان وتدرجات معبرة لطرق الدفع مستوحاة من نمط قائمة العملاء ودليل الحسابات
 */
const METHOD_AVATAR_GRADIENTS: Record<LedgerKind | "SPLIT" | "DEFAULT", string> = {
  CASH: "from-emerald-500/90 to-teal-600/90",
  BANK: "from-indigo-500/90 to-blue-600/90",
  WALLET: "from-cyan-500/90 to-sky-600/90",
  CARD: "from-violet-500/90 to-purple-600/90",
  CREDIT: "from-amber-500/90 to-orange-600/90",
  OTHER: "from-slate-500/90 to-zinc-600/90",
  SPLIT: "from-fuchsia-500/90 to-pink-600/90",
  DEFAULT: "from-slate-500/90 to-zinc-600/90",
};

/**
 * أيقونة أو أفاتار طريقة الدفع مع تدرج لوني يعكس طبيعة الطريقة أو الشعار المعتمد
 */
export function PaymentMethodAvatar({
  methodId,
  iconKey,
  ledgerKind,
  className,
  isSplit = false,
}: {
  methodId?: string | null;
  iconKey?: string;
  ledgerKind?: LedgerKind;
  className?: string;
  isSplit?: boolean;
}) {
  // في وضع الدفع المجزأ لا نعرض شعار آخر طريقة مختارة (محفظة/بنك) بل أيقونة المجزأ.
  const asset = !isSplit && methodId ? paymentMethodIconAsset(methodId) : undefined;
  const gradient = isSplit
    ? METHOD_AVATAR_GRADIENTS.SPLIT
    : ledgerKind
      ? (METHOD_AVATAR_GRADIENTS[ledgerKind] ?? METHOD_AVATAR_GRADIENTS.DEFAULT)
      : METHOD_AVATAR_GRADIENTS.DEFAULT;

  const Icon = isSplit ? Layers : paymentMethodIcon(iconKey ?? "generic", ledgerKind);

  return (
    <span
      className={cn(
        "grid size-7 shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br text-white shadow-xs ring-1 ring-black/5",
        gradient,
        className,
      )}
      aria-hidden="true"
    >
      {asset ? (
        <img src={asset.src} alt={asset.alt} className="size-4 object-contain" />
      ) : (
        <Icon className="size-3.5 text-white" />
      )}
    </span>
  );
}

/**
 * شارة كود الحساب المالي المرتبط من دليل الحسابات
 */
function AccountCodeBadge({ code, className }: { code: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-lg border border-primary/25 bg-primary/10 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-primary shadow-2xs [unicode-bidi:isolate]",
        className,
      )}
    >
      <Landmark className="size-2.5 shrink-0 opacity-75" />
      {code}
    </span>
  );
}

export interface PaymentMethodSelectProps {
  context: PaymentContext;
  value: string;
  onChange: (method: ResolvedPaymentMethod) => void;
  settlement?: PaymentSettlementSelection;
  onSettlementChange?: (next: PaymentSettlementSelection) => void;
  includeCredit?: boolean;
  disabled?: boolean;
  showSettlement?: boolean;
  className?: string;
  label?: string;
  ensureIds?: string[];
  methods: ResolvedPaymentMethod[];
  loading?: boolean;
  id?: string;
  navProps?: Record<string, unknown>;
  onChooseSplit?: () => void;
  isSplitMode?: boolean;
  splitSummary?: string;
  settlementClassName?: string;
  /** إخفاء شارة رقم الحساب في الزر حين يكون العمود ضيقاً (بنود التكاليف). الافتراضي: ظاهرة. */
  hideTriggerAccountCode?: boolean;
  triggerClassName?: string;
  /** يخفي حقل المرجع داخل المنتقي عندما لا تحفظه الشاشة المستضيفة (تعديل سند صرف مورد). */
  hideReference?: boolean;
}

function paymentCommandFilter(value: string, search: string): number {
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

export function PaymentMethodSelect({
  context,
  value,
  onChange,
  settlement,
  onSettlementChange,
  includeCredit = true,
  disabled = false,
  showSettlement = true,
  className,
  label,
  ensureIds,
  methods,
  loading = false,
  id,
  navProps,
  onChooseSplit,
  isSplitMode = false,
  splitSummary,
  settlementClassName,
  hideTriggerAccountCode = false,
  triggerClassName,
  hideReference = false,
}: PaymentMethodSelectProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const t = (key: keyof typeof import("@/lib/payments/payment-methods").PAYMENT_UI_TEXT) =>
    paymentUiText(key, isAr ? "ar" : "en");

  const { activeCashboxes, defaultCashbox, isLoading: cashboxesLoading } = useCashboxes();
  const {
    banks,
    wallets,
    defaultBank,
    defaultWallet,
    isLoading: bankAccountsLoading,
  } = useCompanyBankAccounts();

  const treasuryLoading = cashboxesLoading || bankAccountsLoading;
  const [open, setOpenState] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const compact = useIsCompactViewport();
  const paymentSorts = React.useMemo<PickerSortId[]>(() => ["usage", "recent", "name"], []);
  const [sort, setSort] = usePickerSort("payment-method", "usage", paymentSorts);
  const {
    usage: paymentUsage,
    record: recordPaymentUsage,
    refresh: refreshPaymentUsage,
  } = usePickerUsage("payment-method");
  const setOpen = React.useCallback(
    (next: boolean) => {
      setOpenState(next);
      if (next) refreshPaymentUsage();
    },
    [refreshPaymentUsage],
  );
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);

  /** طرق هذا القسم، مع ضمان بقاء أي طريقة محفوظة مسبقاً */
  const options = React.useMemo(() => {
    const seen = new Set<string>();
    const list: ResolvedPaymentMethod[] = [];
    for (const method of methods) {
      if (method.isCreditTerm && !includeCredit) continue;
      if (seen.has(method.id)) continue;
      seen.add(method.id);
      list.push(method);
    }
    for (const extraId of ensureIds ?? []) {
      if (seen.has(extraId)) continue;
      const found = methods.find((m) => m.id === extraId);
      if (found) {
        list.push(found);
        seen.add(extraId);
      }
    }
    return list;
  }, [methods, includeCredit, ensureIds]);

  // طرق كثيرة تشترك في القيمة المخزّنة نفسها (كل البنوك = bank_transfer وكل المحافظ =
  // mobile_money). البحث بـ «id أو legacyValue» في مرور واحد كان يلتقط أول طريقة
  // بنفس القيمة فتظهر أيقونة/اسم طريقة أخرى. الترتيب الصحيح: الطريقة التي اختارها
  // المستخدم فعلاً (settlement.paymentMethodId) ← المعرّف المطابق ← القيمة المخزّنة.
  const selected = React.useMemo(() => {
    const chosenId = settlement?.paymentMethodId;
    const chosen = chosenId ? options.find((m) => m.id === chosenId) : undefined;
    if (chosen && (chosen.id === value || chosen.legacyValue === value)) return chosen;
    return (
      options.find((m) => m.id === value) ??
      options.find((m) => m.legacyValue === value) ??
      options[0] ??
      null
    );
  }, [options, value, settlement?.paymentMethodId]);

  /**
   * استخراج الحساب المرتبط لكل طريقة دفع بدقة
   */
  const accountFor = React.useCallback(
    (method: ResolvedPaymentMethod | null) => {
      if (!method) return null;
      const configured = method.defaultAccount;
      const isCurrentSelected = method.id === selected?.id;

      if (method.ledgerKind === "CASH") {
        const bySettlement =
          isCurrentSelected && settlement?.cashboxId
            ? activeCashboxes.find((c) => c.id === settlement.cashboxId)
            : undefined;
        const byConfigured = configured
          ? activeCashboxes.find((c) => c.account_id === configured.id)
          : undefined;
        const box = bySettlement ?? byConfigured ?? defaultCashbox ?? null;
        if (box) {
          return {
            id: box.id,
            name: box.name_ar,
            code: box.account?.code ?? box.code ?? configured?.code ?? null,
            kind: "CASH" as const,
          };
        }
        return configured
          ? {
              id: configured.id,
              name: configured.nameAr,
              code: configured.code,
              kind: "CASH" as const,
            }
          : null;
      }
      if (method.ledgerKind === "BANK" || method.ledgerKind === "CARD") {
        const bySettlement =
          isCurrentSelected && settlement?.bankAccountId
            ? banks.find((b) => b.id === settlement.bankAccountId)
            : undefined;
        const byConfigured = configured
          ? banks.find((b) => b.account_id === configured.id)
          : undefined;
        const bank = bySettlement ?? byConfigured ?? defaultBank ?? null;
        if (bank) {
          return {
            id: bank.id,
            name: bank.name_ar,
            code: bank.account?.code ?? configured?.code ?? null,
            kind: "BANK" as const,
          };
        }
        return configured
          ? {
              id: configured.id,
              name: configured.nameAr,
              code: configured.code,
              kind: "BANK" as const,
            }
          : null;
      }
      if (method.ledgerKind === "WALLET") {
        const bySettlement =
          isCurrentSelected && settlement?.bankAccountId
            ? wallets.find((w) => w.id === settlement.bankAccountId)
            : undefined;
        const byConfigured = configured
          ? wallets.find((w) => w.account_id === configured.id)
          : undefined;
        const wallet = bySettlement ?? byConfigured ?? defaultWallet ?? null;
        if (wallet) {
          return {
            id: wallet.id,
            name: wallet.name_ar,
            code: wallet.account?.code ?? configured?.code ?? null,
            kind: "WALLET" as const,
          };
        }
        return configured
          ? {
              id: configured.id,
              name: configured.nameAr,
              code: configured.code,
              kind: "WALLET" as const,
            }
          : null;
      }
      return null;
    },
    [
      activeCashboxes,
      defaultCashbox,
      banks,
      defaultBank,
      wallets,
      defaultWallet,
      settlement,
      selected?.id,
    ],
  );

  const selectedAccount = accountFor(selected);
  const needsReference = Boolean(selected?.requiresReference);
  const isCredit = Boolean(selected?.isCreditTerm) || selected?.ledgerKind === "CREDIT";

  const accountMissing =
    !treasuryLoading &&
    !isCredit &&
    (selected?.ledgerKind === "CASH" ||
      selected?.ledgerKind === "BANK" ||
      selected?.ledgerKind === "CARD" ||
      selected?.ledgerKind === "WALLET") &&
    !selectedAccount;

  const vesselOptions = React.useMemo(() => {
    if (!selected || isCredit) return [];
    if (selected.ledgerKind === "CASH") {
      return activeCashboxes.map((c) => ({
        id: c.id,
        name: isAr ? c.name_ar : c.name_en || c.name_ar,
        accountId: c.account_id ?? null,
      }));
    }
    if (selected.ledgerKind === "BANK" || selected.ledgerKind === "CARD") {
      return banks.map((b) => ({
        id: b.id,
        name: isAr ? b.name_ar : b.name_en || b.name_ar,
        accountId: b.account_id ?? null,
      }));
    }
    if (selected.ledgerKind === "WALLET") {
      return wallets.map((w) => ({
        id: w.id,
        name: isAr ? w.name_ar : w.name_en || w.name_ar,
        accountId: w.account_id ?? null,
      }));
    }
    return [];
  }, [selected, isCredit, activeCashboxes, banks, wallets, isAr]);

  const hasMultipleVessels = vesselOptions.length > 1;
  const needsDetail =
    !isCredit && ((needsReference && !hideReference) || accountMissing || hasMultipleVessels);

  /**
   * اختيار طريقة دفع مع ضبط الحساب المالي والصندوق أو البنك فوراً دون أي أخطاء حسابية
   */
  const choose = React.useCallback(
    (
      method: ResolvedPaymentMethod,
      vesselOverride?: {
        cashboxId?: string | null;
        cashboxName?: string | null;
        bankAccountId?: string | null;
        bankAccountName?: string | null;
        chartAccountId?: string | null;
      },
    ) => {
      recordPaymentUsage(method.id);
      onChange(method);
      if (onSettlementChange && settlement) {
        const configured = method.defaultAccount;

        let cashbox = null;
        let bankOrWallet = null;

        if (vesselOverride?.cashboxId) {
          cashbox = activeCashboxes.find((c) => c.id === vesselOverride.cashboxId) ?? null;
        } else if (method.ledgerKind === "CASH") {
          cashbox =
            (configured
              ? activeCashboxes.find((c) => c.account_id === configured.id)
              : undefined) ??
            defaultCashbox ??
            null;
        }

        if (vesselOverride?.bankAccountId) {
          bankOrWallet =
            wallets.find((w) => w.id === vesselOverride.bankAccountId) ??
            banks.find((b) => b.id === vesselOverride.bankAccountId) ??
            null;
        } else if (method.ledgerKind === "WALLET") {
          bankOrWallet =
            (configured ? wallets.find((w) => w.account_id === configured.id) : undefined) ??
            defaultWallet ??
            null;
        } else if (method.ledgerKind === "BANK" || method.ledgerKind === "CARD") {
          bankOrWallet =
            (configured ? banks.find((b) => b.account_id === configured.id) : undefined) ??
            defaultBank ??
            null;
        }

        const chartAccountId =
          vesselOverride?.chartAccountId ??
          cashbox?.account_id ??
          bankOrWallet?.account_id ??
          (method.ledgerKind === "CREDIT" ? null : (configured?.id ?? null));

        onSettlementChange({
          ...settlement,
          method: method.legacyValue,
          paymentMethodId: method.id,
          cashboxId: cashbox?.id ?? null,
          cashboxName:
            vesselOverride?.cashboxName ??
            cashbox?.name_ar ??
            (method.ledgerKind === "CASH" ? (configured?.nameAr ?? null) : null),
          bankAccountId: bankOrWallet?.id ?? null,
          bankAccountName:
            vesselOverride?.bankAccountName ??
            bankOrWallet?.name_ar ??
            (method.ledgerKind === "BANK" ||
            method.ledgerKind === "CARD" ||
            method.ledgerKind === "WALLET"
              ? (configured?.nameAr ?? null)
              : null),
          chartAccountId,
          reference: settlement.reference ?? "",
          cheque:
            method.legacyValue === "cheque"
              ? (settlement.cheque ?? {
                  chequeNumber: "",
                  bankName: "",
                  dueDate: todayKey(),
                })
              : null,
        });
      }
      setOpen(false);
      setSearchQuery("");

      if (triggerRef.current) {
        const trigger = triggerRef.current;
        setTimeout(() => {
          if (trigger.isConnected) {
            moveFieldFocus(trigger, "next");
          }
        }, 60);
      }
    },
    [
      onChange,
      onSettlementChange,
      settlement,
      activeCashboxes,
      defaultCashbox,
      wallets,
      defaultWallet,
      banks,
      defaultBank,
      recordPaymentUsage,
      setOpen,
    ],
  );

  const chooseSplit = React.useCallback(() => {
    setOpen(false);
    setSearchQuery("");
    onChooseSplit?.();
  }, [onChooseSplit, setOpen]);

  /**
   * تجميع طرق الدفع في فئات منظمة ومريحة للتصفح
   */
  const groupedMethods = React.useMemo(() => {
    const cashList: ResolvedPaymentMethod[] = [];
    const bankList: ResolvedPaymentMethod[] = [];
    const walletList: ResolvedPaymentMethod[] = [];
    const cardList: ResolvedPaymentMethod[] = [];
    const creditList: ResolvedPaymentMethod[] = [];
    const otherList: ResolvedPaymentMethod[] = [];

    for (const m of options) {
      if (m.isCreditTerm || m.ledgerKind === "CREDIT") {
        creditList.push(m);
      } else if (m.ledgerKind === "CASH") {
        cashList.push(m);
      } else if (m.ledgerKind === "BANK") {
        bankList.push(m);
      } else if (m.ledgerKind === "WALLET") {
        walletList.push(m);
      } else if (m.ledgerKind === "CARD") {
        cardList.push(m);
      } else {
        otherList.push(m);
      }
    }

    if (options.length < PICKER_SORT_MIN_OPTIONS) {
      return { cashList, bankList, walletList, cardList, creditList, otherList };
    }
    // الفرز داخل كل فئة مع إبقاء ترتيب الفئات (نقدي ← آجل ← بنك ← محفظة ← بطاقة).
    const order = (list: ResolvedPaymentMethod[]) =>
      sortPickerItems(list, sort, paymentUsage, {
        id: (m) => m.id,
        name: (m) => (isAr ? m.nameAr : (m.nameEn ?? m.nameAr)) ?? "",
      });
    return {
      cashList: order(cashList),
      bankList: order(bankList),
      walletList: order(walletList),
      cardList: order(cardList),
      creditList: order(creditList),
      otherList: order(otherList),
    };
  }, [options, sort, paymentUsage, isAr]);

  const selectedName = selected
    ? isAr
      ? selected.nameAr
      : (selected.nameEn ?? selected.nameAr)
    : t("methodLabel");

  React.useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if (e.key !== "-" || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (disabled || loading) return;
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

      const visibleTriggers = Array.from(
        document.querySelectorAll<HTMLElement>("[data-pm-trigger]"),
      ).filter((el) => el.offsetParent !== null);
      if (visibleTriggers[0] !== trigger) return;

      e.preventDefault();
      trigger.focus();
      setOpen(true);
    };

    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, [disabled, loading, setOpen]);

  // الشارة «−» تظهر فقط على زر طرق الدفع الذي سيفتحه الاختصار فعلًا.
  const showShortcutBadge = usePrimaryShortcutTarget(
    triggerRef,
    () =>
      Array.from(document.querySelectorAll<HTMLElement>("[data-pm-trigger]")).filter(
        (el) => el.offsetParent !== null,
      )[0],
  );

  return (
    <div className={cn("relative min-w-0", className)}>
      {label && (
        <label htmlFor={id} className="mb-1 block text-xs font-bold text-foreground">
          {label}
        </label>
      )}

      {/* ── زر انبعاث القائمة الرئيسي (Trigger Button) متناسق مع قائمة العملاء ── */}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            ref={triggerRef}
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-label={label ?? t("methodLabel")}
            aria-expanded={open}
            data-form-nav
            data-pm-trigger
            aria-keyshortcuts={showShortcutBadge && !disabled ? "-" : undefined}
            title={
              showShortcutBadge && !disabled
                ? isAr
                  ? "اختصار الفتح: − من أي مكان"
                  : "Shortcut: press − anywhere"
                : undefined
            }
            disabled={disabled || loading}
            onKeyDown={(e) => {
              if (disabled || loading) return;
              if (e.key === "Enter") {
                e.preventDefault();
                if (selected) {
                  moveFieldFocus(e.currentTarget, "next");
                } else {
                  setOpen(true);
                }
                return;
              }
              if ([" ", "ArrowDown", "ArrowUp"].includes(e.key)) {
                e.preventDefault();
                setOpen(true);
              }
            }}
            className={cn(
              "group relative h-10 min-w-0 w-full justify-between items-center gap-2 rounded-2xl border border-border/70 bg-background/80 px-2.5 text-start shadow-xs transition hover:border-primary/40 hover:bg-primary/[0.035]",
              open && "border-primary/60 ring-2 ring-primary/15",
              (disabled || loading) && "cursor-not-allowed opacity-60",
              triggerClassName,
            )}
          >
            {showShortcutBadge && !disabled && <ShortcutKeyBadge keyLabel="−" tone="emerald" />}
            {/* الجانب الأيمن: الأيقونة المعبرة + اسم طريقة الدفع والحساب في المنتصف */}
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <PaymentMethodAvatar
                methodId={selected?.id}
                iconKey={selected?.iconKey}
                ledgerKind={selected?.ledgerKind}
                isSplit={isSplitMode}
                className="size-7"
              />
              <div className="min-w-0 flex-1">
                <span className="block truncate text-xs font-bold text-foreground leading-normal">
                  {loading
                    ? isAr
                      ? "جارٍ التحميل…"
                      : "Loading…"
                    : isSplitMode
                      ? isAr
                        ? "دفع بأكثر من طريقة"
                        : "Split payment"
                      : selectedName}
                </span>
                <span className="block truncate text-[10px] text-muted-foreground leading-tight">
                  {isSplitMode
                    ? (splitSummary ?? (isAr ? "سداد موزع" : "Distributed payment"))
                    : isCredit
                      ? t("customerReceivable")
                      : selectedAccount
                        ? selectedAccount.name
                        : t("notLinked")}
                </span>
              </div>
            </div>

            {/* الجانب الأيسر: شارة كود الحساب أو الفئة + سهم أنيق منسدل */}
            <div className="flex shrink-0 items-center gap-1.5">
              {isSplitMode ? (
                <span className="rounded-md border border-fuchsia-400/30 bg-fuchsia-500/10 px-2 py-0.5 text-[10px] font-bold text-fuchsia-700 dark:text-fuchsia-300 shadow-2xs">
                  {isAr ? "مجزأ" : "Split"}
                </span>
              ) : isCredit ? (
                <span className="rounded-md border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300 shadow-2xs">
                  {ledgerKindLabel("CREDIT", isAr ? "ar" : "en")}
                </span>
              ) : hideTriggerAccountCode ? null : selectedAccount?.code ? (
                <AccountCodeBadge code={selectedAccount.code} />
              ) : (
                selected && (
                  <span className="rounded-md border border-primary/20 bg-primary/5 px-2 py-0.5 text-[10px] font-semibold text-primary/80">
                    {ledgerKindLabel(selected.ledgerKind, isAr ? "ar" : "en")}
                  </span>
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

        {/* ── القائمة المنبثقة: مطابقة لتصميم Popover في قائمة العملاء ودليل الحسابات ── */}
        <PickerSurface
          open={open}
          onOpenChange={setOpen}
          compact={compact}
          title={label ?? t("methodAndAccount")}
          isArabic={isAr}
          focusRef={searchInputRef}
        >
          {/* هيدر القائمة: تدرج أنيق بلون الـ primary مع أيقونة وعنوان وعدد الطرق */}
          <PickerHeader
            icon={<Wallet />}
            title={label ?? t("methodAndAccount")}
            subtitle={
              isAr ? "اختر طريقة الدفع أو الصندوق أو البنك" : "Select method, cashbox, or bank"
            }
            count={options.length + (onChooseSplit ? 1 : 0)}
            compact={compact}
            isArabic={isAr}
            onClose={() => setOpen(false)}
          />
          {options.length >= PICKER_SORT_MIN_OPTIONS && (
            <PickerSortChips
              allowed={paymentSorts}
              value={sort}
              onChange={setSort}
              isArabic={isAr}
              onAfterChange={() => {
                listRef.current?.scrollTo({ top: 0 });
                searchInputRef.current?.focus();
              }}
            />
          )}

          <Command
            dir={isAr ? "rtl" : "ltr"}
            filter={paymentCommandFilter}
            className={PICKER_COMMAND_CLASS}
          >
            <CommandInput
              ref={searchInputRef}
              autoFocus
              value={searchQuery}
              onValueChange={setSearchQuery}
              placeholder={
                isAr
                  ? "ابحث عن طريقة دفع، صندوق، بنك، أو حساب..."
                  : "Search payment method, cashbox, bank..."
              }
              className="h-11 text-xs"
            />
            <CommandList ref={listRef} className={PICKER_LIST_CLASS}>
              <CommandEmpty className="py-8 text-center text-xs text-muted-foreground">
                {t("noResults")}
              </CommandEmpty>

              {/* 1. الخزينة والنقدية */}
              {groupedMethods.cashList.length > 0 && (
                <CommandGroup
                  heading={
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-primary/80">
                      <Banknote className="size-3.5" />
                      {ledgerKindLabel("CASH", isAr ? "ar" : "en")}
                    </span>
                  }
                  className="mb-1"
                >
                  {groupedMethods.cashList.map((method) => {
                    const active = !isSplitMode && selected?.id === method.id;
                    const account = accountFor(method);

                    // إذا كان هناك أكثر من صندوق نشط، نعرض الصناديق مباشرة لتسهيل الاختيار الفوري
                    if (hasMultipleVessels && method.ledgerKind === "CASH") {
                      return activeCashboxes.map((box) => {
                        const boxActive = active && settlement?.cashboxId === box.id;
                        return (
                          <CommandItem
                            key={`${method.id}-${box.id}`}
                            value={`${method.nameAr} ${method.nameEn ?? ""} ${box.name_ar} ${box.account?.code ?? ""} صندوق`}
                            onSelect={() =>
                              choose(method, {
                                cashboxId: box.id,
                                cashboxName: box.name_ar,
                                chartAccountId: box.account_id ?? null,
                              })
                            }
                            className={cn(
                              "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition",
                              boxActive
                                ? "border-primary/40 bg-primary/10"
                                : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]",
                            )}
                          >
                            <PaymentMethodAvatar
                              methodId={method.id}
                              iconKey={method.iconKey}
                              ledgerKind={method.ledgerKind}
                              className="size-8"
                            />
                            <div className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-bold text-foreground">
                                {isAr ? method.nameAr : (method.nameEn ?? method.nameAr)} —{" "}
                                {box.name_ar}
                              </span>
                              <span className="block truncate text-[10px] text-muted-foreground">
                                {isAr ? "الصندوق المستلم" : "Receiving cashbox"}
                              </span>
                            </div>
                            {box.account?.code && <AccountCodeBadge code={box.account.code} />}
                            <Check
                              className={cn(
                                "size-4 shrink-0 text-primary",
                                boxActive ? "opacity-100" : "opacity-0",
                              )}
                            />
                          </CommandItem>
                        );
                      });
                    }

                    return (
                      <CommandItem
                        key={method.id}
                        value={`${method.nameAr} ${method.nameEn ?? ""} ${account?.name ?? ""} ${account?.code ?? ""}`}
                        onSelect={() => choose(method)}
                        className={cn(
                          "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition",
                          active
                            ? "border-primary/40 bg-primary/10"
                            : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]",
                        )}
                      >
                        <PaymentMethodAvatar
                          methodId={method.id}
                          iconKey={method.iconKey}
                          ledgerKind={method.ledgerKind}
                          className="size-8"
                        />
                        <div className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-bold text-foreground">
                            {isAr ? method.nameAr : (method.nameEn ?? method.nameAr)}
                          </span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {account ? account.name : t("notLinked")}
                          </span>
                        </div>
                        {account?.code && <AccountCodeBadge code={account.code} />}
                        <Check
                          className={cn(
                            "size-4 shrink-0 text-primary",
                            active ? "opacity-100" : "opacity-0",
                          )}
                        />
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}

              {/* 2. الآجل والذمم — ثانيًا بعد النقد مباشرة لأنه الأكثر استخدامًا */}
              {groupedMethods.creditList.length > 0 && (
                <CommandGroup
                  heading={
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-primary/80">
                      <Coins className="size-3.5" />
                      {ledgerKindLabel("CREDIT", isAr ? "ar" : "en")}
                    </span>
                  }
                  className="mb-1"
                >
                  {groupedMethods.creditList.map((method) => {
                    const active = !isSplitMode && selected?.id === method.id;
                    return (
                      <CommandItem
                        key={method.id}
                        value={`${method.nameAr} ${method.nameEn ?? ""} آجل ذمم دين`}
                        onSelect={() => choose(method)}
                        className={cn(
                          "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition",
                          active
                            ? "border-primary/40 bg-primary/10"
                            : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]",
                        )}
                      >
                        <PaymentMethodAvatar
                          methodId={method.id}
                          iconKey={method.iconKey}
                          ledgerKind="CREDIT"
                          className="size-8"
                        />
                        <div className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-bold text-foreground">
                            {isAr ? method.nameAr : (method.nameEn ?? method.nameAr)}
                          </span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {t("customerReceivable")}
                          </span>
                        </div>
                        <span className="rounded-md border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300 shadow-2xs">
                          {ledgerKindLabel("CREDIT", isAr ? "ar" : "en")}
                        </span>
                        <Check
                          className={cn(
                            "size-4 shrink-0 text-primary",
                            active ? "opacity-100" : "opacity-0",
                          )}
                        />
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}

              {/* 3. البنوك والتحويلات */}
              {groupedMethods.bankList.length > 0 && (
                <CommandGroup
                  heading={
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-primary/80">
                      <Landmark className="size-3.5" />
                      {ledgerKindLabel("BANK", isAr ? "ar" : "en")}
                    </span>
                  }
                  className="mb-1"
                >
                  {groupedMethods.bankList.map((method) => {
                    const active = !isSplitMode && selected?.id === method.id;
                    const account = accountFor(method);
                    return (
                      <CommandItem
                        key={method.id}
                        value={`${method.nameAr} ${method.nameEn ?? ""} ${account?.name ?? ""} ${account?.code ?? ""} بنك`}
                        onSelect={() => choose(method)}
                        className={cn(
                          "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition",
                          active
                            ? "border-primary/40 bg-primary/10"
                            : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]",
                        )}
                      >
                        <PaymentMethodAvatar
                          methodId={method.id}
                          iconKey={method.iconKey}
                          ledgerKind={method.ledgerKind}
                          className="size-8"
                        />
                        <div className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-bold text-foreground">
                            {isAr ? method.nameAr : (method.nameEn ?? method.nameAr)}
                          </span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {account ? account.name : t("notLinked")}
                          </span>
                        </div>
                        {account?.code && <AccountCodeBadge code={account.code} />}
                        <Check
                          className={cn(
                            "size-4 shrink-0 text-primary",
                            active ? "opacity-100" : "opacity-0",
                          )}
                        />
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}

              {/* 4. المحافظ الرقمية */}
              {groupedMethods.walletList.length > 0 && (
                <CommandGroup
                  heading={
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-primary/80">
                      <Smartphone className="size-3.5" />
                      {ledgerKindLabel("WALLET", isAr ? "ar" : "en")}
                    </span>
                  }
                  className="mb-1"
                >
                  {groupedMethods.walletList.map((method) => {
                    const active = !isSplitMode && selected?.id === method.id;
                    const account = accountFor(method);
                    return (
                      <CommandItem
                        key={method.id}
                        value={`${method.nameAr} ${method.nameEn ?? ""} ${account?.name ?? ""} ${account?.code ?? ""} محفظة`}
                        onSelect={() => choose(method)}
                        className={cn(
                          "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition",
                          active
                            ? "border-primary/40 bg-primary/10"
                            : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]",
                        )}
                      >
                        <PaymentMethodAvatar
                          methodId={method.id}
                          iconKey={method.iconKey}
                          ledgerKind={method.ledgerKind}
                          className="size-8"
                        />
                        <div className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-bold text-foreground">
                            {isAr ? method.nameAr : (method.nameEn ?? method.nameAr)}
                          </span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {account ? account.name : t("notLinked")}
                          </span>
                        </div>
                        {account?.code && <AccountCodeBadge code={account.code} />}
                        <Check
                          className={cn(
                            "size-4 shrink-0 text-primary",
                            active ? "opacity-100" : "opacity-0",
                          )}
                        />
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}

              {/* 5. البطاقات والشبكة */}
              {groupedMethods.cardList.length > 0 && (
                <CommandGroup
                  heading={
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-primary/80">
                      <CreditCard className="size-3.5" />
                      {ledgerKindLabel("CARD", isAr ? "ar" : "en")}
                    </span>
                  }
                  className="mb-1"
                >
                  {groupedMethods.cardList.map((method) => {
                    const active = !isSplitMode && selected?.id === method.id;
                    const account = accountFor(method);
                    return (
                      <CommandItem
                        key={method.id}
                        value={`${method.nameAr} ${method.nameEn ?? ""} ${account?.name ?? ""} ${account?.code ?? ""} بطاقة`}
                        onSelect={() => choose(method)}
                        className={cn(
                          "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition",
                          active
                            ? "border-primary/40 bg-primary/10"
                            : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]",
                        )}
                      >
                        <PaymentMethodAvatar
                          methodId={method.id}
                          iconKey={method.iconKey}
                          ledgerKind={method.ledgerKind}
                          className="size-8"
                        />
                        <div className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-bold text-foreground">
                            {isAr ? method.nameAr : (method.nameEn ?? method.nameAr)}
                          </span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {account ? account.name : t("notLinked")}
                          </span>
                        </div>
                        {account?.code && <AccountCodeBadge code={account.code} />}
                        <Check
                          className={cn(
                            "size-4 shrink-0 text-primary",
                            active ? "opacity-100" : "opacity-0",
                          )}
                        />
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}

              {/* 6. خيار التوزيع والدفع المجزأ */}
              {onChooseSplit && (
                <>
                  <CommandSeparator className="my-1.5 bg-border/50" />
                  <CommandGroup
                    heading={
                      <span className="flex items-center gap-1.5 text-[11px] font-bold text-primary/80">
                        <Sparkles className="size-3.5" />
                        {isAr ? "الدفع المركب" : "Split Tender"}
                      </span>
                    }
                  >
                    <CommandItem
                      value="split توزيع الدفع بأكثر من طريقة سداد متعدد"
                      onSelect={chooseSplit}
                      className={cn(
                        "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition",
                        isSplitMode
                          ? "border-primary/40 bg-primary/10"
                          : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]",
                      )}
                    >
                      <PaymentMethodAvatar isSplit className="size-8" />
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-bold text-foreground">
                          {isAr ? "توزيع الدفع (دفع مجزأ)" : "Split payment"}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {isSplitMode
                            ? isAr
                              ? "موزع حالياً — انقر للتعديل"
                              : "Currently split — click to edit"
                            : isAr
                              ? "السداد بأكثر من طريقة واحدة"
                              : "Pay with multiple methods"}
                        </span>
                      </div>
                      <span className="rounded-md border border-fuchsia-400/30 bg-fuchsia-500/10 px-2 py-0.5 text-[10px] font-bold text-fuchsia-700 dark:text-fuchsia-300 shadow-2xs">
                        {isAr ? "مجزأ" : "Split"}
                      </span>
                      {isSplitMode && <Check className="size-4 shrink-0 text-primary" />}
                    </CommandItem>
                  </CommandGroup>
                </>
              )}
            </CommandList>
          </Command>
        </PickerSurface>
      </Popover>

      {/* ── تفاصيل التسوية الإضافية (اختيار الصندوق/البنك إن رغب، ورقم الحوالة) ── */}
      {showSettlement &&
        selected &&
        !isCredit &&
        needsDetail &&
        onSettlementChange &&
        settlement && (
          <div className={cn("mt-2 space-y-1.5", settlementClassName)}>
            {/* محدد الصندوق أو البنك عند الرغبة بالتبديل السريع */}
            {hasMultipleVessels && (
              <div className="space-y-1">
                <span className="text-[10px] font-semibold text-muted-foreground">
                  {t(
                    selected.ledgerKind === "CASH"
                      ? "receivingCashbox"
                      : selected.ledgerKind === "WALLET"
                        ? "receivingWallet"
                        : "depositBank",
                  )}
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {vesselOptions.map((v) => {
                    const isCurrent =
                      (selected.ledgerKind === "CASH" && settlement.cashboxId === v.id) ||
                      (selected.ledgerKind !== "CASH" && settlement.bankAccountId === v.id) ||
                      selectedAccount?.id === v.id;

                    return (
                      <button
                        key={v.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          if (selected.ledgerKind === "CASH") {
                            onSettlementChange({
                              ...settlement,
                              cashboxId: v.id,
                              cashboxName: v.name,
                              bankAccountId: null,
                              bankAccountName: null,
                              chartAccountId: v.accountId ?? settlement.chartAccountId ?? null,
                            });
                          } else {
                            onSettlementChange({
                              ...settlement,
                              cashboxId: null,
                              cashboxName: null,
                              bankAccountId: v.id,
                              bankAccountName: v.name,
                              chartAccountId: v.accountId ?? settlement.chartAccountId ?? null,
                            });
                          }
                        }}
                        className={cn(
                          "flex h-8 items-center justify-between gap-1.5 rounded-xl border px-2 text-xs font-semibold transition",
                          isCurrent
                            ? "border-primary/50 bg-primary/10 text-primary shadow-2xs"
                            : "border-border/70 bg-background/60 text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                        )}
                      >
                        <span className="truncate">{v.name}</span>
                        {isCurrent && <Check className="size-3 shrink-0 text-primary" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* حقل رقم المرجع / الحوالة / الإشعار */}
            {needsReference && !hideReference && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 text-[10px] font-semibold text-muted-foreground">
                    <Hash className="size-3 text-primary" />
                    {paymentReferenceLabel(selected, isAr ? "ar" : "en")}
                  </span>
                  <span className="text-[9px] font-bold text-destructive">
                    {isAr ? "مطلوب" : "required"}
                  </span>
                </div>
                <input
                  {...(navProps ?? {})}
                  data-form-nav
                  required={selected.requiresReference}
                  value={settlement.reference ?? ""}
                  onChange={(e) => onSettlementChange({ ...settlement, reference: e.target.value })}
                  placeholder={t("referencePlaceholder")}
                  aria-label={paymentReferenceLabel(selected, isAr ? "ar" : "en")}
                  aria-required
                  autoComplete="off"
                  dir="ltr"
                  className="h-8 w-full min-w-0 rounded-xl border border-border/70 bg-background/80 px-2.5 font-mono text-xs text-foreground outline-none transition placeholder:font-sans placeholder:text-muted-foreground/60 focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
                />
              </div>
            )}

            {/* تنبيه الحساب غير المربوط في شجرة الحسابات */}
            {accountMissing && (
              <div
                role="status"
                className="flex items-center gap-1.5 rounded-xl border border-amber-500/20 bg-amber-500/10 px-2.5 py-1.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400"
              >
                <AlertCircle className="size-3.5 shrink-0" />
                <span>
                  {t("notLinkedHelp")}{" "}
                  {LEDGER_KIND_ACCOUNT_CODE[selected.ledgerKind] && (
                    <span className="font-mono font-normal opacity-80">
                      ({ledgerKindLabel(selected.ledgerKind, isAr ? "ar" : "en")})
                    </span>
                  )}
                </span>
              </div>
            )}
          </div>
        )}
    </div>
  );
}
