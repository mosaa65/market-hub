"use client";

import * as React from "react";
import { AlertCircle, Check, ChevronDown, Hash, Layers, Search } from "lucide-react";

import { cn } from "@/lib/utils";
import { AnchoredPanel } from "@/components/ui/anchored-panel";
import { moveFieldFocus } from "@/lib/keyboard/form-navigation";
import { useI18n } from "@/lib/i18n";
import {
  LEDGER_KIND_ACCOUNT_CODE,
  ledgerKindLabel,
  paymentMethodIcon,
  paymentMethodIconAsset,
  paymentReferenceLabel,
  paymentUiText,
  type PaymentContext,
} from "@/lib/payments/payment-methods";
import type { ResolvedPaymentMethod } from "@/hooks/use-payment-methods";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { todayKey } from "@/lib/time/business-date";

/**
 * PaymentMethodSelect — المكوّن الموحّد الوحيد لاختيار طريقة الدفع في النظام.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * الشكل: سطر واحد. القائمة تُفتح عند الحاجة فقط.
 * ════════════════════════════════════════════
 * الإصدار السابق (`DynamicPaymentSelector`) كان يعرض شبكة أزرار لكل طريقة ثم
 * لوحة ثانية للصندوق/البنك/المرجع تحت كل زر — أربع طبقات مرئية دائمًا، تأكل
 * نصف الشاشة قبل أن يُكتب أي مبلغ. هنا:
 *
 *   • **الصف الظاهر دائمًا**: ارتفاع 40px، أيقونة + اسم الطريقة + الحساب
 *     المرتبط + سهم. لا شيء آخر.
 *   • **عند الفتح فقط**: قائمة بها بحث (تظهر إذا كانت الطرق أكثر من 5)، ثم
 *     طريقة واحدة لكل سطر مع حسابها.
 *   • **صف تسوية رفيع** يظهر أسفل الحقل *فقط* إذا كانت الطريقة تحتاج تفصيلًا
 *     (صندوق / بنك / محفظة / مرجع). الطريقة النقدية بصندوق واحد لا تُظهر شيئًا.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * لماذا مكوّن واحد لكل الشاشات
 * ════════════════════════════════════════════════════════════════════════════
 * كانت هناك أربعة أشكال لنفس القرار، فيختلف شكل طريقة الدفع بين فاتورة ونقطة
 * بيع ومرتجع. الآن الشاشات ترسل `context` فقط، وهذا المكوّن يقرأ الكتالوج
 * والصلاحيات والخزائن بنفسه. تعديل هنا يظهر في النظام كله.
 *
 * ════════════════════════════════════════════
 * الكيبورد
 * ════════════════════════════════════════════
 *   Enter / Space / ↓ / ↑   فتح القائمة
 *   ↑ / ↓                    التنقل بين الطرق
 *   Enter                    اختيار
 *   Esc                      إغلاق بلا تغيير
 *   كتابة أي حرف             يبدأ البحث داخل القائمة
 */

export interface PaymentMethodSelectProps {
  context: PaymentContext;
  /** معرّف الكتالوج المختار (أو القيمة المخزّنة القديمة). */
  value: string;
  onChange: (method: ResolvedPaymentMethod) => void;
  settlement?: PaymentSettlementSelection;
  onSettlementChange?: (next: PaymentSettlementSelection) => void;
  /** إظهار آجل بين الخيارات. */
  includeCredit?: boolean;
  disabled?: boolean;
  /** صف التسوية الثانوي (صندوق/بنك/مرجع). إخفاؤه يجعل المكوّن سطرًا واحدًا فقط. */
  showSettlement?: boolean;
  className?: string;
  /** تُعرض كتسمية أعلى الحقل (تُخفى بصريًا إن كان الحقل داخل ترويسة قسم). */
  label?: string;
  /** معرّفات إضافية تُبقى متاحة (طريقة محفوظة على مستند قديم). */
  ensureIds?: string[];
  methods: ResolvedPaymentMethod[];
  loading?: boolean;
  id?: string;
  /** يمرَّر إلى حقل المرجع/الشيك ليأخذه التنقل العام. */
  navProps?: Record<string, unknown>;
  /**
   * يُضيف «توزيع الدفع على أكثر من طريقة» كخيار داخل القائمة نفسها.
   *
   * كان زرًّا منفصلًا تحت الحقل في كل شاشة، فيأخذ سطرًا كاملًا لِفعل تحدث
   * مرات قليلة. الخيار في القائمة يزيله من المساحة المرئية بالكلية ويضعه
   * مع بقية خيارات الدفع، حيث يبحث عنه المشغّل أصلًا.
   */
  onChooseSplit?: () => void;
  /** هذه الشاشة في وضع التوزيع بالفعل — يُبرز الخيار ويُظهر «رجوع». */
  isSplitMode?: boolean;
  /** ملخص التوزيع (عدد الطرق) يُعرض في الحقل حين يكون الوضع split. */
  splitSummary?: string;
  /** Classes for the secondary settlement row, which may span adjacent columns. */
  settlementClassName?: string;
  /** Classes applied directly to the trigger button (e.g. h-11 rounded-xl). */
  triggerClassName?: string;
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
  triggerClassName,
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

