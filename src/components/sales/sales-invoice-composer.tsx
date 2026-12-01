/**
 * Market-Hub ERP — Sales invoice, two selling modes on one screen.
 *
 * WHY THIS SCREEN EXISTS SEPARATELY FROM THE POS
 * ----------------------------------------------
 * The POS is a cashier till: it is built around a barcode scanner, a product
 * grid, keyboard shortcuts and a thermal receipt, and every one of those
 * assumptions is about a KNOWN product moving off a shelf. A milling counter is
 * a different act — the customer arrives with grain and negotiates a fee — and
 * trying to serve it from the till means either creating a throwaway "service
 * product" for every ticket (which pollutes the catalogue and destroys margin
 * reporting) or asking the operator to pretend a negotiation is a scan.
 *
 * So the two modes here are deliberately not two skins on one form:
 *
 *   POS mode     sells a known product; the operator supplies only a quantity,
 *                and price, tax and stock effect come from the catalogue.
 *   Ticket mode  sells a negotiated service; the operator supplies the terms —
 *                grain, grade, sacks, fee basis, extraction — and the line is
 *                posted with no product id, which the engine already records as
 *                AD_HOC_SERVICE with stock effect NONE.
 *
 * WHAT A TICKET IS NOT
 * --------------------
 * A ticket here is a SERVICE SALE: the mill earns a grinding fee and transfers
 * no ownership of any stock. A customer who deposits grain and later collects
 * flour is custody, not a sale, and is handled by the milling desk with its own
 * documents. Posting custody through a sale would push customer grain into the
 * mill's revenue — the one outcome the custody design exists to prevent.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ShoppingBag,
  Wrench,
  Plus,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Search,
  Receipt,
  FileText,
  ArrowUpDown,
  Warehouse as WarehouseIcon,
  User,
  SlidersHorizontal,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { useModules } from "@/lib/modules";
import { money } from "@/lib/format";
import { todayKey } from "@/lib/time/business-date";
import { toSystemDigits } from "@/lib/format-preferences";
import { toast } from "sonner";
import { printInvoice, type InvoiceTemplate } from "@/lib/invoice-print";
import type { InvoiceDoc } from "@/lib/pdf";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import { OperationSuccessModal } from "@/components/communication";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { UniversalPrintPreview } from "@/components/universal-print-preview";
import type { PrintRequest } from "@/lib/printing";
import {
  createSalesInvoice,
  fetchSellableProducts,
  lineTotal,
  type InvoiceLine,
  type PaymentMethod,
  type SellableProduct,
  type ServiceLineInput,
} from "@/lib/sales-invoice";
import { MILLING_BAG_SIZES } from "@/components/milling/milling-terms-fields";
import { usePaymentPanel } from "@/components/payments/payment-panel";
import { InvoiceProductFinder } from "@/components/sales/invoice-product-finder";
import { InvoiceLinesGrid, type UnitOption } from "@/components/sales/invoice-lines-grid";
import { InvoiceSummaryPanel } from "@/components/sales/invoice-summary-panel";
import { SectionSideNav } from "@/components/navigation/section-side-nav";
import { CustomerFormDialog } from "@/components/contacts/customer-form-dialog";
import {
  hasTrackedStock,
  isServiceProduct,
  newLineKey,
  type PosCartLine,
} from "@/components/sales/invoice-pos-types";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useAuth } from "@/lib/auth";
import { useNegativeSalesSetting } from "@/hooks/use-negative-sales-setting";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { PosBatchSelectorModal } from "@/components/batches/pos-batch-selector-modal";
import { useBatchSettings } from "@/hooks/use-batch-settings";
import {
  getPaymentMethodDefinition,
  paymentMethodLabel,
  toLegacyPaymentValue,
} from "@/lib/payments/payment-methods";

interface Warehouse {
  id: string;
  name: string;
  name_ar: string | null;
}

interface Customer {
  id: string;
  name: string;
  phone?: string | null;
  balance?: number;
  credit_limit?: number;
  /** P1-6: the seeded cash customer, which must never carry debt. */
  is_system?: boolean | null;
}

/**
 * The options a mill product can be sold in.
 *
 * A mill sells the same flour in a 10 kg bag and a 50 kg sack, and grinds to
 * different grades. The alternative to modelling that is creating a separate
 * product for every combination — "دقيق نمرة 1 شوال 50 كجم", "دقيق نمرة 1 كيس
 * 25 كجم" — which is exactly the catalogue pollution that makes margin reports
 * useless, and it means a new product for every future sack size.
 *
 * So the product stays one row and the SPECIFICATION travels with the sale
 * line. It is descriptive: it says what was sold, is printed on the invoice, and
 * does not fork stock or pricing into a phantom product.
 */
export interface ProductSpec {
  grainOrGrade: string;
  millingType: string;
  bagType: string;
  bagSizeKg: string;
}

/** أنماط الطحن التي قد يحملها بند بيع (وصفية فقط، لا تفصل مخزونًا). */
const MILLING_TYPES = [
  { value: "FLOUR_GRADE_1", ar: "دقيق نمرة 1 (فاخر)", en: "Flour grade 1" },
  { value: "FLOUR_GRADE_2", ar: "دقيق نمرة 2 (بر)", en: "Flour grade 2" },
  { value: "SEMOLINA", ar: "سمولينا", en: "Semolina" },
  { value: "BRAN", ar: "نخالة (ردة)", en: "Bran" },
] as const;

const SPEC_MILLING_TYPES = [
  { value: "", ar: "بدون طحن (صنف جاهز)", en: "No milling (ready item)" },
  ...MILLING_TYPES.map((m) => ({ value: m.value, ar: m.ar, en: m.en })),
];

