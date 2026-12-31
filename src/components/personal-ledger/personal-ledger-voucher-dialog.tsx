/**
 * سند قبض/صرف شخصي في نافذة منبثقة — نفس نافذة سندات القبض والصرف الموحّدة
 * (VortexDrawerDialog + PartyPicker + PartyVoucherForm) مع فارقين مقصودين:
 *   • طريقة الدفع من الكتالوج فقط: لا صندوق ولا حساب بنكي للمنشأة ولا قيد.
 *   • المبلغ والرصيد بعملة السند نفسها: كل عملة لها رصيد مستقل بلا مصارفة.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Wallet } from "lucide-react";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import { PartyPicker } from "@/components/commerce/party-picker";
import {
  PartyVoucherForm,
  toNumberOrNull,
  useVoucherSettlement,
} from "@/components/vouchers/party-voucher-form";
import { toast } from "@/components/ui/sonner";
import { usePersonalLedgerMutations, usePersonalLedgerParties } from "@/hooks/use-personal-ledger";
import { useCurrencies } from "@/hooks/use-currencies";
import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
import { useI18n } from "@/lib/i18n";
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
        amount: numAmount,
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
