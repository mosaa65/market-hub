/**
 * سند قبض/صرف شخصي للمالك.
 *
 * يعيد استخدام مكونات السندات الموحّدة (المبلغ، طريقة الدفع، العملة، التاريخ،
 * أزرار الاعتماد، ترتيب Enter) بنفس ترتيب سندات الأطراف، مع فارقين مقصودين:
 *   • لا يوجد حقل «طبيعة الحركة»: نوع السند نفسه يحدد أثره على الرصيد
 *     (الصرف يزيد ما للمالك عند الجهة، القبض ينقصه).
 *   • طريقة الدفع من الكتالوج فقط (detachedFromTreasury): لا صندوق ولا حساب
 *     بنكي للمنشأة، ولا قيد أو حركة خزينة.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  CircleHelp,
  HandCoins,
  LockKeyhole,
  Receipt,
  UserPlus,
} from "lucide-react";
import { AmountInput } from "@/components/ui/amount-input";
import { Button } from "@/components/ui/button";
import { CurrencySelect } from "@/components/currency/currency-select";
import { PaymentMethodSelect } from "@/components/ui/payment-method/payment-method-select";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { VoucherFormActions } from "@/components/vouchers/voucher-display";
import { toast } from "@/components/ui/sonner";
import { usePersonalLedgerMutations, usePersonalLedgerParties } from "@/hooks/use-personal-ledger";
import {
  usePaymentMethodsForContext,
  type ResolvedPaymentMethod,
} from "@/hooks/use-payment-methods";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { useCurrencies } from "@/hooks/use-currencies";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { todayKey } from "@/lib/time/business-date";
import type { PersonalVoucherType } from "@/lib/personal-ledger/types";
import { personalBalanceFor, personalMoney, personalVoucherPreview } from "./personal-ledger-utils";

const inputClass =
  "h-10 w-full rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 disabled:opacity-60";

export function PersonalLedgerVoucherForm({
  voucherType,
}: {
  voucherType: Exclude<PersonalVoucherType, "OPENING">;
}) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const navigate = useNavigate();
  const isReceipt = voucherType === "RECEIPT";
  const context = isReceipt ? "customer_collection" : "purchases";
  const partiesQuery = usePersonalLedgerParties();
  const parties = (partiesQuery.data ?? []).filter((party) => party.is_active);
  const { baseCurrency } = useCurrencies();
  const { methods, isLoading: methodsLoading } = usePaymentMethodsForContext(context, {
    includeCredit: false,
  });
  const { createVoucher } = usePersonalLedgerMutations();
  const scopeRef = useFormNavigationScope<HTMLFormElement>();

  const [partyId, setPartyId] = useState("");
  const [voucherDate, setVoucherDate] = useState(todayKey());
  const [amount, setAmount] = useState<number | null>(null);
  const [currencyCode, setCurrencyCode] = useState<string>("");
  const [method, setMethod] = useState<ResolvedPaymentMethod | null>(null);
  const [referenceNo, setReferenceNo] = useState("");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const requestKey = useRef(crypto.randomUUID());

  const effectiveCurrency = (currencyCode || baseCurrency || "").toUpperCase();
  const selectedParty = parties.find((party) => party.id === partyId) ?? null;
  const balance = personalBalanceFor(selectedParty, effectiveCurrency);
  const preview = personalVoucherPreview(balance.net, voucherType, amount ?? 0);

  // أول طريقة متاحة لسياق السند (نقدًا عادةً) حتى لا يبقى الحقل فارغًا.
  useEffect(() => {
    if (method && methods.some((m) => m.id === method.id)) return;
    setMethod(methods.find((m) => m.id === "cash") ?? methods[0] ?? null);
  }, [methods, method]);

  const referenceRequired = Boolean(method?.requiresReference);

  const errors = useMemo(() => {
    const next: Record<string, string> = {};
    if (!partyId) next.party = ar ? "اختر الشخص أو الجهة" : "Choose a person or party";
    if (!(amount && amount > 0))
      next.amount = ar ? "أدخل مبلغًا أكبر من صفر" : "Enter an amount greater than zero";
    if (!method) next.method = ar ? "اختر طريقة الدفع" : "Choose a payment method";
    if (referenceRequired && !referenceNo.trim())
      next.reference = ar ? "أدخل رقم المرجع لهذه الطريقة" : "Enter the reference for this method";
    if (!description.trim()) next.description = ar ? "اكتب بيان الحركة" : "Enter a description";
    return next;
  }, [partyId, amount, method, referenceRequired, referenceNo, description, ar]);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setShowErrors(true);
    const firstError = Object.values(errors)[0];
    if (firstError) {
      toast.error(firstError);
      return;
    }
    try {
      const result = await createVoucher.mutateAsync({
        partyId,
        voucherType,
        voucherDate,
        amount: amount!,
        currencyCode: effectiveCurrency,
        paymentMethodId: method!.id,
        referenceNo: referenceNo.trim() || null,
        description: description.trim(),
        notes: notes.trim() || null,
        requestKey: requestKey.current,
      });
      toast.success(
        ar
          ? `تم حفظ ${isReceipt ? "سند القبض" : "سند الصرف"} رقم ${result.voucherNumber}`
          : `${isReceipt ? "Receipt" : "Payment"} ${result.voucherNumber} saved`,
      );
      await navigate({ to: "/personal-ledger" });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : ar ? "تعذر حفظ السند" : "Could not save voucher",
      );
    }
  }

  const title = isReceipt
    ? ar
      ? "سند قبض شخصي"
      : "Personal receipt voucher"
    : ar
      ? "سند صرف شخصي"
      : "Personal payment voucher";
  const fieldError = (key: string) =>
    showErrors && errors[key] ? (
      <span className="mt-1 block text-[11px] text-destructive">{errors[key]}</span>
    ) : null;

  return (
    <div className="mx-auto min-w-0 max-w-5xl space-y-4 pb-8" dir={ar ? "rtl" : "ltr"}>
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "grid size-9 place-items-center rounded-xl",
                isReceipt ? "bg-emerald-500/10 text-emerald-600" : "bg-rose-500/10 text-rose-600",
              )}
            >
              {isReceipt ? (
                <ArrowDownLeft className="size-5" />
              ) : (
                <ArrowUpRight className="size-5" />
              )}
            </span>
            <h1 className="text-xl font-black tracking-tight text-foreground sm:text-2xl">
              {title}
            </h1>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {ar
              ? "سند شخصي مستقل؛ لا يغيّر صندوق المنشأة أو حساباتها."
              : "A separate personal voucher; it does not affect company cashboxes or accounts."}
          </p>
        </div>
        <Button variant="outline" asChild>
          <Link to="/personal-ledger">
            <ArrowLeft className="me-1.5 size-4" />
            {ar ? "العودة للدفتر" : "Back to ledger"}
          </Link>
        </Button>
      </header>

      {parties.length === 0 && !partiesQuery.isLoading ? (
        <div className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.05] p-4">
          <div className="flex items-start gap-3">
            <CircleHelp className="mt-0.5 size-5 text-amber-600" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold">
                {ar ? "أضف الطرف أولًا" : "Add a party first"}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {ar
                  ? "السند الشخصي يرتبط بشخص من دفتر المالك، ولا يستخدم سجل العملاء أو الموردين."
                  : "This voucher needs a person from the personal ledger, not a company customer or supplier."}
              </p>
              <Button size="sm" className="mt-3" asChild>
                <Link to="/personal-ledger/parties">
                  <UserPlus className="me-1.5 size-4" />
                  {ar ? "إضافة طرف شخصي" : "Add personal party"}
                </Link>
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <form
          ref={scopeRef}
          onSubmit={(event) => void submit(event)}
          className="min-w-0 space-y-4 rounded-2xl border border-border/80 bg-card p-4 shadow-sm"
          noValidate
        >
          <section className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground" htmlFor="pl-party">
              {ar ? "الشخص أو الجهة *" : "Person or party *"}
            </label>
            <select
              id="pl-party"
              data-form-nav
              className={cn(inputClass, showErrors && errors.party && "border-destructive")}
              value={partyId}
              onChange={(event) => setPartyId(event.target.value)}
              disabled={partiesQuery.isLoading || parties.length === 0 || createVoucher.isPending}
            >
              <option value="">
                {partiesQuery.isLoading
                  ? ar
                    ? "جارٍ تحميل الأطراف…"
                    : "Loading parties…"
                  : ar
                    ? "اختر الطرف الشخصي"
                    : "Choose a personal party"}
              </option>
              {parties.map((party) => (
                <option key={party.id} value={party.id}>
                  {party.name}
                  {party.phone ? ` · ${party.phone}` : ""}
                </option>
              ))}
            </select>
            {fieldError("party")}
          </section>

          <section className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {isReceipt
                ? ar
                  ? "المبلغ المقبوض *"
                  : "Amount received *"
                : ar
                  ? "المبلغ المصروف *"
                  : "Amount paid *"}
            </label>
            <AmountInput
              data-form-nav
              currency={effectiveCurrency}
              min={0.01}
              value={amount}
              onValueChange={setAmount}
              placeholder="0"
              disabled={createVoucher.isPending}
              aria-label={ar ? "المبلغ" : "Amount"}
              showInWords
              wordsClassName="text-[10px]"
              containerClassName={cn(
                "min-w-0 [&_input]:h-11 [&_input]:rounded-xl [&_input]:bg-background [&_input]:text-base [&_input]:font-black",
                showErrors && errors.amount && "[&_input]:border-destructive",
              )}
            />
            {fieldError("amount")}
            {selectedParty && preview ? (
              <div
                className={cn(
                  "flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[11px] font-semibold",
                  preview.tone === "owner" &&
                    "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                  preview.tone === "party" && "bg-amber-500/10 text-amber-700 dark:text-amber-300",
                  preview.tone === "settled" && "bg-muted text-muted-foreground",
                )}
              >
                <span>{ar ? preview.labelAr : preview.labelEn}</span>
                {preview.tone !== "settled" ? (
                  <span className="font-mono font-bold tabular-nums [unicode-bidi:isolate]">
                    {personalMoney(Math.abs(preview.after), effectiveCurrency)}
                  </span>
                ) : null}
              </div>
            ) : null}
          </section>

          <section className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {isReceipt
                ? ar
                  ? "طريقة الاستلام *"
                  : "Received via *"
                : ar
                  ? "طريقة الدفع *"
                  : "Paid via *"}
            </label>
            <PaymentMethodSelect
              context={context}
              methods={methods}
              loading={methodsLoading}
              value={method?.id ?? ""}
              onChange={(selected) => {
                setMethod(selected);
                setReferenceNo("");
              }}
              includeCredit={false}
              showSettlement={false}
              hideReference
              detachedFromTreasury
              disabled={createVoucher.isPending}
              className="w-full min-w-0"
              triggerClassName="h-10"
            />
            {fieldError("method")}
            <div className="space-y-1 pt-0.5">
              <label className="block text-[11px] font-bold text-muted-foreground">
                {ar ? "العملة" : "Currency"}
              </label>
              <CurrencySelect
                value={effectiveCurrency}
                baseCurrency={baseCurrency}
                rateDate={voucherDate}
                showRate={false}
                onChange={(code) => setCurrencyCode(code || baseCurrency || "")}
                disabled={createVoucher.isPending}
                label={ar ? "العملة" : "Currency"}
                className="w-full"
              />
            </div>
          </section>

          <section className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-1.5">
              <label className="block text-xs font-bold text-foreground">
                {ar ? "تاريخ السند" : "Voucher date"}
              </label>
              <PosDatePicker
                value={voucherDate}
                onChange={setVoucherDate}
                lang={lang}
                label={ar ? "تاريخ السند" : "Voucher date"}
                compactMobile={false}
                navField
                disabled={createVoucher.isPending}
                className="w-full"
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <label className="block text-xs font-bold text-foreground" htmlFor="pl-reference">
                {ar ? "رقم التحويل أو المرجع" : "Transfer / reference number"}
                {referenceRequired ? " *" : ""}
              </label>
              <input
                id="pl-reference"
                data-form-nav
                className={cn(inputClass, showErrors && errors.reference && "border-destructive")}
                value={referenceNo}
                onChange={(event) => setReferenceNo(event.target.value)}
                maxLength={100}
                disabled={createVoucher.isPending}
              />
              {fieldError("reference")}
            </div>
          </section>

          <section className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground" htmlFor="pl-description">
              {ar ? "البيان *" : "Description *"}
            </label>
            <input
              id="pl-description"
              data-form-nav
              className={cn(inputClass, showErrors && errors.description && "border-destructive")}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={
                isReceipt
                  ? ar
                    ? "مثال: تحصيل جزء من السلفة"
                    : "e.g. Part of the loan collected"
                  : ar
                    ? "مثال: سلفة شخصية"
                    : "e.g. Personal loan"
              }
              maxLength={500}
              disabled={createVoucher.isPending}
            />
            {fieldError("description")}
          </section>

          <section className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground" htmlFor="pl-notes">
              {ar ? "ملاحظات (اختياري)" : "Notes (optional)"}
            </label>
            <input
              id="pl-notes"
              data-form-nav
              className={inputClass}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={2000}
              disabled={createVoucher.isPending}
            />
          </section>

          <VoucherFormActions
            onCancel={() => void navigate({ to: "/personal-ledger" })}
            cancelLabel={ar ? "إلغاء" : "Cancel"}
            submitLabel={ar ? "حفظ السند الشخصي" : "Save personal voucher"}
            submittingLabel={ar ? "جارٍ حفظ السند…" : "Saving voucher…"}
            isSubmitting={createVoucher.isPending}
            disabled={parties.length === 0}
            tone={isReceipt ? "in" : "out"}
            submitIcon={
              isReceipt ? (
                <Receipt className="size-4 shrink-0" aria-hidden />
              ) : (
                <HandCoins className="size-4 shrink-0" aria-hidden />
              )
            }
          />
        </form>

        <aside className="space-y-3">
          <div
            className={cn(
              "rounded-2xl border p-4",
              isReceipt
                ? "border-emerald-500/20 bg-emerald-500/[0.035]"
                : "border-rose-500/20 bg-rose-500/[0.035]",
            )}
          >
            <div className="flex items-center gap-2 text-sm font-bold">
              <LockKeyhole className="size-4" />
              {ar ? "حساب شخصي خاص" : "Private personal record"}
            </div>
            <ul className="mt-3 space-y-2 text-xs leading-5 text-muted-foreground">
              <li>
                •{" "}
                {ar
                  ? "لا يرتبط بعميل أو مورد في المنشأة."
                  : "Not linked to a company customer or supplier."}
              </li>
              <li>
                •{" "}
                {ar
                  ? "لا يغيّر رصيد صناديق أو بنوك المنشأة."
                  : "Does not change company cash or bank balances."}
              </li>
              <li>
                •{" "}
                {ar
                  ? "لا ينشئ قيدًا في دفتر الأستاذ العام."
                  : "Does not create a general ledger entry."}
              </li>
            </ul>
          </div>
          {selectedParty ? (
            <div className="rounded-2xl border border-border bg-card p-4">
              <div className="text-xs text-muted-foreground">
                {ar
                  ? `الرصيد الحالي · ${effectiveCurrency}`
                  : `Current balance · ${effectiveCurrency}`}
              </div>
              <div className="mt-1 font-bold">{selectedParty.name}</div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
                <div className="rounded-xl bg-emerald-500/5 p-2 text-muted-foreground">
                  {ar ? "لك عنده" : "Due to owner"}
                  <b className="mt-1 block font-mono text-xs text-emerald-600">
                    {personalMoney(balance.receivable, effectiveCurrency)}
                  </b>
                </div>
                <div className="rounded-xl bg-rose-500/5 p-2 text-muted-foreground">
                  {ar ? "له عندك" : "Due to party"}
                  <b className="mt-1 block font-mono text-xs text-rose-600">
                    {personalMoney(balance.payable, effectiveCurrency)}
                  </b>
                </div>
              </div>
            </div>
          ) : null}
          <p className="px-1 text-[11px] leading-5 text-muted-foreground">
            {ar
              ? "الصرف يزيد ما لك عند الشخص أو يسدد ما له عندك، والقبض يحصّل ما لك عنده أو يسجّل ما صار له عندك. كل عملة برصيد مستقل."
              : "A payment raises what the person owes you or settles what you owe them; a receipt collects what they owe you or records what you now owe them. Each currency has its own balance."}
          </p>
        </aside>
      </div>
    </div>
  );
}
