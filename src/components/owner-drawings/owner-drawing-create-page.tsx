/**
 * تسجيل سحب للمالك — بنفس لغة وتجربة شاشات إنشاء المبيعات والمشتريات والمصروفات والقيود الافتتاحية:
 *
 * - السلة (لوحة القرار) على يمين الشاشة وممدودة بالكامل ارتفاعًا مع التاريخ وطرق الدفع
 *   والملاحظات ومعاينة القيد وبطاقة الإجمالي وزر الحفظ المثبّت بالأسفل.
 * - منطقة العمل تضم حقل بحث فوري لأغراض السحب بأيقونات وألوان مميزة، وبعد الاختيار
 *   يظهر الغرض كبند مستقل داخل جدول البنود مع حقل مبلغ مدمج وبيان اختياري.
 * - محاسبيًا: من حـ/ مسحوبات المالك (32xx) إلى حـ/ الصندوق أو البنك (الغرض تحليلي فقط).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  HandCoins,
  Landmark,
  Loader2,
  ReceiptText,
  ScrollText,
  StickyNote,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { cn } from "@/lib/utils";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { PosLabeledField } from "@/components/commerce/pos-labeled-field";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { settlementSubmitClass } from "@/components/commerce/invoice-settlement-card";
import { useDrawingsAccounts, useOwnerDrawingMutations } from "@/hooks/use-owner-drawings";
import {
  OWNER_DRAWING_PURPOSE_META,
  type OwnerDrawingPurpose,
} from "@/lib/owner-drawings/purposes";
import {
  OwnerDrawingPurposeAvatar,
  purposeVisual,
} from "@/components/owner-drawings/owner-drawing-purpose-icon";
import { OwnerDrawingPurposeFinder } from "@/components/owner-drawings/owner-drawing-purpose-finder";
import {
  OwnerDrawingLineGrid,
  type DrawingFocusRequest,
} from "@/components/owner-drawings/owner-drawing-line-grid";

const stepLabel =
  "flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

function StepBadge({ n }: { n: string }) {
  return (
    <span className="grid size-4 place-items-center rounded-full bg-primary/10 font-mono text-[9px] text-primary">
      {n}
    </span>
  );
}

/** البيان التلقائي حين يترك المستخدم البيان فارغًا — لكل الأغراض عدا «أخرى». */
function autoDescription(purpose: OwnerDrawingPurpose, ar: boolean): string {
  if (purpose === "OTHER") return "";
  const meta = OWNER_DRAWING_PURPOSE_META[purpose];
  return ar ? meta.ar : meta.en;
}

