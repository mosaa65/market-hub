/**
 * شاشة إنشاء المرتجع الموحّدة (مبيعات / مشتريات) — «الفاتورة أولاً».
 *
 * بنفس هيكل شاشة فاتورة المشتريات:
 *   عمود رئيسي: منتقي الفاتورة + بطاقة الفاتورة + جدول الأسطر (`ReturnLinesGrid`)
 *   عمود 360px:  لوحة الملخص والتسوية والحفظ (`ReturnSummaryPanel`)
 *
 * التدفق: اختيار الفاتورة (من كل الفواتير أو بعد تصفية الطرف) ← يُحدَّد الطرف
 * والمستودع تلقائياً وتُعرض كل الأسطر بكمية صفر ← إدخال الكميات أو «إرجاع الكل»
 * ← التسوية تُشتق من حالة سداد الفاتورة ← حفظ ← نافذة نجاح + طباعة، ثم تفريغ
 * الشاشة للمرتجع التالي.
 *
 * الخادم هو المرجع في الأسعار والتسوية؛ الواجهة ترسل الكميات وخيار المبلغ الزائد فقط.
 */
import { withCurrencySymbol } from "@/lib/format";
import { formatAmountNumber } from "@/lib/format-preferences";
import { isDocumentFinderSlash } from "@/lib/keyboard/document-shortcuts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { getCompanyCurrencySymbol } from "@/lib/format";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import { returnKeys } from "@/lib/query-keys";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { FinderLoadingRows } from "@/components/documents/finder-loading-rows";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import type { UnifiedDocumentData } from "@/lib/templates";
import { SectionSideNav } from "@/components/navigation/section-side-nav";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { createSalesReturnFn } from "@/functions/sales/create-sales-return";
import { createPurchaseReturnFn } from "@/functions/purchasing/create-purchase-return";
import {
  fetchInvoiceReturnItems,
  fetchInvoiceReturnsTotal,
  fetchReturnParties,
  fetchReturnSourceInvoice,
  fetchReturnSourceInvoices,
  fetchReturnWarehouses,
  todayIso,
  type ReturnKind,
  type ReturnSourceInvoice,
} from "@/lib/returns/create-return";
import {
  defaultExcessMode,
  deriveReturnSettlement,
  refundMethodForRequest,
  type ReturnExcessMode,
} from "@/lib/returns/return-settlement-options";
import { validateReturnDraft } from "@/lib/returns/return-draft-validation";
import { InvoicePicker } from "./invoice-picker";
import { ReturnInvoiceCard } from "./return-invoice-card";
import { ReturnLinesGrid, returnLineTotal, type ReturnGridLine } from "./return-lines-grid";
import { ReturnSummaryPanel, type LandedCostTreatment } from "./return-summary-panel";

interface SavedReturn {
  id: string;
  number: string;
  total: number;
  reduce: number;
  cashRefund: number;
  partyCredit: number;
  partyName: string | null;
  partyId: string | null;
  invoiceNumber: string;
  doc: UnifiedDocumentData;
}

