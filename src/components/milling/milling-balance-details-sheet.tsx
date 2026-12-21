"use client";

import { phoneInline } from "@/lib/phone-utils";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Boxes,
  Building2,
  Cog,
  FileText,
  PackageCheck,
  Printer,
  RefreshCw,
  Scale,
  User,
  Wheat,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { VortexDateBadge } from "@/components/vortex-ui";
import { supabase } from "@/integrations/supabase/client";
import type { CustodyStatementRow } from "@/lib/milling";
import { fmtNum } from "@/components/milling/milling-ui";
import { formatFormalDate } from "@/lib/format-preferences";
import type { UnifiedDocumentData } from "@/lib/templates/types";
import { cn } from "@/lib/utils";

const EPS = 0.0005;

export interface ItemCustomerShare {
  customerId: string;
  customerName: string;
  warehouseId: string;
  warehouseName: string;
  receivedBags: number;
  receivedKg: number;
  issuedBags: number;
  issuedKg: number;
  remainingBags: number;
  remainingKg: number;
  lastMovementAt: string;
  isNegative: boolean;
  sharePct: number;
}

export interface ItemWarehouseShare {
  warehouseId: string;
  warehouseName: string;
  remainingBags: number;
  remainingKg: number;
  customerCount: number;
  negativeCount: number;
}

export interface ItemBalanceAggregate {
  itemId: string;
  itemName: string;
  sku: string;
  itemClass: string;
  isRaw: boolean;
  totalReceivedBags: number;
  totalReceivedKg: number;
  totalIssuedBags: number;
  totalIssuedKg: number;
  netRemainingBags: number;
  netRemainingKg: number;
  positiveBags: number;
  positiveKg: number;
  negativeBags: number;
  negativeKg: number;
  customerCount: number;
  negativeCount: number;
  warehouseCount: number;
  lastMovementAt: string;
  customers: ItemCustomerShare[];
  warehouses: ItemWarehouseShare[];
  rows: CustodyStatementRow[];
}

export interface CustomerBalanceAggregate {
  customerId: string;
  customerName: string;
  customerPhone?: string | null;
  rawBags: number;
  rawKg: number;
  outputBags: number;
  outputKg: number;
  netRemainingBags: number;
  netRemainingKg: number;
  negativeBags: number;
  negativeKg: number;
  itemCount: number;
  negativeCount: number;
  warehouseCount: number;
  lastMovementAt: string;
  items: CustodyStatementRow[];
}

export type BalanceInspectorTarget =
  | { kind: "item"; data: ItemBalanceAggregate }
  | { kind: "customer"; data: CustomerBalanceAggregate }
  | { kind: "detailed"; data: CustodyStatementRow };

interface MillingBalanceDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: BalanceInspectorTarget | null;
  onGoToMilling: (params: { customerId?: string; warehouseId?: string; itemId?: string }) => void;
  onGoToDelivery: (params: { customerId?: string; warehouseId?: string; itemId?: string }) => void;
  onPrint: (doc: UnifiedDocumentData) => void;
  onShare: (payload: {
    customerId?: string;
    customerName: string;
    phone?: string | null;
    docNumber?: string;
  }) => void;
}

