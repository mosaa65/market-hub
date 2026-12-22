/**
 * لوحة ملخص المرتجع — نفس هيكل `PurchaseSummaryPanel` (ترويسة التاريخ والمستودع،
 * خطوات مرقمة، بطاقة إجمالي مثبتة أسفل العمود وزر الحفظ)، مع استبدال الخصم
 * والمدفوع بقسم «التسوية» المشتق من حالة الفاتورة الأصلية.
 */
import * as React from "react";
import { useRef } from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  Truck,
  CheckCircle2,
  Loader2,
  StickyNote,
  Wallet,
  Warehouse as WarehouseIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import { PartyPicker } from "@/components/commerce/party-picker";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import type { ReturnKind, ReturnPartyOption } from "@/lib/returns/create-return";
import type {
  ReturnExcessMode,
  ReturnSettlementView,
} from "@/lib/returns/return-settlement-options";

/** من يتحمل نصيب البضاعة المرتجعة من تكاليف الشراء الإضافية (شحن، جمارك...). */
export type LandedCostTreatment = "COMPANY_LOSS" | "SUPPLIER";

export interface ReturnSummaryPanelProps {
  kind: ReturnKind;
  isRtl: boolean;
  parties: ReturnPartyOption[];
  partyId: string;
  onPartyChange: (id: string) => void;
  date: string;
  onDateChange: (value: string) => void;
  dateError?: string | null;
  warehouseLabel: string;
  hasInvoice: boolean;
  lineCount: number;
  totalQuantity: number;
  subtotal: number;
  tax: number;
  total: number;
  settlementView: ReturnSettlementView;
  /** مرتجع مشتريات من فاتورة عليها تكاليف إضافية؛ null عند عدم وجودها. */
  landedCost?: {
    amount: number;
    treatment: LandedCostTreatment;
    onTreatmentChange: (value: LandedCostTreatment) => void;
  } | null;
  excessMode: ReturnExcessMode;
  onExcessModeChange: (mode: ReturnExcessMode) => void;
  /** المورد النقدي لا يحمل رصيدًا: لا خيار «رصيد دائن»، الاسترداد نقدي فقط. */
  creditDisabled?: boolean;
  refundMethod: string;
  onRefundMethodChange: (method: string) => void;
  paymentSettlement: PaymentSettlementSelection;
  /** القناة الفعلية المختارة للصرف/القبض: صندوق نقدي أو بنك أو محفظة. */
  refundChannel?: { kind: "cash" | "bank" | "wallet"; name: string | null };
  onPaymentSettlementChange: (selection: PaymentSettlementSelection) => void;
  routingError?: string | null;
  note: string;
  onNoteChange: (value: string) => void;
  submitting: boolean;
  canSubmit: boolean;
  blockingReason?: string | null;
  onSubmit: () => void;
  className?: string;
}

const stepLabel =
  "flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

function Divider() {
  return <div className="h-px bg-border/60" aria-hidden />;
}

function StepNumber({ n }: { n: string }) {
  return (
    <span className="grid size-4 place-items-center rounded-full bg-amber-500/10 font-mono text-[9px] text-amber-600 dark:text-amber-400">
      {n}
    </span>
  );
}

