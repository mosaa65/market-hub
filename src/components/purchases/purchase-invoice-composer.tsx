import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileText,
  History,
  Loader2,
  Pencil,
  Printer,
  Receipt,
  ShieldAlert,
  ShoppingBag,
  SlidersHorizontal,
  Truck,
  Warehouse as WarehouseIcon,
  X,
} from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { formatUnitLabel } from "@/lib/unit-label";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { todayKey } from "@/lib/time/business-date";
import { toSystemDigits } from "@/lib/format-preferences";
import { toast } from "@/components/ui/sonner";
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
import {
  executePurchase,
  executeUpdatePurchase,
  getPurchaseEditContext,
  type PurchaseEditContext,
} from "@/lib/api/purchasing-bridge";
import type { PrintRequest } from "@/lib/printing";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { SectionSideNav } from "@/components/navigation/section-side-nav";
import {
  InvoiceEditConfirmDialog,
  type EditSnapshotSummary,
} from "@/components/invoices/invoice-edit-confirm-dialog";
import { InvoiceRevisionsDrawer } from "@/components/invoices/invoice-revisions-drawer";
import { Button } from "@/components/ui/button";
import { purchaseKeys, QUERY_KEYS } from "@/lib/query-keys";
import {
  PurchaseProductFinder,
  type PurchasableProduct,
  type PurchasableUom,
} from "./purchase-product-finder";
import { PurchaseLinesGrid, type PurchaseCartLine, type UnitOption } from "./purchase-lines-grid";
import { PurchaseSummaryPanel, type SummarySupplier } from "./purchase-summary-panel";
import { LandedCostVoucherDialog, type PreselectedInvoiceInfo } from "./landed-cost-voucher-dialog";
import {
  PurchaseLandedCostsSection,
  type LandedCostDraftItem,
} from "./purchase-landed-costs-section";
import { createLandedCostVoucherFn } from "@/functions/purchasing/landed-costs";

interface SavedPurchaseInvoice {
  id: string;
  number: string;
  total: number;
  doc: InvoiceDoc;
  /** Supplier as the server left them after the save — the message reads this balance. */
  supplier?: { id: string; name: string; phone: string | null; balance: number } | null;
}

export interface PurchaseInvoiceComposerProps {
  editInvoiceId?: string;
  /** مورد يُحدَّد مسبقاً عند القدوم من بطاقة المورد أو ملفه. */
  initialSupplierId?: string;
}

