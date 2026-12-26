/**
 * سند تحويل مالي بين الأوعية — صندوق ↔ حساب بنكي ↔ محفظة إلكترونية.
 *
 * نفس عائلة نماذج السندات المعتمدة (PartyVoucherForm): مبلغ بالتفقيط، تاريخ السند،
 * ملاحظات، وأزرار VoucherFormActions. الخادم يرقّم المستند مركزيًا (TRF-YYYY-MM-0001)
 * ويُنشئ القيد: مدين حساب الوعاء الوجهة / دائن حساب الوعاء المصدر.
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeftRight, Building2, CreditCard, Wallet } from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import { AmountInput } from "@/components/ui/amount-input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { VoucherFormActions } from "@/components/vouchers/voucher-display";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { CurrencySelect } from "@/components/currency/currency-select";
import { executeTreasuryTransfer } from "@/lib/api/treasury-bridge";
import { todayKey } from "@/lib/time/business-date";
import { cn } from "@/lib/utils";

import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
/** مفتاح الوعاء: `cashbox:<id>` أو `account:<id>`. */
export type TransferVesselKey = string;

interface VesselOption {
  key: TransferVesselKey;
  kind: "cashbox" | "bank" | "wallet";
  id: string;
  name: string;
  code?: string | null;
  /** العملة الافتراضية للصندوق أو الثابتة للحساب البنكي. */
  currency?: string | null;
}

export interface TreasuryTransferDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** الوعاء المصدر المحدد مسبقًا (من بطاقة الوعاء في شاشة الخزينة). */
  initialFrom?: TransferVesselKey | null;
  onSuccess?: (result: { transferNumber: string }) => void;
}

const KIND_ICON = { cashbox: Wallet, bank: Building2, wallet: CreditCard } as const;
const KIND_LABEL = { cashbox: "صندوق", bank: "بنك", wallet: "محفظة" } as const;

