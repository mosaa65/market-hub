import { cn } from "@/lib/utils";
import { PaymentMethodAvatar } from "@/components/ui/payment-method/payment-method-select";
import { ledgerKindLabel, paymentMethodLabel } from "@/lib/payments/payment-methods";
/**
 * حوار «استرداد رصيد العميل» — سحب نقدي أو تحويلي من رصيد العميل الدائن.
 *
 * لماذا هذا الحوار موجود:
 * كان الرصيد الدائن للعميل (دفعة مقدمة أو فائض سداد) لا يمكن إخراجه إطلاقاً:
 *   • «تحصيل» يسجّل الدائن أيضاً فيزيد الرصيد بدل أن ينقصه.
 *   • «دفعة مقدمة» تزيده حتماً.
 *   • بيع آجل يُسوّى تلقائياً من الرصيد الدائن في نقطة البيع، لكن العميل الذي
 *     يريد **نقده** لا يشتري كان محتجزاً.
 * هذا الحوار يقفل الفجوة: استرداد بمبلغ لا يتجاوز الرصيد الدائن الفعلي من الدفتر،
 * مقابل صندوق أو بنك — وهو العكس المحاسبي لقيد التحصيل.
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowDownToLine, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { Label } from "@/components/ui/label";
import { AmountInput } from "@/components/commerce/amount-input";
import { useI18n } from "@/lib/i18n";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { parseAmount, roundMoney, today } from "@/lib/expenses/query-keys";
import { refundCustomerCreditFn } from "@/functions/treasury/refund-customer-credit";
import { supabase } from "@/integrations/supabase/client";

interface TreasuryVesselOption {
  id: string;
  name: string;
  account_code?: string | null;
  kind?: "BANK" | "WALLET";
}

/**
 * خزائن الصرف المتاحة. نقرأ الصندوق/البنك الفعليين حتى لا يُصدر القيد دائناً
 * على حساب وهمي. إن تعذّرت القراءة لا نمنع الحوار؛ الخادم يعيّن الوعاء الافتراضي.
 */
function useRefundVessels(enabled: boolean) {
  return useQuery({
    queryKey: ["customer-refund-vessels"],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const db = supabase as any;
      const [cashboxes, accounts] = await Promise.all([
        db
          .from("cashboxes")
          .select("id,name_ar,name_en,is_default,is_active")
          .eq("is_active", true)
          .order("is_default", { ascending: false }),
        db
          .from("company_bank_accounts")
          .select("id,name_ar,bank_name,kind,is_default,is_active")
          .eq("is_active", true)
          .order("is_default", { ascending: false }),
      ]);
      const cash: TreasuryVesselOption[] = (cashboxes.data ?? []).map((row: any) => ({
        id: row.id,
        name: row.name_ar || row.name_en || row.id,
      }));
      const bank: TreasuryVesselOption[] = (accounts.data ?? [])
        .filter((row: any) => row.kind === "BANK")
        .map((row: any) => ({
          id: row.id,
          name: row.name_ar || row.bank_name || row.id,
          kind: row.kind,
        }));
      const wallet: TreasuryVesselOption[] = (accounts.data ?? [])
        .filter((row: any) => row.kind === "WALLET")
        .map((row: any) => ({
          id: row.id,
          name: row.name_ar || row.bank_name || row.id,
          kind: row.kind,
        }));
      return { cash, bank, wallet };
    },
  });
}

