/**
 * شاشة إنشاء المرتجع الموحّدة (مبيعات / مشتريات).
 *
 * بنفس هيكل شاشة إنشاء القيد الافتتاحي وشاشة تسجيل المصروف:
 *   يمين (7 أعمدة): بيانات المرتجع (الطرف، المستودع، الأصناف) + جدول البنود + الملاحظات.
 *   يسار (5 أعمدة): تاريخ المرتجع (PosDatePicker — نفس مكوّن نقطة البيع)
 *                   + الملخص (PosTotalsCard) + طريقة الاسترداد + أزرار الحفظ.
 *
 * ويسمح بالحفظ **أكثر من مرة** بلا مغادرة الشاشة: بعد كل حفظ تبقى الشاشة
 * مفتوحة، تُفرّغ البنود، ويظهر شريط «سجّلت N مرتجعاً في هذه الجلسة» مع روابط
 * فتح إشعاراتها — وهو الطلب الصريح للمستخدم.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/sonner";
import {
  ArrowRight,
  CheckCircle2,
  FileText,
  Loader2,
  Package,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { useModules } from "@/lib/modules";
import { money, getCompanyCurrencySymbol } from "@/lib/format";
import { cn } from "@/lib/utils";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import { Button } from "@/components/ui/button";
import { QuantityInput } from "@/components/ui/quantity-input";
import { AmountInput } from "@/components/commerce/amount-input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import { PartyPicker } from "@/components/commerce/party-picker";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import { PageHeader } from "@/components/page-header";
import {
  MillingPanel,
  MillingSectionTitle,
  MillingField,
  MillingInput,
  MillingTextarea,
  fmtNum,
} from "@/components/milling/milling-ui";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import { quantityIncrementDecimals } from "@/lib/invoice-returnable-quantities";
import { createSalesReturnFn } from "@/functions/sales/create-sales-return";
import { createPurchaseReturnFn } from "@/functions/purchasing/create-purchase-return";
import { InvoicePicker } from "./invoice-picker";
import {
  fetchInvoiceReturnItems,
  fetchReturnParties,
  fetchReturnSourceInvoices,
  fetchReturnWarehouses,
  previewReturnSettlement,
  todayIso,
  type ReturnItemOption,
  type ReturnKind,
} from "@/lib/returns/create-return";

interface DraftLine {
  key: string;
  invoice_item_id: string | null;
  product_id: string;
  name: string;
  sku: string | null;
  unit_label: string;
  uom_id: string | null;
  quantity: number;
  max: number;
  step: number;
  unit_price: number;
  tax_per_unit: number;
}

interface SavedReturn {
  id: string;
  number: string;
  total: number;
}

const LIST_ROUTE: Record<ReturnKind, string> = {
  sales: "/sales-returns",
  purchase: "/purchase-returns",
};

function label(item: ReturnItemOption, isAr: boolean) {
  return isAr ? item.name : item.name_alt || item.name;
}

export function CreateReturnPage({ kind }: { kind: ReturnKind }) {
  const isSales = kind === "sales";
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const qc = useQueryClient();
  const { isModuleEnabled } = useModules();
  const hasMultiWarehouse = isModuleEnabled("multi_warehouse");
  const currency = getCompanyCurrencySymbol();

  /* ── بيانات النموذج ─────────────────────────────────────────────── */
  const [partyId, setPartyId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [invoiceId, setInvoiceId] = useState("");
  const [returnDate, setReturnDate] = useState(() => todayIso());
  const [refundMethod, setRefundMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [search, setSearch] = useState("");
  const [saved, setSaved] = useState<SavedReturn[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  /* ── الاستعلامات ────────────────────────────────────────────────── */
  const partiesQuery = useQuery({
    queryKey: ["return-parties", kind],
    queryFn: () => fetchReturnParties(kind),
    staleTime: 30_000,
  });
  const warehousesQuery = useQuery({
    queryKey: ["return-warehouses"],
    queryFn: fetchReturnWarehouses,
    staleTime: 60_000,
  });
  const invoicesQuery = useQuery({
    queryKey: ["return-source-invoices", kind, partyId],
    queryFn: () => fetchReturnSourceInvoices(kind, partyId),
    enabled: Boolean(partyId),
  });
  const invoiceItemsQuery = useQuery({
    queryKey: ["return-invoice-items", kind, invoiceId],
    queryFn: () => fetchInvoiceReturnItems(kind, invoiceId),
    enabled: Boolean(invoiceId),
  });

  const partyOptions = useMemo(() => partiesQuery.data ?? [], [partiesQuery.data]);
  const warehouseOptions = useMemo(() => warehousesQuery.data ?? [], [warehousesQuery.data]);

  // المستودع الافتراضي: الافتراضي في النظام ثم الأول.
  useEffect(() => {
    if (warehouseId || warehouseOptions.length === 0) return;
    const preferred = warehouseOptions.find((w) => w.is_default) ?? warehouseOptions[0];
    setWarehouseId(preferred.id);
  }, [warehouseOptions, warehouseId]);

  // تغيير الفاتورة يفرغ البنود: كميات كل فاتورة مختلفة، ويضبط المستودع ليطابق مستودع الفاتورة.
  useEffect(() => {
    if (!invoiceId) return;
    setLines([]);
    const invoice = (invoicesQuery.data ?? []).find((inv) => inv.id === invoiceId);
    if (invoice?.warehouse_id) {
      setWarehouseId(invoice.warehouse_id);
    }
  }, [invoiceId, invoicesQuery.data]);

  /* ── الأصناف المتاحة للاختيار من الفاتورة الأصلية ────────────────── */
  const sourceItems: ReturnItemOption[] = useMemo(() => {
    if (!invoiceId) return [];
    return invoiceItemsQuery.data?.items ?? [];
  }, [invoiceId, invoiceItemsQuery.data]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sourceItems.slice(0, 40);
    return sourceItems
      .filter(
        (item) =>
          item.name.toLowerCase().includes(q) ||
          (item.name_alt ?? "").toLowerCase().includes(q) ||
          (item.sku ?? "").toLowerCase().includes(q),
      )
      .slice(0, 40);
  }, [sourceItems, search]);

  const discountFactor = invoiceItemsQuery.data?.discountFactor ?? 1;

  /* ── تعديل البنود ───────────────────────────────────────────────── */
  const addLine = useCallback(
    (item: ReturnItemOption, quantity?: number) => {
      setLines((current) => {
        const existing = current.find((line) => line.key === item.key);
        if (existing) {
          return current.map((line) =>
            line.key === item.key
              ? {
                  ...line,
                  quantity: Math.min(
                    line.max > 0 ? line.max : line.quantity + line.step,
                    line.quantity + line.step,
                  ),
                }
              : line,
          );
        }
        const step = item.step > 0 ? item.step : 1;
        const initial = quantity ?? (item.available > 0 ? Math.min(item.available, 1) : 1);
        return [
          ...current,
          {
            key: item.key,
            invoice_item_id: item.invoice_item_id,
            product_id: item.product_id,
            name: isAr ? item.name : item.name_alt || item.name,
            sku: item.sku,
            unit_label: item.unit_label,
            uom_id: item.uom_id,
            quantity: initial,
            max: item.available,
            step,
            unit_price: item.unit_price,
            tax_per_unit: item.tax_per_unit,
          },
        ];
      });
      setSearch("");
      setErrors((current) => ({ ...current, lines: "" }));
    },
    [isAr],
  );

  const updateLine = (key: string, patch: Partial<DraftLine>) => {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const removeLine = (key: string) => {
    setLines((current) => current.filter((line) => line.key !== key));
  };

  /* ── الإجماليات ─────────────────────────────────────────────────── */
  const totals = useMemo(() => {
    let gross = 0;
    let tax = 0;
    for (const line of lines) {
      gross += line.quantity * line.unit_price * discountFactor;
      tax += line.quantity * line.tax_per_unit;
    }
    const subtotal = Math.round(gross * 100) / 100;
    const taxTotal = Math.round(tax * 100) / 100;
    return { subtotal, tax: taxTotal, total: Math.round((subtotal + taxTotal) * 100) / 100 };
  }, [lines, discountFactor]);

  const selectedParty = partyOptions.find((party) => party.id === partyId);
  const selectedWarehouse = warehouseOptions.find((warehouse) => warehouse.id === warehouseId);
  const selectedInvoice = (invoicesQuery.data ?? []).find((invoice) => invoice.id === invoiceId);
  const settlementPreview = useMemo(
    () =>
      previewReturnSettlement({
        returnTotal: totals.total,
        invoiceTotal: Number(selectedInvoice?.total ?? 0),
        invoicePaid: Number(selectedInvoice?.paid ?? 0),
        toPartyCredit: refundMethod === "credit",
      }),
    [totals.total, selectedInvoice, refundMethod],
  );

  /* ── الحفظ ──────────────────────────────────────────────────────── */
  const saveMutation = useMutation({
    mutationFn: async () => {
      const routing = {
        cashboxId: settlement.cashboxId || null,
        bankAccountId: settlement.bankAccountId || null,
        paymentReference: settlement.reference || null,
      };
      const result = isSales
        ? await createSalesReturnFn({
            data: {
              invoiceId,
              warehouseId,
              customerId: partyId || null,
              refundMethod,
              returnDate,
              note: note || null,
              items: lines.map((line) => ({
                invoiceItemId: line.invoice_item_id as string,
                productId: line.product_id,
                quantity: line.quantity,
                uomId: line.uom_id,
              })),
              // التوجيه يُحفظ داخل معاملة الترحيل نفسها في الخادم.
              ...routing,
            },
          })
        : await createPurchaseReturnFn({
            data: {
              invoiceId,
              warehouseId,
              supplierId: partyId,
              refundMethod,
              returnDate,
              note: note || null,
              items: lines.map((line) => ({
                invoiceItemId: line.invoice_item_id as string,
                productId: line.product_id,
                quantity: line.quantity,
                uomId: line.uom_id,
              })),
              // التوجيه يُحفظ داخل معاملة الترحيل نفسها في الخادم.
              ...routing,
            },
          });
      return result;
    },
    onSuccess: async (result) => {
      const returnId = (result as { returnId?: string })?.returnId;

      const posted = result as {
        returnNumber?: string;
        total?: number;
        cashRefund?: number;
      };
      const number = posted?.returnNumber ?? "";

      setSaved((current) => [
        { id: returnId ?? "", number: number || "—", total: posted?.total ?? totals.total },
        ...current,
      ]);

      toast.success(
        isAr
          ? `تم تسجيل ${isSales ? "مرتجع المبيعات" : "مرتجع المشتريات"} بنجاح`
          : `${isSales ? "Sales" : "Purchase"} return recorded`,
      );

      // الشاشة تبقى مفتوحة: المستخدم يستطيع تسجيل مرتجع آخر فوراً.
      setLines([]);
      setNote("");
      setSearch("");
      setErrors({});
      void qc.invalidateQueries({ queryKey: isSales ? ["sales-returns"] : ["purchase-returns"] });
      if (invoiceId) void invoiceItemsQuery.refetch();
    },
    onError: (error) => {
      toast.error(translateRpcError(error as Error, isAr ? "ar" : "en"));
    },
  });

  const validate = (): { valid: boolean; firstError?: string } => {
    const next: Record<string, string> = {};
    if (!partyId) {
      next.party = isAr
        ? `اختر ${isSales ? "العميل" : "المورد"}`
        : `Select the ${isSales ? "customer" : "supplier"}`;
    }
    if (!invoiceId) {
      next.invoice = isAr ? "اختر الفاتورة الأصلية" : "Select the original invoice";
    }
    if (!warehouseId) {
      next.warehouse = isAr ? "اختر المستودع" : "Select a warehouse";
    }
    if (!returnDate) next.returnDate = isAr ? "اختر تاريخ المرتجع" : "Pick a return date";
    if (lines.length === 0) {
      next.lines = isAr
        ? "أضف بنداً واحداً على الأقل من الفاتورة"
        : "Add at least one line from the invoice";
    } else if (lines.some((line) => line.quantity <= 0)) {
      next.lines = isAr ? "كل بند يحتاج كمية أكبر من صفر" : "Every line needs a positive quantity";
    } else if (lines.some((line) => !line.invoice_item_id)) {
      next.lines = isAr
        ? "جميع بنود المرتجع يجب أن ترتبط ببنود الفاتورة الأصلية"
        : "All return lines must be linked to the original invoice";
    } else if (lines.some((line) => line.max > 0 && line.quantity - line.max > 1e-9)) {
      next.lines = isAr
        ? "كمية أحد البنود تتجاوز المتبقي من الفاتورة الأصلية"
        : "A line exceeds the remaining quantity on the original invoice";
    } else if (
      lines.some(
        (line) =>
          Math.abs(line.quantity / line.step - Math.round(line.quantity / line.step)) > 1e-7,
      )
    ) {
      next.lines = isAr
        ? "الكمية يجب أن تطابق خطوة الوحدة"
        : "Quantity must follow the unit increment";
    }
    setErrors(next);
    const errList = Object.values(next).filter(Boolean);
    return { valid: errList.length === 0, firstError: errList[0] };
  };

  const handleSave = () => {
    if (saveMutation.isPending) return;
    const { valid, firstError } = validate();
    if (!valid) {
      if (firstError) toast.error(firstError);
      return;
    }
    saveMutation.mutate();
  };

  const resetAll = () => {
    setLines([]);
    setNote("");
    setPartyId("");
    setInvoiceId("");
    setSearch("");
    setErrors({});
  };

  const title = isSales
    ? isAr
      ? "إنشاء مرتجع مبيعات"
      : "Create Sales Return"
    : isAr
      ? "إنشاء مرتجع مشتريات"
      : "Create Purchase Return";

  const busyItems = invoiceItemsQuery.isFetching;
  const itemsError = invoiceItemsQuery.error ?? null;

  return (
    <div className="space-y-5 pb-16">
      <PageHeader
        title={title}
        subtitle={
          isAr
            ? isSales
              ? "أرجع أصنافاً للعميل من فاتورة مبيعات أصلية مع ضبط الكميات وتوثيق المستودع والخزينة."
              : "أرجع أصنافاً إلى المورد من فاتورة مشتريات أصلية مع ضبط الكميات وتوثيق المستودع والخزينة."
            : isSales
              ? "Return items from an original sales invoice with capped returnable quantities and audit trails."
              : "Return items to supplier from an original purchase invoice with capped quantities and audit trails."
        }
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to={LIST_ROUTE[kind] as never}>
              <ArrowRight className="me-1.5 size-4 rtl:rotate-180" />
              {isAr ? "العودة للسجل" : "Back to register"}
            </Link>
          </Button>
        }
      />

      {/* شريط المرتجعات المسجّلة في هذه الجلسة — تمكين الحفظ المتكرر */}
      {saved.length > 0 && (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="size-4" />
              {isAr
                ? `سجّلت ${saved.length} ${saved.length === 1 ? "مرتجعاً" : "مرتجعات"} في هذه الجلسة`
                : `${saved.length} return${saved.length === 1 ? "" : "s"} recorded in this session`}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {saved.map((entry) => (
                <span
                  key={`${entry.id}-${entry.number}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-card px-2.5 py-1 font-mono text-[11px] font-bold text-foreground"
                >
                  {entry.number}
                  <span className="text-muted-foreground">{money(entry.total)}</span>
                </span>
              ))}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSaved([])}
                className="h-7 px-2 text-[11px] font-bold text-muted-foreground"
              >
                <X className="size-3" />
                {isAr ? "إخفاء" : "Hide"}
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-12 lg:items-start">
        {/* ══ العمود الرئيسي (يمين — 7 أعمدة) ══ */}
        <div className="space-y-4 lg:col-span-7">
          <MillingPanel>
            <MillingSectionTitle
              icon={<RotateCcw className="h-4 w-4" />}
              title={isAr ? "بيانات المرتجع" : "Return Details"}
              subtitle={
                isAr
                  ? "الطرف والمستودع والفاتورة الأصلية ثم أصناف المرتجع المقيدة بها."
                  : "Party, warehouse and the original invoice, then the linked returned items."
              }
            />

            <div className="space-y-4 p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 flex items-center justify-between text-[11px] font-bold text-muted-foreground">
                    <span>
                      {isSales
                        ? isAr
                          ? "العميل *"
                          : "Customer *"
                        : isAr
                          ? "المورد *"
                          : "Supplier *"}
                    </span>
                    {errors.party ? (
                      <span className="text-[10px] font-semibold text-destructive">
                        {errors.party}
                      </span>
                    ) : null}
                  </label>
                  <PartyPicker
                    options={partyOptions}
                    value={partyId}
                    onChange={(next) => {
                      setPartyId(next);
                      setInvoiceId("");
                      setLines([]);
                      setErrors((current) => ({ ...current, party: "" }));
                    }}
                    lang={lang}
                    kind={isSales ? "customer" : "supplier"}
                    label={isSales ? (isAr ? "العميل" : "Customer") : isAr ? "المورد" : "Supplier"}
                    emptyLabel={isAr ? "اختر الطرف..." : "Select party..."}
                    className="h-10 text-xs font-bold"
                  />
                </div>

                <div>
                  <label className="mb-1 flex items-center justify-between text-[11px] font-bold text-muted-foreground">
                    <span>
                      {isAr ? "المستودع *" : "Warehouse *"}
                      {!hasMultiWarehouse && (
                        <span className="ms-1 text-[10px] font-normal">
                          {isAr ? "(الافتراضي)" : "(default)"}
                        </span>
                      )}
                    </span>
                    {errors.warehouse ? (
                      <span className="text-[10px] font-semibold text-destructive">
                        {errors.warehouse}
                      </span>
                    ) : null}
                  </label>
                  <select
                    value={warehouseId}
                    onChange={(event) => setWarehouseId(event.target.value)}
                    disabled={Boolean(invoiceId)}
                    className="h-10 w-full rounded-2xl border border-border bg-surface px-3 text-xs font-bold text-foreground shadow-xs outline-hidden focus:border-primary disabled:opacity-70"
                    aria-label={isAr ? "المستودع" : "Warehouse"}
                  >
                    <option value="">{isAr ? "اختر المستودع..." : "Select warehouse..."}</option>
                    {warehouseOptions.map((warehouse) => (
                      <option key={warehouse.id} value={warehouse.id}>
                        {isAr ? warehouse.name_ar || warehouse.name : warehouse.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 flex items-center justify-between text-[11px] font-bold text-muted-foreground">
                  <span>{isAr ? "الفاتورة الأصلية *" : "Original invoice *"}</span>
                  {errors.invoice ? (
                    <span className="text-[10px] font-semibold text-destructive">
                      {errors.invoice}
                    </span>
                  ) : null}
                </label>
                <InvoicePicker
                  options={invoicesQuery.data ?? []}
                  value={invoiceId}
                  onChange={(next) => {
                    setInvoiceId(next);
                    setLines([]);
                    setErrors((current) => ({ ...current, invoice: "" }));
                  }}
                  disabled={!partyId}
                  lang={lang}
                  label={isAr ? "الفاتورة الأصلية" : "Original invoice"}
                  placeholder={
                    isAr
                      ? "ابحث بدقة برقم الفاتورة أو القيمة أو التاريخ..."
                      : "Search by invoice number, amount or date..."
                  }
                  disabledPlaceholder={
                    isAr ? "اختر الطرف أولاً لعرض فواتيره" : "Select party first"
                  }
                />
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {isAr
                    ? "تُقيَّد الكميات بالمتبقي القابل للإرجاع من هذه الفاتورة، ويعود المرتجع لمستودعها."
                    : "Quantities are capped by what is still returnable, and the goods go back to its warehouse."}
                </p>
              </div>

              {/* ── اختيار الأصناف ── */}
              <div className="space-y-2.5 rounded-2xl border border-border/80 bg-surface-2/30 p-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                    <Package className="size-3.5 text-primary" />
                    {isAr ? "أصناف المرتجع" : "Return items"}
                  </div>
                  <span className="rounded-full border border-border bg-card px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
                    {sourceItems.length}
                  </span>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute start-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <MillingInput
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={isAr ? "ابحث بالاسم أو الرمز..." : "Search by name or SKU..."}
                    className="h-9 ps-9 text-xs"
                  />
                </div>

                {itemsError ? (
                  <p className="rounded-xl border border-destructive/30 bg-destructive/5 p-2.5 text-[11px] font-semibold text-destructive">
                    {translateRpcError(itemsError, isAr ? "ar" : "en")}
                  </p>
                ) : busyItems ? (
                  <div className="flex items-center justify-center gap-2 py-6 text-[11px] text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" />
                    {isAr ? "جارٍ تحميل الأصناف..." : "Loading items..."}
                  </div>
                ) : filteredItems.length === 0 ? (
                  <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-border/80 bg-muted/20 p-6 text-center">
                    <Sparkles className="size-4 text-muted-foreground" />
                    <p className="text-[11px] font-semibold text-foreground">
                      {!partyId
                        ? isAr
                          ? "اختر الطرف أولاً لتحديد الفواتير الأصلية"
                          : "Select a party first to view invoices"
                        : !invoiceId
                          ? isAr
                            ? "اختر الفاتورة الأصلية لعرض الأصناف القابلة للإرجاع"
                            : "Select the original invoice to view returnable items"
                          : isAr
                            ? "لا توجد بنود متبقية للإرجاع في هذه الفاتورة"
                            : "No returnable lines left on this invoice"}
                    </p>
                    {invoiceId && (
                      <p className="text-[10px] text-muted-foreground">
                        {isAr
                          ? "كل كميات هذه الفاتورة رُجعت سابقاً، أو الفاتورة بلا أصناف مخزنية."
                          : "All quantities are already returned, or the invoice has no stock lines."}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="grid max-h-64 gap-1.5 overflow-y-auto pe-0.5 sm:grid-cols-2">
                    {filteredItems.map((item) => {
                      const added = lines.some((line) => line.key === item.key);
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => addLine(item)}
                          className={cn(
                            "rounded-xl border bg-card px-2.5 py-2 text-start transition",
                            added
                              ? "border-primary/40 bg-primary/5"
                              : "border-border/70 hover:border-primary/40 hover:bg-primary/[0.04]",
                          )}
                        >
                          <span className="block truncate text-[11px] font-bold text-foreground">
                            {label(item, isAr)}
                          </span>
                          <span className="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                            <span className="truncate">{item.sku || "—"}</span>
                            <span className="shrink-0 font-mono font-bold text-foreground">
                              {money(item.unit_price)}
                            </span>
                          </span>
                          {invoiceId && (
                            <span className="mt-0.5 block text-[10px] text-muted-foreground">
                              {isAr ? "المتبقي" : "Left"}: {fmtNum(item.available)}{" "}
                              {item.unit_label}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
                {errors.lines ? (
                  <p className="text-[11px] font-bold text-destructive">{errors.lines}</p>
                ) : null}
              </div>

              {/* ── بنود المرتجع ── */}
              <div className="space-y-2 rounded-2xl border border-border/80 bg-surface-2/30 p-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-bold text-foreground">
                      {isAr ? "بنود المرتجع المضافة" : "Added return lines"}
                    </h4>
                    <p className="text-[11px] text-muted-foreground">
                      {isAr ? `عدد السطور: ${lines.length}` : `Lines: ${lines.length}`}
                    </p>
                  </div>
                  {lines.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setLines([])}
                      className="h-7 gap-1 text-[11px] font-bold text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 className="size-3" />
                      {isAr ? "مسح الكل" : "Clear all"}
                    </Button>
                  )}
                </div>

                {lines.length === 0 ? (
                  <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-border/80 bg-muted/20 p-6 text-center">
                    <Sparkles className="size-4 text-muted-foreground" />
                    <p className="text-[11px] font-semibold text-foreground">
                      {isAr ? "لا بنود بعد" : "No lines yet"}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {isAr
                        ? "اختر صنفاً من القائمة أعلاه لإضافته إلى المرتجع"
                        : "Pick an item above to add it to the return"}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {lines.map((line, index) => (
                      <div
                        key={line.key}
                        className="flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-card p-2.5 shadow-2xs"
                      >
                        <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-muted font-mono text-[10px] font-bold text-muted-foreground">
                          {index + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[11px] font-bold text-foreground">
                            {line.name}
                          </div>
                          <div className="truncate text-[10px] text-muted-foreground">
                            {line.unit_label}
                            {line.max > 0 && ` · ${isAr ? "المتبقي" : "left"} ${fmtNum(line.max)}`}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <QuantityInput
                            decimals={quantityIncrementDecimals(line.step)}
                            displayDecimals={quantityIncrementDecimals(line.step)}
                            min={line.step}
                            max={line.max > 0 ? line.max : undefined}
                            aria-label={isAr ? "الكمية" : "Quantity"}
                            value={line.quantity}
                            onValueChange={(value) =>
                              updateLine(line.key, { quantity: value == null ? line.step : value })
                            }
                            className="h-8 w-20 text-xs font-bold"
                          />
                          <AmountInput
                            label={isAr ? "السعر" : "Price"}
                            value={String(line.unit_price)}
                            onValueChange={(value) =>
                              updateLine(line.key, { unit_price: Number(value) || 0 })
                            }
                            decimals={4}
                            dir="ltr"
                            className="h-8 w-24 rounded-lg border border-border bg-surface px-2 text-xs font-bold"
                          />
                          <span className="min-w-[5.5rem] text-end font-mono text-[11px] font-extrabold text-foreground">
                            {money(
                              line.quantity * line.unit_price * discountFactor +
                                line.quantity * line.tax_per_unit,
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeLine(line.key)}
                            aria-label={isAr ? "حذف السطر" : "Remove line"}
                            className="grid size-7 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <MillingField
                label={isAr ? "ملاحظات المرتجع" : "Return notes"}
                hint={isAr ? "سبب الإرجاع أو مرجع المستند" : "Reason or document reference"}
              >
                <MillingTextarea
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={2}
                  placeholder={
                    isAr
                      ? "مثال: بضاعة تالفة، خطأ في الطلب..."
                      : "e.g. damaged goods, wrong order..."
                  }
                  className="text-xs"
                />
              </MillingField>
            </div>
          </MillingPanel>
        </div>

        {/* ══ عمود الاعتماد (يسار — 5 أعمدة) ══ */}
        <div className="space-y-3 lg:sticky lg:top-4 lg:col-span-5">
          {/* تاريخ المرتجع — نفس مكوّن نقطة البيع */}
          <MillingPanel>
            <div className="flex items-center justify-between gap-2 p-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <FileText className="size-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-xs font-bold text-foreground">
                    {isAr ? "تاريخ المرتجع" : "Return date"}
                  </h3>
                  <p className="text-[10px] text-muted-foreground">
                    {isAr
                      ? "يُوثّق على مستند المرتجع وفي القيد المحاسبي"
                      : "Stamped on the return document and its journal entry"}
                  </p>
                </div>
              </div>
              <PosDatePicker
                value={returnDate}
                onChange={(value) => {
                  setReturnDate(value);
                  setErrors((current) => ({ ...current, returnDate: "" }));
                }}
                lang={lang}
                label={isAr ? "تاريخ المرتجع" : "Return date"}
              />
            </div>
            {errors.returnDate ? (
              <p className="px-3.5 pb-2 text-[11px] font-bold text-destructive">
                {errors.returnDate}
              </p>
            ) : null}
          </MillingPanel>

          {/* طريقة ومصدر الاسترداد */}
          <MillingPanel>
            <div className="space-y-2.5 p-3.5">
              <div className="flex items-center gap-2 border-b border-border/50 pb-2">
                <Wallet className="size-4 text-emerald-500" />
                <h3 className="text-sm font-bold text-foreground">
                  {isAr ? "طريقة ومصدر الاسترداد" : "Refund method & source"}
                </h3>
              </div>
              <DynamicPaymentSelector
                context={isSales ? "sales_returns" : "purchase_returns"}
                value={refundMethod}
                onChange={setRefundMethod}
                settlement={settlement}
                onSettlementChange={setSettlement}
                includeCredit
              />
            </div>
          </MillingPanel>

          {/* الملخص */}
          <PosTotalsCard
            countLabel={isAr ? "بنود المرتجع" : "Return lines"}
            count={lines.length}
            rows={[
              {
                label: isAr ? "الطرف" : "Party",
                value: selectedParty?.name ?? "—",
              },
              {
                label: isAr ? "المستودع" : "Warehouse",
                value: selectedWarehouse
                  ? isAr
                    ? selectedWarehouse.name_ar || selectedWarehouse.name
                    : selectedWarehouse.name
                  : "—",
              },
              {
                label: isAr ? "الفاتورة الأصلية" : "Original invoice",
                value: selectedInvoice?.invoice_number ?? "—",
              },
              {
                label: isAr ? "طريقة الاسترداد" : "Refund",
                value: paymentMethodLabel(
                  settlement.paymentMethodId || settlement.method || refundMethod,
                  isAr ? "ar" : "en",
                ),
              },
              {
                label: isAr
                  ? isSales
                    ? "يُخصم من حساب العميل"
                    : "يُخصم من حساب المورد"
                  : "Settled on account",
                value: `${fmtNum(settlementPreview.partySettled)} ${currency}`,
              },
              {
                label: isAr
                  ? isSales
                    ? "يُصرف من الصندوق/البنك"
                    : "يُقبض إلى الصندوق/البنك"
                  : isSales
                    ? "Paid out in cash/bank"
                    : "Received in cash/bank",
                value: `${fmtNum(settlementPreview.cashRefund)} ${currency}`,
              },
              {
                label: isAr ? "الصافي قبل الضريبة" : "Net before tax",
                value: `${fmtNum(totals.subtotal)} ${currency}`,
              },
              {
                label: isAr ? "الضريبة" : "Tax",
                value: `${fmtNum(totals.tax)} ${currency}`,
              },
            ]}
            totalLabel={isAr ? "إجمالي المرتجع" : "Return total"}
            total={`${fmtNum(totals.total)} ${currency}`}
          />

          {/* الأزرار */}
          <div className="space-y-2 pt-1">
            <Button
              type="button"
              onClick={handleSave}
              disabled={saveMutation.isPending || lines.length === 0}
              className="h-12 w-full gap-2 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 text-sm font-bold text-white shadow-lg transition hover:from-emerald-700 hover:to-teal-700 active:scale-[0.99] disabled:opacity-60"
            >
              {saveMutation.isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {isAr ? "جارٍ التسجيل..." : "Saving..."}
                </>
              ) : (
                <>
                  <CheckCircle2 className="size-4" />
                  {isAr ? `تسجيل المرتجع (${lines.length})` : `Record return (${lines.length})`}
                </>
              )}
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={resetAll}
              disabled={saveMutation.isPending}
              className="h-10 w-full gap-2 rounded-2xl border-border bg-card text-xs font-bold shadow-xs hover:bg-muted"
            >
              <Plus className="size-3.5" />
              {isAr ? "مرتجع جديد فارغ" : "New blank return"}
            </Button>

            <p className="text-center text-[10px] leading-relaxed text-muted-foreground">
              {isAr
                ? "بعد الحفظ تبقى الشاشة جاهزة لتسجيل مرتجع آخر مباشرة — لا حاجة للخروج والعودة."
                : "After saving, the screen stays ready for another return — no need to leave and come back."}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
