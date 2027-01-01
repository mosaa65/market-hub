/**
 * سند قبض/صرف شخصي في نافذة منبثقة — نفس نافذة سندات القبض والصرف الموحّدة
 * (VortexDrawerDialog + PartyPicker + PartyVoucherForm):
 *   • منتقي طريقة الدفع يعرض الصندوق الرئيسي والأوعية والمحافظ كما في نقطة البيع.
 *   • عند اختيار محفظة إلكترونية يظهر تبويب لاختيار أي محفظة متاحة حالياً.
 *   • المبلغ والرصيد بعملة السند نفسها: كل عملة لها رصيد مستقل بلا مصارفة.
 *   • السند محفوظ في الدفتر الشخصي للمالك ولا ينشئ قيدًا على خزينة المنشأة.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Check, Smartphone, Wallet } from "lucide-react";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import { PartyPicker } from "@/components/commerce/party-picker";
import { PaymentMethodAvatar } from "@/components/ui/payment-method/payment-method-select";
import {
  PartyVoucherForm,
  toNumberOrNull,
  useVoucherSettlement,
} from "@/components/vouchers/party-voucher-form";
import { toast } from "@/components/ui/sonner";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { usePersonalLedgerMutations, usePersonalLedgerParties } from "@/hooks/use-personal-ledger";
import { useCurrencies } from "@/hooks/use-currencies";
import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
import { useI18n } from "@/lib/i18n";
import { ledgerKindLabel } from "@/lib/payments/payment-methods";
import { cn } from "@/lib/utils";
import { todayKey } from "@/lib/time/business-date";
import type { PersonalLedgerVoucher } from "@/lib/personal-ledger/types";
import { personalBalanceFor, personalMoney, personalVoucherPreview } from "./personal-ledger-utils";

export type PersonalVoucherDialogType = "RECEIPT" | "PAYMENT";

export interface PersonalLedgerVoucherDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  voucherType: PersonalVoucherDialogType;
  /** يفتح السند على شخص محدد (من صفحة الأشخاص). */
  partyId?: string | null;
  /** بعد الحفظ: رقم السند الجديد لفتح تفاصيله في السجل. */
  onCreated?: (voucher: Pick<PersonalLedgerVoucher, "id" | "voucher_number">) => void;
}

