/**
 * تسجيل سحب للمالك — بنفس تخطيط شاشة إنشاء المصروف.
 *
 * محاسبيًا: من حـ/ مسحوبات المالك (32xx) إلى حـ/ الصندوق أو البنك.
 * الغرض (سكن، تعليم، مصروف البيت…) تصنيف تحليلي يُحفظ مع السند، وليس حساب مصروف،
 * فلا تتأثر قائمة الدخل بالسحوبات الشخصية.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  HandCoins,
  Info,
  Loader2,
  ScrollText,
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
import { AmountInput } from "@/components/commerce/amount-input";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { useDrawingsAccounts, useOwnerDrawingMutations } from "@/hooks/use-owner-drawings";
import {
  OWNER_DRAWING_PURPOSES,
  OWNER_DRAWING_PURPOSE_META,
  type OwnerDrawingPurpose,
} from "@/lib/owner-drawings/purposes";
import { OwnerDrawingPurposeIcon } from "./owner-drawing-purpose-icon";

const stepLabel =
  "flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

function StepBadge({ n }: { n: string }) {
  return (
    <span className="grid size-4 place-items-center rounded-full bg-primary/10 font-mono text-[9px] text-primary">
      {n}
    </span>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-border/80 bg-card shadow-sm">
      <div className="border-b border-border/60 px-3 py-2.5">
        <h2 className="text-sm font-bold text-foreground">{title}</h2>
        {hint ? <p className="truncate text-[11px] text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="p-3">{children}</div>
    </div>
  );
}

function parseAmount(v: string): number {
  const n = Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
}

export function OwnerDrawingCreatePage() {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const navigate = useNavigate();
  const scopeRef = useFormNavigationScope<HTMLDivElement>();

  const accountsQuery = useDrawingsAccounts();
  const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
  const { create } = useOwnerDrawingMutations();

  const [drawingDate, setDrawingDate] = useState(todayKey());
  const [amount, setAmount] = useState("");
  const [purpose, setPurpose] = useState<OwnerDrawingPurpose>("HOUSEHOLD");
  const [accountId, setAccountId] = useState("");
  const [description, setDescription] = useState("");
  const [beneficiary, setBeneficiary] = useState("");
  const [notes, setNotes] = useState("");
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
  const value = parseAmount(amount);
  const vesselLabel =
    settlement.cashboxName ||
    settlement.bankAccountName ||
    (ar ? "الصندوق / البنك" : "Cashbox / bank");

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!(value > 0)) e.amount = ar ? "أدخل مبلغ السحب" : "Enter an amount";
    if (!accountId) e.account = ar ? "اختر حساب المسحوبات" : "Choose a drawings account";
    if (!description.trim()) e.description = ar ? "اكتب بيان السحب" : "Enter a description";
    if (!settlement.cashboxId && !settlement.bankAccountId)
      e.vessel = ar ? "اختر الصندوق أو الحساب البنكي" : "Choose a cashbox or bank";
    if (settlement.method === "cheque" || settlement.method === "credit")
      e.vessel = ar ? "المسحوبات تُصرف نقدًا أو من بنك" : "Pay from cash or bank";
    return e;
  }, [value, accountId, description, settlement, ar]);
  const err = (k: string) => (showErrors ? errors[k] : undefined);

  const submit = async () => {
    setShowErrors(true);
    const first = Object.values(errors)[0];
    if (first) {
      toast.error(first);
      return;
    }
    try {
      const res = await create.mutateAsync({
        drawingDate,
        amount: value,
        purpose,
        ownerAccountId: accountId,
        description: description.trim(),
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
      requestKey.current = crypto.randomUUID();
      void navigate({ to: "/owner-drawings" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void submit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div
      ref={scopeRef}
      data-form-nav-scope
      dir={ar ? "rtl" : "ltr"}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-2 sm:p-3 lg:grid lg:grid-cols-[minmax(0,1fr)_370px] lg:gap-3 lg:overflow-hidden">
        <section className="flex min-w-0 flex-col gap-3 lg:min-h-0 lg:overflow-y-auto lg:pe-1 custom-scrollbar">
          <header className="flex items-center gap-3 rounded-2xl border border-border/80 bg-card px-3 py-2.5 shadow-sm">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <HandCoins className="size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-sm font-bold text-foreground sm:text-base">
                {ar ? "تسجيل سحب للمالك" : "New owner drawing"}
              </h1>
              <p className="truncate text-[11px] text-muted-foreground">
                {ar
                  ? "مبلغ يأخذه المالك لنفسه أو يُدفع عنه — يُخصم من حقوق الملكية لا من الأرباح"
                  : "Money the owner takes — charged to equity, not to profit"}
              </p>
            </div>
            <Link
              to="/owner-drawings"
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-3 text-xs font-semibold text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
            >
              <ArrowRight className="size-3.5 rtl:rotate-180" />
              <span className="hidden sm:inline">{ar ? "سجل المسحوبات" : "Register"}</span>
            </Link>
          </header>

          <Section
            title={ar ? "غرض السحب" : "Purpose"}
            hint={
              ar
                ? "تصنيف للتحليل فقط — كل الأغراض تُرحّل على حساب المسحوبات نفسه"
                : "For analysis only — every purpose posts to the same drawings account"
            }
          >
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
              {OWNER_DRAWING_PURPOSES.map((p) => {
                const meta = OWNER_DRAWING_PURPOSE_META[p];
                const active = purpose === p;
                return (
                  <button
                    key={p}
                    type="button"
                    data-form-nav
                    onClick={() => setPurpose(p)}
                    aria-pressed={active}
                    title={ar ? meta.hintAr : meta.hintEn}
                    className={cn(
                      "flex min-h-[68px] flex-col items-start gap-1 rounded-xl border px-2.5 py-2 text-start transition-all active:scale-[0.98]",
                      active
                        ? "border-primary/50 bg-primary/[0.08] shadow-sm ring-1 ring-primary/30"
                        : "border-border/70 bg-surface/50 hover:border-primary/30 hover:bg-muted/40",
                    )}
                  >
                    <span
                      className={cn(
                        "grid size-7 place-items-center rounded-lg",
                        active
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground",
                      )}
                    >
                      <OwnerDrawingPurposeIcon purpose={p} className="size-3.5" />
                    </span>
                    <span className="text-xs font-bold text-foreground">
                      {ar ? meta.ar : meta.en}
                    </span>
                    <span className="line-clamp-1 text-[10px] text-muted-foreground">
                      {ar ? meta.hintAr : meta.hintEn}
                    </span>
                  </button>
                );
              })}
            </div>
          </Section>

          <Section title={ar ? "تفاصيل السحب" : "Drawing details"}>
            <div className="grid gap-3 sm:grid-cols-2">
              <PosLabeledField label={ar ? "مبلغ السحب" : "Amount"} emphasis>
                <AmountInput
                  label={ar ? "مبلغ السحب" : "Amount"}
                  dir="ltr"
                  value={amount}
                  onValueChange={setAmount}
                  invalid={Boolean(err("amount"))}
                  data-form-nav
                  showLabel={false}
                />
              </PosLabeledField>
              <PosLabeledField label={ar ? "حساب المسحوبات" : "Drawings account"}>
                <select
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  data-form-nav
                  className={cn(
                    POS_FIELD_CLASS,
                    "w-full",
                    err("account") && "border-destructive/60",
                  )}
                >
                  {accounts.length === 0 ? (
                    <option value="">
                      {accountsQuery.isLoading
                        ? ar
                          ? "جارٍ التحميل…"
                          : "Loading…"
                        : ar
                          ? "لا يوجد حساب مسحوبات (3211)"
                          : "No drawings account"}
                    </option>
                  ) : null}
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name_ar}
                    </option>
                  ))}
                </select>
              </PosLabeledField>
              <PosLabeledField label={ar ? "البيان" : "Description"} className="sm:col-span-2">
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  data-form-nav
                  placeholder={
                    ar ? "مثال: إيجار بيت المالك لشهر يناير" : "e.g. Owner's home rent for January"
                  }
                  className={cn(
                    POS_FIELD_CLASS,
                    "w-full",
                    err("description") && "border-destructive/60",
                  )}
                />
              </PosLabeledField>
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
            <p className="mt-3 flex items-start gap-1.5 rounded-xl border border-primary/20 bg-primary/[0.04] px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0 text-primary" />
              {ar
                ? "المصاريف الشخصية للمالك (سكنه، مدارس أبنائه، مصروف بيته) لا تُسجّل مصروفًا على النشاط؛ تُسجّل هنا مسحوبات تُخصم من رأس ماله، والتفاصيل تبقى في البيان والملاحظات."
                : "The owner's personal costs are not business expenses; they are drawings deducted from the owner's capital, with details kept in the description and notes."}
            </p>
          </Section>
        </section>

        <aside className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full">
          <div className="min-h-0 flex-1 lg:overflow-y-auto overscroll-contain custom-scrollbar">
            <div className="flex items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2">
              <PosDatePicker
                value={drawingDate}
                onChange={setDrawingDate}
                lang={lang}
                label={ar ? "تاريخ السحب" : "Drawing date"}
                fiscalGuard
              />
              <span className="ms-auto inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                <HandCoins className="size-3.5" />
                {ar ? "سحب شخصي" : "Personal"}
              </span>
            </div>

            <div className="space-y-1.5 px-3 py-2.5">
              <span className={stepLabel}>
                <StepBadge n={ar ? "١" : "1"} />
                {ar ? "سُحب من" : "Paid from"}
              </span>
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
              {err("vessel") ? (
                <p className="flex items-center gap-1.5 text-[11px] font-semibold text-destructive">
                  <AlertTriangle className="size-3.5" />
                  {err("vessel")}
                </p>
              ) : null}
            </div>

            <div className="h-px bg-border/60" aria-hidden />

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
                  <span className="shrink-0 font-mono font-bold tabular-nums">
                    {toSystemDigits(money(value))}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-border/60 px-2.5 py-2 ps-6">
                  <span className="min-w-0 truncate">
                    <b>{ar ? "إلى حـ/" : "Cr"}</b> {vesselLabel}
                  </span>
                  <span className="shrink-0 font-mono font-bold tabular-nums">
                    {toSystemDigits(money(value))}
                  </span>
                </div>
              </div>
              <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <ScrollText className="size-3" />
                {ar
                  ? "يُرحّل فورًا ويظهر في دفتر الأستاذ وكشف حقوق الملكية"
                  : "Posts immediately to the ledger and equity statement"}
              </p>
            </div>
          </div>

          <div className="sticky bottom-0 z-10 shrink-0 border-t border-border/70 bg-card/95 px-3 pb-2.5 pt-2 backdrop-blur lg:static">
            <div className="relative overflow-hidden rounded-xl border border-primary/25 bg-gradient-to-br from-primary/[0.08] via-card to-card px-3 py-2.5 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="block text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                    {ar ? "مبلغ السحب" : "Drawing amount"}
                  </span>
                  <span className="block font-mono text-2xl font-black leading-tight tabular-nums text-foreground">
                    {toSystemDigits(money(value))}
                  </span>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/70 bg-surface px-2 py-0.5 text-[9px] font-bold text-muted-foreground">
                  <OwnerDrawingPurposeIcon purpose={purpose} className="size-3" />
                  {ar
                    ? OWNER_DRAWING_PURPOSE_META[purpose].ar
                    : OWNER_DRAWING_PURPOSE_META[purpose].en}
                </span>
              </div>
            </div>

            <button
              type="button"
              data-form-nav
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
