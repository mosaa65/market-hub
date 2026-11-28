/**
 * حوار ومكون إنشاء ومعاينة وتوزيع تكاليف المشتريات الإضافية (Landed Cost Voucher Dialog).
 * مصمم بنمط VortexDrawerDialog الفاخر المعتمد مع تبويبات ذكية ومعاينة تفاعلية.
 */

import { useState, useEffect, useRef } from "react";
import {
  Truck,
  Plus,
  Trash2,
  Calculator,
  Receipt,
  CheckCircle2,
  TrendingUp,
  Layers,
  Building2,
} from "lucide-react";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import { Button } from "@/components/ui/button";
import { FieldInput, NumberInput } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { toast } from "sonner";
import {
  getLandedCostCandidatesFn,
  previewLandedCostAllocationFn,
  createLandedCostVoucherFn,
} from "@/functions/purchasing/landed-costs";
import type { SplitEngineResult } from "@/lib/purchasing/landed-cost-types";

interface LandedCostItemState {
  id: string;
  costTypeId: string;
  description: string;
  supplierId: string;
  amount: number;
  taxRate: number;
}

export interface PreselectedInvoiceInfo {
  id: string;
  invoice_number?: string;
  number?: string;
  supplier_id?: string | null;
  warehouse_id?: string | null;
  total?: number;
  subtotal?: number;
  created_at?: string;
  landed_cost_status?: string | null;
  suppliers?: { id?: string; name?: string } | null;
  warehouses?: { id?: string; name?: string; name_ar?: string } | null;
}