export function ReturnSummaryPanel({
  kind,
  isRtl,
  parties,
  partyId,
  onPartyChange,
  date,
  onDateChange,
  dateError,
  warehouseLabel,
  hasInvoice,
  lineCount,
  totalQuantity,
  subtotal,
  tax,
  total,
  settlementView,
  landedCost = null,
  excessMode,
  onExcessModeChange,
  creditDisabled = false,
  refundMethod,
  onRefundMethodChange,
  paymentSettlement,
  refundChannel = { kind: "cash", name: null },
  onPaymentSettlementChange,
  routingError,
  note,
  onNoteChange,
  submitting,
  canSubmit,
  blockingReason,
  onSubmit,
  className,
}: ReturnSummaryPanelProps) {
  const isSales = kind === "sales";
  const rootRef = useRef<HTMLDivElement | null>(null);
  const partyWord = isSales ? (isRtl ? "العميل" : "Customer") : isRtl ? "المورد" : "Supplier";

  const reduceLabel = isRtl
    ? `يُخصم من حساب ${partyWord}`
    : `Deducted from ${partyWord.toLowerCase()} account`;
  const refundOption = isSales
    ? { ar: "صرف نقدي/بنكي للعميل", en: "Pay out cash/bank" }
    : { ar: "استرداد من المورد إلى الصندوق", en: "Receive cash/bank from supplier" };
  const creditOption = isSales
    ? { ar: "رصيد دائن للعميل", en: "Customer credit" }
    : { ar: "رصيد لنا عند المورد", en: "Credit with supplier" };
  // نص صريح بحسب القناة المختارة فعلاً — لا «الصندوق/البنك» معاً
  const channelAr =
    refundChannel.kind === "cash"
      ? isSales
        ? "يُصرف نقداً من الصندوق"
        : "يُقبض نقداً إلى الصندوق"
      : refundChannel.kind === "wallet"
        ? isSales
          ? "يُحوَّل من المحفظة"
          : "يُقبض إلى المحفظة"
        : isSales
          ? "يُحوَّل من البنك"
          : "يُقبض إلى البنك";
  const channelEn =
    refundChannel.kind === "cash"
      ? isSales
        ? "Paid in cash from cashbox"
        : "Received in cash to cashbox"
      : refundChannel.kind === "wallet"
        ? isSales
          ? "Paid from wallet"
          : "Received to wallet"
        : isSales
          ? "Paid from bank"
          : "Received to bank";
  const cashRowLabel = `${isRtl ? channelAr : channelEn}${
    refundChannel.name ? ` (${refundChannel.name})` : ""
  }`;

  return (
    <div
      ref={rootRef}
      className={cn(
        "flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full lg:max-h-full",
        className,
      )}
    >
      <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {/* ═══ ترويسة: التاريخ • المستودع • عدد البنود ═══ */}
        <div className="flex items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2">
          <div className="shrink-0">
            <PosDatePicker
              value={date}
              onChange={onDateChange}
              lang={isRtl ? "ar" : "en"}
              label={isRtl ? "تاريخ المرتجع" : "Return date"}
              fiscalGuard
            />
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 border-s border-border/60 ps-2">
            <WarehouseIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-[11px] font-semibold text-foreground">
              {warehouseLabel}
            </span>
          </div>
          <span className="shrink-0 rounded-full border border-border/70 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground">
            {toSystemDigits(lineCount)}
          </span>
        </div>
        {dateError && (
          <p className="flex items-start gap-1.5 border-b border-rose-500/20 bg-rose-500/[0.06] px-3 py-1.5 text-[10px] font-medium text-rose-700 dark:text-rose-300">
            <AlertCircle className="mt-0.5 size-3 shrink-0" />
            {dateError}
          </p>
        )}

        {/* ═══ ① الطرف ═══ */}
        <div className="space-y-1.5 px-3 py-2.5">
          <span className={stepLabel}>
            <StepNumber n={isRtl ? "١" : "1"} />
            {partyWord}
          </span>
          <PartyPicker
            options={parties}
            value={partyId}
            onChange={onPartyChange}
            lang={isRtl ? "ar" : "en"}
            label={partyWord}
            emptyLabel={
              isSales
                ? isRtl
                  ? "كل العملاء"
                  : "All customers"
                : isRtl
                  ? "كل الموردين"
                  : "All suppliers"
            }
            alwaysShowEmpty
            kind={isSales ? "customer" : "supplier"}
            className="w-full"
          />
          <p className="text-[10px] text-muted-foreground">
            {isRtl
              ? "يُحدَّد تلقائياً من الفاتورة، ويمكن استخدامه لتصفية قائمة الفواتير."
              : "Set from the invoice automatically; also filters the invoice list."}
          </p>
        </div>

        <Divider />

        {/* ═══ ② التسوية ═══ */}
        <div className="space-y-2 px-3 py-2.5">
          <span className={stepLabel}>
            <StepNumber n={isRtl ? "٢" : "2"} />
            {isRtl ? "تسوية المرتجع" : "Settlement"}
          </span>

          {!hasInvoice || total <= 0 ? (
            <p className="rounded-xl border border-dashed border-border/70 bg-surface-2/40 px-2.5 py-2 text-[11px] text-muted-foreground">
              {isRtl
                ? "تظهر التسوية بعد اختيار الفاتورة وإدخال كميات الإرجاع."
                : "Settlement appears after choosing an invoice and entering quantities."}
            </p>
          ) : (
            <div className="space-y-2">
              {landedCost && landedCost.amount > 0 && (
                <div data-return-landed className="space-y-1.5">
                  <span className="flex items-center justify-between gap-2 text-[10px] font-semibold text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Truck className="size-3" />
                      {isRtl
                        ? "تكاليف الشراء الإضافية على البضاعة المرتجعة"
                        : "Purchase costs on returned goods"}
                    </span>
                    <span className="font-mono font-bold tabular-nums text-foreground">
                      {toSystemDigits(money(landedCost.amount))}
                    </span>
                  </span>
                  <div role="radiogroup" className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { value: "COMPANY_LOSS", ar: "خسارة علينا", en: "We absorb it" },
                        { value: "SUPPLIER", ar: "على المورد", en: "Charge supplier" },
                      ] as const
                    ).map((opt) => {
                      const active = landedCost.treatment === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          data-form-nav
                          onClick={() => landedCost.onTreatmentChange(opt.value)}
                          className={cn(
                            "rounded-xl border px-2 py-2 text-[11px] font-bold leading-tight transition",
                            active
                              ? "border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                              : "border-border/70 bg-surface text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {isRtl ? opt.ar : opt.en}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10px] leading-relaxed text-muted-foreground">
                    {landedCost.treatment === "SUPPLIER"
                      ? isRtl
                        ? "يُضاف المبلغ إلى ما يُخصم من حساب المورد أو يُسترد منه."
                        : "The amount is added to what the supplier owes back."
                      : isRtl
                        ? "يُسجَّل المبلغ مصروفاً على المتجر ولا يُطالب به المورد."
                        : "The amount is recorded as our expense; the supplier is not charged."}
                  </p>
                </div>
              )}
              <div className="space-y-1 rounded-xl border border-border/70 bg-surface-2/40 px-2.5 py-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">{reduceLabel}</span>
                  <span className="font-mono font-bold tabular-nums text-foreground">
                    {toSystemDigits(money(settlementView.reduce))}
                  </span>
                </div>
                {settlementView.needsExcessChoice && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      {isRtl ? "المبلغ الزائد" : "Excess amount"}
                    </span>
                    <span className="font-mono font-bold tabular-nums text-amber-700 dark:text-amber-300">
                      {toSystemDigits(money(settlementView.excess))}
                    </span>
                  </div>
                )}
              </div>

              {!settlementView.needsExcessChoice ? (
                <p className="flex items-start gap-1.5 text-[10px] leading-relaxed text-muted-foreground">
                  <ArrowDownToLine className="mt-0.5 size-3 shrink-0 text-emerald-500" />
                  {isRtl
                    ? "الفاتورة غير مسددة بما يكفي، فيُخصم المرتجع بالكامل من الحساب ولا يُنشأ أي صرف."
                    : "The invoice is not paid beyond this amount, so the whole return reduces the account — no cash movement."}
                </p>
              ) : (
                <>
                  <div
                    role="radiogroup"
                    data-return-excess
                    className={cn("grid gap-1.5", creditDisabled ? "grid-cols-1" : "grid-cols-2")}
                  >
                    {(creditDisabled ? (["refund"] as const) : (["refund", "credit"] as const)).map(
                      (mode) => {
                        const opt = mode === "refund" ? refundOption : creditOption;
                        const active = excessMode === mode;
                        return (
                          <button
                            key={mode}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            data-form-nav
                            onClick={() => onExcessModeChange(mode)}
                            className={cn(
                              "rounded-xl border px-2 py-2 text-[11px] font-bold leading-tight transition",
                              active
                                ? "border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                                : "border-border/70 bg-surface text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {isRtl ? opt.ar : opt.en}
                          </button>
                        );
                      },
                    )}
                  </div>

                  {settlementView.requiresPaymentRouting && (
                    <div data-return-payment className="space-y-1">
                      <span className="flex items-center gap-1 text-[10px] font-semibold text-muted-foreground">
                        <Wallet className="size-3" />
                        {isRtl ? "الصندوق أو الحساب البنكي" : "Cashbox or bank account"}
                      </span>
                      <DynamicPaymentSelector
                        context={isSales ? "sales_returns" : "purchase_returns"}
                        value={refundMethod}
                        onChange={onRefundMethodChange}
                        settlement={paymentSettlement}
                        onSettlementChange={onPaymentSettlementChange}
                      />
                      {settlementView.cashRefund > 0 && (
                        <p className="flex items-start gap-1.5 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-2 py-1 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                          <Wallet className="mt-0.5 size-3 shrink-0" />
                          <span>
                            {cashRowLabel}:{" "}
                            <span className="font-mono tabular-nums">
                              {toSystemDigits(money(settlementView.cashRefund))}
                            </span>
                          </span>
                        </p>
                      )}
                      {routingError && (
                        <p className="flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-2 py-1 text-[10px] font-medium text-rose-700 dark:text-rose-300">
                          <AlertCircle className="mt-0.5 size-3 shrink-0" />
                          {routingError}
                        </p>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <Divider />

        {/* ═══ ③ الملاحظة ═══ */}
        <div className="px-3 py-2.5">
          <PosLabeledField
            label={isRtl ? "سبب الإرجاع / ملاحظة" : "Reason / note"}
            icon={<StickyNote className="size-3" />}
            htmlFor={`${kind}-return-note`}
          >
            <input
              id={`${kind}-return-note`}
              value={note}
              onChange={(e) => onNoteChange(e.target.value)}
              data-form-nav
              data-return-note
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  rootRef.current?.querySelector<HTMLElement>("[data-summary-submit]")?.focus();
                }
              }}
              placeholder={isRtl ? "مثال: بضاعة تالفة (اختياري)" : "e.g. damaged goods (optional)"}
              className={POS_FIELD_CLASS}
            />
          </PosLabeledField>
        </div>
      </div>

      {/* ═══ بطاقة الإجمالي + الحفظ — مثبّتة أسفل العمود ═══ */}
      <div className="shrink-0 border-t border-border/70 bg-card px-3 pb-2.5 pt-2">
        <div className="mb-2">
          <PosTotalsCard
            countLabel={isRtl ? "بنود المرتجع" : "Return lines"}
            count={lineCount}
            rows={[
              {
                label: isRtl ? "إجمالي الكميات" : "Total quantity",
                value: toSystemDigits(String(Math.round(totalQuantity * 1000) / 1000)),
              },
              { label: isRtl ? "الصافي بعد الخصم" : "Net after discount", value: money(subtotal) },
              ...(tax > 0 ? [{ label: isRtl ? "الضريبة" : "Tax", value: money(tax) }] : []),
              ...(landedCost && landedCost.amount > 0 && landedCost.treatment === "SUPPLIER"
                ? [
                    {
                      label: isRtl ? "تكاليف شراء على المورد" : "Costs charged to supplier",
                      value: money(landedCost.amount),
                    },
                  ]
                : []),
            ]}
            highlightRows={[
              { label: reduceLabel, value: money(settlementView.reduce) },
              ...(settlementView.cashRefund > 0
                ? [
                    {
                      label: cashRowLabel,
                      value: money(settlementView.cashRefund),
                      className: "font-semibold text-amber-700 dark:text-amber-300",
                    },
                  ]
                : []),
              ...(settlementView.partyCredit > 0
                ? [
                    {
                      label: isRtl
                        ? isSales
                          ? "رصيد دائن للعميل"
                          : "رصيد لنا عند المورد"
                        : "Party credit",
                      value: money(settlementView.partyCredit),
                    },
                  ]
                : []),
            ]}
            totalLabel=""
            total=""
            showTotal={false}
          />
        </div>

        <div className="relative overflow-hidden rounded-xl border border-amber-500/25 bg-gradient-to-br from-amber-500/[0.07] via-card to-card px-3 py-2.5 shadow-sm">
          <span className="block text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
            {isRtl ? "إجمالي المرتجع" : "Return total"}
          </span>
          <span className="block font-mono text-2xl font-black leading-tight tabular-nums text-foreground">
            {toSystemDigits(money(total))}
          </span>
          <span className="mt-0.5 block text-[10px] text-muted-foreground">
            {isRtl
              ? "الخادم يعيد احتساب المبلغ من الفاتورة الأصلية."
              : "The server recalculates from the original invoice."}
          </span>
        </div>

        {blockingReason && !submitting && (
          <p className="mt-2 flex items-start gap-1.5 text-[10px] font-medium text-muted-foreground">
            <AlertCircle className="mt-0.5 size-3 shrink-0 text-amber-500" />
            {blockingReason}
          </p>
        )}

        <button
          type="button"
          data-form-nav
          data-summary-submit
          onClick={onSubmit}
          disabled={!canSubmit || submitting}
          className="mt-2 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-amber-500 text-sm font-bold text-white shadow-md shadow-amber-500/20 transition hover:bg-amber-600 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
        >
          {submitting ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <CheckCircle2 className="size-4" />
          )}
          <span className="truncate">
            {isSales
              ? isRtl
                ? "تسجيل مرتجع المبيعات"
                : "Post sales return"
              : isRtl
                ? "تسجيل مرتجع المشتريات"
                : "Post purchase return"}
          </span>
          <kbd className="ms-1 hidden rounded border border-current/25 px-1 text-[9px] font-medium opacity-80 sm:inline">
            Ctrl+↵
          </kbd>
        </button>

        <p className="mt-1.5 flex items-center justify-center gap-2 text-[9px] text-muted-foreground">
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">F2</kbd>
            {isRtl ? "الفاتورة" : "invoice"}
          </span>
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">Ctrl+↵</kbd>
            {isRtl ? "حفظ" : "save"}
          </span>
        </p>
      </div>
    </div>
  );
}

export type { ReturnExcessMode };
