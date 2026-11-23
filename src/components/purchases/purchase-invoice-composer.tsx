import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckCircle2,
  FileText,
  Loader2,
  Printer,
  Receipt,
  ShoppingBag,
  SlidersHorizontal,
  Truck,
  Warehouse as WarehouseIcon,
  X,
} from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { formatUnitLabel } from "@/lib/unit-label";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { toast } from "sonner";
import { printInvoice, type InvoiceTemplate } from "@/lib/invoice-print";
import type { InvoiceDoc } from "@/lib/pdf";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { UniversalPrintPreview } from "@/components/universal-print-preview";
import { playSuccessChime } from "@/lib/communication/audio";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { WarehousePicker, type WarehouseOption } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { SupplierFormDialog } from "@/components/contacts/supplier-form-dialog";
import { toLegacyPaymentValue, paymentMethodLabel } from "@/lib/payments/payment-methods";
import { createPurchaseFn } from "@/functions/purchasing/create-purchase";
import type { PrintRequest } from "@/lib/printing";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { SectionSideNav } from "@/components/navigation/section-side-nav";
import {
  PurchaseProductFinder,
  type PurchasableProduct,
  type PurchasableUom,
} from "./purchase-product-finder";
import { PurchaseLinesGrid, type PurchaseCartLine, type UnitOption } from "./purchase-lines-grid";
import { PurchaseSummaryPanel, type SummarySupplier } from "./purchase-summary-panel";
import {
  LandedCostVoucherDialog,
  type PreselectedInvoiceInfo,
} from "./landed-cost-voucher-dialog";

interface SavedPurchaseInvoice {
  id: string;
  number: string;
  total: number;
  doc: InvoiceDoc;
}