export function CreateReturnPage({
  kind,
  initialInvoiceId,
}: {
  kind: ReturnKind;
  initialInvoiceId?: string;
}) {
  const isSales = kind === "sales";
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const qc = useQueryClient();
  const currency = getCompanyCurrencySymbol();
  const scopeRef = useRef<HTMLDivElement | null>(null);
  const partyWord = isSales ? (isRtl ? "العميل" : "Customer") : isRtl ? "المورد" : "Supplier";

  /* ── حالة النموذج ───────────────────────────────────────────────── */
  const [partyId, setPartyId] = useState("");
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [invoice, setInvoice] = useState<ReturnSourceInvoice | null>(null);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [returnDate, setReturnDate] = useState(() => todayIso());
  const [excessMode, setExcessMode] = useState<ReturnExcessMode>(defaultExcessMode);
  const [refundMethod, setRefundMethod] = useState("cash");
  /** مرتجع مشتريات من فاتورة عليها تكاليف إضافية: من يتحمل نصيب البضاعة المرتجعة منها. */
  const [landedCostTreatment, setLandedCostTreatment] =
    useState<LandedCostTreatment>("COMPANY_LOSS");
  const [paymentSettlement, setPaymentSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [note, setNote] = useState("");
  const [lastSaved, setLastSaved] = useState<SavedReturn | null>(null);
  const [successOpen, setSuccessOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const deepLinkHandled = useRef(false);

  const invoiceId = invoice?.id ?? "";

  /* ── الاستعلامات ────────────────────────────────────────────────── */
  const partiesQuery = useQuery({
    queryKey: [...returnKeys.all, "parties", kind],
    queryFn: () => fetchReturnParties(kind),
    staleTime: 5 * 60_000,
  });
  const warehousesQuery = useQuery({
    queryKey: [...returnKeys.all, "warehouses"],
    queryFn: fetchReturnWarehouses,
    staleTime: 10 * 60_000,
  });
  const invoicesQuery = useQuery({
    queryKey: returnKeys.sourceInvoices(kind, partyId, invoiceSearch),
    queryFn: () =>
      fetchReturnSourceInvoices(kind, { partyId: partyId || null, search: invoiceSearch }),
    // الكاش يبقى صالحاً لأن Realtime يبطله لحظياً عند أي بيع/شراء/سداد/مرتجع.
    staleTime: 5 * 60_000,
    placeholderData: (prev) => prev,
  });
  const deepLinkQuery = useQuery({
    queryKey: returnKeys.sourceInvoice(kind, initialInvoiceId ?? ""),
    queryFn: () => fetchReturnSourceInvoice(kind, initialInvoiceId as string),
    enabled: Boolean(initialInvoiceId),
  });
  const itemsQuery = useQuery({
    queryKey: returnKeys.invoiceItems(kind, invoiceId),
    queryFn: () => fetchInvoiceReturnItems(kind, invoiceId),
    enabled: Boolean(invoiceId),
  });
  const returnsTotalQuery = useQuery({
    queryKey: returnKeys.invoiceReturnsTotal(kind, invoiceId),
    queryFn: () => fetchInvoiceReturnsTotal(kind, invoiceId),
    enabled: Boolean(invoiceId),
  });

  /*
   * تحديث لحظي: أي فاتورة جديدة أو سداد أو مرتجع (من هذا الجهاز أو غيره) يبطل
   * كاش الفواتير وأسطرها والكميات المتاحة للإرجاع، فتظهر الأرقام الصحيحة فوراً
   * دون إعادة فتح الشاشة.
   */
  useRealtimeInvalidate(
    `returns:${kind}`,
    isSales
      ? [
          "sales_invoices",
          "sales_invoice_items",
          "sales_returns",
          "sales_return_items",
          "customers",
        ]
      : [
          "purchase_invoices",
          "purchase_invoice_items",
          "purchase_returns",
          "purchase_return_items",
          "suppliers",
        ],
    [returnKeys.all],
  );

  const parties = useMemo(() => partiesQuery.data ?? [], [partiesQuery.data]);
  const warehouses = useMemo(() => warehousesQuery.data ?? [], [warehousesQuery.data]);

  /* ── اختيار الفاتورة ────────────────────────────────────────────── */
  const focusFirstQuantity = useCallback(() => {
    window.setTimeout(() => {
      const el = scopeRef.current?.querySelector<HTMLInputElement>(
        "[data-return-lines] input:not([disabled])",
      );
      el?.focus();
      el?.select?.();
    }, 60);
  }, []);

  /**
   * بعد آخر كمية إرجاع: ننتقل إلى الحقل التالي المناسب لا إلى زر الحفظ مباشرة.
   * الترتيب: طريقة الدفع (إن كانت التسوية تتطلب صرفاً/قبضاً) ← خيار المبلغ الزائد
   * (إن وُجد) ← الملاحظة ← زر التسجيل كملاذ أخير.
   */
  const focusAfterLines = useCallback(() => {
    // ننتظر إطاراً حتى تُرسم لوحة التسوية وفق الكمية التي أُدخلت للتو
    window.requestAnimationFrame(() => {
      const root = scopeRef.current;
      if (!root) return;
      const target =
        root.querySelector<HTMLElement>(
          "[data-return-payment] [data-pm-trigger]:not([disabled])",
        ) ??
        root.querySelector<HTMLElement>("[data-return-excess] [aria-checked='true']") ??
        root.querySelector<HTMLElement>("[data-return-note]") ??
        root.querySelector<HTMLElement>("[data-summary-submit]");
      if (!target) return;
      target.focus();
      target.scrollIntoView?.({ block: "nearest" });
      if (target instanceof HTMLInputElement) target.select();
    });
  }, []);

  const selectInvoice = useCallback((next: ReturnSourceInvoice | null) => {
    setInvoice(next);
    setQuantities({});
    if (next?.party_id) setPartyId(next.party_id);
    if (next) {
      // تاريخ المرتجع لا يسبق تاريخ الفاتورة
      const invoiceDay = next.created_at.slice(0, 10);
      setReturnDate((current) => (current < invoiceDay ? todayIso() : current));
      setExcessMode(defaultExcessMode());
      setLandedCostTreatment("COMPANY_LOSS");
    }
  }, []);

  // تحديث لحظي للفاتورة المختارة نفسها: إن تغيّر سدادها أو إجماليها (سند من جهاز
  // آخر مثلاً) تُستبدل بالنسخة الحديثة من القائمة دون فقد الكميات المُدخلة.
  useEffect(() => {
    if (!invoice) return;
    const fresh = invoicesQuery.data?.find((row) => row.id === invoice.id);
    if (
      fresh &&
      (fresh.paid !== invoice.paid ||
        fresh.total !== invoice.total ||
        fresh.payment_method !== invoice.payment_method ||
        fresh.party_name !== invoice.party_name)
    ) {
      setInvoice(fresh);
    }
  }, [invoicesQuery.data, invoice]);

  // رابط مباشر ?invoiceId=
  useEffect(() => {
    if (deepLinkHandled.current || !deepLinkQuery.data) return;
    deepLinkHandled.current = true;
    selectInvoice(deepLinkQuery.data);
  }, [deepLinkQuery.data, selectInvoice]);
  useEffect(() => {
    if (
      initialInvoiceId &&
      deepLinkQuery.isFetched &&
      !deepLinkQuery.data &&
      !deepLinkHandled.current
    ) {
      deepLinkHandled.current = true;
      toast.error(isRtl ? "الفاتورة المطلوبة غير موجودة" : "Requested invoice was not found");
    }
  }, [initialInvoiceId, deepLinkQuery.isFetched, deepLinkQuery.data, isRtl]);

  // التركيز على أول كمية بعد تحميل الأسطر
  useEffect(() => {
    if (itemsQuery.data && invoiceId) focusFirstQuantity();
  }, [itemsQuery.data, invoiceId, focusFirstQuantity]);

  // تغيير الطرف يدوياً لطرف آخر يلغي الفاتورة المختارة
  const handlePartyChange = (id: string) => {
    setPartyId(id);
    if (invoice && invoice.party_id !== id) selectInvoice(null);
  };

  /* ── الأسطر والإجماليات ─────────────────────────────────────────── */
  const discountFactor = itemsQuery.data?.discountFactor ?? 1;
  const lines: ReturnGridLine[] = useMemo(
    () =>
      (itemsQuery.data?.items ?? []).map((item) => ({
        key: item.key,
        invoice_item_id: item.invoice_item_id,
        product_id: item.product_id,
        name: isRtl ? item.name : item.name_alt || item.name,
        sku: item.sku,
        item_class: item.item_class ?? null,
        item_nature: item.item_nature ?? null,
        inventory_policy: item.inventory_policy ?? null,
        unit_label: item.unit_label,
        uom_id: item.uom_id,
        sold: Number(item.sold ?? item.available),
        returned_before: Number(item.returned_before ?? 0),
        sold_after_purchase: Number(item.sold_after_purchase ?? 0),
        available: Math.max(0, Number(item.available)),
        step: item.step > 0 ? item.step : 0.001,
        unit_price: item.unit_price,
        tax_per_unit: item.tax_per_unit,
        quantity: quantities[item.key] ?? 0,
      })),
    [itemsQuery.data, quantities, isRtl],
  );
  const activeLines = useMemo(() => lines.filter((l) => l.quantity > 0), [lines]);

  // نصيب الكميات المرتجعة من التكاليف الإضافية المرسملة (مرتجع المشتريات فقط).
  const landedPerUnitByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of itemsQuery.data?.items ?? []) {
      map.set(item.key, Number(item.landed_per_unit ?? 0));
    }
    return map;
  }, [itemsQuery.data]);
  const landedCostAmount = useMemo(() => {
    if (isSales) return 0;
    const sum = activeLines.reduce(
      (s, line) => s + line.quantity * (landedPerUnitByKey.get(line.key) ?? 0),
      0,
    );
    return Math.round(sum * 100) / 100;
  }, [isSales, activeLines, landedPerUnitByKey]);
  const landedCostCharged = landedCostTreatment === "SUPPLIER" ? landedCostAmount : 0;

  const totals = useMemo(() => {
    let net = 0;
    let tax = 0;
    let qty = 0;
    for (const line of activeLines) {
      net += line.quantity * line.unit_price * discountFactor;
      tax += line.quantity * line.tax_per_unit;
      qty += line.quantity;
    }
    const subtotal = Math.round(net * 100) / 100;
    const taxTotal = Math.round(tax * 100) / 100;
    return {
      subtotal,
      tax: taxTotal,
      total: Math.round((subtotal + taxTotal + landedCostCharged) * 100) / 100,
      quantity: qty,
    };
  }, [activeLines, discountFactor, landedCostCharged]);

  const settlementView = useMemo(
    () =>
      deriveReturnSettlement({
        returnTotal: totals.total,
        invoiceTotal: Number(invoice?.total ?? 0),
        invoicePaid: Number(invoice?.paid ?? 0),
        excessMode,
      }),
    [totals.total, invoice, excessMode],
  );

  const warehouseId = useMemo(() => {
    if (invoice?.warehouse_id) return invoice.warehouse_id;
    return (warehouses.find((w) => w.is_default) ?? warehouses[0])?.id ?? "";
  }, [invoice, warehouses]);
  const warehouse = warehouses.find((w) => w.id === warehouseId);
  const warehouseLabel = (isRtl ? warehouse?.name_ar || warehouse?.name : warehouse?.name) || "—";

  /* ── قناة الصرف/القبض الفعلية (صندوق أو بنك أو محفظة) ───────────── */
  const refundChannel = useMemo(() => {
    const method = paymentSettlement.method || refundMethod;
    const kind: "cash" | "bank" | "wallet" =
      method === "cash" || (paymentSettlement.cashboxId && !paymentSettlement.bankAccountId)
        ? "cash"
        : method === "mobile_money" || method === "wallet"
          ? "wallet"
          : "bank";
    const name =
      kind === "cash"
        ? paymentSettlement.cashboxName || null
        : paymentSettlement.bankAccountName || null;
    return { kind, name };
  }, [paymentSettlement, refundMethod]);

  /* ── المورد النقدي ─────────────────────────────────────────────── */
  // لا يحمل رصيدًا: المرتجع يُسترد نقدًا/بنكيًا فقط ولا يُسجّل له علينا ولا لنا عنده.
  const isCashSupplierReturn = useMemo(() => {
    if (isSales) return false;
    const id = partyId || invoice?.party_id || "";
    return Boolean(id && parties.find((p) => p.id === id)?.is_system);
  }, [isSales, partyId, invoice?.party_id, parties]);
  useEffect(() => {
    if (isCashSupplierReturn && excessMode !== "refund") setExcessMode("refund");
  }, [isCashSupplierReturn, excessMode]);
  const cashSupplierError =
    isCashSupplierReturn &&
    activeLines.length > 0 &&
    (settlementView.reduce > 0 || settlementView.partyCredit > 0)
      ? isRtl
        ? "لا يمكن تسجيل مرتجع على حساب المورد النقدي؛ المورد النقدي لا يحمل رصيدًا، فيجب استرداد قيمة المرتجع نقدًا أو بنكيًا"
        : "A cash supplier return cannot go to the supplier account; it must be refunded in cash or by bank"
      : null;

  /* ── التحقق ─────────────────────────────────────────────────────── */
  const draftValidation = useMemo(
    () =>
      validateReturnDraft({
        kind,
        isRtl,
        invoice,
        partyId,
        warehouseId,
        returnDate,
        today: todayIso(),
        lines,
      }),
    [kind, isRtl, invoice, partyId, warehouseId, returnDate, lines],
  );
  const validation = useMemo(
    () =>
      cashSupplierError && !draftValidation.firstError
        ? { ...draftValidation, valid: false, firstError: cashSupplierError }
        : draftValidation,
    [draftValidation, cashSupplierError],
  );

  /* ── الحفظ ──────────────────────────────────────────────────────── */
  const buildDoc = (number: string, total: number): UnifiedDocumentData => ({
    docType: isSales ? "sales_return" : "purchase_return",
    title: isSales
      ? isRtl
        ? "إشعار دائن — مرتجع مبيعات"
        : "Sales Return Credit Note"
      : isRtl
        ? "إشعار مدين — مرتجع مشتريات"
        : "Purchase Return Debit Note",
    number,
    date: returnDate,
    partyLabel: partyWord,
    partyName: invoice?.party_name ?? "—",
    partyPhone: parties.find((p) => p.id === (partyId || invoice?.party_id))?.phone || undefined,
    warehouse: warehouseLabel !== "—" ? warehouseLabel : undefined,
    payment: settlementView.requiresPaymentRouting
      ? [paymentMethodLabel(refundMethod, isRtl ? "ar" : "en"), refundChannel.name]
          .filter(Boolean)
          .join(" — ")
      : isRtl
        ? "خصم من الحساب"
        : "Account adjustment",
    status: isRtl
      ? `مقابل الفاتورة ${invoice?.invoice_number ?? ""}`
      : `Against invoice ${invoice?.invoice_number ?? ""}`,
    lines: activeLines.map((line) => ({
      product: line.name,
      qty: line.quantity,
      unit: line.unit_label,
      price: line.unit_price,
      total: returnLineTotal(line, discountFactor),
      tax: Math.round(line.quantity * line.tax_per_unit * 100) / 100,
      code: line.sku ?? undefined,
    })),
    subtotal: totals.subtotal,
    tax: totals.tax,
    discount: 0,
    total,
    paid: settlementView.cashRefund,
    balance: 0,
    currency,
    notes:
      [
        note,
        landedCostCharged > 0
          ? isRtl
            ? `يشمل الإجمالي تكاليف شراء إضافية محمّلة على المورد: ${withCurrencySymbol(formatAmountNumber(landedCostCharged), currency)}`
            : `Total includes purchase costs charged to the supplier: ${withCurrencySymbol(formatAmountNumber(landedCostCharged), currency)}`
          : "",
      ]
        .filter(Boolean)
        .join(" — ") || undefined,
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!invoice) throw new Error("no invoice");
      const items = activeLines.map((line) => ({
        invoiceItemId: line.invoice_item_id as string,
        productId: line.product_id,
        quantity: line.quantity,
        uomId: line.uom_id,
      }));
      const method = refundMethodForRequest(settlementView, refundMethod);
      // قناة واحدة فقط: الصندوق للنقد، أو البنك/المحفظة لغيره — لا الاثنين معاً
      const routing = settlementView.requiresPaymentRouting
        ? {
            cashboxId: refundChannel.kind === "cash" ? paymentSettlement.cashboxId || null : null,
            bankAccountId:
              refundChannel.kind !== "cash" ? paymentSettlement.bankAccountId || null : null,
            paymentReference: paymentSettlement.reference || null,
          }
        : { cashboxId: null, bankAccountId: null, paymentReference: null };
      const common = {
        invoiceId: invoice.id,
        warehouseId,
        refundMethod: method,
        returnDate,
        note: note || null,
        items,
        ...routing,
      };
      return isSales
        ? await createSalesReturnFn({
            data: { ...common, customerId: partyId || invoice.party_id || null },
          })
        : await createPurchaseReturnFn({
            data: {
              ...common,
              supplierId: partyId || (invoice.party_id as string),
              landedCostTreatment: landedCostAmount > 0 ? landedCostTreatment : null,
            },
          });
    },
    onSuccess: (result) => {
      const posted = result as { returnId?: string; returnNumber?: string; total?: number };
      const total = Number(posted.total ?? totals.total);
      const number = posted.returnNumber ?? "—";
      // إعادة الحساب على إجمالي الخادم المعتمد
      const finalView = deriveReturnSettlement({
        returnTotal: total,
        invoiceTotal: Number(invoice?.total ?? 0),
        invoicePaid: Number(invoice?.paid ?? 0),
        excessMode,
      });
      setLastSaved({
        id: posted.returnId ?? "",
        number,
        total,
        reduce: finalView.reduce,
        cashRefund: finalView.cashRefund,
        partyCredit: finalView.partyCredit,
        partyName: invoice?.party_name ?? null,
        partyId: invoice?.party_id ?? null,
        invoiceNumber: invoice?.invoice_number ?? "",
        doc: buildDoc(number, total),
      });
      setSuccessOpen(true);

      // تفريغ الشاشة للمرتجع التالي مع إبقاء فلتر الطرف
      setInvoice(null);
      setQuantities({});
      setNote("");
      setExcessMode(defaultExcessMode());
      setLandedCostTreatment("COMPANY_LOSS");
      void qc.invalidateQueries({ queryKey: returnKeys.all });
      void qc.invalidateQueries({ queryKey: isSales ? ["sales-returns"] : ["purchase-returns"] });
      void qc.invalidateQueries({ queryKey: isSales ? ["sales"] : ["purchases"] });
    },
    onError: (error) => {
      toast.error(translateRpcError(error as Error, isRtl ? "ar" : "en"));
    },
  });

  const handleSubmit = useCallback(() => {
    if (saveMutation.isPending) return;
    if (!validation.valid) {
      if (validation.firstError) toast.error(validation.firstError);
      return;
    }
    saveMutation.mutate();
  }, [saveMutation, validation]);

  /* ── اختصارات لوحة المفاتيح ─────────────────────────────────────── */
  useEffect(() => {
    const focusInvoiceFinder = () =>
      scopeRef.current?.querySelector<HTMLInputElement>("[data-return-invoice-picker]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      // نفس اختصارات شاشة الفاتورة: «/» أو F2 تركّز حقل البحث عن الفاتورة.
      if (
        isDocumentFinderSlash(
          e,
          scopeRef.current?.querySelector<HTMLElement>("[data-return-invoice-picker]") ?? null,
        )
      ) {
        e.preventDefault();
        focusInvoiceFinder();
      } else if (e.key === "F2") {
        e.preventDefault();
        focusInvoiceFinder();
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        handleSubmit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleSubmit]);

  /* ── العرض ──────────────────────────────────────────────────────── */
  const pickerOptions = invoicesQuery.data ?? [];

  return (
    <div className="flex min-h-0 flex-1">
      <SectionSideNav section={isSales ? "sales" : "procurement"} className="composer-side-nav" />
      <div
        ref={scopeRef}
        data-form-nav-scope
        className="flex min-h-0 flex-1 flex-col gap-0 overflow-y-auto p-0 lg:overflow-hidden"
      >
        <div
          dir={isRtl ? "rtl" : "ltr"}
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-visible lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-0 lg:overflow-hidden"
        >
          {/* العمود الرئيسي */}
          <div className="flex min-w-0 flex-col gap-2 overflow-visible px-1 pb-app-safe pt-2 lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-2">
            <InvoicePicker
              className="shrink-0"
              options={pickerOptions}
              selected={invoice}
              value={invoiceId}
              onChange={selectInvoice}
              search={invoiceSearch}
              onSearchChange={setInvoiceSearch}
              loading={invoicesQuery.isFetching}
              lang={lang}
              partyLabel={partyWord}
              onTabForward={focusFirstQuantity}
            />

            {invoice && (
              <ReturnInvoiceCard
                className="shrink-0"
                invoice={invoice}
                returnsTotal={returnsTotalQuery.data ?? null}
                isRtl={isRtl}
                partyLabel={partyWord}
              />
            )}

            <div
              data-return-lines
              className={cn("flex min-h-0 flex-1 flex-col", itemsQuery.isFetching && "opacity-70")}
            >
              {invoice && itemsQuery.isLoading ? (
                <div className="rounded-2xl border border-border/80 bg-surface shadow-xs">
                  <FinderLoadingRows
                    isRtl={isRtl}
                    rows={5}
                    label={isRtl ? "جارٍ تحميل أسطر الفاتورة…" : "Loading invoice lines…"}
                  />
                </div>
              ) : itemsQuery.error ? (
                <div className="rounded-2xl border border-rose-500/30 bg-rose-500/[0.06] p-4 text-xs text-rose-700 dark:text-rose-300">
                  {translateRpcError(itemsQuery.error as Error, isRtl ? "ar" : "en")}
                </div>
              ) : (
                <ReturnLinesGrid
                  lines={lines}
                  discountFactor={discountFactor}
                  isRtl={isRtl}
                  loading={itemsQuery.isFetching}
                  hasInvoice={Boolean(invoice)}
                  onQuantityChange={(key, qty) => setQuantities((cur) => ({ ...cur, [key]: qty }))}
                  onSoldLimitExceeded={(line) => toast.warning(soldLimitMessage(line, isRtl))}
                  onReturnAll={() => {
                    setQuantities(Object.fromEntries(lines.map((l) => [l.key, l.available])));
                    const limited = lines.filter((l) => (l.sold_after_purchase ?? 0) > 0);
                    if (limited.length > 0) {
                      toast.info(
                        isRtl
                          ? `تم بيع جزء من كمية ${limited.length === 1 ? `«${limited[0].name}»` : `${limited.length} أصناف`} في هذه الفاتورة؛ سُجّلت الكمية المتبقية فقط للإرجاع.`
                          : `Part of ${limited.length === 1 ? `"${limited[0].name}"` : `${limited.length} items`} on this invoice was already sold; only the remaining quantity was entered.`,
                      );
                    }
                  }}
                  onClearAll={() => setQuantities({})}
                  onExitForward={focusAfterLines}
                  onRequestInvoice={() =>
                    scopeRef.current
                      ?.querySelector<HTMLInputElement>("[data-return-invoice-picker]")
                      ?.focus()
                  }
                />
              )}
            </div>
          </div>

          {/* عمود القرار 360px */}
          <div className="px-1 pb-app-safe lg:h-full lg:min-h-0 lg:overflow-hidden lg:border-s lg:border-border/60 lg:px-2 lg:py-2">
            <ReturnSummaryPanel
              kind={kind}
              isRtl={isRtl}
              parties={parties}
              partyId={partyId}
              onPartyChange={handlePartyChange}
              date={returnDate}
              onDateChange={setReturnDate}
              dateError={validation.errors.returnDate ?? null}
              warehouseLabel={warehouseLabel}
              hasInvoice={Boolean(invoice)}
              lineCount={activeLines.length}
              totalQuantity={totals.quantity}
              subtotal={totals.subtotal}
              tax={totals.tax}
              total={totals.total}
              settlementView={settlementView}
              landedCost={
                landedCostAmount > 0
                  ? {
                      amount: landedCostAmount,
                      treatment: landedCostTreatment,
                      onTreatmentChange: setLandedCostTreatment,
                    }
                  : null
              }
              excessMode={excessMode}
              onExcessModeChange={setExcessMode}
              creditDisabled={isCashSupplierReturn}
              refundMethod={refundMethod}
              onRefundMethodChange={setRefundMethod}
              paymentSettlement={paymentSettlement}
              refundChannel={refundChannel}
              onPaymentSettlementChange={setPaymentSettlement}
              note={note}
              onNoteChange={setNote}
              submitting={saveMutation.isPending}
              canSubmit={validation.valid}
              blockingReason={validation.firstError ?? null}
              onSubmit={handleSubmit}
            />
          </div>
        </div>

        <OperationSuccessModal
          open={successOpen}
          onClose={() => setSuccessOpen(false)}
          operationId={lastSaved?.id}
          title={
            isSales
              ? isRtl
                ? "تم تسجيل مرتجع المبيعات بنجاح"
                : "Sales return posted"
              : isRtl
                ? "تم تسجيل مرتجع المشتريات بنجاح"
                : "Purchase return posted"
          }
          subtitle={
            lastSaved
              ? [
                  isRtl
                    ? `خُصم من الحساب: ${withCurrencySymbol(formatAmountNumber(lastSaved.reduce), currency)}`
                    : `Deducted from account: ${withCurrencySymbol(formatAmountNumber(lastSaved.reduce), currency)}`,
                  lastSaved.cashRefund > 0
                    ? isRtl
                      ? `${isSales ? "صُرف" : "قُبض"} نقداً/بنكياً: ${withCurrencySymbol(formatAmountNumber(lastSaved.cashRefund), currency)}`
                      : `Cash/bank: ${withCurrencySymbol(formatAmountNumber(lastSaved.cashRefund), currency)}`
                    : null,
                  lastSaved.partyCredit > 0
                    ? isRtl
                      ? `رصيد دائن: ${withCurrencySymbol(formatAmountNumber(lastSaved.partyCredit), currency)}`
                      : `Credit balance: ${withCurrencySymbol(formatAmountNumber(lastSaved.partyCredit), currency)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" • ")
              : undefined
          }
          amount={lastSaved?.total}
          currency={currency}
          referenceNumber={lastSaved?.number}
          customer={
            lastSaved?.partyId
              ? (() => {
                  const p = parties.find((x) => x.id === lastSaved.partyId);
                  return {
                    id: lastSaved.partyId,
                    name: lastSaved.partyName ?? p?.name ?? "—",
                    phone: p?.phone ?? null,
                    balance: Number(p?.balance ?? 0),
                  };
                })()
              : undefined
          }
          eventType={isSales ? "general_customer_notice" : "supplier_notice"}
          onPrint={() => {
            setSuccessOpen(false);
            setPrintOpen(true);
          }}
        />

        {lastSaved && (
          <LuxuryPrintPreviewModal
            open={printOpen}
            onClose={() => setPrintOpen(false)}
            doc={lastSaved.doc}
            documentType={isSales ? "sales_return" : "purchase_return"}
            title={
              isSales
                ? isRtl
                  ? "معاينة إشعار مرتجع المبيعات"
                  : "Sales return print preview"
                : isRtl
                  ? "معاينة إشعار مرتجع المشتريات"
                  : "Purchase return print preview"
            }
          />
        )}
      </div>
    </div>
  );
}

/** رسالة تقييد كمية مرتجع المشتريات بما تبقى بعد البيع. */
function soldLimitMessage(line: ReturnGridLine, isRtl: boolean): string {
  const decimals = Math.min(6, (String(line.step).split(".")[1] ?? "").length);
  const sold = (line.sold_after_purchase ?? 0).toFixed(decimals);
  const remaining = line.available.toFixed(decimals);
  return isRtl
    ? `تم بيع ${sold} ${line.unit_label} من «${line.name}» من هذه الفاتورة؛ لا يمكن إرجاع إلا الكمية المتبقية (${remaining} ${line.unit_label}).`
    : `${sold} ${line.unit_label} of "${line.name}" from this invoice were already sold; only the remaining ${remaining} ${line.unit_label} can be returned.`;
}
