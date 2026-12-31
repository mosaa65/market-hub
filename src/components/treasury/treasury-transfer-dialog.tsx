/**
 * سند تحويل مالي بين الأوعية — صندوق ↔ حساب بنكي ↔ محفظة إلكترونية.
 *
 * نفس عائلة نماذج السندات المعتمدة (PartyVoucherForm): مبلغ بالتفقيط، تاريخ السند،
 * ملاحظات، وأزرار VoucherFormActions. الخادم يرقّم المستند مركزيًا (TRF-YYYY-MM-0001)
 * ويُنشئ القيد: مدين حساب الوعاء الوجهة / دائن حساب الوعاء المصدر.
 *
 * E5: عمولة التحويل (Y9)، الصرافة داخل الصندوق نفسه (Y2)، والرصيد المتاح لكل
 * عملة من دفتر الأستاذ قبل التأكيد (Y7/Y11).
 */
import { withCurrencySymbol } from "@/lib/format";
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowLeftRight,
  Building2,
  CreditCard,
  Receipt,
  TriangleAlert,
  Wallet,
} from "lucide-react";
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
import { money } from "@/lib/format";
import {
  useVesselLedgerBalances,
  VESSEL_LEDGER_BALANCES_KEY,
} from "@/hooks/use-vessel-ledger-balances";
import { planTransfer, TRANSFER_ISSUE_AR, type FeeBorneBy } from "@/lib/treasury/transfer-plan";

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