export function OwnerDrawingCreatePage() {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const navigate = useNavigate();
  const scopeRef = useFormNavigationScope<HTMLDivElement>();
  const finderRef = useRef<HTMLInputElement | null>(null);

  const accountsQuery = useDrawingsAccounts();
  const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
  const { create } = useOwnerDrawingMutations();

  const [drawingDate, setDrawingDate] = useState(todayKey());
  const [selectedPurpose, setSelectedPurpose] = useState<OwnerDrawingPurpose | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [accountId, setAccountId] = useState("");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [focusRequest, setFocusRequest] = useState<DrawingFocusRequest | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const requestKey = useRef(crypto.randomUUID());

  // الحساب الافتراضي: مسحوبات المالك 3211 إن وُجد، وإلا أول حساب مسحوبات.
  useEffect(() => {
    if (accountId || accounts.length === 0) return;
    setAccountId((accounts.find((a) => a.code === "3211") ?? accounts[0]).id);
  }, [accounts, accountId]);

  const focusFinder = useCallback(() => {
    requestAnimationFrame(() => finderRef.current?.focus());
  }, []);

  const focusPayment = useCallback(() => {
    requestAnimationFrame(() => {
      const el =
        scopeRef.current?.querySelector<HTMLElement>(
          "[data-drawing-payment] button, [data-drawing-payment] [role='combobox']",
        ) ?? scopeRef.current?.querySelector<HTMLElement>("[data-drawing-submit]");
      el?.focus();
    });
  }, [scopeRef]);

  // تركيز حقل البحث تلقائيًا على الشاشات الكبيرة فقط كي لا يقفز الكيبورد على الجوال.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!window.matchMedia("(min-width: 1024px)").matches) return;
    const handle = window.setTimeout(focusFinder, 140);
    return () => window.clearTimeout(handle);
  }, [focusFinder]);

  const handleSelectPurpose = useCallback((purpose: OwnerDrawingPurpose) => {
    setSelectedPurpose(purpose);
    setFocusRequest({ field: "amount", nonce: Date.now() });
  }, []);

  const handleRemoveLine = useCallback(() => {
    setSelectedPurpose(null);
    setDescription("");
    setShowErrors(false);
    focusFinder();
  }, [focusFinder]);

  const account = accounts.find((a) => a.id === accountId) ?? null;
  const value = amount ?? 0;
  const effectiveDescription = selectedPurpose
    ? description.trim() || autoDescription(selectedPurpose, ar)
    : "";
  const vesselLabel =
    settlement.cashboxName ||
    settlement.bankAccountName ||
    (ar ? "الصندوق / البنك" : "Cashbox / bank");

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!selectedPurpose) {
      e.purpose = ar ? "اختر غرض السحب من البحث أو القائمة" : "Select a drawing purpose";
    }
    if (!(value > 0)) {
      e.amount = ar ? "أدخل مبلغ السحب" : "Enter an amount";
    }
    if (selectedPurpose && !effectiveDescription) {
      e.description = ar
        ? "اكتب بيان السحب عند اختيار «أخرى»"
        : 'Enter a description for "Other"';
    }
    if (!accountId) {
      e.account = accountsQuery.isLoading
        ? ar
          ? "جارٍ تحميل حساب المسحوبات…"
          : "Loading the drawings account…"
        : ar
          ? "لا يوجد حساب مسحوبات (3211) في شجرة الحسابات"
          : "No drawings account (3211) in the chart of accounts";
    }
    if (settlement.method === "cheque" || settlement.method === "credit") {
      e.vessel = ar ? "المسحوبات تُصرف نقدًا أو من بنك" : "Pay from cash or bank";
    }
    return e;
  }, [
    selectedPurpose,
    value,
    effectiveDescription,
    accountId,
    accountsQuery.isLoading,
    settlement.method,
    ar,
  ]);

  const firstError = showErrors ? Object.values(errors)[0] ?? null : null;
  const canSubmit = Boolean(selectedPurpose) && !create.isPending;

  const submit = useCallback(async () => {
    if (create.isPending) return;
    setShowErrors(true);
    const first = Object.values(errors)[0];
    if (first || !selectedPurpose) {
      toast.error(first ?? (ar ? "اختر غرض السحب أولًا" : "Select a purpose first"));
      if (!selectedPurpose) focusFinder();
      return;
    }
    try {
      const res = await create.mutateAsync({
        drawingDate,
        amount: value,
        purpose: selectedPurpose,
        ownerAccountId: accountId,
        description: effectiveDescription,
        beneficiaryName: null,
        referenceNo: settlement.reference || null,
        notes: notes.trim() || null,
        cashboxId: settlement.bankAccountId ? null : settlement.cashboxId || null,
        bankAccountId: settlement.bankAccountId || null,
        paymentMethodId: settlement.paymentMethodId || paymentMethod,
        paymentMethod: settlement.method || paymentMethod,
        requestKey: requestKey.current,
      });
      toast.success(
        ar
          ? `تم تسجيل السحب ${res.drawingNumber} وترحيل القيد ${res.journalEntryNumber ?? ""}`
          : `Drawing ${res.drawingNumber} posted`,
      );
      // سحب بالسالب: نُعلم المالك بمقدار العجز وأنه سيُغطّى من أول إيداع في الوعاء.
      if (Number(res.overdraftAmount ?? 0) > 0) {
        const after = res.balanceAfter != null ? toSystemDigits(money(res.balanceAfter)) : "";
        toast.warning(
          ar
            ? `سحب بالسالب: تجاوز رصيد ${vesselLabel || "الوعاء"} بمبلغ ${toSystemDigits(money(Number(res.overdraftAmount)))}` +
                (after ? ` — الرصيد الآن ${after}` : "") +
                ". أول إيداع في الوعاء يُخصم منه هذا العجز تلقائيًا."
            : `Overdrawn by ${money(Number(res.overdraftAmount))}. The next deposit into this vessel covers the deficit first.`,
          { duration: 9000 },
        );
      }
      requestKey.current = crypto.randomUUID();
      void navigate({ to: "/owner-drawings" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }, [
    create,
    errors,
    selectedPurpose,
    ar,
    focusFinder,
    drawingDate,
    value,
    accountId,
    effectiveDescription,
    settlement,
    notes,
    paymentMethod,
    vesselLabel,
    navigate,
  ]);

  /* ─── اختصارات لوحة المفاتيح العامة ─── */
  const submitRef = useRef(submit);
  submitRef.current = submit;
  const removeRef = useRef(handleRemoveLine);
  removeRef.current = handleRemoveLine;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        void submitRef.current();
        return;
      }
      if (event.key === "F2") {
        event.preventDefault();
        focusFinder();
        return;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === "n" || key === "ى" || event.code === "KeyN") {
          event.preventDefault();
          focusFinder();
          return;
        }
        if (event.key === "Delete" || event.key === "Backspace") {
          if ((document.activeElement as HTMLElement | null)?.closest("[data-drawing-line-grid]")) {
            event.preventDefault();
            removeRef.current();
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusFinder]);

  const selectedMeta = selectedPurpose ? OWNER_DRAWING_PURPOSE_META[selectedPurpose] : null;
  const selectedVisual = selectedPurpose ? purposeVisual(selectedPurpose) : null;

  return (
    <div
      ref={scopeRef}
      data-form-nav-scope
      dir={ar ? "rtl" : "ltr"}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden"
    >
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-3 p-1.5 sm:p-2 lg:grid lg:gap-3 lg:overflow-hidden",
          // السلة دائمًا على اليمين وممدودة بالكامل في سطح المكتب.
          ar ? "lg:grid-cols-[360px_minmax(0,1fr)]" : "lg:grid-cols-[minmax(0,1fr)_360px]",
        )}
      >
        {/* ═════════ السلة / لوحة القرار (يمين الشاشة وممدودة بالكامل) ═════════ */}
        <aside
          className={cn(
            "order-2 flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full",
            ar ? "lg:order-1" : "lg:order-2",
          )}
        >
          {/* ترويسة السلة: التاريخ + شارة سحب شخصي */}
          <div className="flex shrink-0 items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2">
            <div className="shrink-0">
              <PosDatePicker
                value={drawingDate}
                onChange={setDrawingDate}
                lang={lang}
                label={ar ? "تاريخ السحب" : "Drawing date"}
                fiscalGuard
              />
            </div>
            <span className="ms-auto inline-flex items-center gap-1 rounded-full border border-border/70 bg-surface px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
              <HandCoins className="size-3 text-primary" />
              {ar ? "سحب شخصي" : "Personal"}
            </span>
          </div>

          {/* محتوى السلة القابل للتمرير */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
            {/* ① طرق الدفع / مصدر الصرف */}
            <div className="space-y-2 px-3 py-2.5">
              <span className={stepLabel}>
                <StepBadge n={ar ? "١" : "1"} />
                {ar ? "طرق الدفع (سُحب من)" : "Payment method (paid from)"}
              </span>
              <div data-drawing-payment>
                <DynamicPaymentSelector
                  context="expenses"
                  value={paymentMethod}
                  onChange={setPaymentMethod}
                  settlement={settlement}
                  onSettlementChange={(next) => {
                    setSettlement(next);
                    if (next.paymentMethodId) setPaymentMethod(next.paymentMethodId);
                  }}
                  includeCredit={false}
                />
              </div>
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                {ar
                  ? "يُسمح بالسحب بالسالب إذا لم يكفِ رصيد الوعاء؛ يُخصم العجز تلقائيًا من أول إيداع لاحق."
                  : "Overdraft is allowed when the vessel balance is insufficient; the next deposit covers it first."}
              </p>
              {showErrors && errors.vessel ? (
                <p className="flex items-center gap-1.5 text-[11px] font-semibold text-destructive">
                  <AlertTriangle className="size-3.5 shrink-0" />
                  {errors.vessel}
                </p>
              ) : null}

              {/* اختيار حساب المسحوبات فقط إذا كان هناك أكثر من حساب 32xx */}
              {accounts.length > 1 ? (
                <div className="pt-1">
                  <PosLabeledField
                    label={ar ? "حساب المسحوبات" : "Drawings account"}
                    icon={<Landmark className="size-3" />}
                    htmlFor="owner-drawing-account"
                  >
                    <select
                      id="owner-drawing-account"
                      value={accountId}
                      onChange={(e) => setAccountId(e.target.value)}
                      data-form-nav
                      className="h-9 w-full rounded-xl border border-border/75 bg-surface px-2.5 text-xs font-semibold text-foreground outline-none transition focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
                    >
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} — {acc.name_ar}
                        </option>
                      ))}
                    </select>
                  </PosLabeledField>
                </div>
              ) : null}
            </div>

            <div className="h-px bg-border/60" aria-hidden />

            {/* ② الملاحظات داخل السلة */}
            <div className="space-y-1.5 px-3 py-2.5">
              <PosLabeledField
                label={ar ? "الملاحظات (اختياري)" : "Notes (optional)"}
                icon={<StickyNote className="size-3" />}
                htmlFor="owner-drawing-notes"
              >
                <textarea
                  id="owner-drawing-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  data-form-nav
                  placeholder={
                    ar ? "أضف أي تفاصيل إضافية على السند…" : "Add any extra details for this voucher…"
                  }
                  className="w-full resize-none rounded-xl border border-border/75 bg-surface px-2.5 py-2 text-xs text-foreground outline-none transition placeholder:text-muted-foreground/60 hover:border-border focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
                />
              </PosLabeledField>
            </div>

            <div className="h-px bg-border/60" aria-hidden />

            {/* ③ معاينة القيد المحاسبي */}
            <div className="space-y-1.5 px-3 py-2.5">
              <span className={stepLabel}>
                <StepBadge n={ar ? "٢" : "2"} />
                {ar ? "القيد المحاسبي" : "Journal entry"}
              </span>
              <div className="overflow-hidden rounded-xl border border-border/70 text-xs">
                <div className="flex items-center justify-between gap-2 bg-surface/60 px-2.5 py-2">
                  <span className="min-w-0 truncate">
                    <b>{ar ? "من حـ/" : "Dr"}</b>{" "}
                    <span className="font-mono text-muted-foreground">
                      {account?.code ?? "32xx"}
                    </span>{" "}
                    {account?.name_ar ?? (ar ? "مسحوبات المالك" : "Owner drawings")}
                  </span>
                  <span className="shrink-0 font-mono font-bold tabular-nums [unicode-bidi:isolate]">
                    {toSystemDigits(money(value))}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-border/60 px-2.5 py-2 ps-6">
                  <span className="min-w-0 truncate">
                    <b>{ar ? "إلى حـ/" : "Cr"}</b> {vesselLabel}
                  </span>
                  <span className="shrink-0 font-mono font-bold tabular-nums [unicode-bidi:isolate]">
                    {toSystemDigits(money(value))}
                  </span>
                </div>
              </div>
              <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <ScrollText className="size-3 shrink-0" />
                {ar
                  ? "يُرحّل فورًا إلى دفتر الأستاذ وكشف حقوق الملكية"
                  : "Posts immediately to ledger and equity statement"}
              </p>
            </div>
          </div>

          {/* ═══ بطاقة الإجمالي + زر الاعتماد — مثبّتة أسفل السلة ═══ */}
          <div className="sticky bottom-0 z-10 shrink-0 border-t border-border/70 bg-card/95 px-3 pb-2.5 pt-2 backdrop-blur lg:static lg:bg-card">
            <section className="rounded-2xl border border-primary/20 bg-primary/[0.055] px-3 py-2 text-card-foreground shadow-sm dark:border-primary/30 dark:bg-primary/[0.12]">
              <div className="flex items-center justify-between gap-2 border-b border-primary/15 pb-1.5 text-[11px] dark:border-primary/25">
                <span className="text-muted-foreground">
                  {ar ? "غرض السحب" : "Purpose"}
                </span>
                {selectedPurpose && selectedMeta && selectedVisual ? (
                  <span
                    className={cn(
                      "inline-flex max-w-[65%] items-center gap-1.5 rounded-full border py-0.5 pe-2 ps-0.5 text-[10px] font-bold",
                      selectedVisual.tint,
                    )}
                  >
                    <OwnerDrawingPurposeAvatar purpose={selectedPurpose} className="size-4.5" />
                    <span className="truncate">{ar ? selectedMeta.ar : selectedMeta.en}</span>
                  </span>
                ) : (
                  <span className="text-[10px] font-medium text-muted-foreground/75">
                    {ar ? "لم يُختر بعد" : "Not selected"}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 py-1 text-xs">
                <span className="truncate text-muted-foreground">
                  {ar ? "يُصرف من" : "Paid from"}
                </span>
                <span className="max-w-[60%] truncate font-semibold text-foreground">
                  {vesselLabel}
                </span>
              </div>

              <div className="border-t border-primary/20 pt-1.5 dark:border-primary/30">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-foreground">
                    {ar ? "إجمالي السحب" : "Drawing total"}
                  </span>
                  <span className="shrink-0 font-mono text-xl font-black leading-tight tabular-nums text-primary [unicode-bidi:isolate]">
                    {toSystemDigits(money(value))}
                  </span>
                </div>
              </div>
            </section>

            {firstError ? (
              <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-2 py-1 text-[10px] font-medium leading-relaxed text-rose-700 animate-in fade-in-0 dark:text-rose-300">
                <AlertCircle className="mt-0.5 size-3 shrink-0" />
                {firstError}
              </p>
            ) : null}

            <div className="mt-2 flex gap-2" dir="ltr">
              <Link
                to="/owner-drawings"
                className="flex h-10 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-surface px-3 text-xs font-bold text-muted-foreground transition hover:bg-muted/60 hover:text-foreground active:scale-95"
              >
                {ar ? "إلغاء" : "Cancel"}
              </Link>
              <button
                type="button"
                data-form-nav
                data-drawing-submit
                onClick={() => void submit()}
                disabled={!canSubmit}
                className={settlementSubmitClass({ hasCredit: false, balanced: true })}
                dir={ar ? "rtl" : "ltr"}
              >
                {create.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="size-4" />
                )}
                <span className="truncate">
                  {ar ? "تسجيل وترحيل السحب" : "Record & post"}
                </span>
                <kbd className="ms-1 hidden rounded border border-current/25 px-1 text-[9px] font-medium opacity-80 sm:inline">
                  Ctrl+↵
                </kbd>
              </button>
            </div>
          </div>
        </aside>

        {/* ═════════ عمود المستند: البحث عن الغرض + جدول البند ═════════ */}
        <section
          className={cn(
            "order-1 flex min-w-0 flex-col lg:h-full lg:min-h-0 lg:overflow-hidden",
            ar ? "lg:order-2" : "lg:order-1",
          )}
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-visible rounded-2xl border border-border/80 bg-card shadow-sm lg:overflow-hidden">
            {/* ترويسة المستند */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-gradient-to-b from-muted/40 to-transparent px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="grid size-7 place-items-center rounded-lg border border-border/70 bg-surface text-primary">
                  <HandCoins className="size-3.5" />
                </span>
                <h2 className="text-xs font-bold text-foreground">
                  {ar ? "بنود السحب" : "Drawing items"}
                </h2>
                <span className="rounded-full border border-border/70 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                  {toSystemDigits(selectedPurpose ? 1 : 0)}
                </span>
              </div>

              <Link
                to="/owner-drawings"
                className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-surface px-2 py-0.5 text-[10px] font-bold text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
              >
                <ReceiptText className="size-3" />
                {ar ? "سجل المسحوبات" : "Register"}
                <ArrowRight className="size-3 rtl:rotate-180" />
              </Link>
            </div>

            {/* البحث + جدول البند */}
            <div className="flex min-h-0 flex-1 flex-col gap-3 p-2.5 sm:p-3">
              <OwnerDrawingPurposeFinder
                inputRef={finderRef}
                selectedPurpose={selectedPurpose}
                isRtl={ar}
                disabled={create.isPending}
                onPick={handleSelectPurpose}
                onEmptyEnter={selectedPurpose ? focusPayment : undefined}
                onTabForward={() => {
                  if (selectedPurpose) {
                    setFocusRequest({ field: "amount", nonce: Date.now() });
                  } else {
                    focusPayment();
                  }
                }}
                className="shrink-0"
              />

              <div className="min-h-0 flex-1 overflow-visible custom-scrollbar lg:overflow-y-auto lg:overscroll-contain">
                <OwnerDrawingLineGrid
                  purpose={selectedPurpose}
                  amount={amount}
                  description={description}
                  accountCode={account?.code ?? "32xx"}
                  isRtl={ar}
                  showErrors={showErrors}
                  amountError={errors.amount}
                  descriptionError={errors.description}
                  focusRequest={focusRequest}
                  onSelectPurpose={handleSelectPurpose}
                  onAmountChange={setAmount}
                  onDescriptionChange={setDescription}
                  onRemove={handleRemoveLine}
                  onRequestFind={focusFinder}
                  onAfterDescription={focusPayment}
                />
              </div>

              <p className="hidden shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[9px] text-muted-foreground md:flex">
                <span className="inline-flex items-center gap-0.5">
                  <kbd className="rounded border border-border/70 bg-surface px-1">F2</kbd>
                  {ar ? "بحث عن الغرض" : "search purpose"}
                </span>
                <span className="inline-flex items-center gap-0.5">
                  <kbd className="rounded border border-border/70 bg-surface px-1">↵</kbd>
                  {ar ? "المبلغ ← البيان ← الدفع" : "amount → desc → pay"}
                </span>
                <span className="inline-flex items-center gap-0.5">
                  <kbd className="rounded border border-border/70 bg-surface px-1">Alt+Del</kbd>
                  {ar ? "حذف البند" : "remove"}
                </span>
                <span className="inline-flex items-center gap-0.5">
                  <kbd className="rounded border border-border/70 bg-surface px-1">Ctrl+↵</kbd>
                  {ar ? "حفظ وترحيل" : "post"}
                </span>
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