export function PersonalLedgerVoucherDialog({
  open,
  onOpenChange,
  voucherType,
  partyId: initialPartyId,
  onCreated,
}: PersonalLedgerVoucherDialogProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const isReceipt = voucherType === "RECEIPT";
  const kind = isReceipt ? "personal_receipt" : "personal_payment";
  const partiesQuery = usePersonalLedgerParties();
  const { baseCurrency } = useCurrencies();
  const { createVoucher } = usePersonalLedgerMutations();
  const payment = useVoucherSettlement(kind);
  const { wallets, defaultWallet } = useCompanyBankAccounts();

  const [partyId, setPartyId] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayKey());
  const [notes, setNotes] = useState("");
  const requestKey = useRef(crypto.randomUUID());

  // كل فتح جديد = سند جديد بمفتاح منع تكرار جديد.
  const { reset } = payment;
  useEffect(() => {
    if (!open) return;
    setPartyId(initialPartyId ?? "");
    setAmount("");
    setDate(todayKey());
    setNotes("");
    reset();
    requestKey.current = crypto.randomUUID();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialPartyId]);

  const currencyCode = (payment.settlement.currencyCode || baseCurrency || FALLBACK_BASE_CURRENCY)
    .trim()
    .toUpperCase();
  const parties = useMemo(
    () =>
      (partiesQuery.data ?? []).filter((party) => party.is_active || party.id === initialPartyId),
    [partiesQuery.data, initialPartyId],
  );
  const selectedParty = parties.find((party) => party.id === partyId) ?? null;
  const balance = personalBalanceFor(selectedParty, currencyCode);
  const numAmount = toNumberOrNull(amount) ?? 0;
  const preview = personalVoucherPreview(balance.net, voucherType, numAmount);

  const selectedMethod = useMemo(
    () =>
      payment.methods.find((m) => m.id === payment.methodId) ??
      payment.methods.find((m) => m.legacyValue === payment.legacyMethod) ??
      null,
    [payment.methods, payment.methodId, payment.legacyMethod],
  );
  const isWalletSelected = selectedMethod?.ledgerKind === "WALLET";
  const activeWalletId = payment.settlement.bankAccountId || defaultWallet?.id || null;

  const options = useMemo(
    () =>
      parties.map((party) => ({
        id: party.id,
        name: party.name,
        phone: party.phone,
        balance: personalBalanceFor(party, currencyCode).net,
        currencyCode,
      })),
    [parties, currencyCode],
  );

  const quickFill =
    selectedParty && (isReceipt ? balance.net > 0 : balance.net < 0)
      ? {
          label: isReceipt
            ? ar
              ? "استلام كامل ما لك"
              : "Receive full balance"
            : ar
              ? "سداد كامل ما له"
              : "Pay full balance",
          amount: Math.abs(balance.net),
        }
      : null;

  const saving = createVoucher.isPending;

  const walletSelectorTabs =
    isWalletSelected && wallets.length > 0 ? (
      <div className="space-y-1.5 rounded-2xl border border-cyan-500/20 bg-cyan-500/[0.04] p-2.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-foreground">
            <Smartphone className="size-3.5 text-cyan-600 dark:text-cyan-400" />
            {ar
              ? `اختر ${ledgerKindLabel("WALLET", "ar")}`
              : `Choose ${ledgerKindLabel("WALLET", "en")}`}
          </span>
          <span className="text-[10px] font-semibold text-muted-foreground">
            {wallets.length} {ar ? "متاحة" : "available"}
          </span>
        </div>
        <div
          role="tablist"
          aria-label={ledgerKindLabel("WALLET", ar ? "ar" : "en")}
          className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-x-none"
        >
          {wallets.map((wallet) => {
            const matchedMethod = wallet.account_id
              ? payment.methods.find(
                  (m) => m.ledgerKind === "WALLET" && m.defaultAccount?.id === wallet.account_id,
                )
              : undefined;
            const active = payment.settlement.bankAccountId
              ? payment.settlement.bankAccountId === wallet.id
              : matchedMethod && payment.methodId === matchedMethod.id
                ? true
                : activeWalletId === wallet.id;
            const walletName = ar ? wallet.name_ar : wallet.name_en || wallet.name_ar;
            return (
              <button
                key={wallet.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={saving}
                onClick={() => {
                  payment.setSettlement((current) => ({
                    ...current,
                    method: matchedMethod?.legacyValue ?? current.method,
                    paymentMethodId: matchedMethod?.id ?? current.paymentMethodId,
                    cashboxId: null,
                    cashboxName: null,
                    bankAccountId: wallet.id,
                    bankAccountName: wallet.name_ar,
                    chartAccountId: wallet.account_id ?? current.chartAccountId ?? null,
                  }));
                }}
                className={cn(
                  "flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 text-start transition active:scale-[0.98] disabled:opacity-50",
                  active
                    ? "border-primary bg-primary/10 text-primary shadow-xs"
                    : "border-border/70 bg-background/80 text-foreground hover:border-primary/40 hover:bg-primary/[0.04]",
                )}
              >
                <PaymentMethodAvatar
                  methodId={matchedMethod?.id ?? wallet.brand_key ?? undefined}
                  iconKey={matchedMethod?.iconKey ?? "mobile_money"}
                  ledgerKind="WALLET"
                  className="size-6"
                />
                <div className="min-w-0">
                  <span className="block max-w-[140px] truncate text-xs font-bold leading-tight">
                    {walletName}
                  </span>
                  {wallet.currency_code ? (
                    <span className="block font-mono text-[9.5px] font-semibold text-muted-foreground">
                      {wallet.currency_code}
                    </span>
                  ) : null}
                </div>
                {active ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
              </button>
            );
          })}
        </div>
      </div>
    ) : null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!partyId) {
      toast.error(ar ? "اختر الشخص" : "Choose a person");
      return;
    }
    if (!(numAmount > 0)) {
      toast.error(ar ? "أدخل مبلغًا أكبر من صفر" : "Enter an amount greater than zero");
      return;
    }
    if (payment.needsReference && !payment.reference) {
      toast.error(ar ? "أدخل رقم المرجع لهذه الطريقة" : "Enter the reference for this method");
      return;
    }
    try {
      const result = await createVoucher.mutateAsync({
        partyId,
        voucherType,
        voucherDate: date,
        amount: Math.round(numAmount * 100) / 100,
        currencyCode,
        paymentMethodId: payment.methodId,
        referenceNo: payment.reference || null,
        description: notes.trim(),
        notes: null,
        requestKey: requestKey.current,
      });
      toast.success(
        ar
          ? `تم حفظ ${isReceipt ? "سند القبض" : "سند الصرف"} رقم ${result.voucherNumber}`
          : `${isReceipt ? "Receipt" : "Payment"} ${result.voucherNumber} saved`,
      );
      onOpenChange(false);
      onCreated?.({ id: result.voucherId, voucher_number: result.voucherNumber });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : ar ? "تعذر حفظ السند" : "Could not save voucher",
      );
    }
  }

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={
        isReceipt
          ? ar
            ? "سند قبض شخصي"
            : "Personal Receipt"
          : ar
            ? "سند صرف شخصي"
            : "Personal Payment"
      }
    >
      <PartyVoucherForm
        kind={kind}
        onSubmit={(event) => void handleSubmit(event)}
        onCancel={() => onOpenChange(false)}
        autoFocusAmount={Boolean(initialPartyId)}
        header={
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {isReceipt ? (ar ? "استلمت من" : "Received from") : ar ? "دفعت إلى" : "Paid to"}
            </label>
            <PartyPicker
              kind="customer"
              entity="personal"
              defaultSort="debt"
              sortScope={`personal:${isReceipt ? "receipt" : "payment"}`}
              lang={ar ? "ar" : "en"}
              label={ar ? "اختر الشخص" : "Select person"}
              emptyLabel={ar ? "اختر الشخص" : "Select person"}
              value={partyId}
              onChange={setPartyId}
              options={options}
              className="w-full"
            />
            {selectedParty && Math.abs(balance.net) >= 0.005 && (
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-background/80 px-2.5 py-2 shadow-xs">
                <span className="truncate text-[11px] font-semibold text-muted-foreground">
                  {balance.net > 0 ? (ar ? "لك عنده" : "Owes you") : ar ? "له عندك" : "You owe"}
                </span>
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[10px] font-bold tabular-nums shadow-2xs [unicode-bidi:isolate]",
                    balance.net > 0
                      ? "border-amber-400/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : "border-emerald-400/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                  )}
                >
                  <Wallet className="size-3 opacity-70" aria-hidden />
                  {personalMoney(Math.abs(balance.net), currencyCode)}
                </span>
              </div>
            )}
          </div>
        }
        amount={amount}
        onAmountChange={setAmount}
        quickFill={quickFill}
        balancePreview={
          selectedParty && preview
            ? {
                label: ar ? preview.labelAr : preview.labelEn,
                value: preview.after,
                tone:
                  preview.tone === "settled"
                    ? "settled"
                    : preview.tone === "owner"
                      ? "due"
                      : "credit",
              }
            : null
        }
        payment={payment}
        afterMethod={walletSelectorTabs}
        date={date}
        onDateChange={setDate}
        notes={notes}
        onNotesChange={setNotes}
        copyOverrides={{ notes: ar ? "البيان (اختياري)" : "Description (optional)" }}
        submitLabel={
          isReceipt
            ? ar
              ? "اعتماد سند القبض"
              : "Confirm receipt"
            : ar
              ? "اعتماد سند الصرف"
              : "Confirm payment"
        }
        submittingLabel={ar ? "جارٍ الحفظ..." : "Saving..."}
        isSubmitting={saving}
        disabled={!partyId || numAmount <= 0 || (payment.needsReference && !payment.reference)}
      />
    </VortexDrawerDialog>
  );
}
