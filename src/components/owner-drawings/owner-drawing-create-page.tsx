/**
 * تسجيل سحب للمالك — بنفس لغة وتجربة شاشات إنشاء المبيعات والمصروفات:
 *
 * - عمود المستند (يمينًا في العربية): يبدأ مباشرة بباحث أغراض السحب الفوري
 *   (`OwnerDrawingPurposeFinder`)، ثم جدول البند (`OwnerDrawingLineGrid`:
 *   الغرض • البيان • المبلغ)، مع حقلَي المستفيد والملاحظات الاختياريين.
 * - السلة / لوحة القرار (يسارًا في العربية، ممتدة لأسفل الواجهة):
 *   التاريخ، مصدر السحب (صندوق / بنك / محفظة)، معلومات إضافية،
 *   ثم بطاقة الإجمالي وزر الاعتماد والترحيل المثبّت بالأسفل.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, HandCoins, Loader2, Sparkles } from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { cn } from "@/lib/utils";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { InvoiceSettlementCard } from "@/components/commerce/invoice-settlement-card";
import { useDrawingsAccounts, useOwnerDrawingMutations } from "@/hooks/use-owner-drawings";
import {
  OWNER_DRAWING_PURPOSE_META,
  type OwnerDrawingPurpose,
} from "@/lib/owner-drawings/purposes";
import { OwnerDrawingPurposeIcon } from "./owner-drawing-purpose-icon";
import { OwnerDrawingPurposeFinder } from "./owner-drawing-purpose-finder";
import { OwnerDrawingLineGrid, type DrawingFocusRequest } from "./owner-drawing-line-grid";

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
  const [amount, setAmount] = useState<number | null>(null);
  const [purpose, setPurpose] = useState<OwnerDrawingPurpose | null>("HOUSEHOLD");
  const [accountId, setAccountId] = useState("");
  const [description, setDescription] = useState("");
  const [beneficiary, setBeneficiary] = useState("");
  const [notes, setNotes] = useState("");
  const [showAdditional, setShowAdditional] = useState(false);
  const [focusRequest, setFocusRequest] = useState<DrawingFocusRequest | null>(null);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [showErrors, setShowErrors] = useState(false);
  const requestKey = useRef(crypto.randomUUID());

  // الحساب الافتراضي: مسحوبات المالك 3211 إن وُجد، وإلا أول حساب مسحوبات.
  useEffect(() => {
    if (accountId || accounts.length === 0) return;
    setAccountId((accounts.find((a) => a.code === "3211") ?? accounts[0]).id);
  }, [accounts, accountId]);

  const account = accounts.find((a) => a.id === accountId) ?? null;
  const value = amount ?? 0;
  const effectiveDescription = description.trim() || (purpose ? autoDescription(purpose, ar) : "");
  const vesselLabel =
    settlement.cashboxName ||
    settlement.bankAccountName ||
    (ar ? "الصندوق / البنك / المحفظة" : "Cashbox / bank / wallet");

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

  const handlePickPurpose = useCallback((nextPurpose: OwnerDrawingPurpose) => {
    setPurpose(nextPurpose);
    setFocusRequest({ field: "amount", nonce: Date.now() });
  }, []);

  const handleRemovePurpose = useCallback(() => {
    setPurpose(null);
    setAmount(null);
    setDescription("");
    focusFinder();
  }, [focusFinder]);

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!purpose) e.purpose = ar ? "اختر غرض السحب" : "Select a drawing purpose";
    if (!(value > 0)) e.amount = ar ? "أدخل مبلغ السحب" : "Enter an amount";
    if (purpose && !effectiveDescription)
      e.description = ar ? "اكتب بيان السحب عند اختيار «أخرى»" : "Enter a description for “Other”";
    if (!accountId)
      e.account = accountsQuery.isLoading
        ? ar
          ? "جارٍ تحميل حساب المسحوبات…"
          : "Loading the drawings account…"
        : ar
          ? "لا يوجد حساب مسحوبات (3211) في شجرة الحسابات"
          : "No drawings account (3211) in the chart of accounts";
    if (settlement.method === "cheque" || settlement.method === "credit")
      e.vessel = ar ? "المسحوبات تُصرف نقدًا أو من بنك أو محفظة" : "Pay from cash, bank, or wallet";
    return e;
  }, [purpose, value, accountId, accountsQuery.isLoading, effectiveDescription, settlement, ar]);
  const err = (k: string) => (showErrors ? errors[k] : undefined);

  const submit = useCallback(async () => {
    setShowErrors(true);
    const first = Object.values(errors)[0];
    if (first) {
      toast.error(first);
      return;
    }
    if (!purpose) return;
    try {
      const res = await create.mutateAsync({
        drawingDate,
        amount: value,
        purpose,
        ownerAccountId: accountId,
        description: effectiveDescription,
        beneficiaryName: beneficiary.trim() || null,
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
      if (Number(res.overdraftAmount ?? 0) > 0) {
        const after = res.balanceAfter != null ? toSystemDigits(money(res.balanceAfter)) : "";
        toast.warning(
          ar
            ? `سحب بالسالب: تجاوز رصيد ${vesselLabel} بمبلغ ${toSystemDigits(money(Number(res.overdraftAmount)))}` +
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
    errors,
    purpose,
    create,
    drawingDate,
    value,
    accountId,
    effectiveDescription,
    beneficiary,
    settlement,
    notes,
    paymentMethod,
    ar,
    vesselLabel,
    navigate,
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void submit();
        return;
      }
      if (e.key === "F2") {
        e.preventDefault();
        focusFinder();
        return;
      }
      if (e.altKey && (e.key === "Delete" || e.key === "Backspace") && purpose) {
        e.preventDefault();
        handleRemovePurpose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [submit, focusFinder, handleRemovePurpose, purpose]);

  const activePurposeMeta = purpose ? OWNER_DRAWING_PURPOSE_META[purpose] : null;
  const formattedTotal = toSystemDigits(money(value));

  return (
    <div
      ref={scopeRef}
      data-form-nav-scope
      dir={ar ? "rtl" : "ltr"}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-1 sm:p-2 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-3 lg:overflow-hidden">
        {/* ═════════ عمود المستند (يمينًا في العربية) ═════════ */}
        <section className="flex min-w-0 flex-col lg:h-full lg:min-h-0 lg:overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col overflow-visible rounded-2xl border border-border/80 bg-card shadow-sm lg:overflow-hidden">
            <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-2.5 sm:p-3">
              <OwnerDrawingPurposeFinder
                inputRef={finderRef}
                selectedPurpose={purpose}
                isRtl={ar}
                disabled={create.isPending}
                onPick={handlePickPurpose}
                onEmptyEnter={purpose ? focusPayment : undefined}
                onTabForward={() => {
                  if (purpose) setFocusRequest({ field: "amount", nonce: Date.now() });
                  else focusPayment();
                }}
                className="shrink-0"
              />

              <div className="min-h-0 flex-1 overflow-visible custom-scrollbar lg:overflow-y-auto lg:overscroll-contain">
                <OwnerDrawingLineGrid
                  purpose={purpose}
                  amount={amount}
                  description={description}
                  accountCode={account?.code ?? null}
                  isRtl={ar}
                  showErrors={showErrors}
                  amountError={err("amount")}
                  descriptionError={err("description")}
                  focusRequest={focusRequest}
                  onSelectPurpose={handlePickPurpose}
                  onAmountChange={setAmount}
                  onDescriptionChange={setDescription}
                  onRemove={handleRemovePurpose}
                  onRequestFind={focusFinder}
                  onAfterDescription={focusPayment}
                />
              </div>

              <p className="hidden shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[9px] text-muted-foreground md:flex">
                <span className="inline-flex items-center gap-0.5">
                  <kbd className="rounded border border-border/70 bg-surface px-1">↵</kbd>
                  {ar ? "الخلية التالية" : "next cell"}
                </span>
                <span className="inline-flex items-center gap-0.5">
                  <kbd className="rounded border border-border/70 bg-surface px-1">F2</kbd>
                  {ar ? "تغيير الغرض" : "change purpose"}
                </span>
                <span className="inline-flex items-center gap-0.5">
                  <kbd className="rounded border border-border/70 bg-surface px-1">Ctrl+↵</kbd>
                  {ar ? "تسجيل السحب" : "save"}
                </span>
              </p>
            </div>
          </div>
        </section>

        {/* ═════════ لوحة القرار / السلة (يسارًا في العربية وممتدة لأسفل الواجهة) ═════════ */}
        <aside className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full lg:max-h-full">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
            {/* ترويسة: التاريخ */}
            <div className="flex items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2">
              <PosDatePicker
                value={drawingDate}
                onChange={setDrawingDate}
                lang={lang}
                label={ar ? "تاريخ السحب" : "Drawing date"}
                fiscalGuard
              />
              <span className="ms-auto inline-flex items-center gap-1 rounded-md border border-border/70 bg-surface px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
                <HandCoins className="size-3.5 text-primary" />
                {ar ? "سحب شخصي" : "Personal"}
              </span>
            </div>

            {/* ① مصدر السحب */}
            <div className="space-y-1.5 px-3 py-2.5">
              <span className={stepLabel}>
                <StepBadge n={ar ? "١" : "1"} />
                {ar ? "سُحب من" : "Paid from"}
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
                  ? "يُسمح بالسحب بالسالب حتى لو لم يكفِ رصيد الوعاء؛ يصبح الرصيد بالسالب، وأول إيداع لاحق يُخصم منه العجز أولًا."
                  : "Overdraft is allowed when the vessel balance is insufficient; the vessel goes negative and the next deposit covers the deficit first."}
              </p>
              {err("vessel") ? (
                <p className="flex items-center gap-1.5 text-[11px] font-semibold text-destructive">
                  <AlertTriangle className="size-3.5" />
                  {err("vessel")}
                </p>
              ) : null}
            </div>

            {/* ② معلومات إضافية (المستفيد والملاحظات) — مطوية مثل سلة المبيعات والمصروفات */}
            <div className="border-t border-border/60 px-3 py-1.5">
              <button
                type="button"
                data-form-nav
                data-form-nav-advance
                onClick={() => setShowAdditional((visible) => !visible)}
                aria-expanded={showAdditional}
                className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-xs font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
              >
                <span className="flex items-center gap-1.5">
                  <Sparkles className="size-3 text-primary" />
                  {ar ? "معلومات إضافية (المستفيد والملاحظات)" : "Additional details"}
                </span>
                {beneficiary.trim() || notes.trim() ? (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-bold text-primary">
                    {ar ? "مُدخل" : "filled"}
                  </span>
                ) : (
                  <span className="text-[11px] text-primary">
                    {showAdditional ? (ar ? "إخفاء ▲" : "Hide ▲") : ar ? "إظهار ▼" : "Show ▼"}
                  </span>
                )}
              </button>
              {showAdditional && (
                <div className="mt-2 space-y-2.5 pb-1 animate-in fade-in duration-200">
                  <PosLabeledField label={ar ? "المستفيد (اختياري)" : "Paid to (optional)"}>
                    <input
                      value={beneficiary}
                      onChange={(e) => setBeneficiary(e.target.value)}
                      data-form-nav
                      placeholder={ar ? "مثال: مدرسة النور، مالك العقار" : "e.g. school, landlord"}
                      className={cn(POS_FIELD_CLASS, "w-full")}
                    />
                  </PosLabeledField>
                  <PosLabeledField label={ar ? "ملاحظات (اختياري)" : "Notes (optional)"}>
                    <input
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      data-form-nav
                      placeholder={ar ? "مثال: رسوم الفصل الثاني لابنين" : "Any extra detail"}
                      className={cn(POS_FIELD_CLASS, "w-full")}
                    />
                  </PosLabeledField>
                </div>
              )}
            </div>
          </div>

          {/* ═══ بطاقة الإجمالي + الحفظ — مثبّتة أسفل السلة ═══ */}
          <div className="sticky bottom-0 z-10 shrink-0 border-t border-border/70 bg-card/95 px-3 pb-2.5 pt-2 backdrop-blur lg:static lg:bg-card">
            <InvoiceSettlementCard
              isRtl={ar}
              lineCount={purpose ? 1 : 0}
              rows={
                activePurposeMeta
                  ? [
                      {
                        label: ar ? "غرض السحب" : "Purpose",
                        value: (
                          <span className="inline-flex items-center gap-1">
                            <OwnerDrawingPurposeIcon
                              purpose={purpose!}
                              className="size-3 text-primary"
                            />
                            {ar ? activePurposeMeta.ar : activePurposeMeta.en}
                          </span>
                        ),
                      },
                    ]
                  : []
              }
              paidLabel={ar ? "يُصرف من" : "Paid from"}
              paidValue={vesselLabel}
              totalLabel={ar ? "إجمالي مبلغ السحب" : "Total drawing"}
              total={formattedTotal}
              paidRatio={value > 0 ? 1 : 0}
              showProgress={false}
            />

            <button
              type="button"
              data-form-nav
              data-drawing-submit
              onClick={() => void submit()}
              disabled={create.isPending}
              className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-sm font-bold text-white shadow-md shadow-emerald-600/20 outline-none transition-all hover:bg-emerald-700 focus:bg-emerald-800 focus:ring-4 focus:ring-emerald-400/45 focus:ring-offset-2 focus:ring-offset-background active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {create.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <CheckCircle2 className="size-4" />
              )}
              {ar ? "تسجيل وترحيل السحب" : "Record & post"}
              <kbd className="ms-1 hidden rounded border border-current/30 px-1 text-[9px] font-medium opacity-80 sm:inline">
                Ctrl+↵
              </kbd>
            </button>
            <Link
              to="/owner-drawings"
              className="mt-1.5 inline-flex h-9 w-full items-center justify-center rounded-xl border border-border/80 bg-surface text-xs font-semibold text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
            >
              {ar ? "إلغاء" : "Cancel"}
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