export function LandedCostVoucherDialog({
  open,
  onOpenChange,
  onSuccess,
  preselectedInvoiceId,
  preselectedSupplierId,
  preselectedInvoice,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
  preselectedInvoiceId?: string | null;
  preselectedSupplierId?: string | null;
  preselectedInvoice?: PreselectedInvoiceInfo | null;
}) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";

  const targetInitialId = preselectedInvoice?.id || preselectedInvoiceId;
  const [activeTab, setActiveTab] = useState<"invoices" | "costs" | "allocation">(
    targetInitialId ? "costs" : "invoices",
  );
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [candidateInvoices, setCandidateInvoices] = useState<any[]>([]);
  const [costTypes, setCostTypes] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [filterSupplierId, setFilterSupplierId] = useState<string>(
    preselectedSupplierId || preselectedInvoice?.supplier_id || "",
  );

  // نموذج المستند
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>(
    targetInitialId ? [targetInitialId] : [],
  );

  const activeInvoice =
    (selectedInvoiceIds.length > 0 &&
      candidateInvoices.find((i) => i.invoiceId === selectedInvoiceIds[0])) ||
    (preselectedInvoice
      ? {
          invoiceId: preselectedInvoice.id,
          invoiceNumber: preselectedInvoice.invoice_number || preselectedInvoice.number || "—",
          supplierId: preselectedInvoice.supplier_id || preselectedInvoice.suppliers?.id || "",
          supplierName:
            preselectedInvoice.suppliers?.name || (isRtl ? "مورد الفاتورة" : "Invoice Supplier"),
          warehouseId:
            preselectedInvoice.warehouse_id || preselectedInvoice.warehouses?.id || "",
          warehouseName:
            preselectedInvoice.warehouses?.name_ar ||
            preselectedInvoice.warehouses?.name ||
            (isRtl ? "المستودع الرئيسي" : "Main Warehouse"),
          createdAt: preselectedInvoice.created_at || "",
          total: Number(preselectedInvoice.total) || 0,
          subtotal: Number(preselectedInvoice.subtotal ?? preselectedInvoice.total) || 0,
          landedCostStatus: preselectedInvoice.landed_cost_status || "NONE",
        }
      : null);
  const [splitMethod, setSplitMethod] = useState<
    "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT" | "MANUAL"
  >("BY_VALUE");
  const [note, setNote] = useState("");
  const [costItems, setCostItems] = useState<LandedCostItemState[]>([
    {
      id: "item-1",
      costTypeId: "",
      description: isRtl ? "أجور نقل وشحن بضائع" : "Freight & Transportation",
      supplierId: "",
      amount: 0,
      taxRate: 0,
    },
  ]);

  // حالة المعاينة والحساب
  const [isCalculating, setIsCalculating] = useState(false);
  const [previewResult, setPreviewResult] = useState<SplitEngineResult | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const loadRunIdRef = useRef(0);

  // جلب البيانات عند الفتح
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const runId = ++loadRunIdRef.current;
    setLoadingCandidates(true);
    void (async () => {
      try {
        const [{ supabase }] = await Promise.all([import("@/integrations/supabase/client")]);
        const res = await getLandedCostCandidatesFn({
          data:
            {
              supplierId: filterSupplierId || undefined,
              includeInvoiceId: preselectedInvoice?.id || preselectedInvoiceId || undefined,
            },
        });
        if (cancelled || runId !== loadRunIdRef.current) return;

        let invoices = res.candidateInvoices ?? [];
        if (preselectedInvoice && !invoices.some((i: any) => i.invoiceId === preselectedInvoice.id)) {
          invoices = [
            {
              invoiceId: preselectedInvoice.id,
              invoiceNumber: preselectedInvoice.invoice_number || preselectedInvoice.number || "—",
              supplierId: preselectedInvoice.supplier_id || preselectedInvoice.suppliers?.id || "",
              supplierName:
                preselectedInvoice.suppliers?.name || (isRtl ? "مورد الفاتورة" : "Invoice Supplier"),
              warehouseId:
                preselectedInvoice.warehouse_id || preselectedInvoice.warehouses?.id || "",
              warehouseName:
                preselectedInvoice.warehouses?.name_ar ||
                preselectedInvoice.warehouses?.name ||
                (isRtl ? "المستودع الرئيسي" : "Main Warehouse"),
              createdAt: preselectedInvoice.created_at || "",
              total: Number(preselectedInvoice.total) || 0,
              subtotal: Number(preselectedInvoice.subtotal ?? preselectedInvoice.total) || 0,
              landedCostStatus: preselectedInvoice.landed_cost_status || "NONE",
            },
            ...invoices,
          ];
        }
        setCandidateInvoices(invoices);
        setCostTypes(res.costTypes ?? []);

        const { data: sups } = await supabase
          .from("suppliers")
          .select("id, name, is_system")
          .order("name");
        if (cancelled || runId !== loadRunIdRef.current) return;
        setSuppliers(sups ?? []);

        // تهيئة التكلفة الأولى افتراضياً بنوع ومورد لتسهيل الإدخال المباشر
        setCostItems((prev) =>
          prev.map((item, idx) =>
            idx === 0
              ? {
                  ...item,
                  costTypeId: item.costTypeId || res.costTypes?.[0]?.id || "",
                  supplierId: item.supplierId || sups?.[0]?.id || "",
                }
              : item,
          ),
        );

        const targetId = preselectedInvoice?.id || preselectedInvoiceId;
        if (targetId) {
          setSelectedInvoiceIds((current) =>
            current.includes(targetId) ? current : [targetId],
          );
        }
      } catch (e: any) {
        if (!cancelled) {
          toast.error(
            e?.message ||
              (isRtl ? "فشل تحميل بيانات فواتير المشتريات" : "Failed to load purchases"),
          );
        }
      } finally {
        if (!cancelled && runId === loadRunIdRef.current) setLoadingCandidates(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, filterSupplierId, preselectedInvoiceId]);

  const addCostItem = () => {
    setCostItems((prev) => [
      ...prev,
      {
        id: `item-${Date.now()}`,
        costTypeId: costTypes[0]?.id || "",
        description: "",
        supplierId: suppliers[0]?.id || "",
        amount: 0,
        taxRate: 0,
      },
    ]);
  };

  const removeCostItem = (id: string) => {
    if (costItems.length <= 1) return;
    setCostItems((prev) => prev.filter((i) => i.id !== id));
  };

  const updateCostItem = (id: string, field: keyof LandedCostItemState, val: any) => {
    setCostItems((prev) => prev.map((i) => (i.id === id ? { ...i, [field]: val } : i)));
  };

  const totalCostsNet = costItems.reduce((s, i) => s + (Number(i.amount) || 0), 0);
  const totalTax = costItems.reduce(
    (s, i) => s + ((Number(i.amount) || 0) * (Number(i.taxRate) || 0)) / 100,
    0,
  );
  const grandTotal = totalCostsNet + totalTax;

  const handleCalculatePreview = async () => {
    if (selectedInvoiceIds.length === 0) {
      toast.error(
        isRtl ? "يرجى تحديد فاتورة شراء واحدة على الأقل" : "Select at least one purchase invoice",
      );
      setActiveTab("invoices");
      return;
    }
    if (totalCostsNet <= 0) {
      toast.error(isRtl ? "يرجى إدخال مبالغ صحيحة لبنود التكاليف" : "Enter valid cost amounts");
      setActiveTab("costs");
      return;
    }

    setIsCalculating(true);
    try {
      const res = await previewLandedCostAllocationFn({
        data: {
          targetInvoiceIds: selectedInvoiceIds,
          splitMethod,
          costItems: costItems.map((c) => ({ amount: Number(c.amount) })),
        },
      });
      setPreviewResult(res.result);
      toast.success(
        isRtl ? "تم احتساب وتوزيع التكاليف بنجاح" : "Allocations calculated successfully",
      );
    } catch (e: any) {
      toast.error(
        e?.message || (isRtl ? "تعذر احتساب توزيع التكاليف" : "Failed to calculate allocation"),
      );
    } finally {
      setIsCalculating(false);
    }
  };

  const handleSaveAndPost = async (postImmediately: boolean) => {
    if (selectedInvoiceIds.length === 0) {
      toast.error(
        isRtl ? "يرجى اختيار فواتير الشراء المستهدفة" : "Select target purchase invoices",
      );
      setActiveTab("invoices");
      return;
    }
    const invalidItem = costItems.find((i) => !i.supplierId || Number(i.amount) <= 0);
    if (invalidItem) {
      toast.error(
        isRtl
          ? "يرجى تحديد مورد الخدمة ومبلغ صحيح لكل بند تكلفة"
          : "Select supplier and positive amount for each cost item",
      );
      setActiveTab("costs");
      return;
    }

    const firstInv =
      candidateInvoices.find((i) => selectedInvoiceIds.includes(i.invoiceId)) ||
      (activeInvoice?.invoiceId === selectedInvoiceIds[0] ? activeInvoice : null);
    const warehouseId =
      firstInv?.warehouseId ||
      preselectedInvoice?.warehouse_id ||
      preselectedInvoice?.warehouses?.id;
    if (!warehouseId) {
      toast.error(
        isRtl ? "تعذر تحديد المستودع المرتبط بفاتورة الشراء" : "Warehouse could not be determined",
      );
      return;
    }

    setIsSubmitting(true);
    try {
      await createLandedCostVoucherFn({
        data: {
          warehouseId,
          splitMethod,
          targetInvoiceIds: selectedInvoiceIds,
          note: note.trim() || null,
          postImmediately,
          costItems: costItems.map((c) => ({
            costTypeId: c.costTypeId || null,
            description: c.description.trim() || (isRtl ? "تكلفة إضافية" : "Additional Cost"),
            supplierId: c.supplierId,
            amount: Number(c.amount),
            taxRate: Number(c.taxRate) || 0,
            paymentMethod: "credit",
          })),
        },
      });

      toast.success(
        postImmediately
          ? isRtl
            ? "تم إنشاء وترحيل مستند التكاليف ورسملة المخزون بنجاح!"
            : "Landed cost voucher posted and capitalized!"
          : isRtl
            ? "تم حفظ مسودة مستند التكاليف بنجاح"
            : "Landed cost voucher saved as draft",
      );
      onSuccess();
      onOpenChange(false);
    } catch (e: any) {
      toast.error(
        e?.message || (isRtl ? "تعذر حفظ مستند التكاليف" : "Failed to save landed cost voucher"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      eyebrow={isRtl ? "المشتريات • تكاليف الهبوط" : "Purchases • Landed Costs"}
      icon={<Truck className="size-5 text-primary" />}
      title={isRtl ? "مستند تكاليف مشتريات إضافية" : "Purchase Landed Cost Voucher"}
      subtitle={
        isRtl
          ? "توزيع ورسملة مصاريف النقل والشحن والجمارك على المخزون وتوليد القيود المحاسبية آلياً"
          : "Capitalize shipping, customs and freight into inventory cost layers per IAS 2"
      }
      bodyClassName="flex flex-col gap-4"
      footer={
        <div className="flex w-full flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">
              {isRtl ? "إجمالي التكاليف:" : "Total Costs:"}
            </span>
            <span className="font-mono text-base font-bold text-foreground">
              {money(grandTotal)}
            </span>
            <StatusBadge tone="info" className="ms-2">
              {selectedInvoiceIds.length} {isRtl ? "فواتير محددة" : "invoices"}
            </StatusBadge>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
              className="text-xs"
            >
              {isRtl ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              variant="secondary"
              onClick={() => handleSaveAndPost(false)}
              disabled={isSubmitting || selectedInvoiceIds.length === 0}
              className="text-xs"
            >
              {isRtl ? "حفظ كمسودة" : "Save Draft"}
            </Button>
            <Button
              variant="default"
              onClick={() => handleSaveAndPost(true)}
              disabled={isSubmitting || selectedInvoiceIds.length === 0}
              className="gap-2 text-xs"
            >
              <CheckCircle2 className="size-4" />
              {isRtl ? "اعتماد وترحيل فوراً" : "Post & Capitalize"}
            </Button>
          </div>
        </div>
      }
    >
        {/* ═══ بطاقة الفاتورة والمورد المستهدفة ═══ */}
        {activeInvoice && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/25 bg-gradient-to-r from-primary/[0.08] via-surface-1 to-surface-2/60 p-3.5 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-xl bg-primary/15 text-primary">
                <Receipt className="size-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-foreground font-mono">
                    {activeInvoice.invoiceNumber}
                  </span>
                  <StatusBadge
                    tone={activeInvoice.landedCostStatus === "ALLOCATED" ? "success" : "info"}
                    className="text-[10px] py-0 px-2"
                  >
                    {activeInvoice.landedCostStatus === "ALLOCATED"
                      ? isRtl
                        ? "محمل مسبقاً"
                        : "Allocated"
                      : isRtl
                        ? "جاهزة للتحميل"
                        : "Ready"}
                  </StatusBadge>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground mt-0.5">
                  <span className="flex items-center gap-1 font-semibold text-foreground">
                    <Building2 className="size-3.5 text-primary/70" />
                    {activeInvoice.supplierName}
                  </span>
                  <span>•</span>
                  <span>{activeInvoice.warehouseName}</span>
                  {activeInvoice.createdAt && (
                    <>
                      <span>•</span>
                      <span className="font-mono">{activeInvoice.createdAt.slice(0, 10)}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 ms-auto text-end">
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">
                  {isRtl ? "إجمالي الفاتورة" : "Invoice Total"}
                </span>
                <span className="font-mono text-base font-black text-foreground">
                  {money(Number(activeInvoice.total) || 0)}
                </span>
              </div>
            </div>
          </div>
        )}

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)} className="w-full">
        <TabsList className="grid w-full grid-cols-3 mb-4">
          <TabsTrigger value="invoices" className="text-xs gap-1.5">
            <Receipt className="size-3.5" />
            {isRtl ? "1. فواتير الشراء" : "1. Invoices"}
          </TabsTrigger>
          <TabsTrigger value="costs" className="text-xs gap-1.5">
            <Truck className="size-3.5" />
            {isRtl ? "2. بنود التكاليف والموردين" : "2. Costs & Vendors"}
          </TabsTrigger>
          <TabsTrigger value="allocation" className="text-xs gap-1.5">
            <Layers className="size-3.5" />
            {isRtl ? "3. التوزيع والمعاينة" : "3. Split & Preview"}
          </TabsTrigger>
        </TabsList>

        {/* ─── تبويب 1: اختيار فواتير الشراء ─── */}
        <TabsContent value="invoices" className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {isRtl
                ? "حدد فواتير الشراء التي ترغب في تحميل مصاريف الشحن أو الجمارك على أصنافها:"
                : "Select purchase invoices to absorb landed costs:"}
            </p>
            <div className="flex items-center gap-2">
              <select
                value={filterSupplierId}
                onChange={(e) => setFilterSupplierId(e.target.value)}
                className="text-xs rounded-lg border border-border/80 bg-background px-2.5 py-1 text-foreground"
              >
                <option value="">
                  {isRtl ? "كل الموردين (بما في ذلك النقدي)" : "All Suppliers"}
                </option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.is_system ? (isRtl ? "(مورد نقدي)" : "(Cash)") : ""}
                  </option>
                ))}
              </select>
              <span className="text-xs font-semibold text-foreground whitespace-nowrap">
                {selectedInvoiceIds.length} {isRtl ? "محددة" : "selected"}
              </span>
            </div>
          </div>

          {loadingCandidates ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              {isRtl ? "جاري تحميل فواتير الشراء المتاحة..." : "Loading candidate invoices..."}
            </div>
          ) : candidateInvoices.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/80 p-8 text-center text-xs text-muted-foreground">
              {isRtl
                ? "لا توجد فواتير شراء مؤكدة متاحة حالياً"
                : "No confirmed purchase invoices found"}
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto divide-y divide-border/40 rounded-xl border border-border/70 bg-background">
              {candidateInvoices.map((inv) => {
                const isSelected = selectedInvoiceIds.includes(inv.invoiceId);
                return (
                  <label
                    key={inv.invoiceId}
                    className="flex items-center justify-between p-3 hover:bg-surface-2/40 cursor-pointer text-xs transition"
                  >
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedInvoiceIds((prev) => [...prev, inv.invoiceId]);
                          } else {
                            setSelectedInvoiceIds((prev) =>
                              prev.filter((id) => id !== inv.invoiceId),
                            );
                          }
                          setPreviewResult(null);
                        }}
                        className="rounded border-border text-primary focus:ring-primary size-4"
                      />
                      <div>
                        <div className="font-mono font-bold text-foreground flex items-center gap-2">
                          <span>{inv.invoiceNumber}</span>
                          {inv.landedCostStatus === "ALLOCATED" && (
                            <StatusBadge tone="success" className="text-[10px] py-0 px-1.5">
                              {isRtl ? "محمل مسبقاً" : "Allocated"}
                            </StatusBadge>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          {inv.supplierName} • {inv.warehouseName}
                        </div>
                      </div>
                    </div>
                    <div className="text-end font-mono">
                      <div className="font-bold text-foreground">
                        {money(Number(inv.total) || 0)}
                      </div>
                      <div className="text-[10px] text-muted-foreground font-sans">
                        {inv.createdAt?.slice(0, 10) || "—"}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          <div className="flex justify-end pt-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setActiveTab("costs")}
              disabled={selectedInvoiceIds.length === 0}
              className="text-xs"
            >
              {isRtl ? "التالي: إدخال التكاليف ←" : "Next: Cost Items →"}
            </Button>
          </div>
        </TabsContent>

        {/* ─── تبويب 2: بنود التكاليف والموردين ─── */}
        <TabsContent value="costs" className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              {isRtl
                ? "أدخل تكاليف الشحن، النقل، أو التخليص الجمركي ومقدمي الخدمات:"
                : "Enter freight, customs, clearance fees and service providers:"}
            </p>
            <Button
              size="sm"
              variant="ghost"
              onClick={addCostItem}
              className="h-8 gap-1.5 text-xs text-primary"
            >
              <Plus className="size-3.5" />
              {isRtl ? "إضافة بند تكلفة" : "Add Cost Item"}
            </Button>
          </div>

          <div className="space-y-2.5 max-h-72 overflow-y-auto pe-1">
            {costItems.map((item) => (
              <div
                key={item.id}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-3 rounded-xl border border-border/70 bg-surface-1 items-center"
              >
                <div className="sm:col-span-3">
                  <label className="text-[10px] font-medium text-muted-foreground">
                    {isRtl ? "نوع التكلفة" : "Cost Type"}
                  </label>
                  <select
                    value={item.costTypeId}
                    onChange={(e) => updateCostItem(item.id, "costTypeId", e.target.value)}
                    className="w-full text-xs rounded-lg border border-border/80 bg-background p-1.5 mt-0.5"
                  >
                    <option value="">{isRtl ? "اختر النوع..." : "Select type..."}</option>
                    {costTypes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {isRtl ? t.name_ar : t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="text-[10px] font-medium text-muted-foreground">
                    {isRtl ? "مقدم الخدمة (شركة النقل/المخلص)" : "Supplier"}
                  </label>
                  <select
                    value={item.supplierId}
                    onChange={(e) => updateCostItem(item.id, "supplierId", e.target.value)}
                    className="w-full text-xs rounded-lg border border-border/80 bg-background p-1.5 mt-0.5"
                  >
                    <option value="">{isRtl ? "اختر المورد..." : "Select vendor..."}</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="text-[10px] font-medium text-muted-foreground">
                    {isRtl ? "البيان / الوصف" : "Description"}
                  </label>
                  <FieldInput
                    value={item.description}
                    onChange={(e) => updateCostItem(item.id, "description", e.target.value)}
                    placeholder={isRtl ? "بيان المصروف" : "Description"}
                    className="text-xs h-8 mt-0.5"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="text-[10px] font-medium text-muted-foreground">
                    {isRtl ? "المبلغ الصافي" : "Amount"}
                  </label>
                  <NumberInput
                    value={item.amount ? Number(item.amount) : null}
                    onValueChange={(v) => updateCostItem(item.id, "amount", Number(v ?? 0))}
                    placeholder="0.00"
                    className="text-xs h-8 font-mono mt-0.5"
                  />
                </div>

                <div className="sm:col-span-1 flex justify-end pt-3">
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => removeCostItem(item.id)}
                    disabled={costItems.length <= 1}
                    className="size-7 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-2">
            <FieldInput
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                isRtl ? "ملاحظات إضافية على المستند (اختياري)..." : "Notes (optional)..."
              }
              className="text-xs h-8"
            />
          </div>

          <div className="flex justify-between pt-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setActiveTab("invoices")}
              className="text-xs"
            >
              {isRtl ? "→ فواتير الشراء" : "← Invoices"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setActiveTab("allocation");
                void handleCalculatePreview();
              }}
              disabled={totalCostsNet <= 0}
              className="text-xs"
            >
              {isRtl ? "التالي: معاينة التوزيع ←" : "Next: Preview Split →"}
            </Button>
          </div>
        </TabsContent>

        {/* ─── تبويب 3: التوزيع والمعاينة التفاعلية ─── */}
        <TabsContent value="allocation" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl bg-surface-1 border border-border/70">
            <div>
              <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <Calculator className="size-4 text-primary" />
                {isRtl ? "معيار توزيع التكاليف على الأصناف" : "Cost Allocation Algorithm"}
              </span>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {isRtl
                  ? "يحدد كيفية تقسيم التكلفة الإجمالية بين بنود الأصناف المشتراة"
                  : "Determines how total cost is split across invoice items"}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={splitMethod}
                onChange={(e) => {
                  setSplitMethod(e.target.value as any);
                  setPreviewResult(null);
                }}
                className="text-xs font-medium rounded-lg border border-border/80 bg-background px-3 py-1.5 shadow-xs"
              >
                <option value="BY_VALUE">{isRtl ? "حسب القيمة (BY_VALUE)" : "By Value"}</option>
                <option value="BY_QUANTITY">
                  {isRtl ? "حسب الكمية (BY_QUANTITY)" : "By Quantity"}
                </option>
                <option value="BY_WEIGHT">
                  {isRtl ? "حسب الوزن كجم (BY_WEIGHT)" : "By Weight (Kg)"}
                </option>
                <option value="MANUAL">{isRtl ? "بالتساوي (MANUAL)" : "Equal / Manual"}</option>
              </select>

              <Button
                size="sm"
                variant="outline"
                onClick={handleCalculatePreview}
                disabled={isCalculating || selectedInvoiceIds.length === 0 || totalCostsNet <= 0}
                className="h-8 gap-1.5 text-xs bg-background"
              >
                <TrendingUp className="size-3.5" />
                {isCalculating
                  ? isRtl
                    ? "جاري الحساب..."
                    : "Calculating..."
                  : isRtl
                    ? "إعادة الاحتساب"
                    : "Recalculate"}
              </Button>
            </div>
          </div>

          {/* نتائج المعاينة والأثر على المخزون وCOGS */}
          {previewResult ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 p-3 rounded-xl bg-surface-1 border border-border/70 text-xs">
                <div>
                  <span className="text-muted-foreground">
                    {isRtl ? "إجمالي التكلفة الموزعة:" : "Total Distributed:"}
                  </span>
                  <div className="font-mono text-sm font-bold text-foreground">
                    {money(previewResult.totalAllocated)}
                  </div>
                </div>
                <div>
                  <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                    {isRtl ? "المحمل على المخزون (131x):" : "To Inventory (131x):"}
                  </span>
                  <div className="font-mono text-sm font-bold text-emerald-600 dark:text-emerald-400">
                    {money(previewResult.inventoryAbsorbedTotal)}
                  </div>
                </div>
                <div>
                  <span className="text-amber-600 dark:text-amber-400 font-medium">
                    {isRtl ? "المحمل على تكلفة المبيعات (COGS):" : "To COGS (Sold Stock):"}
                  </span>
                  <div className="font-mono text-sm font-bold text-amber-600 dark:text-amber-400">
                    {money(previewResult.cogsAbsorbedTotal)}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-border/70 max-h-56">
                <table className="w-full text-xs text-start">
                  <thead className="bg-surface-2/60 text-muted-foreground border-b border-border/60">
                    <tr>
                      <th className="p-2.5 text-start font-medium">
                        {isRtl ? "الصنف" : "Product"}
                      </th>
                      <th className="p-2.5 text-end font-medium">{isRtl ? "الكمية" : "Qty"}</th>
                      <th className="p-2.5 text-end font-medium">
                        {isRtl ? "السعر السابق" : "Old Cost"}
                      </th>
                      <th className="p-2.5 text-end font-medium">
                        {isRtl ? "حصة التكلفة" : "Allocated"}
                      </th>
                      <th className="p-2.5 text-end font-medium">
                        {isRtl ? "السعر الجديد" : "New Unit Cost"}
                      </th>
                      <th className="p-2.5 text-end font-medium">{isRtl ? "للمخزون" : "To Inv"}</th>
                      <th className="p-2.5 text-end font-medium">
                        {isRtl ? "لـ COGS" : "To COGS"}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40 bg-background font-mono">
                    {previewResult.lines.map((l) => (
                      <tr key={l.invoiceItemId} className="hover:bg-surface-2/30">
                        <td className="p-2.5 font-sans text-start font-medium text-foreground">
                          {isRtl ? l.productNameAr || l.productName : l.productName}
                        </td>
                        <td className="p-2.5 text-end font-mono">{Number(l.originalQty) || 0}</td>
                        <td className="p-2.5 text-end font-mono">
                          {money(Number(l.originalUnitCost) || 0)}
                        </td>
                        <td className="p-2.5 text-end font-mono text-primary font-bold">
                          +{money(Number(l.allocatedCost) || 0)}
                        </td>
                        <td className="p-2.5 text-end font-mono font-bold text-foreground">
                          {money(Number(l.newUnitCost) || 0)}
                        </td>
                        <td className="p-2.5 text-end font-mono text-emerald-600 font-semibold">
                          {money(Number(l.inventoryAbsorbed) || 0)}
                        </td>
                        <td className="p-2.5 text-end font-mono text-amber-600 font-semibold">
                          {money(Number(l.cogsAbsorbed) || 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border/80 p-8 text-center text-xs text-muted-foreground">
              {isRtl
                ? "اضغط «إعادة الاحتساب» أو غير معيار التوزيع لعرض أثر التكلفة على الأصناف"
                : "Click Recalculate to view unit cost impact"}
            </div>
          )}

          <div className="flex justify-start pt-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setActiveTab("costs")}
              className="text-xs"
            >
              {isRtl ? "→ بنود التكاليف" : "← Cost Items"}
            </Button>
          </div>
        </TabsContent>
      </Tabs>
    </VortexDrawerDialog>
  );
}