export function MillingBalanceDetailsSheet({
  open,
  onOpenChange,
  target,
  onGoToMilling,
  onGoToDelivery,
  onPrint,
  onShare,
}: MillingBalanceDetailsSheetProps) {
  if (!target) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        {target.kind === "item" && (
          <ItemBalanceDetailBody
            item={target.data}
            onClose={() => onOpenChange(false)}
            onGoToMilling={onGoToMilling}
            onGoToDelivery={onGoToDelivery}
            onPrint={onPrint}
          />
        )}
        {target.kind === "customer" && (
          <CustomerBalanceDetailBody
            customer={target.data}
            onClose={() => onOpenChange(false)}
            onGoToMilling={onGoToMilling}
            onGoToDelivery={onGoToDelivery}
            onPrint={onPrint}
            onShare={onShare}
          />
        )}
        {target.kind === "detailed" && (
          <DetailedBalanceDetailBody
            row={target.data}
            onClose={() => onOpenChange(false)}
            onGoToMilling={onGoToMilling}
            onGoToDelivery={onGoToDelivery}
            onPrint={onPrint}
            onShare={onShare}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

/* =========================================================================
   1. كشف إجمالي الصنف وتوزيعه الذكي على العملاء والمستودعات
   ========================================================================= */
function ItemBalanceDetailBody({
  item,
  onClose,
  onGoToMilling,
  onGoToDelivery,
  onPrint,
}: {
  item: ItemBalanceAggregate;
  onClose: () => void;
  onGoToMilling: (params: { customerId?: string; warehouseId?: string; itemId?: string }) => void;
  onGoToDelivery: (params: { customerId?: string; warehouseId?: string; itemId?: string }) => void;
  onPrint: (doc: UnifiedDocumentData) => void;
}) {
  const [customerScope, setCustomerScope] = useState<"ALL" | "POSITIVE" | "NEGATIVE">("ALL");

  const filteredCustomers = useMemo(() => {
    if (customerScope === "NEGATIVE") return item.customers.filter((c) => c.isNegative);
    if (customerScope === "POSITIVE")
      return item.customers.filter((c) => c.remainingBags > EPS || c.remainingKg > EPS);
    return item.customers;
  }, [item.customers, customerScope]);

  const hasNegative = item.negativeCount > 0;

  function handlePrintItemStatement() {
    const doc: UnifiedDocumentData = {
      docType: "mill_document",
      title: `كشف تفصيلي لرصيد الصنف: ${item.itemName}`,
      number: `ITEM-${item.sku || item.itemId.slice(0, 6).toUpperCase()}`,
      date: new Date().toISOString(),
      partyLabel: "نطاق التقرير:",
      partyName: `كافة العملاء (${item.customerCount} عميل)`,
      warehouse:
        item.warehouses.length === 1
          ? item.warehouses[0].warehouseName
          : `${item.warehouseCount} مستودعات`,
      movementType: item.isRaw ? "حبوب خام" : "ناتج طحن",
      status: hasNegative ? "يتضمن أرصدة سالبة" : "رصيد منتظم",
      lines: item.customers.map((c) => ({
        product: `${c.customerName} (${c.warehouseName})`,
        qty: c.remainingBags !== 0 ? c.remainingBags : c.remainingKg,
        unit: "",
        price: 0,
        total: 0,
        note: `الرصيد: ${fmtNum(c.remainingBags)} (${fmtNum(c.remainingKg)} كجم) | الحصة: ${c.sharePct.toFixed(1)}%${c.isNegative ? " — رصيد سالب" : ""}`,
      })),
      subtotal: 0,
      total: 0,
      paid: 0,
      balance: 0,
      notes: `الإجمالي الصافي للصنف (${item.itemName}): ${fmtNum(item.netRemainingBags)} (${fmtNum(item.netRemainingKg)} كجم). إجمالي الوارد: ${fmtNum(item.totalReceivedBags)} | إجمالي المنصرف: ${fmtNum(item.totalIssuedBags)}.`,
    };
    onPrint(doc);
  }

  return (
    <>
      <SheetHeader className="border-b border-border/60 bg-muted/30 px-6 py-4 text-start">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={cn(
                "grid size-10 shrink-0 place-items-center rounded-xl border",
                item.isRaw
                  ? "border-amber-500/30 bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  : "border-emerald-500/30 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
              )}
            >
              {item.isRaw ? <Wheat className="size-5" /> : <Boxes className="size-5" />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="text-base font-black">{item.itemName}</SheetTitle>
                <span
                  className={cn(
                    "rounded-md px-2 py-0.5 text-[10px] font-bold",
                    item.isRaw
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                  )}
                >
                  {item.isRaw ? "حبوب خام" : "ناتج طحن"}
                </span>
                {hasNegative && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                    <AlertTriangle className="size-3" />
                    {item.negativeCount} عميل برصيد سالب
                  </span>
                )}
              </div>
              <SheetDescription className="mt-0.5 text-xs">
                {item.sku ? `كود الصنف: ${item.sku} · ` : ""}
                توزيع الإجمالي على {item.customerCount} عميل في {item.warehouseCount} مستودع
              </SheetDescription>
            </div>
          </div>

          <Button type="button" size="sm" variant="outline" onClick={handlePrintItemStatement}>
            <Printer className="me-1.5 size-3.5" />
            طباعة الكشف
          </Button>
        </div>
      </SheetHeader>

      <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {/* ملخص تكوّن الرصيد الكلي */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-primary/25 bg-primary/5 p-3 text-center">
            <span className="text-[11px] font-semibold text-primary">الصافي الكلي للصنف</span>
            <p
              className={cn(
                "mt-1 text-lg font-black tabular-nums",
                item.netRemainingBags < -EPS || item.netRemainingKg < -EPS
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-primary",
              )}
            >
              {fmtNum(item.netRemainingBags)}
            </p>
            <span className="text-[11px] font-bold text-muted-foreground tabular-nums">
              {fmtNum(item.netRemainingKg)} كجم
            </span>
          </div>

          <div className="rounded-xl border border-border/70 bg-muted/30 p-3 text-center">
            <span className="text-[11px] text-muted-foreground">إجمالي الوارد</span>
            <p className="mt-1 text-base font-bold text-foreground tabular-nums">
              {fmtNum(item.totalReceivedBags)}
            </p>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {fmtNum(item.totalReceivedKg)} كجم
            </span>
          </div>

          <div className="rounded-xl border border-border/70 bg-muted/30 p-3 text-center">
            <span className="text-[11px] text-muted-foreground">إجمالي المنصرف</span>
            <p className="mt-1 text-base font-bold text-foreground tabular-nums">
              {fmtNum(item.totalIssuedBags)}
            </p>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {fmtNum(item.totalIssuedKg)} كجم
            </span>
          </div>

          <div
            className={cn(
              "rounded-xl border p-3 text-center",
              hasNegative ? "border-rose-500/30 bg-rose-500/5" : "border-border/70 bg-muted/30",
            )}
          >
            <span
              className={cn(
                "text-[11px] font-semibold",
                hasNegative ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground",
              )}
            >
              الأرصدة السالبة
            </span>
            <p
              className={cn(
                "mt-1 text-base font-black tabular-nums",
                hasNegative ? "text-rose-600 dark:text-rose-400" : "text-foreground",
              )}
            >
              {hasNegative ? fmtNum(item.negativeBags) : "0"}
            </p>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {hasNegative ? `${fmtNum(item.negativeKg)} كجم عجز` : "لا يوجد عجز"}
            </span>
          </div>
        </div>

        {/* التوزيع حسب المستودعات */}
        {item.warehouses.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
              <Building2 className="size-3.5 text-muted-foreground" />
              التوزيع حسب المستودع
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {item.warehouses.map((w) => (
                <div
                  key={w.warehouseId}
                  className="flex items-center justify-between rounded-xl border border-border/70 bg-card px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-bold text-foreground">{w.warehouseName}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {w.customerCount} عميل
                      {w.negativeCount > 0 ? ` · ${w.negativeCount} سالب` : ""}
                    </div>
                  </div>
                  <div className="text-end tabular-nums">
                    <div
                      className={cn(
                        "font-black",
                        w.remainingBags < -EPS || w.remainingKg < -EPS
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-primary",
                      )}
                    >
                      {fmtNum(w.remainingBags)}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {fmtNum(w.remainingKg)} كجم
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* توزيع الصنف على العملاء */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
              <User className="size-3.5 text-muted-foreground" />
              توزيع الرصيد على العملاء ({item.customers.length})
            </div>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: "ALL", label: "الكل" },
                  { id: "POSITIVE", label: "أرصدة موجبة" },
                  { id: "NEGATIVE", label: `سالبة (${item.negativeCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCustomerScope(tab.id)}
                  className={cn(
                    "rounded-lg px-2.5 py-1 text-[11px] font-semibold transition",
                    customerScope === tab.id
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredCustomers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              لا توجد سجلات عملاء مطابقة لهذا التبويب.
            </div>
          ) : (
            <div className="space-y-2">
              {filteredCustomers.map((c) => {
                const canMill = item.isRaw && (c.remainingBags > EPS || c.remainingKg > EPS);
                const canDeliver = !item.isRaw && (c.remainingBags > EPS || c.remainingKg > EPS);
                return (
                  <div
                    key={`${c.customerId}-${c.warehouseId}`}
                    className={cn(
                      "rounded-xl border p-3 text-xs transition",
                      c.isNegative
                        ? "border-rose-500/35 bg-rose-500/5"
                        : "border-border/70 bg-card",
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-foreground">{c.customerName}</span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {c.warehouseName}
                          </span>
                          {c.isNegative && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                              <AlertTriangle className="size-2.5" />
                              رصيد سالب
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground tabular-nums">
                          <span>وارد: {fmtNum(c.receivedBags)}</span>
                          <span>منصرف: {fmtNum(c.issuedBags)}</span>
                          <span>آخر حركة: {formatFormalDate(c.lastMovementAt)}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="text-end tabular-nums">
                          <div
                            className={cn(
                              "text-sm font-black",
                              c.isNegative ? "text-rose-600 dark:text-rose-400" : "text-primary",
                            )}
                          >
                            {fmtNum(c.remainingBags)}
                            {!c.isNegative && c.sharePct > 0 && (
                              <span className="ms-1 text-[10px] font-semibold text-muted-foreground">
                                ({c.sharePct.toFixed(0)}%)
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {fmtNum(c.remainingKg)} كجم
                          </div>
                        </div>

                        {canMill && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onGoToMilling({
                                customerId: c.customerId,
                                warehouseId: c.warehouseId,
                                itemId: item.itemId,
                              });
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 text-[11px] font-bold text-amber-700 transition hover:bg-amber-500/25 dark:text-amber-300"
                          >
                            <Cog className="size-3.5" />
                            طحن
                          </button>
                        )}
                        {canDeliver && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onGoToDelivery({
                                customerId: c.customerId,
                                warehouseId: c.warehouseId,
                                itemId: item.itemId,
                              });
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white transition hover:bg-emerald-700"
                          >
                            <PackageCheck className="size-3.5" />
                            تسليم
                          </button>
                        )}
                      </div>
                    </div>

                    {!c.isNegative && c.sharePct > 0 && (
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            "h-full rounded-full",
                            item.isRaw ? "bg-amber-500" : "bg-emerald-500",
                          )}
                          style={{ width: `${Math.min(100, Math.max(2, c.sharePct))}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-border/60 bg-muted/20 px-6 py-3">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          إغلاق
        </Button>
      </div>
    </>
  );
}

/* =========================================================================
   2. كشف أرصدة العميل — حبوب خام، نواتج جاهزة، أرصدة سالبة، وحركات
   ========================================================================= */
function CustomerBalanceDetailBody({
  customer,
  onClose,
  onGoToMilling,
  onGoToDelivery,
  onPrint,
  onShare,
}: {
  customer: CustomerBalanceAggregate;
  onClose: () => void;
  onGoToMilling: (params: { customerId?: string; warehouseId?: string; itemId?: string }) => void;
  onGoToDelivery: (params: { customerId?: string; warehouseId?: string; itemId?: string }) => void;
  onPrint: (doc: UnifiedDocumentData) => void;
  onShare: (payload: {
    customerId?: string;
    customerName: string;
    phone?: string | null;
    docNumber?: string;
  }) => void;
}) {
  const [sectionTab, setSectionTab] = useState<"balances" | "ledger">("balances");

  function handlePrintCustomer() {
    const doc: UnifiedDocumentData = {
      docType: "mill_document",
      title: "كشف أرصدة الحبوب والنواتج للعميل",
      number: `BAL-${customer.customerId.slice(0, 6).toUpperCase()}`,
      date: new Date().toISOString(),
      partyLabel: "العميل:",
      partyName: customer.customerName,
      partyPhone: customer.customerPhone || undefined,
      warehouse: `${customer.warehouseCount} مستودع`,
      movementType: "كشف إجمالي أرصدة العميل في المطحنة",
      status: customer.negativeCount > 0 ? "يتضمن أرصدة سالبة" : "رصيد قائم",
      lines: customer.items.map((r) => ({
        product: `${r.item_name_ar} (${r.item_class === "RAW_MATERIAL" ? "حبوب خام" : "ناتج طحن"})`,
        qty: r.remaining_bags !== 0 ? r.remaining_bags : r.remaining_kg,
        unit: "",
        price: 0,
        total: 0,
        note: `المستودع: ${r.warehouse_name_ar} | المتبقي: ${fmtNum(r.remaining_bags)} (${fmtNum(r.remaining_kg)} كجم)`,
      })),
      subtotal: 0,
      total: 0,
      paid: 0,
      balance: 0,
      notes: `حبوب خام بانتظار الطحن: ${fmtNum(customer.rawBags)} (${fmtNum(customer.rawKg)} كجم) | نواتج جاهزة للتسليم: ${fmtNum(customer.outputBags)} (${fmtNum(customer.outputKg)} كجم).`,
    };
    onPrint(doc);
  }

  return (
    <>
      <SheetHeader className="border-b border-border/60 bg-muted/30 px-6 py-4 text-start">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-sky-500/30 bg-sky-500/15 text-sky-600 dark:text-sky-400">
              <User className="size-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="text-base font-black">{customer.customerName}</SheetTitle>
                {customer.negativeCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                    <AlertTriangle className="size-3" />
                    {customer.negativeCount} صنف سالب
                  </span>
                )}
              </div>
              <SheetDescription className="mt-0.5 text-xs">
                {customer.customerPhone ? `${phoneInline(customer.customerPhone)} · ` : ""}
                {customer.itemCount} صنف في {customer.warehouseCount} مستودع
              </SheetDescription>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Button type="button" size="sm" variant="outline" onClick={handlePrintCustomer}>
              <Printer className="me-1.5 size-3.5" />
              طباعة
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                onShare({
                  customerId: customer.customerId,
                  customerName: customer.customerName,
                  phone: customer.customerPhone,
                  docNumber: `BAL-${customer.customerId.slice(0, 6).toUpperCase()}`,
                })
              }
            >
              <WhatsAppIcon className="me-1.5 size-3.5 text-emerald-600" />
              واتساب
            </Button>
          </div>
        </div>
      </SheetHeader>

      <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 text-center">
            <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              حبوب خام (للطحن)
            </span>
            <p className="mt-1 text-base font-black text-foreground tabular-nums">
              {fmtNum(customer.rawBags)}
            </p>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {fmtNum(customer.rawKg)} كجم
            </span>
          </div>

          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3 text-center">
            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              نواتج (جاهزة للتسليم)
            </span>
            <p className="mt-1 text-base font-black text-foreground tabular-nums">
              {fmtNum(customer.outputBags)}
            </p>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {fmtNum(customer.outputKg)} كجم
            </span>
          </div>

          <div
            className={cn(
              "col-span-2 rounded-xl border p-3 text-center sm:col-span-1",
              customer.negativeCount > 0
                ? "border-rose-500/35 bg-rose-500/5"
                : "border-primary/25 bg-primary/5",
            )}
          >
            <span
              className={cn(
                "text-[11px] font-semibold",
                customer.negativeCount > 0 ? "text-rose-600 dark:text-rose-400" : "text-primary",
              )}
            >
              {customer.negativeCount > 0 ? "إجمالي الأرصدة السالبة" : "صافي الرصيد الإجمالي"}
            </span>
            <p
              className={cn(
                "mt-1 text-base font-black tabular-nums",
                customer.negativeCount > 0 ? "text-rose-600 dark:text-rose-400" : "text-primary",
              )}
            >
              {customer.negativeCount > 0
                ? fmtNum(customer.negativeBags)
                : fmtNum(customer.netRemainingBags)}
            </p>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {customer.negativeCount > 0
                ? `${fmtNum(customer.negativeKg)} كجم`
                : `${fmtNum(customer.netRemainingKg)} كجم`}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 border-b border-border/60 pb-2">
          <button
            type="button"
            onClick={() => setSectionTab("balances")}
            className={cn(
              "rounded-lg px-3 py-1.5 text-xs font-bold transition",
              sectionTab === "balances"
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:text-foreground",
            )}
          >
            أرصدة الأصناف ({customer.items.length})
          </button>
          <button
            type="button"
            onClick={() => setSectionTab("ledger")}
            className={cn(
              "rounded-lg px-3 py-1.5 text-xs font-bold transition",
              sectionTab === "ledger"
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:text-foreground",
            )}
          >
            سجل الحركات التاريخي
          </button>
        </div>

        {sectionTab === "balances" ? (
          <div className="space-y-2">
            {customer.items.map((r) => {
              const remB = Number(r.remaining_bags ?? 0);
              const remK = Number(r.remaining_kg ?? 0);
              const isRaw = r.item_class === "RAW_MATERIAL";
              const isNegative = remB < -EPS || remK < -EPS;
              const isPositive = remB > EPS || remK > EPS;
              return (
                <div
                  key={`${r.item_id}-${r.warehouse_id}`}
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 text-xs",
                    isNegative ? "border-rose-500/35 bg-rose-500/5" : "border-border/70 bg-card",
                  )}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-foreground">{r.item_name_ar}</span>
                      <span
                        className={cn(
                          "rounded px-1.5 py-0.5 text-[10px] font-bold",
                          isRaw
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                        )}
                      >
                        {isRaw ? "حبوب خام" : "ناتج طحن"}
                      </span>
                      {isNegative && (
                        <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                          رصيد سالب
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                      المستودع: {r.warehouse_name_ar} · وارد {fmtNum(r.received_bags)} · منصرف{" "}
                      {fmtNum(r.issued_bags)}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <div className="text-end tabular-nums">
                      <div
                        className={cn(
                          "text-sm font-black",
                          isNegative ? "text-rose-600 dark:text-rose-400" : "text-primary",
                        )}
                      >
                        {fmtNum(remB)}
                      </div>
                      <div className="text-[11px] text-muted-foreground">{fmtNum(remK)} كجم</div>
                    </div>

                    {isRaw && isPositive && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onGoToMilling({
                            customerId: r.customer_id,
                            warehouseId: r.warehouse_id,
                            itemId: r.item_id,
                          });
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 text-[11px] font-bold text-amber-700 transition hover:bg-amber-500/25 dark:text-amber-300"
                      >
                        <Cog className="size-3.5" />
                        طحن
                      </button>
                    )}

                    {!isRaw && isPositive && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onGoToDelivery({
                            customerId: r.customer_id,
                            warehouseId: r.warehouse_id,
                            itemId: r.item_id,
                          });
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white transition hover:bg-emerald-700"
                      >
                        <PackageCheck className="size-3.5" />
                        تسليم
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <LedgerTableSection customerId={customer.customerId} />
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-muted/20 px-6 py-3">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              onClose();
              onGoToMilling({ customerId: customer.customerId });
            }}
          >
            <Cog className="me-1.5 size-3.5 text-amber-600" />
            طحن للعميل
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              onClose();
              onGoToDelivery({ customerId: customer.customerId });
            }}
          >
            <PackageCheck className="me-1.5 size-3.5 text-emerald-600" />
            تسليم للعميل
          </Button>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          إغلاق
        </Button>
      </div>
    </>
  );
}

/* =========================================================================
   3. كشف سجل تفصيلي محدد (عميل × صنف × مستودع) + سجل الحركات
   ========================================================================= */
function DetailedBalanceDetailBody({
  row,
  onClose,
  onGoToMilling,
  onGoToDelivery,
  onPrint,
  onShare,
}: {
  row: CustodyStatementRow;
  onClose: () => void;
  onGoToMilling: (params: { customerId?: string; warehouseId?: string; itemId?: string }) => void;
  onGoToDelivery: (params: { customerId?: string; warehouseId?: string; itemId?: string }) => void;
  onPrint: (doc: UnifiedDocumentData) => void;
  onShare: (payload: {
    customerId?: string;
    customerName: string;
    phone?: string | null;
    docNumber?: string;
  }) => void;
}) {
  const remB = Number(row.remaining_bags ?? 0);
  const remK = Number(row.remaining_kg ?? 0);
  const isRaw = row.item_class === "RAW_MATERIAL";
  const isNegative = remB < -EPS || remK < -EPS;
  const isPositive = remB > EPS || remK > EPS;

  function handlePrintRow() {
    const doc: UnifiedDocumentData = {
      docType: "mill_document",
      title: "كشف رصيد وحركات الصنف للعميل",
      number: `ST-${row.customer_id.slice(0, 6).toUpperCase()}`,
      date: new Date().toISOString(),
      partyLabel: "العميل:",
      partyName: row.customer_name_ar,
      warehouse: row.warehouse_name_ar,
      movementType: isRaw ? "حبوب خام" : "ناتج طحن",
      status: isNegative ? "رصيد سالب" : isPositive ? "رصيد قائم" : "مصفّى",
      lines: [
        {
          product: row.item_name_ar,
          qty: remB !== 0 ? remB : remK,
          unit: "",
          price: 0,
          total: 0,
          note: `الوارد: ${fmtNum(row.received_bags)} (${fmtNum(row.received_kg)} كجم) | المنصرف: ${fmtNum(row.issued_bags)} (${fmtNum(row.issued_kg)} كجم) | المتبقي: ${fmtNum(remB)} (${fmtNum(remK)} كجم)`,
        },
      ],
      subtotal: 0,
      total: 0,
      paid: 0,
      balance: 0,
      notes: `الرصيد المتبقي الحالي في مستودع (${row.warehouse_name_ar}): ${fmtNum(remB)} (${fmtNum(remK)} كجم).`,
    };
    onPrint(doc);
  }

  return (
    <>
      <SheetHeader className="border-b border-border/60 bg-muted/30 px-6 py-4 text-start">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
              <Scale className="size-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="text-base font-black">{row.item_name_ar}</SheetTitle>
                <span
                  className={cn(
                    "rounded-md px-2 py-0.5 text-[10px] font-bold",
                    isRaw
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                  )}
                >
                  {isRaw ? "حبوب خام" : "ناتج طحن"}
                </span>
              </div>
              <SheetDescription className="mt-0.5 text-xs">
                العميل: <strong className="text-foreground">{row.customer_name_ar}</strong> ·
                المستودع: <strong className="text-foreground">{row.warehouse_name_ar}</strong>
              </SheetDescription>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Button type="button" size="sm" variant="outline" onClick={handlePrintRow}>
              <Printer className="me-1.5 size-3.5" />
              طباعة
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                onShare({
                  customerId: row.customer_id,
                  customerName: row.customer_name_ar,
                  docNumber: `ST-${row.customer_id.slice(0, 6).toUpperCase()}`,
                })
              }
            >
              <WhatsAppIcon className="me-1.5 size-3.5 text-emerald-600" />
              واتساب
            </Button>
          </div>
        </div>
      </SheetHeader>

      <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {isNegative && (
          <div className="flex items-center gap-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
            <AlertTriangle className="size-4 shrink-0" />
            <div>
              <strong>تنبيه رصيد سالب:</strong> الكميات المنصرفة من هذا الصنف تتجاوز الوارد المودع
              بمقدار{" "}
              <span className="font-black tabular-nums">
                {fmtNum(Math.abs(remB))} ({fmtNum(Math.abs(remK))} كجم)
              </span>
              .
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="rounded-xl border border-border/70 bg-muted/30 p-3">
            <span className="text-[11px] text-muted-foreground">إجمالي الوارد</span>
            <p className="mt-1 text-sm font-bold text-foreground tabular-nums">
              {fmtNum(row.received_bags)}
            </p>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {fmtNum(row.received_kg)} كجم
            </span>
          </div>
          <div className="rounded-xl border border-border/70 bg-muted/30 p-3">
            <span className="text-[11px] text-muted-foreground">إجمالي المنصرف</span>
            <p className="mt-1 text-sm font-bold text-foreground tabular-nums">
              {fmtNum(row.issued_bags)}
            </p>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {fmtNum(row.issued_kg)} كجم
            </span>
          </div>
          <div
            className={cn(
              "rounded-xl border p-3",
              isNegative ? "border-rose-500/35 bg-rose-500/5" : "border-primary/25 bg-primary/5",
            )}
          >
            <span
              className={cn(
                "text-[11px] font-bold",
                isNegative ? "text-rose-600 dark:text-rose-400" : "text-primary",
              )}
            >
              الرصيد الحالي
            </span>
            <p
              className={cn(
                "mt-1 text-base font-black tabular-nums",
                isNegative ? "text-rose-600 dark:text-rose-400" : "text-primary",
              )}
            >
              {fmtNum(remB)}
            </p>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {fmtNum(remK)} كجم
            </span>
          </div>
        </div>

        <LedgerTableSection
          customerId={row.customer_id}
          itemId={row.item_id}
          warehouseId={row.warehouse_id}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-muted/20 px-6 py-3">
        <div className="flex items-center gap-2">
          {isRaw && isPositive && (
            <Button
              type="button"
              size="sm"
              className="bg-amber-500 text-white hover:bg-amber-600"
              onClick={() => {
                onClose();
                onGoToMilling({
                  customerId: row.customer_id,
                  warehouseId: row.warehouse_id,
                  itemId: row.item_id,
                });
              }}
            >
              <Cog className="me-1.5 size-3.5" />
              طحن هذا الصنف
            </Button>
          )}
          {!isRaw && isPositive && (
            <Button
              type="button"
              size="sm"
              className="bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={() => {
                onClose();
                onGoToDelivery({
                  customerId: row.customer_id,
                  warehouseId: row.warehouse_id,
                  itemId: row.item_id,
                });
              }}
            >
              <PackageCheck className="me-1.5 size-3.5" />
              تسليم هذا الصنف
            </Button>
          )}
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          إغلاق
        </Button>
      </div>
    </>
  );
}

/* =========================================================================
   جدول الحركات المباشر من دفتر الحبوب والنواتج (custody_ledger)
   ========================================================================= */
function LedgerTableSection({
  customerId,
  itemId,
  warehouseId,
}: {
  customerId: string;
  itemId?: string;
  warehouseId?: string;
}) {
  const [entryFilter, setEntryFilter] = useState("ALL");

  const ledgerQuery = useQuery({
    queryKey: ["milling", "balances-ledger", customerId, itemId ?? "ALL", warehouseId ?? "ALL"],
    queryFn: async () => {
      let q = (supabase as any)
        .from("custody_ledger")
        .select(
          "id, entry_type, doc_number, bags_in, bags_out, kg_in, kg_out, notes, created_at, products(name_ar, name)",
        )
        .eq("customer_id", customerId)
        .order("created_at", { ascending: false })
        .limit(100);
      if (itemId) q = q.eq("item_id", itemId);
      if (warehouseId) q = q.eq("warehouse_id", warehouseId);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });

  const rows = ledgerQuery.data ?? [];
  const filtered =
    entryFilter === "ALL" ? rows : rows.filter((r: any) => r.entry_type === entryFilter);

  const FILTERS = [
    { id: "ALL", label: "الكل" },
    { id: "INTAKE", label: "استلام" },
    { id: "MILLING", label: "طحن" },
    { id: "DELIVERY", label: "تسليم" },
    { id: "ADJUSTMENT", label: "تسوية" },
  ] as const;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
          <FileText className="size-3.5 text-muted-foreground" />
          سجل الحركات الفعلية ({filtered.length})
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setEntryFilter(f.id)}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition",
                entryFilter === f.id
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {ledgerQuery.isLoading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-border/60 p-8 text-xs text-muted-foreground">
          <RefreshCw className="size-4 animate-spin text-primary" />
          جارٍ تحميل الحركات…
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
          لا توجد حركات مطابقة.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border/70">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border/60 bg-muted/40 text-muted-foreground">
                <th className="px-3 py-2 text-start">الحركة</th>
                {!itemId && <th className="px-3 py-2 text-start">الصنف</th>}
                <th className="px-3 py-2 text-start">المرجع</th>
                <th className="px-3 py-2 text-center">وارد</th>
                <th className="px-3 py-2 text-center">منصرف</th>
                <th className="px-3 py-2 text-end">التاريخ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {filtered.map((l: any) => (
                <tr key={l.id} className="hover:bg-muted/20">
                  <td className="px-3 py-2">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-bold",
                        l.entry_type === "INTAKE"
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : l.entry_type === "MILLING"
                            ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                            : l.entry_type === "DELIVERY"
                              ? "bg-blue-500/10 text-blue-700 dark:text-blue-300"
                              : "bg-rose-500/10 text-rose-700 dark:text-rose-300",
                      )}
                    >
                      {l.entry_type === "INTAKE"
                        ? "استلام"
                        : l.entry_type === "MILLING"
                          ? "طحن"
                          : l.entry_type === "DELIVERY"
                            ? "تسليم"
                            : "تسوية"}
                    </span>
                  </td>
                  {!itemId && (
                    <td className="px-3 py-2 font-medium text-foreground">
                      {l.products?.name_ar || l.products?.name || "—"}
                    </td>
                  )}
                  <td className="px-3 py-2 font-mono text-[11px]">{l.doc_number || "—"}</td>
                  <td className="px-3 py-2 text-center font-semibold text-emerald-600 tabular-nums">
                    {Number(l.bags_in) > 0 || Number(l.kg_in) > 0
                      ? `${fmtNum(l.bags_in)} (${fmtNum(l.kg_in)} كجم)`
                      : "—"}
                  </td>
                  <td className="px-3 py-2 text-center font-semibold text-rose-600 tabular-nums">
                    {Number(l.bags_out) > 0 || Number(l.kg_out) > 0
                      ? `${fmtNum(l.bags_out)} (${fmtNum(l.kg_out)} كجم)`
                      : "—"}
                  </td>
                  <td className="px-3 py-2 text-end">
                    <VortexDateBadge date={l.created_at} size="sm" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