  /*
   * بيانات الخزينة (الصناديق/البنوك/المحافظ) تصل بعد طرق الدفع، وقبل وصولها
   * يبدو كل صندوق «مفقودًا» فيظهر تحذير «هذه الطريقة بلا حساب في دليل الحسابات»
   * لجزء من الثانية ثم يختفي. لا نحكم على الربط قبل اكتمال الاستعلامات.
   */
  const treasuryLoading = cashboxesLoading || bankAccountsLoading;

  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [skipOpenFocus, setSkipOpenFocus] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const searchRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const optionRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = `payment-method-options-${React.useId().replace(/:/g, "")}`;

  const chooseSplit = React.useCallback(() => {
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    onChooseSplit?.();
    requestAnimationFrame(() => triggerRef.current?.focus());
  }, [onChooseSplit]);

  const focusOption = React.useCallback((index: number) => {
    requestAnimationFrame(() => {
      const option = optionRefs.current[index];
      option?.focus();
      option?.scrollIntoView({ block: "nearest" });
    });
  }, []);

  /** طرق هذا القسم، مع ضمان بقاء أي طريقة محفوظة على المستند. */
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

  const selected =
    options.find((m) => m.id === value || m.legacyValue === value) ?? options[0] ?? null;

  /**
   * الحساب المرتبط — مصدره الخزائن/البنوك الفعلية، لا نص مكتوب.
   *
   * ترتيب الأسبقية:
   *   1. ما اختاره المشغّل على هذه الفاتورة (`settlement`).
   *   2. الحساب الافتراضي الذي ربطته المنشأة بالطريقة في الإعدادات
   *      (`payment_method_settings.default_account_id`) — يُحلّ إلى صندوق أو
   *      بنك أو محفظة بالحساب نفسه، فقد يكون الحساب الفرعي موجودًا دون صف
   *      صندوق/بنك مقابل له في القوائم.
   *   3. الصندوق/البنك/المحفظة الافتراضية.
   *
   * الخطوة الثانية غائبة كانت، فاختيار «بنك التضامن» في الإعدادات لا يظهر في
   * الكاشير إلا إن اختاره المشغّل يدويًا في كل فاتورة.
   *
   * وإذا لم يوجد صف صندوق أو بنك أو محفظة أصلًا، يُعرض الحساب الافتراضي نفسه:
   * الترحيل يعمل معه (محرك الترحيل يقرأ `default_account_id` مباشرةً)، فلا معنى
   * لإعلان «بلا حساب في الدليل» وتخويف المشغّل والقيود تُرحَّل سليمة.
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
        if (box) return { id: box.id, name: box.name_ar, kind: "CASH" as const };
        return configured
          ? { id: configured.id, name: configured.nameAr, kind: "CASH" as const }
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
        if (bank) return { id: bank.id, name: bank.name_ar, kind: "BANK" as const };
        return configured
          ? { id: configured.id, name: configured.nameAr, kind: "BANK" as const }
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
        if (wallet) return { id: wallet.id, name: wallet.name_ar, kind: "WALLET" as const };
        return configured
          ? { id: configured.id, name: configured.nameAr, kind: "WALLET" as const }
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

  /**
   * هل تفتقد هذه الطريقة حسابًا فعليًا في الدليل؟
   *
   * آجل لا يُحصِّل الآن، فهو مستثنى. أما كل طريقة تُدخل مالًا فيجب أن ينتهي
   * بها المطاف إلى صندوق أو حساب بنكي/محفظة — وإن لم يوجد، فإن الترحيل سيفشل
   * أو يسقط على حساب افتراضي غير مقصود. التحقق السابق كان يفحص *وجود كود
   * افتراضي للعائلة* بدل *وجود الحساب نفسه*، فمرّت حالات بلا حساب بصمت.
   */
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
  const needsDetail = !isCredit && (needsReference || accountMissing || hasMultipleVessels);
  const showSearch = options.length > 3;

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((m) => {
      const account = accountFor(m);
      return (
        m.nameAr.toLowerCase().includes(q) ||
        (m.nameEn ?? "").toLowerCase().includes(q) ||
        ledgerKindLabel(m.ledgerKind, isAr ? "ar" : "en")
          .toLowerCase()
          .includes(q) ||
        (account?.name ?? "").toLowerCase().includes(q)
      );
    });
  }, [options, query, accountFor, isAr]);

  /*
   * فهرس خيار التوزيع وعدد الخيارات الكلي — بعد تعريف filtered.
   * (كانا قبلها فجاء الاندماج الصغير في الإنتاج كمرجع قبل التهيئة:
   *  "Cannot access 'Q' before initialization" وانهيار شاشة /pos.)
   */
  const splitOptionIndex = filtered.length;
  const optionCount = filtered.length + (onChooseSplit ? 1 : 0);

  /** اختيار طريقة: يضبط الحساب الافتراضي المرتبط بالطريقة فورًا. */
  const choose = React.useCallback(
    (method: ResolvedPaymentMethod) => {
      onChange(method);
      if (onSettlementChange && settlement) {
        const configured = method.defaultAccount;
        const cashbox =
          method.ledgerKind === "CASH"
            ? ((configured
                ? activeCashboxes.find((c) => c.account_id === configured.id)
                : undefined) ??
              defaultCashbox ??
              null)
            : null;
        const bankOrWallet =
          method.ledgerKind === "WALLET"
            ? ((configured ? wallets.find((w) => w.account_id === configured.id) : undefined) ??
              defaultWallet ??
              null)
            : method.ledgerKind === "BANK" || method.ledgerKind === "CARD"
              ? ((configured ? banks.find((b) => b.account_id === configured.id) : undefined) ??
                defaultBank ??
                null)
              : null;
        const chartAccountId =
          cashbox?.account_id ??
          bankOrWallet?.account_id ??
          (method.ledgerKind === "CREDIT" ? null : (configured?.id ?? null));
        onSettlementChange({
          ...settlement,
          method: method.legacyValue,
          paymentMethodId: method.id,
          cashboxId: cashbox?.id ?? null,
          cashboxName:
            cashbox?.name_ar ??
            (method.ledgerKind === "CASH" ? (configured?.nameAr ?? null) : null),
          bankAccountId: bankOrWallet?.id ?? null,
          bankAccountName:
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
      setQuery("");
      setActiveIndex(0);
      rootRef.current?.querySelector<HTMLElement>("[data-pm-trigger]")?.focus();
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
    ],
  );

  const wasOpenRef = React.useRef(false);

  // عند الفتح: تركيز البحث إن وُجد، وإلا فهرس الطريقة الحالية
  React.useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const index = filtered.findIndex((m) => m.id === selected?.id);
    const initialIndex = index >= 0 ? index : 0;
    if (skipOpenFocus) {
      setSkipOpenFocus(false);
      return;
    }
    setActiveIndex(initialIndex);
    if (showSearch) requestAnimationFrame(() => searchRef.current?.focus());
    else focusOption(initialIndex);
  }, [open, filtered, selected?.id, showSearch, focusOption, skipOpenFocus]);

  React.useEffect(() => {
    if (activeIndex > optionCount - 1) setActiveIndex(Math.max(0, optionCount - 1));
  }, [optionCount, activeIndex]);

  React.useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  function onTriggerKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      if (!open) {
        // Enter opens the picker; selection with Enter happens on the focused
        // option. Advancing here skipped the payment methods entirely.
        setOpen(true);
        return;
      }
    }
    // افتح القائمة بالأسهم العمودية فقط؛ التنقل بين الخيارات يكون ↑ / ↓.
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(true);
      return;
    }
    if ([" ", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(true);
    }
  }

  function onListKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return;
    const isSearchInput = event.target instanceof HTMLInputElement;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setQuery("");
      requestAnimationFrame(() => triggerRef.current?.focus());
      return;
    }
    if (isSearchInput && event.key === "ArrowDown" && optionCount > 0) {
      event.preventDefault();
      event.stopPropagation();
      const next = Math.min(activeIndex, optionCount - 1);
      setActiveIndex(next);
      focusOption(next);
      return;
    }
    if (isSearchInput && event.key === "ArrowUp" && activeIndex === 0) {
      event.preventDefault();
      event.stopPropagation();
      triggerRef.current?.focus();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      const next = Math.min(activeIndex + 1, Math.max(0, optionCount - 1));
      setActiveIndex(next);
      focusOption(next);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      if (activeIndex <= 0) {
        if (showSearch) searchRef.current?.focus();
        else triggerRef.current?.focus();
        return;
      }
      const next = activeIndex - 1;
      setActiveIndex(next);
      focusOption(next);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      const next = event.key === "Home" ? 0 : Math.max(0, optionCount - 1);
      setActiveIndex(next);
      focusOption(next);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setQuery("");
      const trigger = rootRef.current?.querySelector<HTMLElement>("[data-pm-trigger]");
      if (trigger) {
        requestAnimationFrame(() => {
          moveFieldFocus(trigger, event.shiftKey ? "previous" : "next");
        });
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const target = filtered[activeIndex];
      if (target) {
        choose(target);
        const trigger = rootRef.current?.querySelector<HTMLElement>("[data-pm-trigger]");
        if (trigger) {
          setTimeout(() => {
            moveFieldFocus(trigger, "next");
          }, 60);
        }
      } else if (onChooseSplit && activeIndex === splitOptionIndex) chooseSplit();
      return;
    }
    if (event.key === " " && !isSearchInput) {
      event.preventDefault();
      event.stopPropagation();
      const target = filtered[activeIndex];
      if (target) choose(target);
      else if (onChooseSplit && activeIndex === splitOptionIndex) chooseSplit();
    }
  }

  const SelectedIcon = selected ? paymentMethodIcon(selected.iconKey, selected.ledgerKind) : null;
  const selectedAsset = selected ? paymentMethodIconAsset(selected.id) : null;

  return (
    <div ref={rootRef} className={cn("relative min-w-0", className)}>
      {label && (
        <label
          htmlFor={id}
          className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {label}
        </label>
      )}

      {/* ── الحقل الظاهر: سطر واحد ── */}
      <button
        id={id}
        ref={triggerRef}
        type="button"
        data-pm-trigger
        data-form-nav
        disabled={disabled || loading}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onTriggerKeyDown}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t("methodLabel")}
        aria-controls={open ? listboxId : undefined}
        className={cn(
          "flex h-9 w-full items-center gap-2 rounded-xl border bg-surface px-2.5 text-start transition text-xs",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25",
          open
            ? "border-primary/60 ring-2 ring-primary/15"
            : "border-border/80 hover:border-border",
          (disabled || loading) && "cursor-not-allowed opacity-60",
          triggerClassName,
        )}
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted/60">
          {selectedAsset ? (
            <img src={selectedAsset.src} alt="" className="size-4 object-contain" />
          ) : SelectedIcon ? (
            <SelectedIcon className="size-4 text-primary" />
          ) : null}
        </span>

        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold text-foreground">
            {loading
              ? isAr
                ? "جارٍ التحميل…"
                : "Loading…"
              : selected
                ? isAr
                  ? selected.nameAr
                  : (selected.nameEn ?? selected.nameAr)
                : t("methodLabel")}
          </span>
          {selected && (
            <span className="block truncate text-[10px] text-muted-foreground">
              {isSplitMode
                ? (splitSummary ?? t("methodLabel"))
                : isCredit
                  ? t("customerReceivable")
                  : selectedAccount
                    ? selectedAccount.name
                    : t("notLinked")}
            </span>
          )}
        </span>

        <ChevronDown
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </button>

      {/* ── القائمة: منبثقة ذكية فوق أي زر عبر Portal ── */}
      <AnchoredPanel
        anchorRef={triggerRef}
        open={open}
        onDismiss={() => setOpen(false)}
        preferredHeight={280}
        minHeight={160}
        minWidth={300}
        maxWidth={420}
        className="z-50 overflow-hidden rounded-2xl border border-border/80 bg-popover/98 shadow-[0_18px_55px_-18px_hsl(var(--foreground)/0.38)] ring-1 ring-border/50 backdrop-blur-xl"
      >
        <div
          data-form-nav-skip
          className="flex h-full max-h-[inherit] flex-col"
          onKeyDown={onListKeyDown}
        >
          {showSearch && (
            <div className="border-b border-border/60 bg-muted/20 p-2.5">
              <div className="flex h-9 items-center gap-2 rounded-xl border border-border/70 bg-background px-2.5 shadow-sm transition focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/15">
                <Search className="size-4 shrink-0 text-primary" />
                <input
                  ref={searchRef}
                  autoFocus
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActiveIndex(0);
                  }}
                  placeholder={t("search")}
                  className="h-full min-w-0 flex-1 bg-transparent text-xs font-medium text-foreground outline-none placeholder:text-muted-foreground/70"
                />
              </div>
            </div>
          )}

          <div
            role="listbox"
            aria-label={t("methodLabel")}
            ref={listRef}
            className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-y-contain p-1.5 custom-scrollbar"
            id={listboxId}
          >
            {filtered.length === 0 ? (
              <p className="px-3 py-4 text-center text-[11px] text-muted-foreground">
                {t("noResults")}
              </p>
            ) : (
              filtered.map((method, index) => {
                const Icon = paymentMethodIcon(method.iconKey, method.ledgerKind);
                const asset = paymentMethodIconAsset(method.id);
                const account = accountFor(method);
                const isSelected = method.id === selected?.id;
                const isActive = index === activeIndex;
                return (
                  <button
                    key={method.id}
                    data-index={index}
                    ref={(element) => {
                      optionRefs.current[index] = element;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => {
                      choose(method);
                      const trigger =
                        rootRef.current?.querySelector<HTMLElement>("[data-pm-trigger]");
                      if (trigger) {
                        requestAnimationFrame(() => {
                          moveFieldFocus(trigger, "next");
                        });
                      }
                    }}
                    className={cn(
                      "flex min-h-11 w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                      isActive
                        ? "border-primary/35 bg-primary/10 shadow-sm"
                        : "border-transparent hover:border-border/70 hover:bg-muted/45",
                    )}
                  >
                    <span
                      className={cn(
                        "grid size-8 shrink-0 place-items-center rounded-lg border",
                        method.ledgerKind === "CASH" && "border-emerald-500/25 bg-emerald-500/10",
                        method.ledgerKind === "BANK" && "border-sky-500/25 bg-sky-500/10",
                        method.ledgerKind === "WALLET" && "border-cyan-500/25 bg-cyan-500/10",
                        method.ledgerKind === "CARD" && "border-violet-500/25 bg-violet-500/10",
                        method.ledgerKind === "CREDIT" && "border-amber-500/25 bg-amber-500/10",
                      )}
                    >
                      {asset ? (
                        <img src={asset.src} alt="" className="size-5 object-contain" />
                      ) : (
                        <Icon className="size-4 text-primary" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-bold text-foreground">
                        {isAr ? method.nameAr : (method.nameEn ?? method.nameAr)}
                      </span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {method.isCreditTerm
                          ? ledgerKindLabel(method.ledgerKind, isAr ? "ar" : "en")
                          : account
                            ? account.name
                            : t("notLinked")}
                      </span>
                    </span>
                    {isSelected && <Check className="size-3.5 shrink-0 text-primary" />}
                  </button>
                );
              })
            )}

            {/*
              خيار التوزيع: آخر عنصر في القائمة، مفصول بخط رقيق.

              ليس طريقة دفع، بل وضع: الفاتورة تُسدد بأكثر من طريقة، فيفتح
              محرر التوزيع. وجوده هنا يلغي الحاجة لزر دائم تحت الحقل.
            */}
            {onChooseSplit ? (
              <>
                <div className="my-1 border-t border-border/50" />
                <button
                  ref={(element) => {
                    optionRefs.current[splitOptionIndex] = element;
                  }}
                  data-index={splitOptionIndex}
                  type="button"
                  role="option"
                  aria-selected={isSplitMode}
                  onMouseEnter={() => setActiveIndex(splitOptionIndex)}
                  onClick={chooseSplit}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                    activeIndex === splitOptionIndex || isSplitMode
                      ? "border-primary/35 bg-primary/10 shadow-sm"
                      : "border-transparent hover:border-border/70 hover:bg-muted/45",
                  )}
                >
                  <span className="grid size-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                    <Layers className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-foreground">
                      {isAr ? "توزيع الدفع" : "Split payment"}
                    </span>
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {isSplitMode
                        ? isAr
                          ? "مُوزّع حاليًا — ارجع لتغيير الطريقة"
                          : "Currently split — reopen to change"
                        : isAr
                          ? "السداد بأكثر من طريقة واحدة"
                          : "Pay with more than one method"}
                    </span>
                  </span>
                  {isSplitMode ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
                </button>
              </>
            ) : null}
          </div>
        </div>
      </AnchoredPanel>

      {/* ── صف التسوية: يظهر فقط إن كانت الطريقة تتطلب مرجعًا أو تفتقد ربط الحساب ── */}
      {showSettlement &&
        selected &&
        !isCredit &&
        needsDetail &&
        onSettlementChange &&
        settlement && (
          <div className={cn("mt-1.5 flex flex-wrap items-center gap-1.5", settlementClassName)}>
            {hasMultipleVessels && (
              <label className="flex w-full min-w-0 basis-full flex-col gap-0.5">
                <span className="ps-0.5 text-[9px] font-bold text-muted-foreground">
                  {t(
                    selected.ledgerKind === "CASH"
                      ? "receivingCashbox"
                      : selected.ledgerKind === "WALLET"
                        ? "receivingWallet"
                        : "depositBank",
                  )}
                </span>
                <select
                  value={selectedAccount?.id ?? ""}
                  disabled={disabled}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    const chosen = vesselOptions.find((v) => v.id === nextId);
                    if (!chosen) return;
                    if (selected.ledgerKind === "CASH") {
                      onSettlementChange({
                        ...settlement,
                        cashboxId: chosen.id,
                        cashboxName: chosen.name,
                        bankAccountId: null,
                        bankAccountName: null,
                        chartAccountId: chosen.accountId ?? settlement.chartAccountId ?? null,
                      });
                    } else {
                      onSettlementChange({
                        ...settlement,
                        cashboxId: null,
                        cashboxName: null,
                        bankAccountId: chosen.id,
                        bankAccountName: chosen.name,
                        chartAccountId: chosen.accountId ?? settlement.chartAccountId ?? null,
                      });
                    }
                  }}
                  className="h-7 w-full min-w-0 rounded-md border border-border/70 bg-surface px-1.5 text-[11px] font-medium text-foreground outline-none focus:border-primary/60"
                >
                  {vesselOptions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {/*
              حقل المرجع.

              كان `input` عاريًا بعنوان مؤقت يُـختفي عند الكتابة، فلا يعرف
              المشغّل بعد إدخال الرقم ما الذي كتبه. الآن:
                • عنوان صغير ثابت فوق الحقل يختلف بحسب الطريقة
                  (رقم الحوالة / رقم عملية المحفظة / رقم الشيك).
                • أيقونة المرجع في البداية.
                • «مطلوب» ظاهرة بدل عنوان عام.
                • `inputMode="numeric"` على الجوال حين يكون الرقم رقميًا.
            */}
            {needsReference && (
              <label className="flex w-full min-w-0 basis-full flex-col gap-0.5">
                <span className="flex items-center gap-1 ps-0.5 text-[9px] font-bold text-muted-foreground">
                  <Hash className="size-2.5" />
                  {paymentReferenceLabel(selected, isAr ? "ar" : "en")}
                  <span className="font-normal text-destructive/80">
                    {isAr ? "مطلوب" : "required"}
                  </span>
                </span>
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
                  className="h-7 w-full min-w-0 rounded-md border border-border/70 bg-surface px-1.5 text-start font-mono text-[11px] text-foreground outline-none placeholder:font-sans placeholder:text-muted-foreground/60 focus:border-primary/60"
                />
              </label>
            )}

            {/* تحذير الحساب المفقود — لا يظهر إلا إذا لم يوجد رابط فعلي */}
            {accountMissing && (
              <span
                role="status"
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400"
              >
                <AlertCircle className="size-3 shrink-0" />
                {t("notLinkedHelp")}
                {LEDGER_KIND_ACCOUNT_CODE[selected.ledgerKind] && (
                  <span className="font-mono font-normal opacity-80">
                    ({ledgerKindLabel(selected.ledgerKind, isAr ? "ar" : "en")})
                  </span>
                )}
              </span>
            )}
          </div>
        )}
    </div>
  );
}