export function PurchaseInvoiceComposer({
  editInvoiceId,
  initialSupplierId,
}: PurchaseInvoiceComposerProps = {}) {
  const { lang, t } = useI18n();
  const isRtl = lang === "ar";
  const isEditMode = Boolean(editInvoiceId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const scopeRef = useFormNavigationScope<HTMLDivElement>();
  const finderRef = useRef<HTMLDivElement>(null);

  // States
  const [suppliers, setSuppliers] = useState<SummarySupplier[]>([]);
  const [supplierId, setSupplierId] = useState(initialSupplierId ?? "");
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
  const [invoiceDate, setInvoiceDate] = useState(todayKey);

  // Inline Landed Costs
  const [activeSection, setActiveSection] = useState<"items" | "costs">("items");
  const [landedCosts, setLandedCosts] = useState<LandedCostDraftItem[]>([]);
  const [landedSplitMethod, setLandedSplitMethod] = useState<
    "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT"
  >("BY_VALUE");
  const [costTypes, setCostTypes] = useState<
    Array<{
      id: string;
      code: string;
      name: string;
      name_ar: string;
      default_split_method?: string;
    }>
  >([]);

  // Dialogs & Modals
  const [supplierDialogOpen, setSupplierDialogOpen] = useState(false);
  const [warehouseDialogOpen, setWarehouseDialogOpen] = useState(false);
  const [successModalOpen, setSuccessModalOpen] = useState(false);
  const [luxuryPreviewOpen, setLuxuryPreviewOpen] = useState(false);
  const [landedCostOpen, setLandedCostOpen] = useState(false);
  const [landedCostInvoiceForLast, setLandedCostInvoiceForLast] =
    useState<PreselectedInvoiceInfo | null>(null);
  const [lastInvoice, setLastInvoice] = useState<SavedPurchaseInvoice | null>(null);
  const [quoteRequest, setQuoteRequest] = useState<PrintRequest | null>(null);

  /**
   * Re-reads a supplier's balance after a save so the WhatsApp / SMS message
   * and the supplier list show what the server just posted, not the balance
   * loaded with the screen (stale after a create, and after an edit).
   */
  async function refreshSupplierAfterSave(
    id: string | null | undefined,
    { forMessage = true }: { forMessage?: boolean } = {},
  ) {
    if (!id) return;
    const { data, error } = await supabase
      .from("suppliers")
      .select("id, name, phone, balance, is_system")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return;
    const fresh = data as SummarySupplier;
    setSuppliers((rows) => rows.map((row) => (row.id === fresh.id ? { ...row, ...fresh } : row)));
    if (!forMessage) return;
    setLastInvoice((current) =>
      current && current.supplier?.id === fresh.id
        ? {
            ...current,
            supplier: {
              id: fresh.id,
              name: fresh.name,
              phone: fresh.phone ?? null,
              balance: Number(fresh.balance ?? 0),
            },
          }
        : current,
    );
  }

  // Loading & Edit state
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [editContext, setEditContext] = useState<PurchaseEditContext | null>(null);
  const [editLoading, setEditLoading] = useState(false);
  const [editLoadError, setEditLoadError] = useState<string | null>(null);
  const [editHydrated, setEditHydrated] = useState(false);
  const [editConfirmOpen, setEditConfirmOpen] = useState(false);
  const [editReason, setEditReason] = useState("");
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const skipNextAutoPaidRef = useRef(false);

  // Load Data
  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [suppliersRes, whRes, costTypesRes] = await Promise.all([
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
        (supabase as any)
          .from("landed_cost_types")
          .select("id, code, name, name_ar, default_split_method")
          .eq("is_active", true)
          .order("code"),
      ]);

      if (costTypesRes.data && costTypesRes.data.length > 0) {
        setCostTypes(costTypesRes.data);
      } else {
        setCostTypes([
          {
            id: "freight",
            code: "FREIGHT",
            name: "Freight & Transport",
            name_ar: "شحن ونقل بري/بحري",
            default_split_method: "BY_WEIGHT",
          },
          {
            id: "customs",
            code: "CUSTOMS",
            name: "Customs & Duties",
            name_ar: "رسوم وضرائب جمركية",
            default_split_method: "BY_VALUE",
          },
          {
            id: "clearance",
            code: "CLEARANCE",
            name: "Customs Clearance",
            name_ar: "أتعاب تخليص جمركي",
            default_split_method: "BY_VALUE",
          },
          {
            id: "insurance",
            code: "INSURANCE",
            name: "Insurance",
            name_ar: "تأمين شحنات وبضائع",
            default_split_method: "BY_VALUE",
          },
          {
            id: "handling",
            code: "HANDLING",
            name: "Handling & Labor",
            name_ar: "مصاريف تحميل وتنزيل وعمالة",
            default_split_method: "BY_QUANTITY",
          },
          {
            id: "other",
            code: "OTHER",
            name: "Other Costs",
            name_ar: "تكاليف ومصاريف شراء أخرى",
            default_split_method: "BY_VALUE",
          },
        ]);
      }
      const productsRes = (await (supabase as any)
        .from("products")
        .select(
          "id, name, name_ar, sku, barcode, unit_id, cost_price, sale_price, tax_rate, tracking, item_class, item_nature, inventory_policy, package_weight_kg, unit:units!products_unit_id_fkey(short_name, name, name_ar)",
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
      if (supplierRows.length) {
        const cashSupplier = supplierRows.find((s) => s.is_system) || supplierRows[0];
        setSupplierId((current) => current || cashSupplier.id);
      }

      const whRows = (whRes.data ?? []) as WarehouseOption[];
      setWarehouses(whRows);
      if (whRows.length) {
        setWarehouseId((current) => current || whRows[0].id);
      }

      // Fetch product UOMs and company costs
      const rawProducts = (productsRes.data ?? []) as any[];
      const pIds = rawProducts.map((p) => p.id);
      const productCostMap = new Map<string, number>(
        rawProducts.map((p) => [p.id, Number(p.cost_price || 0)]),
      );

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
            const companyCost = baseCosts.get(row.product_id);
            const productCost = productCostMap.get(row.product_id) ?? 0;
            const bCost = companyCost != null && companyCost > 0 ? companyCost : productCost;
            const factor = Number(row.factor_to_base) || 1;
            const uomPrice = priceByUom.get(row.id);
            const list = uomMap.get(row.product_id) ?? [];
            const unit = row.unit;
            list.push({
              unit_id: row.unit_id,
              factor_to_base: factor,
              cost_price: uomPrice != null && uomPrice > 0 ? uomPrice : bCost * factor,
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
        const companyCost = baseCosts.get(p.id);
        const baseCost =
          companyCost != null && companyCost > 0 ? companyCost : Number(p.cost_price || 0);
        const baseUnitLabel = p.unit
          ? p.unit.short_name ||
            (isRtl ? p.unit.name_ar || p.unit.name : p.unit.name || p.unit.name_ar)
          : null;
        const defaultUom = uoms.find((u) => u.is_default_purchase) ?? uoms[0];
        const effectiveCost =
          defaultUom && defaultUom.cost_price > 0
            ? defaultUom.cost_price
            : baseCost * (defaultUom?.factor_to_base ?? 1);

        return {
          id: p.id,
          sku: p.sku,
          barcode: p.barcode,
          name: (isRtl ? p.name_ar || p.name : p.name || p.name_ar) as string,
          cost_price: effectiveCost,
          base_cost_price: baseCost,
          tax_rate: Number(p.tax_rate || 0),
          unit_id: p.unit_id,
          item_class: p.item_class ?? null,
          item_nature: p.item_nature ?? null,
          inventory_policy: p.inventory_policy ?? null,
          package_weight_kg: p.package_weight_kg ? Number(p.package_weight_kg) : null,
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
  }, [isRtl]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // تحميل سياق تعديل فاتورة المشتريات عند تمرير editId
  useEffect(() => {
    if (!editInvoiceId) {
      setEditContext(null);
      setEditLoadError(null);
      setEditHydrated(false);
      return;
    }

    let cancelled = false;
    setEditLoading(true);
    setEditLoadError(null);
    setEditHydrated(false);

    getPurchaseEditContext(editInvoiceId)
      .then((ctx) => {
        if (cancelled) return;
        setEditContext(ctx);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setEditLoadError(
            err?.message ||
              (isRtl
                ? "تعذر تحميل بيانات فاتورة المشتريات للتعديل"
                : "Failed to load purchase invoice edit context"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setEditLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [editInvoiceId, isRtl]);

  /*
   * رسائل وضع التعديل (فشل التحميل، أسباب منع التعديل) تمر عبر محرك الإشعارات
   * الموحد بدل لافتات ملونة داخل الصفحة؛ ويبقى في الترويسة شارة صغيرة تعيد
   * عرض الرسالة عند الضغط عليها.
   */
  const showEditLoadError = useCallback(() => {
    if (!editLoadError) return;
    toast.error(editLoadError, { id: `edit-load-error:${editInvoiceId ?? ""}` });
  }, [editLoadError, editInvoiceId]);

  const showEditBlockers = useCallback(() => {
    if (!editContext || editContext.canEdit) return;
    const number = editContext.invoice.invoice_number;
    toast.warning(
      isRtl
        ? `لا يمكن تعديل الفاتورة${number ? ` #${toSystemDigits(number)}` : ""}`
        : `Invoice${number ? ` #${number}` : ""} cannot be edited`,
      {
        id: `edit-blockers:${editContext.invoice.id}`,
        description: editContext.blockers.map((b) => `• ${b}`).join("\n"),
        duration: 9000,
      },
    );
  }, [editContext, isRtl]);

  useEffect(() => {
    showEditLoadError();
  }, [showEditLoadError]);

  useEffect(() => {
    showEditBlockers();
  }, [showEditBlockers]);

  // تعبئة النموذج بالكامل من سياق التعديل بعد جاهزية البيانات الأساسية
  useEffect(() => {
    if (!editInvoiceId || !editContext || editHydrated || loading) return;

    const inv = editContext.invoice;
    skipNextAutoPaidRef.current = true;
    prevPurchaseTotalRef.current = Number(inv.total || 0);

    if (inv.warehouse_id) setWarehouseId(inv.warehouse_id);
    if (inv.supplier_id) setSupplierId(inv.supplier_id);

    const rawDate = inv.invoice_date || inv.created_at || todayKey();
    setInvoiceDate(String(rawDate).slice(0, 10));

    const invDiscount = Number(inv.discount || 0);
    setDiscount(invDiscount > 0 ? String(invDiscount) : "");

    const cleanedNote = (inv.note || "").replace(/\s*—?\s*\[تسوية تلقائية[^\]]+\]/g, "").trim();
    setNote(cleanedNote);

    const uiMethod = inv.payment_method_id || inv.payment_method || "cash";
    setPaymentMethod(uiMethod);
    setSettlement({
      method: inv.payment_method || uiMethod,
      paymentMethodId: inv.payment_method_id || uiMethod,
      cashboxId: inv.cashbox_id || undefined,
      bankAccountId: inv.bank_account_id || undefined,
      reference: inv.payment_reference || undefined,
    });

    const cashPaidOnInv = Math.max(0, Number(inv.paid || 0) - Number(inv.advance_applied || 0));
    if (uiMethod === "credit" && cashPaidOnInv <= 0) {
      setPaid("0");
    } else {
      setPaid(String(cashPaidOnInv));
    }

    const hydratedCart: PurchaseCartLine[] = editContext.items.map((item, idx) => {
      const matched = item.product_id ? products.find((p) => p.id === item.product_id) : undefined;
      const enteredQty =
        item.entered_quantity != null ? Number(item.entered_quantity) : Number(item.quantity || 0);
      const enteredCost =
        item.entered_unit_cost != null
          ? Number(item.entered_unit_cost)
          : Number(item.unit_cost || 0);

      if (matched) {
        const uom =
          matched.purchase_uoms.find((u) => u.unit_id === (item.uom_id || matched.unit_id)) ??
          matched.purchase_uoms.find((u) => u.unit_id === matched.unit_id);
        const derivedFactor =
          uom?.factor_to_base ??
          (enteredQty > 0 && Number(item.quantity) > 0 ? Number(item.quantity) / enteredQty : 1);
        return {
          lineKey: `edit-${item.id}-${idx}`,
          product: matched,
          quantity: enteredQty,
          unitPrice: enteredCost,
          uomId: item.uom_id ?? matched.unit_id,
          uomFactor: derivedFactor,
          uomLabel: uom?.label ?? item.uom_label ?? matched.base_unit_label ?? "",
          quantityIncrement: uom?.quantity_increment ?? 1,
          batchNumber: item.batch_number ?? undefined,
          expiryDate: item.expiry_date ?? undefined,
        };
      }

      const fallbackName =
        (isRtl
          ? item.product_name_ar || item.product_name
          : item.product_name || item.product_name_ar) || (isRtl ? "صنف" : "Item");

      const fallbackProduct: PurchasableProduct = {
        id: item.product_id || "",
        sku: item.sku || null,
        barcode: null,
        name: fallbackName,
        cost_price: enteredCost,
        base_cost_price: enteredCost,
        tax_rate: Number(item.tax_rate || 0),
        unit_id: item.uom_id || null,
        item_class: null,
        on_hand: 0,
        base_unit_label: item.uom_label || null,
        purchase_uoms: [],
        default_purchase_uom_id: item.uom_id || null,
        default_purchase_factor: 1,
        default_unit_label: item.uom_label || null,
        tracking: (item.tracking as "NONE" | "BATCH" | "SERIAL" | null) ?? "NONE",
      };

      return {
        lineKey: `edit-${item.id}-${idx}`,
        product: fallbackProduct,
        quantity: enteredQty,
        unitPrice: enteredCost,
        uomId: item.uom_id ?? null,
        uomFactor:
          enteredQty > 0 && Number(item.quantity) > 0 ? Number(item.quantity) / enteredQty : 1,
        uomLabel: item.uom_label || "",
        quantityIncrement: 1,
        batchNumber: item.batch_number ?? undefined,
        expiryDate: item.expiry_date ?? undefined,
      };
    });

    setCart(hydratedCart);

    if (editContext.inlineLandedCosts && editContext.inlineLandedCosts.costItems.length > 0) {
      const sm = editContext.inlineLandedCosts.splitMethod;
      setLandedSplitMethod(sm === "BY_QUANTITY" || sm === "BY_WEIGHT" ? sm : "BY_VALUE");
      setLandedCosts(
        editContext.inlineLandedCosts.costItems.map((cost, idx) => {
          const matchedType = costTypes.find((ct) => ct.id === cost.costTypeId);
          const pm: "credit" | "cash" | "bank" =
            cost.paymentMethod === "cash" || cost.paymentMethod === "bank"
              ? cost.paymentMethod
              : "credit";
          return {
            id:
              typeof crypto !== "undefined" && crypto.randomUUID
                ? crypto.randomUUID()
                : `lc-${Date.now()}-${idx}`,
            costTypeId: cost.costTypeId || matchedType?.id || "",
            costTypeCode: matchedType?.code || "OTHER",
            description: cost.description || "",
            supplierId: cost.supplierId ?? "",
            amount: String(cost.amount),
            taxRate: Number(cost.taxRate || 0),
            paymentMethod: pm,
            cashboxId: cost.cashboxId,
            bankAccountId: cost.bankAccountId,
            paymentReference: cost.paymentReference,
          };
        }),
      );
    } else {
      setLandedCosts([]);
    }

    setEditHydrated(true);
  }, [editInvoiceId, editContext, editHydrated, loading, products, costTypes, isRtl]);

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
    if (isEditMode && !editHydrated) return;
    if (skipNextAutoPaidRef.current) {
      skipNextAutoPaidRef.current = false;
      prevPurchaseTotalRef.current = total;
      return;
    }
    if (paymentMethod === "credit") {
      if (paid !== "0") setPaid("0");
    } else {
      if (paid === "" || paid === String(prevPurchaseTotalRef.current)) {
        setPaid(total > 0 ? String(total) : "");
      }
    }
    prevPurchaseTotalRef.current = total;
  }, [total, paymentMethod, paid, isEditMode, editHydrated]);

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
      const lineKey =
        existingLine?.lineKey ?? `${product.id}-${targetUomId ?? "base"}-${Date.now()}`;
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

  // Total Landed Costs
  const totalLandedCosts = useMemo(() => {
    return landedCosts.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
  }, [landedCosts]);

  // Handlers for inline landed costs
  const handleAddLandedCost = useCallback(
    (initial?: Partial<LandedCostDraftItem>) => {
      const defaultType = costTypes[0];
      const newCost: LandedCostDraftItem = {
        id:
          typeof crypto !== "undefined" && crypto.randomUUID
            ? crypto.randomUUID()
            : String(Date.now()),
        costTypeId: initial?.costTypeId || defaultType?.id || "",
        costTypeCode: initial?.costTypeCode || defaultType?.code || "FREIGHT",
        description:
          initial?.description ||
          (isRtl ? defaultType?.name_ar : defaultType?.name) ||
          (isRtl ? "شحن ونقل" : "Freight"),
        supplierId: initial?.supplierId ?? "",
        amount: initial?.amount ?? "",
        taxRate: initial?.taxRate ?? 0,
        paymentMethod: initial?.paymentMethod || "credit",
      };
      setLandedCosts((prev) => [...prev, newCost]);
    },
    [costTypes, isRtl],
  );

  const handleUpdateLandedCost = useCallback(
    (index: number, patch: Partial<LandedCostDraftItem>) => {
      setLandedCosts((prev) => prev.map((c, i) => (i === index ? { ...c, ...patch } : c)));
    },
    [],
  );

  const handleRemoveLandedCost = useCallback((index: number) => {
    setLandedCosts((prev) => prev.filter((_, i) => i !== index));
  }, []);

  // Allocated costs map for lines grid
  const allocatedCostsMap = useMemo(() => {
    const map = new Map<
      string,
      { allocatedPerUnit: number; totalAllocated: number; effectiveUnitCost: number }
    >();
    if (cart.length === 0 || totalLandedCosts <= 0) return map;

    let totalWeight = 0;
    const weights = cart.map((line) => {
      const q = Math.max(0, Number(line.quantity) || 0);
      const baseQty = q * Math.max(0, Number(line.uomFactor) || 1);
      const p = Math.max(0, Number(line.unitPrice) || 0);
      const w =
        landedSplitMethod === "BY_QUANTITY"
          ? baseQty
          : landedSplitMethod === "BY_WEIGHT"
            ? baseQty *
              (Number(line.product.package_weight_kg) > 0
                ? Number(line.product.package_weight_kg)
                : 1)
            : q * p;
      totalWeight += w;
      return w;
    });

    const effectiveTotalWeight = totalWeight > 0 ? totalWeight : cart.length;
    let running = 0;

    cart.forEach((line, idx) => {
      const q = Math.max(0, Number(line.quantity) || 0);
      const p = Math.max(0, Number(line.unitPrice) || 0);
      const w = totalWeight > 0 ? weights[idx] : 1;
      const isLast = idx === cart.length - 1;

      let lineAlloc = 0;
      if (isLast) {
        lineAlloc = Math.round((totalLandedCosts - running) * 100) / 100;
      } else {
        lineAlloc = Math.round(((totalLandedCosts * w) / effectiveTotalWeight) * 100) / 100;
        running += lineAlloc;
      }

      const perUnit = q > 0 ? lineAlloc / q : 0;
      map.set(line.lineKey, {
        allocatedPerUnit: perUnit,
        totalAllocated: lineAlloc,
        effectiveUnitCost: p + perUnit,
      });
    });

    return map;
  }, [cart, totalLandedCosts, landedSplitMethod]);

  // Selected supplier & warehouse objects
  const selectedSupplier = suppliers.find((s) => s.id === supplierId);
  const selectedWarehouse = warehouses.find((w) => w.id === warehouseId);
  const cashSupplier = suppliers.find((s) => s.is_system);

  const beforeSnapshotSummary = useMemo<EditSnapshotSummary | null>(() => {
    if (!editContext) return null;
    const inv = editContext.invoice;
    const origSupplier = suppliers.find((s) => s.id === inv.supplier_id);
    const origTotal = Number(inv.total || 0);
    const origPaid = Number(inv.paid || 0);
    const origRemaining = Math.max(0, Math.round((origTotal - origPaid) * 100) / 100);
    return {
      partyName: origSupplier?.name || (isRtl ? "مورد غير محدد" : "Supplier"),
      date: (inv.invoice_date || inv.created_at || "").slice(0, 10),
      paymentLabel: paymentMethodLabel(
        inv.payment_method_id || inv.payment_method || "cash",
        isRtl ? "ar" : "en",
      ),
      lineCount: editContext.items.length,
      subtotal: Number(inv.subtotal || 0),
      discount: Number(inv.discount || 0),
      total: origTotal,
      paid: origPaid,
      remaining: origRemaining,
    };
  }, [editContext, suppliers, isRtl]);

  const afterSnapshotSummary = useMemo<EditSnapshotSummary>(() => {
    return {
      partyName: selectedSupplier?.name || (isRtl ? "مورد غير محدد" : "Supplier"),
      date: invoiceDate,
      paymentLabel: paymentMethodLabel(paymentMethod, isRtl ? "ar" : "en"),
      lineCount: cart.length,
      subtotal,
      discount: discountNum,
      total,
      paid: paidNum,
      remaining,
    };
  }, [
    selectedSupplier,
    invoiceDate,
    paymentMethod,
    isRtl,
    cart.length,
    subtotal,
    discountNum,
    total,
    paidNum,
    remaining,
  ]);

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

    if (isEditMode) {
      if (!editContext || !editHydrated) {
        return toast.error(
          isRtl ? "انتظر اكتمال تحميل بيانات الفاتورة" : "Invoice data is still loading",
        );
      }
      if (!editContext.canEdit) {
        return toast.error(
          editContext.blockers?.[0] ??
            (isRtl ? "لا يمكن تعديل هذه الفاتورة حالياً" : "This invoice cannot be edited"),
        );
      }
      setEditConfirmOpen(true);
      return;
    }

    setSubmitting(true);
    try {
      const validLandedCosts = landedCosts.filter((c) => Number(c.amount) > 0);
      // المرحلة 13.2: نفس الذرّية عبر server function بدل RPC (create_purchase سابقًا).
      let purchaseId: string;
      try {
        purchaseId = (
          await executePurchase({
            warehouseId,
            supplierId,
            invoiceDate,
            paymentMethod: toLegacyPaymentValue(paymentMethod),
            paid: paidNum,
            discount: discountNum,
            note: note || null,
            inlineLandedCosts:
              validLandedCosts.length > 0
                ? {
                    splitMethod: landedSplitMethod,
                    costItems: validLandedCosts.map((cost) => ({
                      costTypeId:
                        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
                          cost.costTypeId,
                        )
                          ? cost.costTypeId
                          : null,
                      description: cost.description.trim() || cost.costTypeCode || "Landed cost",
                      supplierId: cost.supplierId?.trim() ? cost.supplierId : null,
                      amount: Math.round(Number(cost.amount) * 100) / 100,
                      taxRate: Number(cost.taxRate) || 0,
                      paymentMethod: cost.paymentMethod,
                      cashboxId: cost.cashboxId || null,
                      bankAccountId: cost.bankAccountId || null,
                      paymentReference: cost.paymentReference || null,
                    })),
                  }
                : null,
            items: cart.map((l) => ({
              productId: l.product.id,
              quantity: Number(l.quantity) || 0,
              unitCost: Number(l.unitPrice) || 0,
              uomId: l.uomId,
              taxRate: Number(l.product.tax_rate) || 0,
              batchNumber: l.batchNumber?.trim() || null,
              expiryDate: l.expiryDate || null,
            })),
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
        supplier: selectedSupplier
          ? {
              id: selectedSupplier.id,
              name: selectedSupplier.name,
              phone: selectedSupplier.phone || null,
              balance: Number(selectedSupplier.balance ?? 0),
            }
          : null,
      });
      void refreshSupplierAfterSave(selectedSupplier?.id);

      playSuccessChime();
      toast.success(
        isRtl
          ? `تم إنشاء فاتورة المشتريات ${invoiceNumber}`
          : `Purchase invoice ${invoiceNumber} created`,
      );

      // Open Success Modal
      setSuccessModalOpen(true);

      // Reset cart, costs and inputs
      setCart([]);
      setLandedCosts([]);
      setActiveSection("items");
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

  const confirmEditSubmit = async () => {
    if (!editInvoiceId || !editContext || submitting) return;
    if (editReason.trim().length < 3) {
      toast.error(isRtl ? "يرجى كتابة سبب التعديل (3 أحرف على الأقل)" : "Enter an edit reason");
      return;
    }

    setSubmitting(true);
    try {
      const validLandedCosts = landedCosts.filter((c) => Number(c.amount) > 0);
      const updated = await executeUpdatePurchase(editInvoiceId, {
        warehouseId,
        supplierId,
        invoiceDate,
        paymentMethod: toLegacyPaymentValue(paymentMethod),
        paid: paidNum,
        discount: discountNum,
        note: note || null,
        cashboxId: settlement.cashboxId || null,
        bankAccountId: settlement.bankAccountId || null,
        paymentReference: settlement.reference || settlement.paymentReference || null,
        paymentMethodId: settlement.paymentMethodId || paymentMethod,
        taxRecoverable: editContext.invoice.tax_recoverable,
        inlineLandedCosts:
          validLandedCosts.length > 0
            ? {
                splitMethod: landedSplitMethod,
                costItems: validLandedCosts.map((cost) => ({
                  costTypeId:
                    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
                      cost.costTypeId,
                    )
                      ? cost.costTypeId
                      : null,
                  description: cost.description.trim() || cost.costTypeCode || "Landed cost",
                  supplierId: cost.supplierId?.trim() ? cost.supplierId : null,
                  amount: Math.round(Number(cost.amount) * 100) / 100,
                  taxRate: Number(cost.taxRate) || 0,
                  paymentMethod: cost.paymentMethod,
                  cashboxId: cost.cashboxId || null,
                  bankAccountId: cost.bankAccountId || null,
                  paymentReference: cost.paymentReference || null,
                })),
              }
            : null,
        items: cart.map((l) => ({
          productId: l.product.id,
          quantity: Number(l.quantity) || 0,
          unitCost: Number(l.unitPrice) || 0,
          uomId: l.uomId,
          taxRate: Number(l.product.tax_rate) || 0,
          batchNumber: l.batchNumber?.trim() || null,
          expiryDate: l.expiryDate || null,
        })),
        editReason: editReason.trim(),
        expectedRevision: editContext.invoice.revision_count,
      });

      void queryClient.invalidateQueries({ queryKey: purchaseKeys.list() });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.suppliers });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.inventory(warehouseId) });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.costLayers });

      const doc: InvoiceDoc = {
        title: isRtl ? "فاتورة مشتريات (معدّلة)" : "Purchase Invoice (Revised)",
        number: updated.invoiceNumber,
        date: invoiceDate,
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
          : updated.remaining > 0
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
        total: updated.total,
        paid: updated.paid,
        balance: updated.remaining,
        notes: note || undefined,
      };

      setLastInvoice({
        id: updated.invoiceId,
        number: updated.invoiceNumber,
        total: updated.total,
        doc,
        supplier: selectedSupplier
          ? {
              id: selectedSupplier.id,
              name: selectedSupplier.name,
              phone: selectedSupplier.phone || null,
              balance: Number(selectedSupplier.balance ?? 0),
            }
          : null,
      });
      void refreshSupplierAfterSave(selectedSupplier?.id);
      if (
        editContext.invoice.supplier_id &&
        editContext.invoice.supplier_id !== selectedSupplier?.id
      ) {
        void refreshSupplierAfterSave(editContext.invoice.supplier_id, { forMessage: false });
      }

      setEditConfirmOpen(false);
      setEditReason("");
      playSuccessChime();
      toast.success(
        isRtl
          ? `تم حفظ تعديل فاتورة المشتريات ${updated.invoiceNumber} (v${toSystemDigits(updated.revisionNumber)})`
          : `Saved purchase invoice ${updated.invoiceNumber} edit (v${updated.revisionNumber})`,
      );
      setSuccessModalOpen(true);

      getPurchaseEditContext(editInvoiceId)
        .then((fresh) => setEditContext(fresh))
        .catch(() => {});
    } catch (err: any) {
      console.error(err);
      toast.error(
        err?.message ||
          translateRpcError(
            err,
            isRtl ? "ar" : "en",
            isRtl ? "تعذر حفظ تعديل فاتورة المشتريات" : "Failed to update purchase invoice",
          ),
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
        {isEditMode && (
          <div className="shrink-0 space-y-2 border-b border-border/70 bg-amber-500/[0.06] px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2.5 py-1 text-xs font-black text-amber-700 dark:text-amber-300">
                  <Pencil className="size-3.5" />
                  {isRtl ? "تعديل فاتورة مشتريات معتمدة" : "Editing Approved Purchase Invoice"}
                </span>
                {editContext?.invoice.invoice_number && (
                  <span className="rounded-lg border border-primary/25 bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                    #{toSystemDigits(editContext.invoice.invoice_number)} · v
                    {toSystemDigits(editContext.invoice.revision_count)}
                  </span>
                )}
                {(editLoading || !editHydrated) && !editLoadError && (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin text-primary" />
                    {isRtl ? "جاري تحميل بيانات الفاتورة..." : "Loading invoice data..."}
                  </span>
                )}
                {editLoadError && (
                  <button
                    type="button"
                    onClick={showEditLoadError}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-xs font-bold text-rose-700 dark:text-rose-300"
                  >
                    <AlertCircle className="size-3.5 shrink-0" />
                    {isRtl ? "تعذر تحميل الفاتورة" : "Failed to load"}
                  </button>
                )}
                {editContext && !editContext.canEdit && (
                  <button
                    type="button"
                    onClick={showEditBlockers}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-xs font-bold text-rose-700 dark:text-rose-300"
                    title={isRtl ? "عرض أسباب منع التعديل" : "Show why editing is blocked"}
                  >
                    <ShieldAlert className="size-3.5 shrink-0" />
                    {isRtl ? "غير قابلة للتعديل" : "Not editable"}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                {editContext && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setRevisionsOpen(true)}
                    className="h-8 rounded-xl gap-1.5 text-xs"
                  >
                    <History className="size-3.5" />
                    <span>{isRtl ? "سجل التعديلات" : "Revisions"}</span>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void navigate({ to: "/purchases" })}
                  className="h-8 rounded-xl gap-1.5 text-xs"
                >
                  {isRtl ? <ArrowRight className="size-3.5" /> : <ArrowLeft className="size-3.5" />}
                  <span>{isRtl ? "العودة للمشتريات" : "Back to Purchases"}</span>
                </Button>
              </div>
            </div>
          </div>
        )}

        {lastInvoice && (
          <div className="flex shrink-0 items-center justify-end gap-2 px-2 pt-2">
            {!isEditMode && (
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
                <span>{isRtl ? "إضافة تكاليف شحن للفاتورة" : "Add Landed Costs"}</span>
              </button>
            )}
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
          {/* Left Column: Product Search & Document Lines OR Landed Costs */}
          <div className="flex min-w-0 flex-col gap-2 overflow-visible px-1 pb-app-safe lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-0">
            {/* Header Switcher: Items vs Landed Costs */}
            <div className="flex items-center justify-between border-b border-border/60 pb-2 px-1">
              <div className="inline-flex items-center rounded-xl bg-muted/60 p-1 border border-border/50">
                <button
                  type="button"
                  onClick={() => setActiveSection("items")}
                  className={cn(
                    "flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-bold transition-all",
                    activeSection === "items"
                      ? "bg-background text-foreground shadow-xs border border-border/60"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <ShoppingBag className="size-3.5" />
                  <span>{isRtl ? "أصناف الفاتورة" : "Invoice Items"}</span>
                  <span className="rounded-full bg-primary/10 text-primary px-1.5 py-0.2 text-[10px] font-mono">
                    {toSystemDigits(cart.length)}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveSection("costs");
                    if (landedCosts.length === 0) {
                      handleAddLandedCost();
                    }
                  }}
                  className={cn(
                    "flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-bold transition-all",
                    activeSection === "costs"
                      ? "bg-amber-600 text-white shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Truck className="size-3.5" />
                  <span>{isRtl ? "تكاليف ومصاريف الشراء" : "Landed Costs"}</span>
                  {landedCosts.length > 0 ? (
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.2 text-[10px] font-mono font-bold",
                        activeSection === "costs"
                          ? "bg-white/20 text-white"
                          : "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                      )}
                    >
                      {toSystemDigits(money(totalLandedCosts))}
                    </span>
                  ) : (
                    <span className="rounded-full bg-muted px-1.5 py-0.2 text-[10px] font-mono">
                      0
                    </span>
                  )}
                </button>
              </div>

              {/* Quick Badge if on items tab and costs are present */}
              {activeSection === "items" && totalLandedCosts > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveSection("costs")}
                  className="inline-flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1 rounded-lg border border-amber-500/25 transition shadow-xs"
                  title={isRtl ? "عرض وتعديل تكاليف الشراء المحملة" : "View landed costs"}
                >
                  <Truck className="size-3.5" />
                  <span>
                    {isRtl ? "تكاليف محملة:" : "Landed:"}{" "}
                    <strong>{toSystemDigits(money(totalLandedCosts))}</strong>
                  </span>
                </button>
              )}
            </div>

            {activeSection === "items" ? (
              <>
                {/* Top Bar: Search + Warehouse Picker */}
                <div className="sticky top-0 z-20 flex shrink-0 flex-wrap items-center gap-2 bg-background/95 px-1 py-1 backdrop-blur-sm">
                  <div ref={finderRef} className="min-w-[220px] flex-1">
                    <PurchaseProductFinder
                      products={products}
                      isRtl={isRtl}
                      disabled={loading || (isEditMode && !editHydrated)}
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
                      disabled={loading || (isEditMode && !editHydrated)}
                      compactOnSmall
                      className="h-11"
                    />

                    <button
                      type="button"
                      onClick={() => {
                        setActiveSection("costs");
                        if (landedCosts.length === 0) {
                          handleAddLandedCost();
                        }
                      }}
                      className={cn(
                        "inline-flex h-11 items-center gap-2 rounded-xl border px-3 text-xs font-bold shadow-sm transition active:scale-95",
                        landedCosts.length > 0
                          ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
                          : "border-border/80 bg-surface hover:bg-muted/60 text-muted-foreground hover:text-foreground",
                      )}
                      title={isRtl ? "إضافة تكاليف مشتريات (شحن، جمارك، نقل)" : "Add Landed Costs"}
                    >
                      <Truck className="size-4 text-amber-600 dark:text-amber-400" />
                      <span className="hidden sm:inline font-semibold">
                        {landedCosts.length > 0
                          ? `${isRtl ? "تكاليف:" : "Costs:"} ${toSystemDigits(money(totalLandedCosts))}`
                          : isRtl
                            ? "+ تكاليف شحن"
                            : "+ Landed Costs"}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Lines Grid */}
                <div className="min-h-0 overflow-visible lg:overflow-auto lg:flex-1">
                  {loading || (isEditMode && !editHydrated && !editLoadError) ? (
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
                      allocatedCostsMap={allocatedCostsMap}
                      onExitForward={() =>
                        scopeRef.current
                          ?.querySelector<HTMLElement>("[data-party-picker='supplier']")
                          ?.focus()
                      }
                    />
                  )}
                </div>

                {/* Convenient Landed Costs Quick Banner below Items */}
                <div className="mt-1 flex items-center justify-between rounded-2xl border border-amber-500/25 bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent p-3 shadow-xs">
                  <div className="flex items-center gap-3">
                    <div className="grid size-9 place-items-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                      <Truck className="size-4" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-foreground">
                        {isRtl
                          ? "تكاليف الشراء الإضافية (شحن، رسوم جمركية، تفريغ)"
                          : "Additional Landed Costs (Freight, Customs, Handling)"}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {landedCosts.length > 0
                          ? isRtl
                            ? `تمت إضافة ${toSystemDigits(landedCosts.length)} بنود تكاليف بقيمة ${toSystemDigits(money(totalLandedCosts))} محملة على الأصناف`
                            : `${landedCosts.length} cost items (${money(totalLandedCosts)}) allocated to items`
                          : isRtl
                            ? "هل توجد أجور نقل أو شحن على هذه الفاتورة؟ أضفها لتوزيعها آلياً على تكلفة الأصناف"
                            : "Any transport or shipping on this purchase? Add to allocate onto item costs"}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSection("costs");
                      if (landedCosts.length === 0) {
                        handleAddLandedCost();
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 transition active:scale-95 shadow-xs shrink-0"
                  >
                    <span>
                      {landedCosts.length > 0
                        ? isRtl
                          ? "إدارة وتوزيع التكاليف"
                          : "Manage Costs"
                        : isRtl
                          ? "+ إضافة تكلفة شحن"
                          : "+ Add Landed Cost"}
                    </span>
                  </button>
                </div>
              </>
            ) : (
              <div className="min-h-0 overflow-visible lg:overflow-auto lg:flex-1 p-1">
                <PurchaseLandedCostsSection
                  isRtl={isRtl}
                  costTypes={costTypes}
                  suppliers={suppliers}
                  invoiceSupplierId={supplierId}
                  invoiceSupplierName={selectedSupplier?.name}
                  items={cart}
                  subtotal={subtotal}
                  costs={landedCosts}
                  splitMethod={landedSplitMethod}
                  onAddCost={handleAddLandedCost}
                  onUpdateCost={handleUpdateLandedCost}
                  onRemoveCost={handleRemoveLandedCost}
                  onSplitMethodChange={setLandedSplitMethod}
                  onBackToItems={() => setActiveSection("items")}
                />
              </div>
            )}
          </div>

          {/* Right Column: POS-Style Purchase Summary Panel */}
          <div className="w-full shrink-0 overflow-visible pb-24 lg:pb-0 lg:h-full lg:min-h-0 lg:overflow-hidden lg:sticky lg:top-0 bg-background/95">
            <div data-summary-panel className="h-full min-h-0 flex flex-col">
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
                canSubmit={
                  cart.length > 0 &&
                  !submitting &&
                  (!isEditMode || Boolean(editContext?.canEdit && editHydrated))
                }
                onSubmit={handleSubmit}
                onPreviewQuotation={openPurchaseQuotation}
                note={note}
                onNoteChange={setNote}
                date={invoiceDate}
                onDateChange={setInvoiceDate}
                warehouseLabel={warehouseLabel}
                landedCostsTotal={totalLandedCosts}
                landedCostsCount={landedCosts.length}
                onOpenLandedCosts={() => setActiveSection("costs")}
                isEditMode={isEditMode}
              />
            </div>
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
          onClose={() => {
            setSuccessModalOpen(false);
            if (isEditMode) {
              void navigate({ to: "/purchases" });
            }
          }}
          title={
            isEditMode
              ? isRtl
                ? "تم حفظ تعديل فاتورة المشتريات بنجاح"
                : "Purchase Invoice Edit Saved"
              : isRtl
                ? "تم تسجيل فاتورة المشتريات بنجاح"
                : "Purchase Invoice Recorded"
          }
          amount={lastInvoice?.total}
          referenceNumber={lastInvoice?.number}
          customer={
            lastInvoice?.supplier ??
            (selectedSupplier
              ? {
                  id: selectedSupplier.id,
                  name: selectedSupplier.name,
                  phone: selectedSupplier.phone || null,
                  balance: selectedSupplier.balance || 0,
                }
              : undefined)
          }
          invoice={
            lastInvoice
              ? {
                  id: lastInvoice.id,
                  invoiceNumber: lastInvoice.number,
                  date: isEditMode ? invoiceDate : todayKey(),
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

        {editContext && beforeSnapshotSummary && (
          <InvoiceEditConfirmDialog
            open={editConfirmOpen}
            onOpenChange={setEditConfirmOpen}
            invoiceNumber={editContext.invoice.invoice_number}
            currentRevision={editContext.invoice.revision_count}
            type="purchase"
            before={beforeSnapshotSummary}
            after={afterSnapshotSummary}
            editReason={editReason}
            onEditReasonChange={setEditReason}
            submitting={submitting}
            onConfirm={() => void confirmEditSubmit()}
          />
        )}

        {editInvoiceId && editContext && (
          <InvoiceRevisionsDrawer
            open={revisionsOpen}
            onOpenChange={setRevisionsOpen}
            type="purchase"
            invoiceId={editInvoiceId}
            invoiceNumber={editContext.invoice.invoice_number}
            initialRevisions={editContext.revisions}
          />
        )}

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
                isRtl ? "تمت إضافة تكاليف المشتريات بنجاح" : "Landed costs added successfully",
              );
            }}
          />
        )}
      </div>
    </div>
  );
}