export function CustomerRefundDialog({
  open,
  onOpenChange,
  customerId,
  customerName,
  creditBalance,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customerId: string;
  customerName: string;
  /** الرصيد الدائن المتاح (موجب). الصفر يعني لا يُفتح الحوار. */
  creditBalance: number;
}) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const qc = useQueryClient();
  const { currencySymbol } = useCompanyCurrency();
  const vessels = useRefundVessels(open);

  const [amountStr, setAmountStr] = useState("");
  const [method, setMethod] = useState<"cash" | "bank_transfer" | "mobile_money">("cash");
  const [vesselId, setVesselId] = useState("");
  const [date, setDate] = useState(today());
  const [note, setNote] = useState("");

  const available = Math.max(0, roundMoney(Number(creditBalance) || 0));

  useEffect(() => {
    if (!open) return;
    // نملأ كامل الرصيد الدائن افتراضياً — الخيار الغالب هو سحب كل ما له.
    setAmountStr(available > 0 ? String(available) : "");
    setMethod("cash");
    setVesselId("");
    setDate(today());
    setNote("");
  }, [open, available]);

  const options = useMemo(
    () =>
      method === "cash"
        ? (vessels.data?.cash ?? [])
        : method === "mobile_money"
          ? (vessels.data?.wallet ?? [])
          : (vessels.data?.bank ?? []),
    [method, vessels.data],
  );
  useEffect(() => {
    if (!open) return;
    // وعاء واحد متاح يُختار تلقائياً، وإلا يُترك للمستخدم.
    // المعتمد على `options` المذكور في المسوغات هو طوله لا محتواه، والطول يتبع
    // للطريقة والبيانات.
    setVesselId(options.length === 1 ? options[0].id : "");
  }, [open, method, options]);

  const parsed = parseAmount(amountStr);
  const amount = parsed.ok ? roundMoney(parsed.value) : 0;
  const exceeds = amount > available + 0.005;
  const valid = amount > 0 && !exceeds && Boolean(date);

  const refund = useMutation({
    mutationFn: async () =>
      refundCustomerCreditFn({
        data: {
          customerId,
          amount,
          paymentMethod: method,
          paymentMethodId: method,
          cashboxId: method === "cash" ? vesselId || null : null,
          bankAccountId: method !== "cash" ? vesselId || null : null,
          paymentDate: date,
          notes: note.trim() || null,
        },
      }),
    onSuccess: async (res) => {
      toast.success(
        isAr
          ? `تم استرداد ${amount} ${currencySymbol} للعميل — إيصال ${res.voucherNumber}`
          : `Refunded ${amount} to the customer — receipt ${res.voucherNumber}`,
      );
      onOpenChange(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["customer-movements", customerId] }),
        qc.invalidateQueries({ queryKey: ["customer-statements"] }),
        qc.invalidateQueries({ queryKey: ["customers"] }),
        qc.invalidateQueries({ queryKey: ["customer"] }),
        qc.invalidateQueries({ queryKey: ["customer-payments"] }),
        qc.invalidateQueries({ queryKey: ["debts"] }),
        qc.invalidateQueries({ queryKey: ["treasury"] }),
        qc.invalidateQueries({ queryKey: ["inventory"] }),
      ]);
    },
    onError: (error: any) => {
      const raw = String(error?.message ?? error ?? "");
      toast.error(
        raw.includes("لا يوجد رصيد دائن")
          ? isAr
            ? "لا يوجد رصيد دائن قابل للاسترداد لهذا العميل"
            : "This customer has no refundable credit balance"
          : raw.includes("يتجاوز الرصيد")
            ? isAr
              ? "المبلغ يتجاوز الرصيد الدائن المتاح"
              : "Amount exceeds the available credit balance"
            : raw || (isAr ? "تعذر الاسترداد" : "Refund failed"),
      );
    },
  });

  const summary = useMemo(
    () => [
      {
        label: isAr ? "الرصيد الدائن المتاح" : "Available credit",
        value: `${available.toLocaleString(isAr ? "ar" : "en-US", { maximumFractionDigits: 2 })} ${currencySymbol}`,
      },
      {
        label: isAr ? "المتبقي بعد الاسترداد" : "Remaining after refund",
        value: `${Math.max(0, roundMoney(available - amount)).toLocaleString(
          isAr ? "ar" : "en-US",
          { maximumFractionDigits: 2 },
        )} ${currencySymbol}`,
      },
    ],
    [available, amount, currencySymbol, isAr],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <span className="grid size-9 place-items-center rounded-xl bg-amber-500/15 text-amber-600">
              <ArrowDownToLine className="size-5" />
            </span>
            {isAr ? "استرداد رصيد العميل" : "Refund customer credit"}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {isAr
              ? `صرف جزء من رصيد «${customerName}» الدائن نقداً أو عبر البنك أو المحفظة. يُخصم من رصيده ويخرج من الوعاء المحدد.`
              : `Pay out part of ${customerName}'s credit balance from a cashbox, bank account, or wallet.`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-border/70 bg-surface-2/40 p-2.5 text-[11px]">
            {summary.map((item) => (
              <div key={item.label}>
                <p className="font-semibold text-muted-foreground">{item.label}</p>
                <p className="mt-0.5 font-bold tabular-nums text-foreground">{item.value}</p>
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="refund-amount" className="text-xs font-bold">
              {isAr ? "المبلغ المسترد *" : "Refund amount *"}
            </Label>
            <AmountInput
              id="refund-amount"
              label={isAr ? "المبلغ المسترد" : "Refund amount"}
              value={amountStr}
              onValueChange={setAmountStr}
              placeholder="0.00"
              dir="ltr"
              className="h-11 w-full rounded-xl border border-input bg-background px-3 text-lg font-bold"
            />
            {exceeds && (
              <p className="text-[11px] font-semibold text-rose-600">
                {isAr
                  ? "المبلغ يتجاوز الرصيد الدائن المتاح"
                  : "Amount exceeds the available credit"}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-bold">
              {isAr ? "طريقة الصرف *" : "Payout method *"}
            </Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  { key: "cash" as const, ledgerKind: "CASH" as const },
                  { key: "bank_transfer" as const, ledgerKind: "BANK" as const },
                  { key: "mobile_money" as const, ledgerKind: "WALLET" as const },
                ]
              ).map((choice) => (
                <button
                  key={choice.key}
                  type="button"
                  onClick={() => setMethod(choice.key)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-2xl border p-2.5 text-start transition",
                    method === choice.key
                      ? "border-primary bg-primary/10 ring-2 ring-primary/20 shadow-xs"
                      : "border-border/70 bg-surface hover:border-primary/30 hover:bg-muted/50"
                  )}
                >
                  <PaymentMethodAvatar
                    methodId={choice.key}
                    ledgerKind={choice.ledgerKind}
                    className="size-7"
                  />
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold text-foreground">
                      {paymentMethodLabel(choice.key, isAr ? "ar" : "en")}
                    </span>
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {ledgerKindLabel(choice.ledgerKind, isAr ? "ar" : "en")}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5 text-xs font-bold">
              <Wallet className="size-3.5 text-muted-foreground" />
              {method === "cash"
                ? isAr
                  ? "الصندوق"
                  : "Cashbox"
                : method === "mobile_money"
                  ? isAr
                    ? "المحفظة المستلمة"
                    : "Wallet"
                  : isAr
                    ? "الحساب البنكي"
                    : "Bank account"}
            </Label>
            <select
              value={vesselId}
              onChange={(event) => setVesselId(event.target.value)}
              className="h-10 w-full rounded-xl border border-input bg-background px-3 text-xs font-semibold"
            >
              <option value="">
                {vessels.isLoading
                  ? isAr
                    ? "جارٍ التحميل…"
                    : "Loading…"
                  : isAr
                    ? "الوعاء الافتراضي"
                    : "Default vessel"}
              </option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
            {!vessels.isLoading && options.length === 0 && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                {isAr
                  ? "لا يوجد صندوق أو بنك أو محفظة نشطة مطابقة؛ سيُستخدم الوعاء الافتراضي في الخادم."
                  : "No active vessel found; the server default will be used."}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <PosDatePicker
                value={date}
                onChange={setDate}
                lang={isAr ? "ar" : "en"}
                label={isAr ? "التاريخ *" : "Date *"}
                controlClassName="h-10 w-full rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="refund-note" className="text-xs font-bold">
                {isAr ? "ملاحظة" : "Note"}
              </Label>
              <Input
                id="refund-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={isAr ? "اختياري" : "Optional"}
                className="h-10 rounded-xl text-xs"
              />
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={refund.isPending}
            className="rounded-xl text-xs"
          >
            {isAr ? "إلغاء" : "Cancel"}
          </Button>
          <Button
            type="button"
            onClick={() => refund.mutate()}
            disabled={!valid || refund.isPending}
            className="rounded-xl text-xs font-bold"
          >
            {refund.isPending
              ? isAr
                ? "جارٍ الاسترداد…"
                : "Refunding…"
              : isAr
                ? "تأكيد الاسترداد"
                : "Confirm refund"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