const SPEC_BAG_TYPES = [
  { value: "شوال", ar: "شوال", en: "Sack" },
  { value: "كيس", ar: "كيس", en: "Bag" },
  { value: "صندوق", ar: "صندوق", en: "Box" },
  { value: "بالك", ar: "بالك (جرّة)", en: "Bulk" },
];

/** Renders a chosen specification as one readable line for the invoice. */
function specLabel(spec: ProductSpec, isRtl: boolean): string {
  const milling = SPEC_MILLING_TYPES.find((m) => m.value === spec.millingType);
  return [
    spec.grainOrGrade.trim(),
    milling && milling.value ? (isRtl ? milling.ar : milling.en) : "",
    `${spec.bagType} ${spec.bagSizeKg} ${isRtl ? "كجم" : "kg"}`,
  ]
    .filter(Boolean)
    .join(" • ");
}

export function SalesInvoiceComposer() {
  const { lang, t } = useI18n();
  const { hasRole, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  const { isModuleEnabled } = useModules();
  const isRtl = lang === "ar";
  const canViewCost =
    isPlatformAdmin ||
    isPlatformSuperadmin ||
    hasRole("owner") ||
    hasRole("manager") ||
    hasRole("accountant");
  const hasMultiWarehouse = isModuleEnabled("multi_warehouse");
  const { data: allowNegativeSales = false } = useNegativeSalesSetting();
  const { settings: batchSettings } = useBatchSettings();

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<SellableProduct[]>([]);
  /**
   * The seeded system cash customer (عميل نقدي, `customers.is_system`) — the one
   * party a walk-in sale is actually booked to.
   *
   * This screen used to leave the invoice with `customer_id = null` until the
   * operator picked someone, and the register then printed a made-up "عميل نقدي"
   * for it. That made a second, phantom cash customer that only existed in the
   * UI: the sale was invisible on the real cash account's statement, and any
   * remaining amount was refused because there was no customer to carry it.
   * The screen now uses the system row itself, selected by default, exactly as
   * the POS does.
   */
  const [cashCustomerId, setCashCustomerId] = useState("");
  const [customerId, setCustomerId] = useState("");

  //
  // Holds a CATALOGUE id (e.g. 'kuraimi_bank'), because that is what the picker
  // produces. It is converted to the stored ENUM value with toLegacyPaymentValue
  // at the point of submission, so the RPC contract never changes.
  const [paymentMethod, setPaymentMethod] = useState<string>("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [paid, setPaid] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentSplits, setPaymentSplits] = useState<
    { method: string; amount: number; payment_method_id: string; reference?: string }[]
  >([]);

  const [discount, setDiscount] = useState("");
  const [note, setNote] = useState("");
  /** تاريخ المستند — الافتراضي اليوم، ويمكن تعديله للفاتورة المؤجلة. */
  const [invoiceDate, setInvoiceDate] = useState(todayKey);

  // Document lines
  const [cart, setCart] = useState<PosCartLine[]>([]);
  const [focusLineKey, setFocusLineKey] = useState<string | null>(null);
  const [focusLineRequest, setFocusLineRequest] = useState(0);
  const [pendingBatch, setPendingBatch] = useState<{
    product: SellableProduct;
    uomId?: string;
  } | null>(null);
  const finderRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const { currencySymbol } = useCompanyCurrency();
  /** آخر نسخة من `submit`، حتى يصل إليها اختصار Ctrl+Enter دون إعادة تسجيل. */
  const submitRef = useRef<(() => Promise<void> | Promise<unknown>) | null>(null);

  const [lastInvoice, setLastInvoice] = useState<{
    id: string;
    number: string;
    total: number;
    paid: number;
    paymentMethod: string;
    doc: InvoiceDoc;
  } | null>(null);
  const [successModalOpen, setSuccessModalOpen] = useState(false);
  const [luxuryPreviewOpen, setLuxuryPreviewOpen] = useState(false);
  const [quotationRequest, setQuotationRequest] = useState<PrintRequest | null>(null);
  const [customerDialogOpen, setCustomerDialogOpen] = useState(false);

  /* ------------------------------------------------------------ loading */

  async function load() {
    setLoading(true);
    try {
      const [wsRes, csRes] = await Promise.allSettled([
        supabase.from("warehouses").select("id,name,name_ar").eq("is_active", true).order("name"),
        supabase
          .from("customers")
          .select("id,name,phone,balance,credit_limit,is_system")
          .eq("is_active", true)
          .order("name"),
      ]);

      const ws = (wsRes.status === "fulfilled" ? wsRes.value.data : null) ?? [];
      const cs = ((csRes.status === "fulfilled" ? csRes.value.data : null) ?? []) as Customer[];
      setWarehouses(ws as Warehouse[]);
      setCustomers(cs);
      const cash = cs.find((customer) => customer.is_system);
      if (cash) {
        setCashCustomerId(cash.id);
        // Default the party to the system cash customer without ever
        // overriding a customer the operator already chose.
        setCustomerId((current) => current || cash.id);
      }
      setWarehouseId((current) =>
        ws.some((w: any) => w.id === current) ? current : ((ws[0] as any)?.id ?? ""),
      );
    } finally {
      setLoading(false);
    }
  }

  const loadProducts = useCallback(
    async (warehouse: string) => {
      if (!warehouse) return;
      try {
        setProducts(await fetchSellableProducts(warehouse, isRtl ? "ar" : "en", canViewCost));
      } catch (err: any) {
        toast.error(err.message ?? (isRtl ? "تعذّر تحميل الأصناف" : "Failed to load products"));
        setProducts([]);
      }
    },
    [canViewCost, isRtl],
  );

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    void loadProducts(warehouseId);
  }, [warehouseId, loadProducts]);

  /* --------------------------------------------------------------- POS */

  /**
   * Picking an item appends a document line — it never bumps a quantity.
   *
   * A formal invoice is a list of what was delivered; a repeat item is a repeat
   * line the operator can price or describe separately. Silently merging would
   * hide a line from the printed document and make the two entries impossible
   * to tell apart. The same product sold twice stays two lines.
   */
  const addProduct = useCallback(
    (
      product: SellableProduct,
      requestedUomId?: string,
      selectedBatch?: { id: string; batch_number: string; expiry_date: string | null } | null,
      batchChoiceConfirmed = false,
    ) => {
      const selectedUom =
        product.sale_uoms?.find((uom) => uom.unit_id === requestedUomId) ??
        product.sale_uoms?.find((uom) => uom.unit_id === product.default_sales_uom_id) ??
        product.sale_uoms?.find((uom) => uom.is_default_sale);
      const selectedFactor = selectedUom?.factor_to_base ?? 1;
      const manualBatchRequired =
        product.tracking === "BATCH" &&
        (product.batch_dispatch_strategy === "MANUAL" ||
          batchSettings.dispatch_strategy === "MANUAL" ||
          batchSettings.enforce_batch_selection_on_pos);
      if (manualBatchRequired && !batchChoiceConfirmed) {
        if (!warehouseId) {
          toast.error(isRtl ? "اختر المستودع قبل اختيار دفعة الصرف" : "Select a warehouse first");
          return;
        }
        setPendingBatch({ product, uomId: requestedUomId });
        return;
      }
      if (hasTrackedStock(product) && !allowNegativeSales) {
        const reservedBase = cart
          .filter((line) => line.product.id === product.id)
          .reduce((sum, line) => sum + (Number(line.quantity) || 0) * (line.uomFactor ?? 1), 0);
        if (product.on_hand - reservedBase < selectedFactor) {
          toast.error(
            isRtl
              ? `المخزون المتاح لا يكفي لإضافة ${product.name}`
              : `Not enough stock to add ${product.name}`,
          );
          return;
        }
      }
      const lineKey = newLineKey();
      setFocusLineKey(lineKey);
      setFocusLineRequest((request) => request + 1);
      setCart((current) => [
        ...current,
        {
          key: lineKey,
          product,
          quantity: "1",
          unitPrice: String(selectedUom?.sale_price ?? product.sale_price ?? 0),
          uomId: selectedUom?.unit_id ?? product.unit_id,
          uomFactor: selectedFactor,
          uomLabel: selectedUom?.label ?? product.base_unit_label,
          quantityStep: selectedUom?.quantity_increment ?? 0.001,
          batchId: selectedBatch?.id ?? null,
          batchNumber: selectedBatch?.batch_number ?? null,
        },
      ]);
    },
    [allowNegativeSales, batchSettings, cart, isRtl, warehouseId],
  );

  function changeLineUom(index: number, unitId: string | null) {
    const line = cart[index];
    if (!line) return;
    const oldFactor = line.uomFactor && line.uomFactor > 0 ? line.uomFactor : 1;
    const unit = (line.product.sale_uoms ?? []).find((option) => option.unit_id === unitId);

    if (!unit || unitId === line.product.unit_id) {
      // الوحدة الأساسية: السعر الأساسي وعامل 1.
      const baseUnit = (line.product.sale_uoms ?? []).find(
        (option) => option.unit_id === line.product.unit_id,
      );
      const newFactor = baseUnit?.factor_to_base ?? 1;
      const rawQty = (Number(line.quantity || 0) * oldFactor) / newFactor;
      const nextQty = Math.max(1, Math.round(rawQty));

      updateLine(index, {
        uomId: line.product.unit_id,
        uomFactor: newFactor,
        uomLabel: baseUnit?.label ?? line.product.base_unit_label,
        quantity: String(nextQty),
        quantityStep: baseUnit?.quantity_increment ?? 1,
        unitPrice: String(baseUnit?.sale_price ?? line.product.sale_price ?? 0),
      });
      return;
    }

    const newFactor = unit.factor_to_base && unit.factor_to_base > 0 ? unit.factor_to_base : 1;
    const increment = Math.max(1, Math.round(unit.quantity_increment ?? 1));
    const rawQty = (Number(line.quantity || 0) * oldFactor) / newFactor;
    let nextQty = Math.max(increment, Math.round(rawQty));

    const reservedByOtherLines = cart.reduce(
      (sum, other, otherIndex) =>
        otherIndex === index || other.product.id !== line.product.id
          ? sum
          : sum + (Number(other.quantity) || 0) * (other.uomFactor ?? 1),
      0,
    );
    const availableForLine = Math.max(0, line.product.on_hand - reservedByOtherLines);
    const availableInNewUom = availableForLine / newFactor;

    if (hasTrackedStock(line.product) && !allowNegativeSales && nextQty > availableInNewUom) {
      if (availableInNewUom >= increment) {
        nextQty = Math.max(increment, Math.floor(availableInNewUom));
        toast.info(
          isRtl
            ? `تم ضبط الكمية إلى المتاح في المخزون (${nextQty} ${unit.label})`
            : `Quantity adjusted to available stock (${nextQty} ${unit.label})`,
        );
      } else {
        toast.error(
          isRtl
            ? `الكمية المتاحة في المخزون لا تكفي لوحدة ${unit.label}`
            : `Insufficient stock for ${unit.label}`,
        );
        return;
      }
    }

    updateLine(index, {
      uomId: unit.unit_id,
      uomFactor: newFactor,
      uomLabel: unit.label,
      quantity: String(nextQty),
      quantityStep: unit.quantity_increment,
      unitPrice: String(unit.sale_price),
    });
  }

  /** وحدات السطر: وحدات البيع المسجّلة + الأساسية، مع إبراز الحالية. */
  const unitOptionsFor = useCallback(
    (line: PosCartLine): UnitOption[] => {
      const base: UnitOption = {
        id: line.product.unit_id,
        label: line.product.base_unit_label || (isRtl ? "الوحدة الأساسية" : "Base unit"),
        factor: 1,
      };
      const sale = (line.product.sale_uoms ?? []).map((uom) => ({
        id: uom.unit_id,
        label: uom.label || uom.unit_id,
        factor: uom.factor_to_base,
      }));
      const all = [base, ...sale.filter((uom) => uom.id !== base.id)];
      const currentId = line.uomId ?? base.id;
      // الوحدة الحالية أولاً، فيظهر اسم الوحدة المختارة في أول القائمة دائمًا.
      return [
        ...all.filter((uom) => uom.id === currentId),
        ...all.filter((uom) => uom.id !== currentId),
      ];
    },
    [isRtl],
  );

  /**
   * Lines are identified by position, not by product id. Once a product can
   * appear twice with different specifications, removing "the flour line" by id
   * would remove every flour line at once.
   */
  function removeLine(index: number) {
    setCart((current) => current.filter((_, i) => i !== index));
  }

  function updateLine(index: number, patch: Partial<PosCartLine>) {
    const line = cart[index];
    if (
      line &&
      Object.prototype.hasOwnProperty.call(patch, "quantity") &&
      patch.quantity !== "" &&
      patch.quantity != null &&
      hasTrackedStock(line.product) &&
      !allowNegativeSales
    ) {
      const quantity = Number(patch.quantity);
      const reservedByOtherLines = cart.reduce(
        (sum, other, otherIndex) =>
          otherIndex === index || other.product.id !== line.product.id
            ? sum
            : sum + (Number(other.quantity) || 0) * (other.uomFactor ?? 1),
        0,
      );
      const requestedBase = quantity * (line.uomFactor ?? 1);
      const availableBase = line.product.on_hand - reservedByOtherLines;
      if (quantity > 0 && requestedBase > availableBase + 1e-8) {
        toast.error(
          isRtl
            ? `الكمية تتجاوز المتاح في المخزون (${Math.max(0, availableBase / (line.uomFactor ?? 1))})`
            : `Quantity exceeds available stock (${Math.max(0, availableBase / (line.uomFactor ?? 1))})`,
        );
        return;
      }
    }
    setCart((current) => current.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  /** Alt+↑/↓ — the order of lines is the order printed on the document. */
  function moveLine(index: number, direction: -1 | 1) {
    setCart((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function updateSpec(index: number, spec: ProductSpec) {
    setCart((current) => current.map((l, i) => (i === index ? { ...l, spec } : l)));
  }

  /** يضع المؤشر في حقل البحث — أول ما يفعله المستخدم، وبعد كل بند. */
  const focusFinder = useCallback(() => {
    const input = finderRef.current?.querySelector("input");
    input?.focus();
    input?.select();
  }, []);

  /**
   * اختصارات المستند — تُسجّل على الشاشة فقط، فلا تتعارض مع الكاشير.
   *   F2          حقل البحث عن صنف
   *   Ctrl+Enter  إصدار الفاتورة
   */
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target;
      const isEditing =
        target instanceof HTMLElement &&
        (target.isContentEditable || target.matches("input, textarea, select, [role='combobox']"));
      if (event.key === "/" && !isEditing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        focusFinder();
        return;
      }
      if (event.key === "F2") {
        event.preventDefault();
        focusFinder();
        return;
      }
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void submitRef.current?.();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [focusFinder]);

  /* ------------------------------------------------------------- totals */

  const lines: InvoiceLine[] = useMemo(
    () =>
      cart.map((l) => ({
        kind: "catalog" as const,
        product_id: l.product.id,
        // The specification rides on the line name so it is visible on the
        // printed invoice and in the register, rather than being lost the
        // moment the cashier closes the screen.
        name: l.spec ? `${l.product.name} — ${specLabel(l.spec, isRtl)}` : l.product.name,
        sku: l.product.sku,
        quantity: Number(l.quantity) || 0,
        unit_price: Number(l.unitPrice) || 0,
        tax_rate: Number(l.product.tax_rate) || 0,
        is_service: isServiceProduct(l.product),
        uom_id: l.uomId ?? null,
        unit_label: l.uomLabel ?? null,
        batch_id: l.batchId ?? null,
        batch_number: l.batchNumber ?? null,
      })),
    [cart, isRtl],
  );

  const subtotal = useMemo(
    () => Math.round(lines.reduce((s, l) => s + lineTotal(l), 0) * 100) / 100,
    [lines],
  );
  const discountN = Math.max(0, Number(discount) || 0);
  const total = Math.max(0, Math.round((subtotal - discountN) * 100) / 100);

  /**
   * The party the invoice is booked to — the selected party, defaulting to the
   * seeded system cash customer. It is what the submit path sends as
   * `customer_id` and what the shared payment rules evaluate (so the cash
   * customer is blocked from carrying debt).
   */
  const partyId = customerId;
  const selectedCustomer = customers.find((c) => c.id === partyId) || null;
  const isCashParty = Boolean(selectedCustomer?.is_system);

  // مزامنة حقل المبلغ المدفوع تلقائياً مع إجمالي الفاتورة في السداد النقدي / الفوري
  const prevSalesTotalRef = useRef(total);
  useEffect(() => {
    const isCredit = getPaymentMethodDefinition(paymentMethod)?.isCreditTerm;
    if (isCredit) {
      if (paid !== "0") setPaid("0");
    } else {
      // إذا كان الحقل فارغاً أو مساوياً للإجمالي السابق، يُعبأ تلقائياً بالقيمة الجديدة
      if (paid === "" || paid === String(prevSalesTotalRef.current)) {
        setPaid(total > 0 ? String(total) : "");
      }
    }
    prevSalesTotalRef.current = total;
  }, [total, paymentMethod]);

  // P1-4: the payment arithmetic is the shared panel's, not this screen's.
  const payment = usePaymentPanel({
    total,
    state: { method: paymentMethod, paidRaw: paid, customerId: partyId },
    customers,
  });
  const effectivePaid = payment.paid;
  const cashPaid = Math.max(0, payment.paid - payment.advanceApplied);
  const remaining = payment.remaining;

  /* ------------------------------------------------------------ submit */

  async function submit() {
    if (submitting) return;
    if (!warehouseId) {
      return toast.error(isRtl ? "يرجى اختيار المستودع أولاً" : "Select a warehouse first");
    }
    if (lines.length === 0) {
      return toast.error(isRtl ? "أضف بندًا واحدًا على الأقل" : "Add at least one line item");
    }
    if (total <= 0) {
      return toast.error(
        isRtl
          ? "إجمالي الفاتورة يجب أن يكون أكبر من صفر"
          : "Invoice total must be greater than zero",
      );
    }
    if (
      cart.some((line) => {
        const quantity = Number(line.quantity) || 0;
        const increment = line.quantityStep || 0.001;
        return (
          quantity <= 0 || Math.abs(quantity / increment - Math.round(quantity / increment)) > 1e-7
        );
      })
    ) {
      return toast.error(
        isRtl
          ? "تحقق من الكمية؛ يجب أن تطابق خطوة الوحدة المحددة"
          : "Check the quantity; it must follow the selected unit increment",
      );
    }
    if (remaining > 0 && !partyId) {
      return toast.error(
        isRtl
          ? "يرجى اختيار العميل لتسجيل المبلغ المتبقي كدين آجل"
          : "Select a customer so the unpaid balance can be recorded as debt",
      );
    }
    // The seeded cash customer is the walk-in party: it may settle any method
    // in full, but it can never carry a balance. On the cash party we simply
    // collect the whole amount in cash, so no debt is ever posted to it.
    if (remaining > 0 && isCashParty) {
      return toast.error(
        isRtl
          ? "العميل النقدي لا يحمل ديناً — حصّل كامل المبلغ أو اختر عميلاً مسجلاً"
          : "The cash customer cannot carry a balance — collect it in full or pick a registered customer",
      );
    }
    // The panel's rules (overpaid, debt on the cash customer, credit limit) are
    // the same ones the server enforces — fail here with the same sentence.
    if (!payment.isPayable) {
      return toast.error(
        payment.blockingReason ?? (isRtl ? "بيانات دفع غير صالحة" : "Invalid payment"),
      );
    }

    setSubmitting(true);
    try {
      const result = await createSalesInvoice({
        warehouseId,
        customerId: partyId || null,
        // تاريخ المستند كما اختاره المستخدم — وليس "الآن" دائمًا.
        saleDate: invoiceDate,
        paymentMethod: toLegacyPaymentValue(
          paymentSplits.length > 1 ? "split" : paymentMethod,
        ) as PaymentMethod,
        paid: cashPaid,
        discount: discountN,
        paymentSplits: paymentSplits.length > 1 ? paymentSplits : null,
        // The settlement trail (split allocation, transfer reference) belongs on
        // the document, not only in a screen state, so the receipt the customer
        // keeps can be re-read later.
        note:
          [
            paymentSplits.length > 1
              ? `[${isRtl ? "الدفع بأكثر من طريقة" : "Split"}: ${paymentSplits
                  .map(
                    (line) =>
                      `${paymentMethodLabel(line.method, isRtl ? "ar" : "en")}: ${money(line.amount)}`,
                  )
                  .join(" | ")}]`
              : "",
            paymentReference.trim()
              ? `${isRtl ? "مرجع الحوالة" : "Transfer ref"}: ${paymentReference.trim()}`
              : "",
            note,
          ]
            .filter(Boolean)
            .join(" — ") || undefined,
        lines,
        cashboxId: settlement.cashboxId || null,
        bankAccountId: settlement.bankAccountId || null,
        paymentMethodId: settlement.paymentMethodId || null,
        paymentReference: settlement.reference || null,
        chequeNumber: settlement.chequeNumber || null,
        chequeBank: settlement.chequeBank || null,
        chequeDueDate: settlement.chequeDueDate || null,
        chequeDrawer: settlement.chequeDrawer || null,
      });

      if (!result.ok) {
        toast.error(result.message ?? (isRtl ? "تعذّر إصدار الفاتورة" : "Failed to post invoice"));
        return;
      }

      // The name on the document is the party actually booked on the invoice —
      // never a second, made-up "عميل نقدي" when the real cash row exists.
      const customerName = selectedCustomer?.name || (isRtl ? "عميل نقدي" : "Walk-in");
      const warehouse = warehouses.find((w) => w.id === warehouseId);
      const actualTotal = result.total ?? total;
      const actualPaid = result.paid ?? effectivePaid;
      const actualRemaining = Math.max(0, actualTotal - actualPaid);

      const resolvedPaymentLabel =
        paymentSplits.length > 1
          ? isRtl
            ? "دفع بأكثر من طريقة"
            : "Split payment"
          : settlement.bankAccountName
            ? `${pmLabel(paymentMethod, isRtl)} (${settlement.bankAccountName})`
            : settlement.cashboxName
              ? `${pmLabel(paymentMethod, isRtl)} (${settlement.cashboxName})`
              : pmLabel(paymentMethod, isRtl);

      const doc: InvoiceDoc = {
        title: isRtl ? "فاتورة مبيعات" : "Sales Invoice",
        number: result.invoiceNumber ?? "",
        date: new Date().toISOString(),
        partyLabel: isRtl ? "العميل" : "Bill To",
        partyName: customerName,
        warehouse: hasMultiWarehouse
          ? isRtl
            ? warehouse?.name_ar || warehouse?.name
            : warehouse?.name
          : undefined,
        payment: resolvedPaymentLabel,
        status:
          actualRemaining > 0
            ? actualPaid > 0
              ? isRtl
                ? "جزئي"
                : "Partial"
              : isRtl
                ? "آجل"
                : "Unpaid"
            : isRtl
              ? "مدفوع"
              : "Paid",
        subtotal,
        tax: 0,
        discount: discountN,
        total: actualTotal,
        paid: actualPaid,
        lines: lines.map((l) => ({
          product: l.name,
          unit: l.kind === "catalog" ? l.unit_label || undefined : undefined,
          qty: Number(l.quantity),
          price: Number(l.unit_price),
          total: Math.round(lineTotal(l) * 100) / 100,
        })),
        company: undefined,
      };

      setLastInvoice({
        id: result.invoiceId ?? "",
        number: result.invoiceNumber ?? "",
        total: actualTotal,
        paid: actualPaid,
        paymentMethod: paymentSplits.length > 1 ? "split" : paymentMethod,
        doc,
      });
      setSuccessModalOpen(true);

      // Reset the form but keep the warehouse and the mode, so a counter that
      // serves several customers in a row does not re-select them each time.
      setCart([]);
      setPaid("");
      setPaymentSplits([]);
      if (paymentSplits.length > 1) {
        setPaymentMethod("cash");
        setSettlement({ method: "cash", paymentMethodId: "cash" });
      }
      setDiscount("");
      setNote("");
      setPaymentReference("");
      // The party stays selected so a counter can serve the next sale at once,
      // and the cursor returns to the item search for the next document.
      focusFinder();
    } catch (err: any) {
      toast.error(
        translateRpcError(
          err,
          isRtl ? "ar" : "en",
          isRtl ? "تعذّر إصدار الفاتورة" : "Failed to post invoice",
        ),
      );
    } finally {
      setSubmitting(false);
    }
  }
  submitRef.current = submit;

  function printLast(template: InvoiceTemplate) {
    if (!lastInvoice) return;
    printInvoice(
      lastInvoice.doc,
      template,
      {
        invoice: isRtl ? "فاتورة" : "Invoice",
        date: t("common.date"),
        billTo: isRtl ? "العميل" : "Bill To",
        warehouse: t("common.warehouse"),
        payment: isRtl ? "طريقة السداد" : "Payment",
        status: t("common.status"),
        product: isRtl ? "الصنف / البيان" : "Item",
        qty: t("common.qty"),
        price: t("common.price"),
        total: t("common.total"),
        subtotal: t("common.subtotal"),
        tax: t("common.tax"),
        discount: t("common.discount"),
        grandTotal: isRtl ? "الإجمالي الكلي" : "Grand Total",
        paid: isRtl ? "المسدد" : "Paid",
        balance: isRtl ? "المتبقي" : "Balance",
        thanks: isRtl ? "شكراً لتعاملكم معنا" : "Thank you for your business",
        poweredBy: "Vortex ERP",
      },
      isRtl,
    );
  }

  function openSalesQuotation() {
    if (cart.length === 0) {
      toast.error(isRtl ? "السلة فارغة" : "Sales cart is empty");
      return;
    }
    setQuotationRequest({
      doc: {
        docType: "quotation",
        title: isRtl ? "عرض سعر مبيعات" : "Sales Price Preview",
        number: isRtl ? "عرض سعر" : "QUOTE",
        date: invoiceDate,
        partyLabel: isRtl ? "العميل" : "Customer",
        partyName: selectedCustomer?.name ?? (isRtl ? "عميل نقدي" : "Cash customer"),
        status: isRtl ? "معاينة فقط" : "Preview only",
        currency: currencySymbol,
        subtotal,
        tax: 0,
        discount: discountN,
        total,
        paid: 0,
        balance: total,
        notes:
          note ||
          (isRtl ? "معاينة فقط — لا تسجل عملية بيع." : "Preview only; no sale is recorded."),
        lines: lines.map((line) => ({
          product: line.name,
          unit: line.kind === "catalog" ? line.unit_label || undefined : undefined,
          qty: Number(line.quantity) || 0,
          price: Number(line.unit_price) || 0,
          total: Math.round(lineTotal(line) * 100) / 100,
        })),
      },
      documentType: "quotation",
      rtl: isRtl,
    });
  }

  /* -------------------------------------------------------- render bits */

  const inputClass =
    "h-10 w-full rounded-xl border border-border/80 bg-surface px-3 text-sm text-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20";

  return (
    <div className="flex min-h-0 flex-1">
      {/* شريط التنقل الجانبي لصفحات قسم المبيعات */}
      <SectionSideNav section="sales" className="composer-side-nav" />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/*
{/*
       * ════════════════════════════════════════════════════════════════════
       *  مساحة المستند — ارتفاع الشاشة، بلا تمرير للصفحة
       * ════════════════════════════════════════════════════════════════════
       *  من lg وأعلى: عمودان يملاّن بقية الشاشة (`100dvh − الترويسة`)، ويتمرّر
       *  داخلهما فقط: البنود في عمودها، ولوحة القرار في عمودها. فيبقى حقل
       *  البحث وزر الإصدار والإجمالي في العين دائمًا — لا يخرج شيء عن الشاشة.
       *
       *  شريط الحالة فوق البنود يحمل (البنود • المجموع • المدفوع • المتبقي)
       *  في صف واحد رقيق بدل أربع بطاقات تأكل رأس الصفحة.
       */}
        {/*
         * حاوية الأدوات: تلتقط الارتفاع الحقيقي المتبقي (الشاشة − الترويسة −
         * حشوة المحتوى) بدل تخمينه برقم ثابت. المحتوى بداخلها `flex-1` ويُمرَّر
         * داخليًا فقط، فالنموذج بأكمله يسع الشاشة مهما كان طول الجدول.
         */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
          <div
            ref={rootRef}
            data-form-nav-scope
            dir={isRtl ? "rtl" : "ltr"}
            className="flex flex-col flex-1 min-h-0 overflow-visible lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:overflow-hidden gap-3 lg:gap-0"
          >
            {/* ───────────────────────────── عمود المستند */}
            <div className="flex min-w-0 flex-col gap-2 overflow-visible px-1 pb-app-safe lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-0">
              <div className="flex min-h-0 flex-1 flex-col overflow-visible lg:overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm">
                {/* ترويسة المستند */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-gradient-to-b from-muted/40 to-transparent px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="grid size-7 place-items-center rounded-lg border border-border/70 bg-surface text-primary">
                      <FileText className="size-3.5" />
                    </span>
                    <h2 className="text-xs font-bold text-foreground">
                      {isRtl ? "بنود المستند" : "Document lines"}
                    </h2>
                    <span className="rounded-full border border-border/70 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                      {toSystemDigits(cart.length)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {lastInvoice?.number && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={() => setLuxuryPreviewOpen(true)}
                        className="inline-flex items-center gap-1 rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary transition hover:bg-primary/20"
                        title={isRtl ? "معاينة آخر فاتورة صدرت" : "Preview last invoice"}
                      >
                        <Receipt className="size-3" />
                        <span>
                          {isRtl ? "آخر فاتورة:" : "Last:"} #{toSystemDigits(lastInvoice.number)}
                        </span>
                      </button>
                    )}
                    {hasMultiWarehouse && warehouses.length > 1 && (
                      <select
                        value={warehouseId}
                        onChange={(e) => setWarehouseId(e.target.value)}
                        data-form-nav
                        aria-label={t("common.warehouse")}
                        className="rounded-md border border-border/70 bg-surface px-1.5 py-0.5 text-[11px] text-foreground outline-none focus:border-primary"
                      >
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {isRtl ? w.name_ar || w.name : w.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                {/* البحث + البنود — الجسم الوحيد الذي يتمرّر */}
                <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3">
                  <div ref={finderRef} className="shrink-0">
                    <InvoiceProductFinder
                      products={products}
                      isRtl={isRtl}
                      allowNegativeSales={allowNegativeSales}
                      disabled={loading}
                      onPick={addProduct}
                      onTabForward={() =>
                        // Tab من البحث يقفز إلى أول خلية كمية في الجدول مباشرة.
                        rootRef.current
                          ?.querySelector<HTMLInputElement>("[data-line-grid] input")
                          ?.focus()
                      }
                    />
                  </div>

                  <div
                    className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar"
                    data-line-grid
                  >
                    {loading ? (
                      <div className="flex min-h-[220px] items-center justify-center gap-3 rounded-xl border border-border/70 bg-surface/50 text-muted-foreground">
                        <Loader2 className="size-5 animate-spin text-primary" />
                        <span className="text-sm">
                          {isRtl ? "جارٍ تحميل الأصناف…" : "Loading items…"}
                        </span>
                      </div>
                    ) : (
                      <InvoiceLinesGrid
                        lines={cart}
                        focusLineKey={focusLineKey}
                        focusLineRequest={focusLineRequest}
                        isRtl={isRtl}
                        onUpdate={updateLine}
                        unitOptionsFor={unitOptionsFor}
                        onUnitChange={changeLineUom}
                        onRemove={removeLine}
                        onMove={moveLine}
                        onAppend={focusFinder}
                        onRequestAdd={focusFinder}
                        onExitForward={() =>
                          // Enter بعد آخر بند: إلى عمود القرار (المدفوع) بلا فأرة.
                          rootRef.current
                            ?.querySelector<HTMLElement>("[data-party-picker='customer']")
                            ?.focus()
                        }
                      />
                    )}
                  </div>

                  <p className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[9px] text-muted-foreground">
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">↑↓</kbd>
                      {isRtl ? "بين البنود" : "lines"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">↵</kbd>
                      {isRtl ? "الخلية التالية" : "next cell"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">Alt</kbd>
                      <ArrowUpDown className="size-2.5" />
                      {isRtl ? "ترتيب" : "reorder"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">Tab</kbd>
                      {isRtl ? "إلى السداد" : "to payment"}
                    </span>
                  </p>
                </div>
              </div>
            </div>

            {/* ───────────────────────────── لوحة القرار */}
            <div className="w-full shrink-0 overflow-visible pb-24 lg:pb-0 lg:h-full lg:min-h-0 lg:overflow-hidden lg:sticky lg:top-0 bg-background/95">
              <div data-summary-panel className="h-full min-h-0 flex flex-col">
                <InvoiceSummaryPanel
                  isRtl={isRtl}
                  customers={customers}
                  cashCustomerId={cashCustomerId}
                  customerId={customerId}
                  onCustomerChange={setCustomerId}
                  paymentMethod={paymentMethod}
                  onPaymentMethodChange={(method) => {
                    setPaymentSplits([]);
                    setPaymentMethod(method);
                    if (getPaymentMethodDefinition(method)?.isCreditTerm) {
                      setPaid("0");
                    } else {
                      setPaid(total > 0 ? String(total) : "");
                    }
                  }}
                  settlement={settlement}
                  onSettlementChange={setSettlement}
                  paid={paid}
                  onPaidChange={setPaid}
                  subtotal={subtotal}
                  discount={discount}
                  onDiscountChange={setDiscount}
                  total={total}
                  effectivePaid={effectivePaid}
                  advanceApplied={payment.advanceApplied}
                  remaining={remaining}
                  change={payment.change}
                  date={invoiceDate}
                  onDateChange={setInvoiceDate}
                  warehouseLabel={
                    (warehouses.find((w) => w.id === warehouseId)?.name_ar ||
                      warehouses.find((w) => w.id === warehouseId)?.name ||
                      (isRtl ? "المستودع الرئيسي" : "Main warehouse")) as string
                  }
                  remainingError={
                    remaining > 0
                      ? payment.isPayable
                        ? isCashParty
                          ? isRtl
                            ? "العميل النقدي لا يحمل ديناً — حصّل كامل المبلغ أو اختر عميلاً مسجلاً."
                            : "The cash customer cannot carry a balance — collect in full or pick a registered customer."
                          : isRtl
                            ? "سيُسجَّل المتبقي ديناً على العميل المختار."
                            : "The remainder will be recorded as customer debt."
                        : (payment.blockingReason ?? null)
                      : null
                  }
                  lineCount={lines.length}
                  totalQuantity={cart.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0)}
                  onNewCustomer={() => setCustomerDialogOpen(true)}
                  submitting={submitting}
                  canSubmit={lines.length > 0 && total > 0 && payment.isPayable}
                  onSubmit={() => void submit()}
                  onPreviewQuotation={openSalesQuotation}
                  note={note}
                  onNoteChange={setNote}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-border/80 bg-card/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] shadow-[0_-8px_24px_rgba(0,0,0,0.12)] backdrop-blur lg:hidden">
          <div className="min-w-0 flex-1">
            <span className="block text-[10px] text-muted-foreground">
              {isRtl ? "إجمالي الفاتورة" : "Invoice total"}
            </span>
            <span className="block truncate font-mono text-base font-black tabular-nums text-foreground">
              {toSystemDigits(money(total))}
            </span>
          </div>
          <button
            type="button"
            data-mobile-summary-submit
            data-form-nav
            onClick={() => void submit()}
            disabled={lines.length === 0 || total <= 0 || !payment.isPayable || submitting}
            className="inline-flex h-11 min-w-44 shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground shadow-md shadow-primary/20 transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
          >
            {submitting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CheckCircle2 className="size-4" />
            )}
            <span>{isRtl ? "إصدار الفاتورة" : "Post invoice"}</span>
          </button>
        </div>

        {pendingBatch && (
          <PosBatchSelectorModal
            open
            onOpenChange={(open) => {
              if (!open) setPendingBatch(null);
            }}
            productId={pendingBatch.product.id}
            productName={pendingBatch.product.name}
            warehouseId={warehouseId}
            dispatchStrategy={pendingBatch.product.batch_dispatch_strategy}
            onSelectBatch={(batch) => {
              const pending = pendingBatch;
              if (!pending) return;
              addProduct(pending.product, pending.uomId, batch, true);
              setPendingBatch(null);
            }}
          />
        )}

        <CustomerFormDialog
          open={customerDialogOpen}
          onClose={() => setCustomerDialogOpen(false)}
          onSaved={(newCust) => {
            setCustomers((prev) => [...prev, newCust]);
            setCustomerId(newCust.id);
            setCustomerDialogOpen(false);
            toast.success(`تمت إضافة واختيار العميل: ${newCust.name}`);
          }}
        />

        {quotationRequest && (
          <UniversalPrintPreview
            open
            onOpenChange={(open) => {
              if (!open) setQuotationRequest(null);
            }}
            request={quotationRequest}
            title={isRtl ? "معاينة عرض سعر المبيعات" : "Sales price preview"}
            rtl={isRtl}
          />
        )}

        <OperationSuccessModal
          open={successModalOpen}
          onClose={() => setSuccessModalOpen(false)}
          title={isRtl ? "تم إصدار الفاتورة بنجاح" : "Invoice Issued Successfully"}
          amount={lastInvoice?.total}
          referenceNumber={lastInvoice?.number}
          customer={
            selectedCustomer
              ? {
                  id: selectedCustomer.id,
                  name: selectedCustomer.name,
                  phone: selectedCustomer.phone,
                  balance: Number(selectedCustomer.balance ?? 0),
                }
              : null
          }
          invoice={
            lastInvoice
              ? {
                  id: lastInvoice.id,
                  invoiceNumber: lastInvoice.number,
                  date: todayKey(),
                  subtotal: lastInvoice.total,
                  total: lastInvoice.total,
                  paid: lastInvoice.paid,
                  remaining: Math.max(0, lastInvoice.total - lastInvoice.paid),
                  linesCount: lastInvoice.doc.lines.length,
                  lines: lastInvoice.doc.lines.map((line) => ({
                    name: line.product,
                    quantity: line.qty,
                    unit: line.unit || null,
                    total: line.total,
                  })),
                }
              : null
          }
          payment={
            lastInvoice?.doc.payment
              ? {
                  receiptNumber: lastInvoice.number,
                  date: lastInvoice.doc.date,
                  amount: lastInvoice.paid,
                  method: lastInvoice.paymentMethod,
                  methodId: lastInvoice.paymentMethod,
                  remainingBalance: Math.max(0, lastInvoice.total - lastInvoice.paid),
                }
              : null
          }
          eventType="invoice_created"
          onPrint={() => {
            setSuccessModalOpen(false);
            setLuxuryPreviewOpen(true);
          }}
          onViewDocument={() => {
            setSuccessModalOpen(false);
            setLuxuryPreviewOpen(true);
          }}
        />

        {lastInvoice && (
          <LuxuryPrintPreviewModal
            open={luxuryPreviewOpen}
            onClose={() => setLuxuryPreviewOpen(false)}
            doc={lastInvoice.doc}
            documentType="customer_invoice"
            title={isRtl ? "معاينة وطباعة الفاتورة" : "Invoice Print Preview"}
            customerPhone={selectedCustomer?.phone || undefined}
            customerName={selectedCustomer?.name || undefined}
          />
        )}
      </div>
    </div>
  );
}
function pmLabel(method: string, isRtl: boolean): string {
  // Reads the catalogue instead of a local map, so a method added to the
  // catalogue is labelled correctly here without touching this file.
  return paymentMethodLabel(method, isRtl ? "ar" : "en");
}
