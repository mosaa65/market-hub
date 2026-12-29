import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, CircleHelp, LockKeyhole, UserPlus } from "lucide-react";
import { AmountInput } from "@/components/ui/amount-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { usePersonalLedgerMutations, usePersonalLedgerParties } from "@/hooks/use-personal-ledger";
import { useCurrencies } from "@/hooks/use-currencies";
import { useI18n } from "@/lib/i18n";
import { todayKey } from "@/lib/time/business-date";
import type { PersonalRelationType, PersonalVoucherType } from "@/lib/personal-ledger/types";
import { personalBalanceFor, personalMoney } from "./personal-ledger-utils";

const fieldClass = "h-10 rounded-xl";
const selectClass = "h-10 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50";

export function PersonalLedgerVoucherForm({ voucherType }: { voucherType: Exclude<PersonalVoucherType, "OPENING"> }) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const navigate = useNavigate();
  const partiesQuery = usePersonalLedgerParties();
  const parties = (partiesQuery.data ?? []).filter((party) => party.is_active);
  const { activeCurrencies, baseCurrency } = useCurrencies();
  const { createVoucher } = usePersonalLedgerMutations();
  const [partyId, setPartyId] = useState("");
  const [voucherDate, setVoucherDate] = useState(todayKey());
  const [amount, setAmount] = useState<number | null>(null);
  const [currencyCode, setCurrencyCode] = useState(baseCurrency);
  const [relationType, setRelationType] = useState<PersonalRelationType>(voucherType === "RECEIPT" ? "REPAYMENT_RECEIVED" : "LOAN_GIVEN");
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "BANK" | "WALLET" | "OTHER">("CASH");
  const [referenceNo, setReferenceNo] = useState("");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const requestKey = useRef(crypto.randomUUID());
  const isReceipt = voucherType === "RECEIPT";
  const selectedParty = parties.find((party) => party.id === partyId) ?? null;
  const balance = personalBalanceFor(selectedParty, currencyCode);
  const isSettlement = relationType === "REPAYMENT_RECEIVED" || relationType === "REPAYMENT_PAID" || relationType === "FUNDS_RETURNED";
  const available = relationType === "REPAYMENT_RECEIVED" ? balance.receivable : isSettlement ? balance.payable : null;

  const relationOptions = isReceipt
    ? [
        { value: "REPAYMENT_RECEIVED" as const, label: ar ? "تحصيل مبلغ كان الشخص مدينًا به لي" : "Collect money the person owed me" },
        { value: "LOAN_RECEIVED" as const, label: ar ? "استلام قرض أستخدمه مع وجوب رده" : "Receive a loan I may use and must repay" },
        { value: "FUNDS_HELD" as const, label: ar ? "استلام مال للحفظ دون استخدامه" : "Receive funds to hold without using them" },
      ]
    : [
        { value: "LOAN_GIVEN" as const, label: ar ? "إعطاء الشخص قرضًا أو سلفة" : "Give the person a loan or advance" },
        { value: "REPAYMENT_PAID" as const, label: ar ? "سداد قرض أو مبلغ مستحق للشخص" : "Repay a loan or other amount owed" },
        { value: "FUNDS_RETURNED" as const, label: ar ? "رد مال محفوظ لصاحبه" : "Return funds held for the person" },
      ];

  const errors = useMemo(() => {
    const next: Record<string, string> = {};
    if (!partyId) next.party = ar ? "اختر الشخص أو الجهة" : "Choose a person or party";
    if (!(amount && amount > 0)) next.amount = ar ? "أدخل مبلغًا أكبر من صفر" : "Enter an amount greater than zero";
    if (!description.trim()) next.description = ar ? "اكتب بيان الحركة" : "Enter a movement description";
    if (isSettlement && available != null && (amount ?? 0) > available + 0.00005) {
      next.amount = ar ? "المبلغ أكبر من الرصيد المتاح لهذا السداد" : "Amount exceeds the available balance for this repayment";
    }
    return next;
  }, [partyId, amount, description, isSettlement, available, ar]);

  async function submit() {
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
        relationType: relationType as "LOAN_GIVEN" | "LOAN_RECEIVED" | "FUNDS_HELD" | "REPAYMENT_RECEIVED" | "REPAYMENT_PAID" | "FUNDS_RETURNED",
        voucherDate,
        amount: amount!,
        currencyCode,
        paymentMethod,
        referenceNo: referenceNo.trim() || null,
        description: description.trim(),
        notes: notes.trim() || null,
        requestKey: requestKey.current,
      });
      toast.success(ar ? `تم حفظ ${isReceipt ? "سند القبض" : "سند الصرف"} رقم ${result.voucherNumber}` : `${isReceipt ? "Receipt" : "Payment"} ${result.voucherNumber} saved`);
      await navigate({ to: "/personal-ledger" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : ar ? "تعذر حفظ السند" : "Could not save voucher");
    }
  }

  const title = isReceipt ? (ar ? "سند قبض شخصي" : "Personal receipt voucher") : (ar ? "سند صرف شخصي" : "Personal payment voucher");
  useEffect(() => {
    if (!activeCurrencies.some((currency) => currency.code === currencyCode) && baseCurrency) {
      setCurrencyCode(baseCurrency);
    }
  }, [activeCurrencies, baseCurrency, currencyCode]);

  return (
    <div className="mx-auto min-w-0 max-w-5xl space-y-4 pb-8" dir={ar ? "rtl" : "ltr"}>
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div><div className="flex items-center gap-2"><span className={`grid size-9 place-items-center rounded-xl ${isReceipt ? "bg-emerald-500/10 text-emerald-600" : "bg-rose-500/10 text-rose-600"}`}>{isReceipt ? <ArrowDownLeft className="size-5" /> : <ArrowUpRight className="size-5" />}</span><h1 className="text-xl font-black tracking-tight text-foreground sm:text-2xl">{title}</h1></div><p className="mt-1 text-xs text-muted-foreground">{ar ? "سند شخصي مستقل؛ لا يغيّر صندوق المنشأة أو حساباتها." : "A separate personal voucher; it does not affect company cashboxes or accounts."}</p></div>
        <Button variant="outline" asChild><Link to="/personal-ledger"><ArrowLeft className="me-1.5 size-4" />{ar ? "العودة للدفتر" : "Back to ledger"}</Link></Button>
      </header>

      {parties.length === 0 && !partiesQuery.isLoading ? <div className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.05] p-4"><div className="flex items-start gap-3"><CircleHelp className="mt-0.5 size-5 text-amber-600" /><div className="min-w-0 flex-1"><div className="text-sm font-bold">{ar ? "أضف الطرف أولًا" : "Add a party first"}</div><p className="mt-1 text-xs text-muted-foreground">{ar ? "السند الشخصي يرتبط بشخص من دفتر المالك، ولا يستخدم سجل العملاء أو الموردين." : "This voucher needs a person from the personal ledger, not a company customer or supplier."}</p><Button size="sm" className="mt-3" asChild><Link to="/personal-ledger/parties"><UserPlus className="me-1.5 size-4" />{ar ? "إضافة طرف شخصي" : "Add personal party"}</Link></Button></div></div></div> : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section className="rounded-2xl border border-border/80 bg-card shadow-sm">
          <div className="border-b border-border/60 px-4 py-3"><h2 className="text-sm font-bold">{ar ? "بيانات السند" : "Voucher details"}</h2></div>
          <div className="grid gap-4 p-4 sm:grid-cols-2">
            <label className="sm:col-span-2"><span className="mb-1.5 block text-xs font-semibold">{ar ? "الشخص أو الجهة *" : "Person or party *"}</span><select className={`${selectClass} ${showErrors && errors.party ? "border-destructive" : ""}`} value={partyId} onChange={(event) => setPartyId(event.target.value)} disabled={partiesQuery.isLoading || parties.length === 0}><option value="">{partiesQuery.isLoading ? (ar ? "جارٍ تحميل الأطراف…" : "Loading parties…") : (ar ? "اختر الطرف الشخصي" : "Choose a personal party")}</option>{parties.map((party) => <option key={party.id} value={party.id}>{party.name}{party.phone ? ` · ${party.phone}` : ""}</option>)}</select>{showErrors && errors.party ? <span className="mt-1 block text-[11px] text-destructive">{errors.party}</span> : null}</label>
            <label><span className="mb-1.5 block text-xs font-semibold">{ar ? "تاريخ السند *" : "Voucher date *"}</span><Input type="date" className={fieldClass} value={voucherDate} onChange={(event) => setVoucherDate(event.target.value)} /></label>
            <label><span className="mb-1.5 block text-xs font-semibold">{ar ? "طبيعة الحركة *" : "Movement type *"}</span><select className={selectClass} value={relationType} onChange={(event) => setRelationType(event.target.value as PersonalRelationType)}>{relationOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label><span className="mb-1.5 block text-xs font-semibold">{ar ? "المبلغ *" : "Amount *"}</span><AmountInput value={amount} onValueChange={setAmount} currency={currencyCode} showInWords showStoredValue className={`h-10 rounded-xl ${showErrors && errors.amount ? "border-destructive" : ""}`} />{showErrors && errors.amount ? <span className="mt-1 block text-[11px] text-destructive">{errors.amount}</span> : null}</label>
            <label><span className="mb-1.5 block text-xs font-semibold">{ar ? "العملة *" : "Currency *"}</span><select className={selectClass} value={currencyCode} onChange={(event) => setCurrencyCode(event.target.value)}>{activeCurrencies.map((currency) => <option key={currency.code} value={currency.code}>{currency.code} · {ar ? currency.name_ar : currency.name_en}</option>)}</select></label>
            <label><span className="mb-1.5 block text-xs font-semibold">{isReceipt ? (ar ? "طريقة الاستلام" : "Received via") : (ar ? "طريقة الدفع" : "Paid via")}</span><select className={selectClass} value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as typeof paymentMethod)}><option value="CASH">{ar ? "نقدًا" : "Cash"}</option><option value="BANK">{ar ? "تحويل بنكي" : "Bank transfer"}</option><option value="WALLET">{ar ? "محفظة إلكترونية" : "E-wallet"}</option><option value="OTHER">{ar ? "أخرى" : "Other"}</option></select></label>
            <label><span className="mb-1.5 block text-xs font-semibold">{ar ? "رقم التحويل أو المرجع" : "Transfer/reference number"}</span><Input className={fieldClass} value={referenceNo} onChange={(event) => setReferenceNo(event.target.value)} maxLength={100} /></label>
            <label className="sm:col-span-2"><span className="mb-1.5 block text-xs font-semibold">{ar ? "البيان *" : "Description *"}</span><Input className={`h-11 rounded-xl ${showErrors && errors.description ? "border-destructive" : ""}`} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={ar ? "اكتب سبب القبض أو الصرف" : "Describe why the money was received or paid"} maxLength={500} />{showErrors && errors.description ? <span className="mt-1 block text-[11px] text-destructive">{errors.description}</span> : null}</label>
            <label className="sm:col-span-2"><span className="mb-1.5 block text-xs font-semibold">{ar ? "ملاحظات إضافية" : "Additional notes"}</span><textarea className="min-h-20 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} /></label>
          </div>
          <div className="flex flex-col-reverse gap-2 border-t border-border/60 p-4 sm:flex-row sm:justify-end"><Button variant="outline" asChild><Link to="/personal-ledger">{ar ? "إلغاء" : "Cancel"}</Link></Button><Button disabled={createVoucher.isPending || parties.length === 0} onClick={() => void submit()} className={isReceipt ? "bg-emerald-600 text-white hover:bg-emerald-700" : "bg-rose-600 text-white hover:bg-rose-700"}>{createVoucher.isPending ? (ar ? "جارٍ حفظ السند…" : "Saving voucher…") : (ar ? "حفظ السند الشخصي" : "Save personal voucher")}</Button></div>
        </section>

        <aside className="space-y-3">
          <div className={`rounded-2xl border p-4 ${isReceipt ? "border-emerald-500/20 bg-emerald-500/[0.035]" : "border-rose-500/20 bg-rose-500/[0.035]"}`}>
            <div className="flex items-center gap-2 text-sm font-bold"><LockKeyhole className="size-4" />{ar ? "حساب شخصي خاص" : "Private personal record"}</div>
            <ul className="mt-3 space-y-2 text-xs leading-5 text-muted-foreground"><li>• {ar ? "لا يرتبط بعميل أو مورد في المنشأة." : "Not linked to a company customer or supplier."}</li><li>• {ar ? "لا يغيّر رصيد صناديق أو بنوك المنشأة." : "Does not change company cash or bank balances."}</li><li>• {ar ? "لا ينشئ قيدًا في دفتر الأستاذ العام." : "Does not create a general ledger entry."}</li></ul>
          </div>
          {selectedParty ? <div className="rounded-2xl border border-border bg-card p-4"><div className="text-xs text-muted-foreground">{ar ? "الرصيد الحالي لهذا الطرف" : "Current party balance"}</div><div className="mt-1 font-bold">{selectedParty.name}</div><div className="mt-3 grid grid-cols-2 gap-2 text-[10px]"><div className="rounded-xl bg-emerald-500/5 p-2 text-muted-foreground">{ar ? "له عنده" : "Due to owner"}<b className="mt-1 block font-mono text-xs text-emerald-600">{personalMoney(balance.receivable, currencyCode)}</b></div><div className="rounded-xl bg-rose-500/5 p-2 text-muted-foreground">{ar ? "عليه له" : "Due to party"}<b className="mt-1 block font-mono text-xs text-rose-600">{personalMoney(balance.payable, currencyCode)}</b></div></div>{available != null ? <p className="mt-3 text-[11px] text-muted-foreground">{ar ? `المتاح للتسوية: ${personalMoney(available, currencyCode)}` : `Available to settle: ${personalMoney(available, currencyCode)}`}</p> : null}</div> : null}
          <p className="px-1 text-[11px] leading-5 text-muted-foreground">{ar ? "اختيار طبيعة الحركة يحدد هل زاد ما لك عند الشخص، أو زاد ما عليك له، أو انخفض أحد الرصيدين بالسداد." : "Movement type determines whether the owner is owed money, owes money, or is settling an existing balance."}</p>
        </aside>
      </div>
    </div>
  );
}