/** الرصيد المتاح للوعاء المصدر بكل عملة من دفتر الأستاذ؛ للصندوق يختار العملة بنقرة. */
function SourceBalances({
  loading,
  failed,
  balances,
  activeCurrency,
  onPick,
  disabled,
}: {
  loading: boolean;
  failed: boolean;
  balances: Map<string, number> | undefined;
  activeCurrency: string;
  onPick?: (code: string) => void;
  disabled?: boolean;
}) {
  if (loading) {
    return <p className="text-[11px] text-muted-foreground">جارٍ قراءة الرصيد المتاح…</p>;
  }
  if (failed || !balances) {
    return (
      <p className="text-[11px] text-amber-700 dark:text-amber-400">
        تعذّر قراءة الرصيد المتاح من دفتر الأستاذ؛ الخادم سيتحقق عند الاعتماد.
      </p>
    );
  }
  const entries = [...balances.entries()].filter(([, v]) => Math.abs(v) > 0.005);
  if (entries.length === 0) {
    return <p className="text-[11px] text-muted-foreground">لا يوجد رصيد في هذا الوعاء.</p>;
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="الرصيد المتاح حسب العملة">
      <span className="text-[10px] font-semibold text-muted-foreground">المتاح:</span>
      {entries.map(([code, value]) => {
        const active = code === activeCurrency;
        const chip = (
          <span
            className={cn(
              "inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[11px] tabular-nums",
              active
                ? "border-primary/40 bg-primary/10 text-foreground"
                : "border-border bg-muted/50 text-muted-foreground",
              value < 0 && "text-rose-600 dark:text-rose-400",
            )}
          >
            {money(value, code)}
          </span>
        );
        return onPick ? (
          <button
            key={code}
            type="button"
            disabled={disabled}
            onClick={() => onPick(code)}
            title={`التحويل من رصيد ${code}`}
            className="rounded-full transition hover:opacity-80"
          >
            {chip}
          </button>
        ) : (
          <React.Fragment key={code}>{chip}</React.Fragment>
        );
      })}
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
  const [feeOpen, setFeeOpen] = React.useState(false);
  const [feeAmount, setFeeAmount] = React.useState<number | null>(null);
  const [feeBorneBy, setFeeBorneBy] = React.useState<FeeBorneBy>("sender");
  const ledger = useVesselLedgerBalances("all");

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
    setFeeOpen(false);
    setFeeAmount(null);
    setFeeBorneBy("sender");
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
  /** أرصدة الوعاء لكل عملة من دفتر الأستاذ (Y11). */
  const balancesOf = React.useCallback(
    (opt: VesselOption | undefined): Map<string, number> | undefined => {
      if (!opt || !ledger.data) return undefined;
      const type = opt.kind === "cashbox" ? "cashbox" : "bank_account";
      const map = new Map<string, number>();
      for (const b of ledger.data.balances) {
        if (b.vesselType === type && b.vesselId === opt.id) {
          map.set(b.currencyCode, (map.get(b.currencyCode) ?? 0) + Number(b.originalBalance));
        }
      }
      return map;
    },
    [ledger.data],
  );
  const sourceBalances = balancesOf(fromOpt);
  const plan = planTransfer({
    fromKey: from,
    toKey: to,
    fromCurrency,
    toCurrency,
    amount,
    toAmount,
    feeAmount: feeOpen ? feeAmount : null,
    feeBorneBy,
    sourceAvailable: sourceBalances,
  });
  // تحويل صرافة: عملة الرصيد المصدر تختلف عن عملة الوجهة.
  const isExchange = plan.isExchange;
  const valid = Boolean(fromOpt && toOpt && date && plan.valid);
  const blockingIssue =
    fromOpt && toOpt
      ? plan.issues.find((i) => i !== "amount-required" && i !== "to-amount-required")
      : undefined;
  const effectiveFee =
    feeOpen && (feeAmount ?? 0) > 0 ? Math.round((feeAmount ?? 0) * 100) / 100 : 0;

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
        ...(effectiveFee > 0
          ? {
              feeAmount: effectiveFee,
              feeBorneBy,
              feeCurrencyCode: plan.feeCurrency ?? fromCurrency,
            }
          : {}),
      });
      toast.success(`تم ترحيل سند التحويل ${res.transferNumber}`);
      void qc.invalidateQueries({ queryKey: ["treasury-registers-full"] });
      void qc.invalidateQueries({ queryKey: ["treasury-register-ledger"] });
      void qc.invalidateQueries({ queryKey: ["statement"] });
      void qc.invalidateQueries({ queryKey: [VESSEL_LEDGER_BALANCES_KEY] });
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
            exclude={toOpt?.kind === "cashbox" ? undefined : to}
            disabled={saving}
          />
          {fromOpt && (
            <SourceBalances
              loading={ledger.isLoading}
              failed={ledger.isError}
              balances={sourceBalances}
              activeCurrency={fromCurrency}
              onPick={fromOpt.kind === "cashbox" ? setFromCurrencyCode : undefined}
              disabled={saving}
            />
          )}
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
            exclude={fromOpt?.kind === "cashbox" ? undefined : from}
            disabled={saving}
          />
          {plan.sameVessel && plan.isExchange && (
            <p className="rounded-lg bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-medium text-sky-800 dark:text-sky-300">
              صرافة داخل الصندوق نفسه: يخرج {fromCurrency} ويدخل {toCurrency} في الوعاء ذاته.
            </p>
          )}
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
                  {`تحويل صرافة: 1 ${fromCurrency} = ${withCurrencySymbol((Number(toAmount) / Number(amount)).toFixed(4), toCurrency)}`}
                </p>
              )}
            </div>
          )}
        </section>

        {/* ── عمولة التحويل (Y9) ───────────────────────────────────── */}
        <section className="space-y-2 rounded-2xl border border-border/70 bg-card p-2.5">
          <label className="flex cursor-pointer items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-foreground">
              <Receipt className="size-4 text-muted-foreground" />
              عمولة تحويل
            </span>
            <input
              type="checkbox"
              checked={feeOpen}
              onChange={(e) => setFeeOpen(e.target.checked)}
              disabled={saving}
              className="size-4 accent-primary"
              aria-label="إضافة عمولة تحويل"
            />
          </label>
          {feeOpen && (
            <div className="space-y-2">
              <div
                role="radiogroup"
                aria-label="من يتحمل العمولة"
                className="grid grid-cols-3 gap-1 rounded-xl bg-muted/60 p-1"
              >
                {(
                  [
                    ["sender", "المرسل"],
                    ["receiver", "المستلم"],
                    ["third_party", "طرف ثالث"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={feeBorneBy === value}
                    onClick={() => setFeeBorneBy(value)}
                    disabled={saving}
                    className={cn(
                      "h-8 rounded-lg text-[11px] font-semibold transition",
                      feeBorneBy === value
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <AmountInput
                data-form-nav
                min={0}
                value={feeAmount}
                onValueChange={(v) => setFeeAmount(v == null ? null : Number(v))}
                placeholder="0"
                disabled={saving}
                aria-label="مبلغ العمولة"
                wordsClassName="text-[10px]"
                containerClassName="min-w-0 [&_input]:h-10 [&_input]:rounded-xl [&_input]:bg-background [&_input]:text-sm [&_input]:font-bold"
              />
              <p className="text-[11px] text-muted-foreground">
                {feeBorneBy === "third_party"
                  ? "يدفعها طرف خارجي: تُسجَّل على السند للمرجعية بلا قيد على الأوعية."
                  : `تُخصم ${plan.feeCurrency ? `بعملة ${plan.feeCurrency} ` : ""}من ${
                      feeBorneBy === "sender" ? "الوعاء المصدر" : "الوعاء الوجهة"
                    } وتُرحَّل إلى حساب مصروف عمولات التحويل.`}
              </p>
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

        {blockingIssue && (
          <p
            role="alert"
            className="flex items-start gap-1.5 rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-medium text-rose-700 dark:text-rose-300"
          >
            <TriangleAlert className="mt-px size-3.5 shrink-0" />
            {TRANSFER_ISSUE_AR[blockingIssue]}
          </p>
        )}
        {plan.shortfalls.map((sf) => (
          <p
            key={sf.currencyCode}
            role="status"
            className="flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300"
          >
            <TriangleAlert className="mt-px size-3.5 shrink-0" />
            {`المطلوب ${money(sf.required, sf.currencyCode)} يتجاوز الرصيد المتاح ${money(sf.available, sf.currencyCode)} في الوعاء المصدر؛ سيصبح رصيد الوعاء المصدر بالسالب.`}
          </p>
        ))}
        {fromOpt && toOpt && (amount ?? 0) > 0 && (
          <p
            className={cn(
              "rounded-lg bg-muted/60 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground",
            )}
          >
            {isExchange
              ? `تحويل صرافة: ${withCurrencySymbol((amount ?? 0).toLocaleString("en-US"), fromCurrency)} → ${withCurrencySymbol((toAmount ?? 0).toLocaleString("en-US"), toCurrency)} — القيد: مدين «${toOpt.name}» / دائن «${fromOpt.name}»`
              : `القيد: مدين «${toOpt.name}» / دائن «${fromOpt.name}»`}
            {effectiveFee > 0 && feeBorneBy !== "third_party"
              ? ` — عمولة ${money(effectiveFee, plan.feeCurrency ?? fromCurrency)} على ${feeBorneBy === "sender" ? "المرسل" : "المستلم"}`
              : ""}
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
