/**
 * حوار ومكون إنشاء ومعاينة وتوزيع تكاليف المشتريات الإضافية (Landed Cost Voucher Dialog).
 */

import { useState, useEffect } from "react";
import {
  Truck,
  Plus,
  Trash2,
  Calculator,
  AlertCircle,
  CheckCircle2,
  Receipt,
  ArrowRight,
  TrendingUp,
} from "lucide-react";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import { Button } from "@/components/ui/button";
import { FieldInput, NumberInput } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toast } from "sonner";
import {
  getLandedCostCandidatesFn,
  previewLandedCostAllocationFn,
  createLandedCostVoucherFn,
} from "@/functions/purchasing/landed-costs";
import type { SplitEngineResult } from "@/server/domains/purchasing";

interface LandedCostItemState {
  id: string;
  costTypeId: string;
  description: string;
  supplierId: string;
  amount: number;
  taxRate: number;
}

export function LandedCostVoucherDialog({
  open,
  onOpenChange,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}) {
  const { lang } = useI18n();
  const ar = lang === "ar";

  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [candidateInvoices, setCandidateInvoices] = useState<any[]>([]);
  const [costTypes, setCostTypes] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);

  // نموذج المستند
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  const [splitMethod, setSplitMethod] = useState<
    "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT" | "MANUAL"
  >("BY_VALUE");
  const [note, setNote] = useState("");
  const [costItems, setCostItems] = useState<LandedCostItemState[]>([
    {
      id: "item-1",
      costTypeId: "",
      description: "أجور نقل وشحن بضائع",
      supplierId: "",
      amount: 0,
      taxRate: 0,
    },
  ]);

  // حالة المعاينة والحساب
  const [isCalculating, setIsCalculating] = useState(false);
  const [previewResult, setPreviewResult] = useState<SplitEngineResult | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // جلب البيانات عند الفتح
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingCandidates(true);
    void (async () => {
      try {
        const res = await getLandedCostCandidatesFn({ data: {} });
        if (cancelled) return;
        setCandidateInvoices(res.invoices);
        setCostTypes(res.costTypes);

        // جلب قائمة الموردين
        const { supabase } = await import("@/integrations/supabase/client");
        const { data: sups } = await supabase.from("suppliers").select("id, name").order("name");
        if (cancelled) return;
        setSuppliers(sups ?? []);
      } catch (e: any) {
        toast.error(e?.message || "فشل تحميل بيانات المشتريات");
      } finally {
        if (!cancelled) setLoadingCandidates(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  // إضافة سطر تكلفة جديد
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

  // حذف سطر تكلفة
  const removeCostItem = (id: string) => {
    if (costItems.length <= 1) return;
    setCostItems((prev) => prev.filter((i) => i.id !== id));
  };

  // تحديث سطر تكلفة
  const updateCostItem = (id: string, field: keyof LandedCostItemState, val: any) => {
    setCostItems((prev) => prev.map((i) => (i.id === id ? { ...i, [field]: val } : i)));
  };

  const totalCostsNet = costItems.reduce((s, i) => s + (Number(i.amount) || 0), 0);
  const totalTax = costItems.reduce(
    (s, i) => s + ((Number(i.amount) || 0) * (Number(i.taxRate) || 0)) / 100,
    0,
  );
  const grandTotal = totalCostsNet + totalTax;

  // تشغيل المعاينة والحسابات
  const handleCalculatePreview = async () => {
    if (selectedInvoiceIds.length === 0) {
      return toast.error("يرجى اختيار فاتورة شراء واحدة على الأقل");
    }
    if (totalCostsNet <= 0) {
      return toast.error("يرجى إدخال مبلغ صحيح للتكلفة الإضافية");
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
      toast.success(ar ? "تم احتساب التوزيع بنجاح" : "Allocations calculated");
    } catch (e: any) {
      toast.error(e?.message || "فشل احتساب التوزيع");
    } finally {
      setIsCalculating(false);
    }
  };

  // حفظ وترحيل المستند
  const handleSaveAndPost = async (postImmediately: boolean) => {
    if (selectedInvoiceIds.length === 0) {
      return toast.error("اختر فواتير الشراء المستهدفة");
    }
    const invalidItem = costItems.find((i) => !i.supplierId || Number(i.amount) <= 0);
    if (invalidItem) {
      return toast.error("يرجى تحديد مورد الخدمة ومبلغ موجب لكل بند تكلفة");
    }

    // المستودع يؤخذ من أول فاتورة مختارة
    const firstInv = candidateInvoices.find((i) => i.invoiceId === selectedInvoiceIds[0]);
    const warehouseId = firstInv?.warehouseId;
    if (!warehouseId) return toast.error("المستودع غير محدد");

    setIsSubmitting(true);
    try {
      await createLandedCostVoucherFn({
        data: {
          warehouseId,
          splitMethod,
          targetInvoiceIds: selectedInvoiceIds,
          note,
          postImmediately,
          costItems: costItems.map((c) => ({
            costTypeId: c.costTypeId || null,
            description: c.description.trim() || "تكلفة إضافية",
            supplierId: c.supplierId,
            amount: Number(c.amount),
            taxRate: Number(c.taxRate) || 0,
            paymentMethod: "credit",
          })),
        },
      });

      toast.success(
        postImmediately
          ? ar
            ? "تم إنشاء وترحيل مستند التكاليف ورسملة المخزون بنجاح!"
            : "Landed cost voucher posted successfully!"
          : ar
            ? "تم حفظ مسودة مستند التكاليف"
            : "Landed cost voucher saved as draft",
      );
      onSuccess();
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e?.message || "فشل حفظ مستند التكاليف");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      size="2xl"
      eyebrow={ar ? "إدارة التكاليف الإضافية" : "Purchase Landed Costs"}
      icon={<Truck className="size-5 text-primary" />}
      title={ar ? "إضافة وتوزيع تكاليف المشتريات (شحن / جمارك / نقل)" : "New Landed Cost Voucher"}
      subtitle={
        ar
          ? "رسملة تكاليف الشحن والجمارك على المخزون طبقاً للمعيار الدولي IAS 2 وتوليد القيود المحاسبية آلياً"
          : "Capitalize freight and customs into inventory value per IAS 2"
      }
      bodyClassName="flex flex-col gap-6"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <div className="text-xs text-muted-foreground">
            {ar ? "إجمالي التكاليف:" : "Total Landed Costs:"}{" "}
            <span className="font-mono font-bold text-foreground">{money(grandTotal)}</span>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              variant="secondary"
              onClick={() => handleSaveAndPost(false)}
              disabled={isSubmitting || selectedInvoiceIds.length === 0}
            >
              {ar ? "حفظ كمسودة" : "Save Draft"}
            </Button>
            <Button
              variant="default"
              onClick={() => handleSaveAndPost(true)}
              disabled={isSubmitting || selectedInvoiceIds.length === 0}
              className="gap-2"
            >
              <CheckCircle2 className="size-4" />
              {ar ? "اعتماد وترحيل التكاليف فوراً" : "Post & Capitalize"}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-6">
        {/* الخطوة 1: اختيار فواتير الشراء */}
        <div className="rounded-xl border border-border/70 bg-surface-2/20 p-4">
          <h4 className="mb-2 text-sm font-semibold text-foreground flex items-center gap-2">
            <Receipt className="size-4 text-primary" />
            {ar
              ? "1. حدد فواتير الشراء المستهدفة لتحميل التكاليف عليها"
              : "1. Select Target Purchase Invoices"}
          </h4>
          {loadingCandidates ? (
            <p className="text-xs text-muted-foreground py-2">
              {ar ? "جاري تحميل الفواتير..." : "Loading..."}
            </p>
          ) : candidateInvoices.length === 0 ? (
            <p className="text-xs text-muted-foreground py-2">
              {ar ? "لا توجد فواتير شراء مؤكدة متاحة" : "No invoices found"}
            </p>
          ) : (
            <div className="max-h-44 overflow-y-auto divide-y divide-border/40 rounded-lg border border-border/50 bg-background">
              {candidateInvoices.map((inv) => {
                const isSelected = selectedInvoiceIds.includes(inv.invoiceId);
                return (
                  <label
                    key={inv.invoiceId}
                    className="flex items-center justify-between p-2.5 hover:bg-surface-2/50 cursor-pointer text-xs"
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
                          setPreviewResult(null); // إعادة تصفير المعاينة عند تغيير الفواتير
                        }}
                        className="rounded border-border text-primary focus:ring-primary size-4"
                      />
                      <div>
                        <div className="font-semibold text-foreground">{inv.invoiceNumber}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {inv.supplierName} • {inv.warehouseName}
                        </div>
                      </div>
                    </div>
                    <div className="text-end">
                      <div className="font-mono font-medium text-foreground">
                        {money(inv.total)}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {inv.createdAt?.slice(0, 10)}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {/* الخطوة 2: بنود التكاليف الإضافية ومقدمي الخدمات */}
        <div className="rounded-xl border border-border/70 bg-surface-2/20 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Truck className="size-4 text-primary" />
              {ar
                ? "2. بنود ومبالغ التكاليف الإضافية (نقل، جمارك، تأمين)"
                : "2. Cost Items & Suppliers"}
            </h4>
            <Button size="sm" variant="ghost" onClick={addCostItem} className="h-8 gap-1 text-xs">
              <Plus className="size-3.5" />
              {ar ? "إضافة بند تكلفة" : "Add Item"}
            </Button>
          </div>

          <div className="space-y-2.5">
            {costItems.map((item, idx) => (
              <div
                key={item.id}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-lg border border-border/60 bg-background items-center"
              >
                <div className="sm:col-span-3">
                  <label className="text-[10px] text-muted-foreground">
                    {ar ? "نوع التكلفة" : "Cost Type"}
                  </label>
                  <select
                    value={item.costTypeId}
                    onChange={(e) => updateCostItem(item.id, "costTypeId", e.target.value)}
                    className="w-full text-xs rounded-md border border-border/70 bg-surface-1 p-1.5"
                  >
                    <option value="">{ar ? "اختر النوع..." : "Select type..."}</option>
                    {costTypes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {ar ? t.name_ar : t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="text-[10px] text-muted-foreground">
                    {ar ? "مورد الخدمة (شركة النقل / المخلص)" : "Supplier"}
                  </label>
                  <select
                    value={item.supplierId}
                    onChange={(e) => updateCostItem(item.id, "supplierId", e.target.value)}
                    className="w-full text-xs rounded-md border border-border/70 bg-surface-1 p-1.5"
                  >
                    <option value="">{ar ? "اختر المورد..." : "Select supplier..."}</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="text-[10px] text-muted-foreground">
                    {ar ? "الوصف" : "Description"}
                  </label>
                  <FieldInput
                    value={item.description}
                    onChange={(e) => updateCostItem(item.id, "description", e.target.value)}
                    placeholder={ar ? "بيان المصروف" : "Description"}
                    className="text-xs h-8"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="text-[10px] text-muted-foreground">
                    {ar ? "المبلغ الصافي" : "Amount"}
                  </label>
                  <NumberInput
                    value={item.amount || ""}
                    onChange={(e) => updateCostItem(item.id, "amount", Number(e.target.value))}
                    placeholder="0.00"
                    className="text-xs h-8 font-mono"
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
        </div>

        {/* الخطوة 3: طريقة التوزيع والمعاينة التفاعلية */}
        <div className="rounded-xl border border-border/70 bg-surface-2/20 p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <Calculator className="size-4 text-primary" />
                {ar ? "3. أساس توزيع التكلفة على الأصناف" : "3. Split Basis & Allocation"}
              </h4>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "اختر المعيار الحسابي لتوزيع التكلفة بين أصناف الفاتورة"
                  : "Choose the allocation algorithm"}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={splitMethod}
                onChange={(e) => {
                  setSplitMethod(e.target.value as any);
                  setPreviewResult(null);
                }}
                className="text-xs font-medium rounded-lg border border-border/80 bg-background px-3 py-1.5 shadow-sm"
              >
                <option value="BY_VALUE">{ar ? "حسب القيمة (BY_VALUE)" : "By Value"}</option>
                <option value="BY_QUANTITY">
                  {ar ? "حسب الكمية (BY_QUANTITY)" : "By Quantity"}
                </option>
                <option value="BY_WEIGHT">
                  {ar ? "حسب الوزن كجم (BY_WEIGHT)" : "By Weight (Kg)"}
                </option>
                <option value="MANUAL">{ar ? "بالتساوي (MANUAL)" : "Equal / Manual"}</option>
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
                  ? ar
                    ? "جاري الاحتساب..."
                    : "Calculating..."
                  : ar
                    ? "معاينة الأثر والتوزيع"
                    : "Preview Impact"}
              </Button>
            </div>
          </div>

          {/* جدول المعاينة التفصيلي */}
          {previewResult && (
            <div className="space-y-3 pt-2">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-3 rounded-lg bg-surface-1 border border-border/60 text-xs">
                <div>
                  <span className="text-muted-foreground">
                    {ar ? "إجمالي التكلفة الموزعة:" : "Total Distributed:"}
                  </span>
                  <div className="font-mono font-bold text-foreground">
                    {money(previewResult.totalAllocated)}
                  </div>
                </div>
                <div>
                  <span className="text-muted-foreground">
                    {ar ? "المحمل على المخزون (131x):" : "To Inventory:"}
                  </span>
                  <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    {money(previewResult.inventoryAbsorbedTotal)}
                  </div>
                </div>
                <div>
                  <span className="text-muted-foreground">
                    {ar ? "المحمل على تكلفة المبيعات (COGS):" : "To COGS (Sold):"}
                  </span>
                  <div className="font-mono font-bold text-amber-600 dark:text-amber-400">
                    {money(previewResult.cogsAbsorbedTotal)}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-border/70 max-h-56">
                <table className="w-full text-xs text-start">
                  <thead className="bg-surface-2/60 text-muted-foreground border-b border-border/60">
                    <tr>
                      <th className="p-2 text-start font-medium">{ar ? "الصنف" : "Product"}</th>
                      <th className="p-2 text-end font-medium">{ar ? "الكمية" : "Qty"}</th>
                      <th className="p-2 text-end font-medium">
                        {ar ? "التكلفة السابقة" : "Old Cost"}
                      </th>
                      <th className="p-2 text-end font-medium">
                        {ar ? "حصة التكلفة" : "Allocated"}
                      </th>
                      <th className="p-2 text-end font-medium">
                        {ar ? "التكلفة الجديدة" : "New Unit Cost"}
                      </th>
                      <th className="p-2 text-end font-medium">{ar ? "للمخزون" : "Inventory"}</th>
                      <th className="p-2 text-end font-medium">{ar ? "لـ COGS" : "COGS"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40 bg-background">
                    {previewResult.lines.map((l) => (
                      <tr key={l.invoiceItemId} className="hover:bg-surface-2/30 font-mono">
                        <td className="p-2 text-start font-sans text-foreground">
                          {ar ? l.productNameAr || l.productName : l.productName}
                        </td>
                        <td className="p-2 text-end">{l.originalQty}</td>
                        <td className="p-2 text-end">{money(l.originalUnitCost)}</td>
                        <td className="p-2 text-end text-primary font-semibold">
                          +{money(l.allocatedCost)}
                        </td>
                        <td className="p-2 text-end font-bold text-foreground">
                          {money(l.newUnitCost)}
                        </td>
                        <td className="p-2 text-end text-emerald-600">
                          {money(l.inventoryAbsorbed)}
                        </td>
                        <td className="p-2 text-end text-amber-600">{money(l.cogsAbsorbed)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </VortexDrawerDialog>
  );
}