export function PurchaseInvoiceComposer() {
  const { lang, t } = useI18n();
  const isRtl = lang === "ar";
  const navigate = useNavigate();
  const scopeRef = useFormNavigationScope<HTMLDivElement>();
  const finderRef = useRef<HTMLDivElement>(null);

  // States
  const [suppliers, setSuppliers] = useState<SummarySupplier[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [products, setProducts] = useState<PurchasableProduct[]>([]);
  const [cart, setCart] = useState<PurchaseCartLine[]>([]);
  const [focusLineKey, setFocusLineKey] = useState<string | null>(null);
  const [focusLineRequest, setFocusLineRequest] = useState(0);

  // Payment & Details
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({ method: "cash" });
  const [paid, setPaid] = useState("");
  const [discount, setDiscount] = useState("");
  const [note, setNote] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Dialogs & Modals
  const [supplierDialogOpen, setSupplierDialogOpen] = useState(false);
  const [warehouseDialogOpen, setWarehouseDialogOpen] = useState(false);
  const [successModalOpen, setSuccessModalOpen] = useState(false);
  const [luxuryPreviewOpen, setLuxuryPreviewOpen] = useState(false);
  const [landedCostOpen, setLandedCostOpen] = useState(false);
  const [landedCostInvoiceForLast, setLandedCostInvoiceForLast] = useState<PreselectedInvoiceInfo | null>(null);
  const [lastInvoice, setLastInvoice] = useState<SavedPurchaseInvoice | null>(null);
  const [quoteRequest, setQuoteRequest] = useState<PrintRequest | null>(null);

  // Loading
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Load Data
  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [suppliersRes, whRes] = await Promise.all([
        supabase
          .from("suppliers")
          .select("id, name, phone, balance, is_system")
          .eq("is_active", true)
          .order("name")
          .limit(1000),
        supabase
          .from("warehouses")
          .select("id, name, name_ar")
          .eq("is_active", true)
          .order("name")
          .limit(200),
      ]);
      const productsRes = (await (supabase as any)
        .from("products")
        .select(
          "id, name, name_ar, sku, barcode, unit_id, cost_price, sale_price, tax_rate, tracking, unit:units!products_unit_id_fkey(short_name, name, name_ar)",
        )
        .eq("is_active", true)
        .eq("is_custody_item", false)
        .eq("is_purchasable", true)
        .order("name")
        .limit(1000)) as unknown as {
        data: Array<Record<string, unknown>> | null;
        error: { message: string } | null;
      };

      if (suppliersRes.error) throw suppliersRes.error;
      if (whRes.error) throw whRes.error;
      if (productsRes.error) throw productsRes.error;

      const supplierRows = (suppliersRes.data ?? []) as SummarySupplier[];
      setSuppliers(supplierRows);
      if (!supplierId && supplierRows.length) {
        const cashSupplier = supplierRows.find((s) => s.is_system) || supplierRows[0];
        setSupplierId(cashSupplier.id);
      }

      const whRows = (whRes.data ?? []) as WarehouseOption[];
      setWarehouses(whRows);
      if (!warehouseId && whRows.length) {
        setWarehouseId(whRows[0].id);
      }

      // Fetch product UOMs and company costs
      const rawProducts = (productsRes.data ?? []) as any[];
      const pIds = rawProducts.map((p) => p.id);

      const uomMap = new Map<string, PurchasableUom[]>();
      const baseCosts = new Map<string, number>();

      if (pIds.length > 0) {
        const [uomsRes, companyItemsRes] = await Promise.all([
          (supabase as any)
            .from("product_uoms")
            .select(
              "id, product_id, unit_id, factor_to_base, quantity_increment, can_purchase, is_default_purchase, unit:units!product_uoms_unit_id_fkey(short_name, name, name_ar)",
            )
            .in("product_id", pIds)
            .eq("is_active", true),
          (supabase as any)
            .from("company_items")
            .select("item_id, default_cost")
            .eq("company_id", 1)
            .eq("is_active", true)
            .in("item_id", pIds),
        ]);

        if (companyItemsRes.data) {
          for (const item of companyItemsRes.data) {
            if (item.default_cost != null) {
              baseCosts.set(item.item_id, Number(item.default_cost));
            }
          }
        }

        if (uomsRes.data && !uomsRes.error) {
          const uomList = uomsRes.data as any[];
          const uomIds = uomList.map((u) => u.id);

          const [pricesRes, barcodesRes] = uomIds.length
            ? await Promise.all([
                (supabase as any)
                  .from("product_uom_prices")
                  .select("product_uom_id, purchase_price")
                  .in("product_uom_id", uomIds)
                  .eq("company_id", 1),
                (supabase as any)
                  .from("product_uom_barcodes")
                  .select("product_uom_id, barcode")
                  .in("product_uom_id", uomIds),
              ])
            : [{ data: [] }, { data: [] }];

          const priceByUom = new Map<string, number>();
          for (const p of pricesRes.data ?? []) {
            if (p.purchase_price != null)
              priceByUom.set(p.product_uom_id, Number(p.purchase_price));
          }

          const barcodesByUom = new Map<string, string[]>();
          for (const b of barcodesRes.data ?? []) {
            const arr = barcodesByUom.get(b.product_uom_id) ?? [];
            arr.push(b.barcode);
            barcodesByUom.set(b.product_uom_id, arr);
          }

          for (const row of uomList) {
            if (row.can_purchase === false) continue;
            const bCost = baseCosts.get(row.product_id) ?? 0;
            const factor = Number(row.factor_to_base) || 1;
            const list = uomMap.get(row.product_id) ?? [];
            const unit = row.unit;
            list.push({
              unit_id: row.unit_id,
              factor_to_base: factor,
              cost_price: priceByUom.get(row.id) ?? bCost * factor,
              quantity_increment: Number(row.quantity_increment) || 1,
              label: unit
                ? formatUnitLabel(
                    isRtl ? unit.name_ar || unit.name : unit.name || unit.name_ar,
                    unit.short_name,
                  )
                : "",
              is_default_purchase: row.is_default_purchase === true,
              barcodes: barcodesByUom.get(row.id) ?? [],
            });
            uomMap.set(row.product_id, list);
          }
        }
      }

      // Map to PurchasableProduct
      const purchasableProducts: PurchasableProduct[] = rawProducts.map((p) => {
        const uoms = uomMap.get(p.id) ?? [];
        const baseCost = baseCosts.get(p.id) ?? Number(p.cost_price || 0);
        const baseUnitLabel = p.unit
          ? p.unit.short_name ||
            (isRtl ? p.unit.name_ar || p.unit.name : p.unit.name || p.unit.name_ar)
          : null;
        const defaultUom = uoms.find((u) => u.is_default_purchase) ?? uoms[0];

        return {
          id: p.id,
          sku: p.sku,
          barcode: p.barcode,
          name: (isRtl ? p.name_ar || p.name : p.name || p.name_ar) as string,
          cost_price: defaultUom?.cost_price ?? baseCost,
          base_cost_price: baseCost,
          tax_rate: Number(p.tax_rate || 0),
          unit_id: p.unit_id,
          item_class: p.item_class,
          on_hand: 0,
          base_unit_label: baseUnitLabel,
          purchase_uoms: uoms,
          default_purchase_uom_id: defaultUom?.unit_id ?? p.unit_id,
          default_purchase_factor: defaultUom?.factor_to_base ?? 1,
          default_unit_label: defaultUom?.label ?? baseUnitLabel,
          tracking: p.tracking,
        };
      });

      setProducts(purchasableProducts);
    } catch (err: any) {
      console.error(err);
      toast.error(isRtl ? "تعذر تحميل بيانات الفاتورة" : "Failed to load purchase data");
    } finally {
      setLoading(false);
    }
  }, [isRtl, supplierId, warehouseId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Focus finder
  const focusFinder = useCallback(() => {
    const input = finderRef.current?.querySelector("input");
    input?.focus();
    input?.select();
  }, []);

  // Slash focuses product search; F2 remains available as a secondary shortcut.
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
        void handleSubmit();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  // Calculate Totals
  const subtotal = useMemo(() => {
    return (
      Math.round(
        cart.reduce((sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0) *
          100,
      ) / 100
    );
  }, [cart]);

  const discountNum = Math.max(0, Number(discount) || 0);
  const total = Math.max(0, Math.round((subtotal - discountNum) * 100) / 100);

  const isCredit = paymentMethod === "credit";
  const paidNum = isCredit ? 0 : paid === "" ? total : Math.max(0, Number(paid) || 0);
  const remaining = Math.max(0, Math.round((total - paidNum) * 100) / 100);
  const totalQuantity = useMemo(() => {
    return cart.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
  }, [cart]);

  // مزامنة حقل المبلغ المدفوع تلقائياً مع إجمالي الفاتورة
  const prevPurchaseTotalRef = useRef(total);
  useEffect(() => {
    if (paymentMethod === "credit") {
      if (paid !== "0") setPaid("0");
    } else {
      if (paid === "" || paid === String(prevPurchaseTotalRef.current)) {
        setPaid(total > 0 ? String(total) : "");
      }
    }
    prevPurchaseTotalRef.current = total;
  }, [total, paymentMethod]);

  // Adding product to cart
  const handlePickProduct = useCallback(
    (product: PurchasableProduct, uomId?: string) => {
      const uom = uomId
        ? product.purchase_uoms.find((u) => u.unit_id === uomId)
        : (product.purchase_uoms.find((u) => u.is_default_purchase) ??
          product.purchase_uoms.find((u) => u.unit_id === product.default_purchase_uom_id) ??
          product.purchase_uoms.find((u) => u.unit_id === product.unit_id) ??
          product.purchase_uoms[0]);
      const factor = uom?.factor_to_base ?? product.default_purchase_factor ?? 1;
      const uomLabel = uom?.label ?? product.default_unit_label ?? product.base_unit_label ?? "";
      const baseCost = Number(product.cost_price || product.base_cost_price || 0);
      const price =
        uom?.cost_price && uom.cost_price > 0
          ? uom.cost_price
          : baseCost > 0
            ? Math.round(baseCost * factor * 100) / 100
            : 0;
      const targetUomId = uom?.unit_id ?? product.default_purchase_uom_id ?? product.unit_id;
      const existingLine = cart.find(
        (line) => line.product.id === product.id && line.uomId === targetUomId,
      );
      const lineKey = existingLine?.lineKey ?? `${product.id}-${targetUomId ?? "base"}-${Date.now()}`;
      setFocusLineKey(lineKey);
      setFocusLineRequest((request) => request + 1);

      setCart((prev) => {
        const existingIndex = prev.findIndex(
          (line) => line.product.id === product.id && line.uomId === targetUomId,
        );
        if (existingIndex >= 0) {
          const next = [...prev];
          const curr = next[existingIndex];
          next[existingIndex] = { ...curr, quantity: (Number(curr.quantity) || 0) + 1 };
          return next;
        }

        const newLine: PurchaseCartLine = {
          lineKey,
          product,
          quantity: 1,
          unitPrice: price,
          uomId: targetUomId,
          uomFactor: factor,
          uomLabel,
          quantityIncrement: uom?.quantity_increment ?? 1,
        };
        return [...prev, newLine];
      });
    },
    [cart],
  );

  // Update line
  const handleUpdateLine = useCallback((index: number, patch: Partial<PurchaseCartLine>) => {
    setCart((prev) => {
      const next = [...prev];
      if (next[index]) {
        next[index] = { ...next[index], ...patch };
      }
      return next;
    });
  }, []);

  // Remove line
  const handleRemoveLine = useCallback((index: number) => {
    setCart((prev) => prev.filter((_, i) => i !== index));
  }, []);

  // Move line
  const handleMoveLine = useCallback((index: number, direction: -1 | 1) => {
    setCart((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  }, []);

  // Unit change
  const handleUnitChange = useCallback((index: number, uomId: string | null) => {
    setCart((prev) => {
      const line = prev[index];
      if (!line) return prev;
      const uom = line.product.purchase_uoms.find((u) => u.unit_id === uomId);
      const factor = uom?.factor_to_base ?? 1;
      const baseCost = Number(line.product.cost_price || line.product.base_cost_price || 0);
      const price =
        uom?.cost_price && uom.cost_price > 0
          ? uom.cost_price
          : baseCost > 0
            ? Math.round(baseCost * factor * 100) / 100
            : 0;
      const uomLabel =
        uom?.label ?? line.product.default_unit_label ?? line.product.base_unit_label ?? "";

      const next = [...prev];
      next[index] = {
        ...line,
        uomId,
        uomFactor: factor,
        uomLabel,
        unitPrice: price,
        quantityIncrement: uom?.quantity_increment ?? 1,
      };
      return next;
    });
  }, []);

  // Unit options for line
  const unitOptionsForLine = useCallback(
    (line: PurchaseCartLine): UnitOption[] => {
      const baseLabel = line.product.base_unit_label || (isRtl ? "وحدة الأساس" : "Base unit");
      const list: UnitOption[] = [
        {
          id: line.product.unit_id,
          label: baseLabel,
          factor: 1,
          price: line.product.cost_price,
          quantityIncrement: 1,
        },
      ];
      for (const uom of line.product.purchase_uoms) {
        if (uom.unit_id && uom.unit_id !== line.product.unit_id) {
          list.push({
            id: uom.unit_id,
            label: uom.label,
            factor: uom.factor_to_base,
            price: uom.cost_price,
            quantityIncrement: uom.quantity_increment,
          });
        }
      }
      return list;
    },
    [isRtl],
  );

  // Selected supplier & warehouse objects
  const selectedSupplier = suppliers.find((s) => s.id === supplierId);
  const selectedWarehouse = warehouses.find((w) => w.id === warehouseId);
  const cashSupplier = suppliers.find((s) => s.is_system);

  // Submit purchase
  const handleSubmit = async () => {
    if (submitting) return;
    if (!warehouseId) {
      return toast.error(isRtl ? "يرجى اختيار المستودع أولاً" : "Select a warehouse first");
    }
    if (!supplierId) {
      return toast.error(isRtl ? "يرجى اختيار المورد أولاً" : "Select a supplier first");
    }
    if (cart.length === 0) {
      return toast.error(isRtl ? "أضف بندًا واحدًا على الأقل للفاتورة" : "Add at least one item");
    }

    // Validation
    for (let i = 0; i < cart.length; i++) {
      const l = cart[i];
      const q = Number(l.quantity) || 0;
      const p = Number(l.unitPrice) || 0;
      if (q <= 0) {
        return toast.error(
          isRtl
            ? `الكمية غير صحيحة للبند: ${l.product.name}`
            : `Invalid quantity for: ${l.product.name}`,
        );
      }
      if (p < 0) {
        return toast.error(
          isRtl
            ? `السعر غير صالح للبند: ${l.product.name}`
            : `Invalid price for: ${l.product.name}`,
        );
      }
      if (l.product.tracking === "BATCH" && !l.batchNumber?.trim()) {
        return toast.error(
          isRtl
            ? `يرجى إدخال رقم الدفعة للصنف: ${l.product.name}`
            : `Enter batch number for: ${l.product.name}`,
        );
      }
    }

    if (discountNum > subtotal) {
      return toast.error(
        isRtl ? "مبلغ الخصم أكبر من إجمالي الفاتورة" : "Discount cannot exceed subtotal",
      );
    }

    if (remaining > 0 && selectedSupplier?.is_system) {
      return toast.error(
        isRtl
          ? "المورد النقدي لا يحمل ديناً — ادفع كامل المبلغ أو اختر مورداً مسجلاً"
          : "Cash supplier cannot carry debt — pay in full or pick a registered supplier",
      );
    }

    setSubmitting(true);
    try {
      // المرحلة 13.2: نفس الذرّية عبر server function بدل RPC (create_purchase سابقًا).
      let purchaseId: string;
      try {
        purchaseId = (
          await createPurchaseFn({
            data: {
              warehouseId,
              supplierId,
              paymentMethod: toLegacyPaymentValue(paymentMethod),
              paid: paidNum,
              discount: discountNum,
              note: note || null,
              items: cart.map((l) => ({
                productId: l.product.id,
                quantity: Number(l.quantity) || 0,
                unitCost: Number(l.unitPrice) || 0,
                uomId: l.uomId,
                taxRate: Number(l.product.tax_rate) || 0,
                batchNumber: l.batchNumber?.trim() || null,
                expiryDate: l.expiryDate || null,
              })),
            },
          })
        ).invoiceId;
      } catch (fnErr: any) {
        throw new Error(
          translateRpcError(
            fnErr,
            isRtl ? "ar" : "en",
            isRtl ? "تعذر تسجيل فاتورة المشتريات" : "Failed to record purchase invoice",
          ),
        );
      }

      // Optional settlement metadata update
      if (
        settlement.cashboxId ||
        settlement.bankAccountId ||
        settlement.reference ||
        settlement.paymentMethodId
      ) {
        await (supabase.from("purchase_invoices") as any)
          .update({
            cashbox_id: settlement.cashboxId || null,
            bank_account_id: settlement.bankAccountId || null,
            payment_reference: settlement.reference || settlement.paymentReference || null,
            payment_method_id: settlement.paymentMethodId || paymentMethod,
          })
          .eq("id", purchaseId);
      }

      // Fetch created invoice number
      const { data: invoiceRow } = await (supabase.from("purchase_invoices") as any)
        .select("invoice_number")
        .eq("id", purchaseId)
        .maybeSingle();

      const invoiceNumber = invoiceRow?.invoice_number ?? String(purchaseId).slice(0, 8);

      const doc: InvoiceDoc = {
        title: isRtl ? "فاتورة مشتريات" : "Purchase Invoice",
        number: invoiceNumber,
        date: new Date().toISOString(),
        partyLabel: isRtl ? "المورد" : "Supplier",
        partyName: selectedSupplier?.name || "",
        partyPhone: selectedSupplier?.phone || undefined,
        warehouse: isRtl
          ? selectedWarehouse?.name_ar || selectedWarehouse?.name
          : selectedWarehouse?.name,
        payment: paymentMethodLabel(paymentMethod, isRtl ? "ar" : "en"),
        status: isCredit
          ? isRtl
            ? "آجل"
            : "Credit"
          : remaining > 0
            ? isRtl
              ? "جزئي"
              : "Partial"
            : isRtl
              ? "مدفوع"
              : "Paid",
        lines: cart.map((line) => ({
          product: line.product.name,
          unit: line.uomLabel || undefined,
          qty: Number(line.quantity) || 0,
          price: Number(line.unitPrice) || 0,
          total:
            Math.round((Number(line.quantity) || 0) * (Number(line.unitPrice) || 0) * 100) / 100,
        })),
        subtotal,
        tax: 0,
        discount: discountNum,
        total,
        paid: paidNum,
        balance: remaining,
        notes: note || undefined,
      };

      setLastInvoice({
        id: String(purchaseId),
        number: invoiceNumber,
        total,
        doc,
      });

      playSuccessChime();
      toast.success(
        isRtl
          ? `تم إنشاء فاتورة المشتريات ${invoiceNumber}`
          : `Purchase invoice ${invoiceNumber} created`,
      );

      // Open Success Modal
      setSuccessModalOpen(true);

      // Reset cart and inputs
      setCart([]);
      setDiscount("");
      setPaid("");
      setNote("");
    } catch (err: any) {
      console.error(err);
      toast.error(
        err.message || (isRtl ? "تعذر إصدار فاتورة المشتريات" : "Failed to record invoice"),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const printLast = (template: InvoiceTemplate) => {
    if (!lastInvoice) return;
    printInvoice(
      lastInvoice.doc,
      template,
      {
        invoice: isRtl ? "فاتورة مشتريات" : "Purchase Invoice",
        date: t("common.date"),
        billTo: isRtl ? "المورد" : "Supplier",
        warehouse: isRtl ? "المستودع" : "Warehouse",
        payment: isRtl ? "طريقة الدفع" : "Payment Method",
        status: isRtl ? "الحالة" : "Status",
        product: isRtl ? "الصنف" : "Item",
        qty: isRtl ? "الكمية" : "Qty",
        price: isRtl ? "سعر الشراء" : "Unit Cost",
        total: isRtl ? "الإجمالي" : "Total",
        subtotal: isRtl ? "المجموع" : "Subtotal",
        tax: isRtl ? "الضريبة" : "Tax",
        discount: isRtl ? "الخصم" : "Discount",
        grandTotal: isRtl ? "الصافي" : "Net Total",
        paid: isRtl ? "المدفوع" : "Paid",
        balance: isRtl ? "المتبقي" : "Remaining",
        thanks: isRtl ? "شكرًا لتعاملكم معنا" : "Thank you for your business",
        poweredBy: isRtl ? "مدعوم بـ" : "Powered by",
        notes: isRtl ? "ملاحظات" : "Notes",
      },
      isRtl,
    );
  };

  const openPurchaseQuotation = () => {
    if (cart.length === 0) {
      toast.error(isRtl ? "السلة فارغة" : "Purchase cart is empty");
      return;
    }
    setQuoteRequest({
      doc: {
        docType: "quotation",
        title: isRtl ? "عرض أسعار شراء" : "Purchase Price Preview",
        number: isRtl ? "عرض أسعار" : "QUOTE",
        date: invoiceDate,
        partyLabel: isRtl ? "المورد" : "Supplier",
        partyName:
          selectedSupplier?.name ?? (isRtl ? "لم يتم اختيار مورد" : "No supplier selected"),
        status: isRtl ? "معاينة فقط" : "Preview only",
        currency: "",
        subtotal,
        tax: 0,
        discount: discountNum,
        total,
        paid: 0,
        balance: total,
        notes: isRtl
          ? "هذه معاينة لأسعار الشراء فقط ولا تسجل أي عملية."
          : "Preview only. No purchase is recorded.",
        lines: cart.map((line) => ({
          product: line.product.name,
          unit: line.uomLabel || undefined,
          qty: Number(line.quantity) || 0,
          price: Number(line.unitPrice) || 0,
          total: (Number(line.quantity) || 0) * (Number(line.unitPrice) || 0),
        })),
      },
      documentType: "quotation",
      rtl: isRtl,
    });
  };

  const warehouseLabel =
    (isRtl ? selectedWarehouse?.name_ar || selectedWarehouse?.name : selectedWarehouse?.name) ||
    "—";

  return (
    <div className="flex min-h-0 flex-1">
      {/* شريط التنقل الجانبي لصفحات قسم المشتريات */}
      <SectionSideNav section="procurement" className="composer-side-nav" />
      <div
        ref={scopeRef}
        data-form-nav-scope
        className="flex min-h-0 flex-1 flex-col gap-0 overflow-y-auto lg:overflow-hidden p-0"
      >
        {lastInvoice && (
          <div className="flex shrink-0 items-center justify-end gap-2 px-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setLandedCostInvoiceForLast({
                  id: lastInvoice.id,
                  invoice_number: lastInvoice.number,
                  total: lastInvoice.total,
                  supplier_id: supplierId || undefined,
                  warehouse_id: warehouseId || undefined,
                });
                setLandedCostOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 transition hover:bg-amber-500/20"
            >
              <Truck className="size-3.5 text-amber-600 dark:text-amber-400" />
              <span>
                {isRtl ? "إضافة تكاليف شحن للفاتورة" : "Add Landed Costs"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setLuxuryPreviewOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-primary/20 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary/20"
            >
              <Receipt className="size-3.5" />
              <span>
                {isRtl ? "آخر فاتورة:" : "Last:"} #{toSystemDigits(lastInvoice.number)}
              </span>
            </button>
          </div>
        )}

        {/* Main Grid: Document Lines + Sticky Decision Column */}
        <div
          dir={isRtl ? "rtl" : "ltr"}
          className="flex flex-col flex-1 min-h-0 overflow-visible lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:overflow-hidden gap-3 lg:gap-0"
        >
          {/* Left Column: Product Search & Document Lines */}
          <div className="flex min-w-0 flex-col gap-2 overflow-visible px-1 pb-app-safe lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-0">
            {/* Top Bar: Search + Warehouse Picker */}
            <div className="sticky top-0 z-20 flex shrink-0 flex-wrap items-center gap-2 bg-background/95 px-1 py-1 backdrop-blur-sm">
              <div ref={finderRef} className="min-w-[220px] flex-1">
                <PurchaseProductFinder
                  products={products}
                  isRtl={isRtl}
                  disabled={loading}
                  onPick={handlePickProduct}
                  onTabForward={() => {
                    const firstInput = scopeRef.current?.querySelector(
                      "table input",
                    ) as HTMLInputElement | null;
                    firstInput?.focus();
                    firstInput?.select();
                  }}
                />
              </div>

              <div className="flex items-center gap-1.5">
                <WarehousePicker
                  options={warehouses}
                  value={warehouseId}
                  onChange={setWarehouseId}
                  lang={isRtl ? "ar" : "en"}
                  disabled={loading}
                  compactOnSmall
                  className="h-11"
                />

                <button
                  type="button"
                  onClick={() => {
                    if (lastInvoice) {
                      setLandedCostInvoiceForLast({
                        id: lastInvoice.id,
                        invoice_number: lastInvoice.number,
                        total: lastInvoice.total,
                        supplier_id: supplierId || undefined,
                        warehouse_id: warehouseId || undefined,
                      });
                    } else {
                      setLandedCostInvoiceForLast(null);
                    }
                    setLandedCostOpen(true);
                  }}
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-amber-500/30 bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent px-3 text-xs font-bold text-amber-700 dark:text-amber-300 shadow-sm transition hover:bg-amber-500/15 hover:border-amber-500/50 active:scale-95"
                  title={isRtl ? "إضافة تكاليف مشتريات (شحن، جمارك، نقل)" : "Add Landed Costs"}
                >
                  <Truck className="size-4 text-amber-600 dark:text-amber-400" />
                  <span className="hidden sm:inline font-semibold">
                    {isRtl ? "تكلفة مشتريات" : "Landed Costs"}
                  </span>
                </button>
              </div>
            </div>

            {/* Lines Grid */}
            <div className="min-h-0 overflow-visible lg:overflow-auto lg:flex-1">
              {loading ? (
                <div className="flex h-72 items-center justify-center rounded-2xl border border-border/80 bg-surface/50">
                  <Loader2 className="size-7 animate-spin text-primary" />
                </div>
              ) : (
                <PurchaseLinesGrid
                  lines={cart}
                  focusLineKey={focusLineKey}
                  focusLineRequest={focusLineRequest}
                  isRtl={isRtl}
                  onUpdate={handleUpdateLine}
                  unitOptionsFor={unitOptionsForLine}
                  onUnitChange={handleUnitChange}
                  onRemove={handleRemoveLine}
                  onMove={handleMoveLine}
                  onRequestAdd={focusFinder}
                  deleteShortcutHint={isRtl ? "Alt+Delete للحذف" : "Alt+Delete to remove"}
                  onExitForward={() =>
                    scopeRef.current
                      ?.querySelector<HTMLElement>("[data-party-picker='supplier']")
                      ?.focus()
                  }
                />
              )}
            </div>
          </div>

          {/* Right Column: POS-Style Purchase Summary Panel */}
          <div className="w-full shrink-0 overflow-visible pb-24 lg:pb-0 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:sticky lg:top-0 bg-background/95">
            <PurchaseSummaryPanel
              isRtl={isRtl}
              suppliers={suppliers}
              supplierId={supplierId}
              onSupplierChange={setSupplierId}
              onNewSupplier={() => setSupplierDialogOpen(true)}
              paymentMethod={paymentMethod}
              onPaymentMethodChange={(method) => {
                setPaymentMethod(method);
                if (method === "credit") {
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
              effectivePaid={paidNum}
              remaining={remaining}
              lineCount={cart.length}
              totalQuantity={totalQuantity}
              submitting={submitting}
              canSubmit={cart.length > 0 && !submitting}
              onSubmit={handleSubmit}
              onPreviewQuotation={openPurchaseQuotation}
              note={note}
              onNoteChange={setNote}
              date={invoiceDate}
              onDateChange={setInvoiceDate}
              warehouseLabel={warehouseLabel}
            />
          </div>
        </div>

        {/* Supplier Creation Dialog */}
        <SupplierFormDialog
          open={supplierDialogOpen}
          onClose={() => setSupplierDialogOpen(false)}
          onSaved={(created) => {
            if (created?.id) {
              setSuppliers((prev) => [
                {
                  id: created.id,
                  name: created.name,
                  phone: created.phone,
                  balance: 0,
                },
                ...prev,
              ]);
              setSupplierId(created.id);
            }
            void loadData();
          }}
        />

        {/* Warehouse Creation Dialog */}
        <WarehouseFormDialog
          open={warehouseDialogOpen}
          onClose={() => setWarehouseDialogOpen(false)}
          onSaved={(created) => {
            if (created?.id) {
              setWarehouses((prev) => [
                {
                  id: created.id,
                  name: created.name,
                  name_ar: created.name_ar,
                },
                ...prev,
              ]);
              setWarehouseId(created.id);
            }
            void loadData();
          }}
        />

        {/* Operation Success Modal */}
        <OperationSuccessModal
          open={successModalOpen}
          onClose={() => setSuccessModalOpen(false)}
          title={isRtl ? "تم تسجيل فاتورة المشتريات بنجاح" : "Purchase Invoice Recorded"}
          amount={lastInvoice?.total}
          referenceNumber={lastInvoice?.number}
          customer={
            selectedSupplier
              ? {
                  id: selectedSupplier.id,
                  name: selectedSupplier.name,
                  phone: selectedSupplier.phone || null,
                  balance: selectedSupplier.balance || 0,
                }
              : undefined
          }
          invoice={
            lastInvoice
              ? {
                  id: lastInvoice.id,
                  invoiceNumber: lastInvoice.number,
                  date: new Date().toISOString().split("T")[0],
                  subtotal: lastInvoice.total,
                  total: lastInvoice.total,
                  paid: paidNum,
                  remaining,
                }
              : null
          }
          eventType="purchase_invoice_share"
          onPrint={() => {
            setSuccessModalOpen(false);
            setLuxuryPreviewOpen(true);
          }}
        />

        {/* Luxury Print Preview Modal */}
        {lastInvoice && (
          <LuxuryPrintPreviewModal
            open={luxuryPreviewOpen}
            onClose={() => setLuxuryPreviewOpen(false)}
            doc={lastInvoice.doc}
            documentType="purchase_invoice"
            title={isRtl ? "معاينة وطباعة فاتورة المشتريات" : "Purchase Invoice Preview"}
            customerPhone={selectedSupplier?.phone || undefined}
            customerName={selectedSupplier?.name || undefined}
          />
        )}
        {quoteRequest && (
          <UniversalPrintPreview
            open
            onOpenChange={(open) => {
              if (!open) setQuoteRequest(null);
            }}
            request={quoteRequest}
            title={isRtl ? "معاينة عرض أسعار الشراء" : "Purchase price preview"}
            rtl={isRtl}
          />
        )}

        {landedCostOpen && (
          <LandedCostVoucherDialog
            open={landedCostOpen}
            onOpenChange={setLandedCostOpen}
            preselectedInvoiceId={landedCostInvoiceForLast?.id}
            preselectedSupplierId={landedCostInvoiceForLast?.supplier_id || supplierId || undefined}
            preselectedInvoice={landedCostInvoiceForLast}
            onSuccess={() => {
              setLandedCostOpen(false);
              toast.success(
                isRtl
                  ? "تمت إضافة تكاليف المشتريات بنجاح"
                  : "Landed costs added successfully",
              );
            }}
          />
        )}
      </div>
    </div>
  );
}