function VesselSelect({
  label,
  value,
  onChange,
  options,
  exclude,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: VesselOption[];
  exclude?: string;
  disabled?: boolean;
}) {
  const groups: Array<{ kind: VesselOption["kind"]; title: string }> = [
    { kind: "cashbox", title: "الصناديق" },
    { kind: "bank", title: "الحسابات البنكية" },
    { kind: "wallet", title: "المحافظ الإلكترونية" },
  ];
  const selected = options.find((o) => o.key === value);
  const Icon = selected ? KIND_ICON[selected.kind] : Wallet;
  return (
    <div className="min-w-0 space-y-1.5">
      <label className="block text-xs font-bold text-foreground">{label}</label>
      <div className="relative">
        <Icon className="pointer-events-none absolute top-1/2 size-4 -translate-y-1/2 text-muted-foreground ltr:left-3 rtl:right-3" />
        <select
          data-form-nav
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          className="h-10 w-full appearance-none rounded-xl border border-border bg-card text-xs font-semibold text-foreground transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 ltr:pl-9 ltr:pr-3 rtl:pr-9 rtl:pl-3"
        >
          <option value="">اختر الوعاء المالي…</option>
          {groups.map((g) => {
            const items = options.filter((o) => o.kind === g.kind && o.key !== exclude);
            if (items.length === 0) return null;
            return (
              <optgroup key={g.kind} label={g.title}>
                {items.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.name}
                    {o.code ? ` · ${o.code}` : ""}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
      </div>
      {selected && (
        <span className="inline-flex rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
          {KIND_LABEL[selected.kind]}
        </span>
      )}
    </div>
  );
}

export function TreasuryTransferDialog({
  open,
  onOpenChange,
  initialFrom,
  onSuccess,
}: TreasuryTransferDialogProps) {
  const qc = useQueryClient();
  const scopeRef = useFormNavigationScope<HTMLFormElement>();
  const { activeCashboxes } = useCashboxes();
  const { banks, wallets } = useCompanyBankAccounts();
  const { currencyCode: baseCurrency } = useCompanyCurrency();

  const [from, setFrom] = React.useState<string>("");
  const [to, setTo] = React.useState<string>("");
  const [fromCurrencyCode, setFromCurrencyCode] = React.useState<string>("");
  const [toCurrencyCode, setToCurrencyCode] = React.useState<string>("");
  const [amount, setAmount] = React.useState<number | null>(null);
  const [toAmount, setToAmount] = React.useState<number | null>(null);
  const [date, setDate] = React.useState<string>(todayKey);
  const [reference, setReference] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const options = React.useMemo<VesselOption[]>(
    () => [
      ...activeCashboxes.map((c) => ({
        key: `cashbox:${c.id}`,
        kind: "cashbox" as const,
        id: c.id,
        name: c.name_ar,
        code: c.code,
        currency: c.currency_code ?? null,
      })),
      ...banks
        .filter((b) => b.is_active !== false)
        .map((b) => ({
          key: `account:${b.id}`,
          kind: "bank" as const,
          id: b.id,
          name: b.name_ar,
          code: b.account?.code ?? null,
          currency: b.currency_code ?? b.currency ?? null,
        })),
      ...wallets
        .filter((w) => w.is_active !== false)
        .map((w) => ({
          key: `account:${w.id}`,
          kind: "wallet" as const,
          id: w.id,
          name: w.name_ar,
          code: w.account?.code ?? null,
          currency: w.currency_code ?? w.currency ?? null,
        })),
    ],
    [activeCashboxes, banks, wallets],
  );

  React.useEffect(() => {
    if (!open) return;
    setFrom(initialFrom ?? "");
    setTo("");
    setFromCurrencyCode("");
    setToCurrencyCode("");
    setAmount(null);
    setToAmount(null);
    setDate(todayKey());
    setReference("");
    setNotes("");
  }, [open, initialFrom]);

  const fromOpt = options.find((o) => o.key === from);
  const toOpt = options.find((o) => o.key === to);
  React.useEffect(() => {
    const preferred = (fromOpt?.currency || baseCurrency || FALLBACK_BASE_CURRENCY)
      .trim()
      .toUpperCase();
    setFromCurrencyCode(preferred);
  }, [fromOpt?.key, fromOpt?.kind, fromOpt?.currency, baseCurrency]);
  React.useEffect(() => {
    const preferred = (toOpt?.currency || baseCurrency || FALLBACK_BASE_CURRENCY)
      .trim()
      .toUpperCase();
    setToCurrencyCode(preferred);
  }, [toOpt?.key, toOpt?.kind, toOpt?.currency, baseCurrency]);
  const fromCurrency = fromOpt
    ? (fromOpt.kind === "cashbox"
        ? fromCurrencyCode
        : fromOpt.currency || baseCurrency || FALLBACK_BASE_CURRENCY
      )
        .trim()
        .toUpperCase()
    : "";
  const toCurrency = toOpt
    ? (toOpt.kind === "cashbox"
        ? toCurrencyCode
        : toOpt.currency || baseCurrency || FALLBACK_BASE_CURRENCY
      )
        .trim()
        .toUpperCase()
    : "";
  // تحويل صرافة: عملة الرصيد المصدر تختلف عن عملة الوجهة.
  const isExchange = Boolean(fromCurrency && toCurrency && fromCurrency !== toCurrency);
  const valid = Boolean(
    fromOpt &&
    toOpt &&
    from !== to &&
    (amount ?? 0) > 0 &&
    date &&
    (!isExchange || (toAmount ?? 0) > 0),
  );

  const swap = () => {
    setFrom(to);
    setTo(from);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!valid || !fromOpt || !toOpt || saving) return;
    setSaving(true);
    try {
      const res = await executeTreasuryTransfer({
        amount: Math.round((amount ?? 0) * 100) / 100,
        fromCurrencyCode: fromCurrency,
        toCurrencyCode: toCurrency,
        ...(isExchange
          ? {
              fromAmount: Math.round((amount ?? 0) * 100) / 100,
              toAmount: Math.round((toAmount ?? 0) * 100) / 100,
              exchangeRate:
                (amount ?? 0) > 0 && (toAmount ?? 0) > 0
                  ? Math.round(((toAmount ?? 0) / (amount ?? 0)) * 1e10) / 1e10
                  : null,
            }
          : {}),
        fromCashboxId: fromOpt.kind === "cashbox" ? fromOpt.id : null,
        fromBankAccountId: fromOpt.kind === "cashbox" ? null : fromOpt.id,
        toCashboxId: toOpt.kind === "cashbox" ? toOpt.id : null,
        toBankAccountId: toOpt.kind === "cashbox" ? null : toOpt.id,
        transferDate: date,
        reference: reference.trim() || null,
        notes: notes.trim() || null,
      });
      toast.success(`تم ترحيل سند التحويل ${res.transferNumber}`);
      void qc.invalidateQueries({ queryKey: ["treasury-registers-full"] });
      void qc.invalidateQueries({ queryKey: ["statement"] });
      onSuccess?.({ transferNumber: res.transferNumber });
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err?.message || "تعذر تسجيل التحويل المالي");
    } finally {
      setSaving(false);
    }
  };

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      icon={<ArrowLeftRight className="size-5" />}
      title="سند تحويل مالي"
      subtitle="نقل النقدية بين الصناديق والحسابات البنكية والمحافظ مع ترحيل القيد تلقائيًا"
    >
      <form
        ref={scopeRef}
        data-form-nav-scope
        onSubmit={handleSubmit}
        className="space-y-3 py-2"
        noValidate
      >
        {/* ── المصدر والوجهة ───────────────────────────────────────── */}
        <section className="space-y-2 rounded-2xl border border-border/70 bg-card p-2.5">
          <VesselSelect
            label="من الوعاء (المصدر)"
            value={from}
            onChange={setFrom}
            options={options}
            exclude={to}
            disabled={saving}
          />
          {fromOpt?.kind === "cashbox" && (
            <div className="space-y-1">
              <label className="block text-[10px] font-semibold text-muted-foreground">
                عملة الرصيد الخارج من الصندوق
              </label>
              <CurrencySelect
                value={fromCurrencyCode}
                onChange={setFromCurrencyCode}
                baseCurrency={baseCurrency}
                rateDate={date}
                disabled={saving}
                label="عملة المصدر"
              />
            </div>
          )}
          <div className="flex justify-center">
            <button
              type="button"
              onClick={swap}
              disabled={saving || (!from && !to)}
              title="تبديل المصدر والوجهة"
              className="inline-flex size-8 items-center justify-center rounded-full border border-border bg-background text-muted-foreground transition hover:border-primary hover:text-primary disabled:opacity-40"
            >
              <ArrowDown className="size-4" />
            </button>
          </div>
          <VesselSelect
            label="إلى الوعاء (الوجهة)"
            value={to}
            onChange={setTo}
            options={options}
            exclude={from}
            disabled={saving}
          />
          {toOpt?.kind === "cashbox" && (
            <div className="space-y-1">
              <label className="block text-[10px] font-semibold text-muted-foreground">
                عملة الرصيد الداخل إلى الصندوق
              </label>
              <CurrencySelect
                value={toCurrencyCode}
                onChange={setToCurrencyCode}
                baseCurrency={baseCurrency}
                rateDate={date}
                disabled={saving}
                label="عملة الوجهة"
              />
            </div>
          )}
        </section>

        {/* ── المبلغ ───────────────────────────────────────────────── */}
        <section className="space-y-1.5 rounded-2xl border border-border/70 bg-card p-2.5">
          <label className="block text-xs font-bold text-foreground">
            {isExchange ? "مبلغ المصدر" : "مبلغ التحويل"}
            {fromCurrency ? ` (${fromCurrency})` : ""}
          </label>
          <AmountInput
            data-form-nav
            min={0.01}
            value={amount}
            onValueChange={(v) => setAmount(v == null ? null : Number(v))}
            placeholder="0"
            disabled={saving}
            aria-label="مبلغ التحويل"
            wordsClassName="text-[10px]"
            containerClassName="min-w-0 [&_input]:h-11 [&_input]:rounded-xl [&_input]:bg-background [&_input]:text-base [&_input]:font-black"
          />
          {isExchange && (
            <div className="space-y-1.5 pt-1">
              <label className="block text-xs font-bold text-foreground">
                {`مبلغ الوجهة (${toCurrency})`}
              </label>
              <AmountInput
                data-form-nav
                min={0.01}
                value={toAmount}
                onValueChange={(v) => setToAmount(v == null ? null : Number(v))}
                placeholder="0"
                disabled={saving}
                aria-label="مبلغ الوجهة"
                wordsClassName="text-[10px]"
                containerClassName="min-w-0 [&_input]:h-11 [&_input]:rounded-xl [&_input]:bg-background [&_input]:text-base [&_input]:font-black"
              />
              {(amount ?? 0) > 0 && (toAmount ?? 0) > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {`تحويل صرافة: 1 ${fromCurrency} = ${(Number(toAmount) / Number(amount)).toFixed(4)} ${toCurrency}`}
                </p>
              )}
            </div>
          )}
        </section>

        {/* ── التاريخ والمرجع والملاحظات ────────────────────────────── */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-1.5">
            <label className="block text-xs font-bold text-foreground">تاريخ السند</label>
            <PosDatePicker
              value={date}
              onChange={setDate}
              lang="ar"
              label="تاريخ السند"
              fiscalGuard
              compactMobile={false}
              navField
              disabled={saving}
              className="w-full"
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              رقم الحوالة / الإشعار (اختياري)
            </label>
            <input
              type="text"
              data-form-nav
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              disabled={saving}
              placeholder="مثال: رقم إيداع البنك"
              className="h-10 w-full rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
            />
          </div>
        </section>
        <div className="min-w-0 space-y-1.5">
          <label className="block text-xs font-bold text-foreground">
            البيان / ملاحظات (اختياري)
          </label>
          <input
            type="text"
            data-form-nav
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={saving}
            placeholder="مثال: توريد إيراد اليوم إلى البنك"
            className="h-10 w-full rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
          />
        </div>

        {fromOpt && toOpt && (amount ?? 0) > 0 && (
          <p
            className={cn(
              "rounded-lg bg-muted/60 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground",
            )}
          >
            {isExchange
              ? `تحويل صرافة: ${(amount ?? 0).toLocaleString("en-US")} ${fromCurrency} → ${(toAmount ?? 0).toLocaleString("en-US")} ${toCurrency} — القيد: مدين «${toOpt.name}» / دائن «${fromOpt.name}»`
              : `القيد: مدين «${toOpt.name}» / دائن «${fromOpt.name}»`}
          </p>
        )}

        <VoucherFormActions
          onCancel={() => onOpenChange(false)}
          cancelLabel="إلغاء"
          submitLabel="اعتماد التحويل"
          submittingLabel="جارٍ الترحيل…"
          isSubmitting={saving}
          disabled={!valid}
          tone="in"
          submitIcon={<ArrowLeftRight className="size-4 shrink-0" aria-hidden />}
        />
      </form>
    </VortexDrawerDialog>
  );
}
