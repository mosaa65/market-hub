import * as React from "react";
import {
  Truck,
  Plus,
  Trash2,
  Building2,
  ShieldCheck,
  Boxes,
  Tag,
  FileText,
  Calculator,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  TrendingUp,
  Percent,
  Coins,
  Scale,
  Sparkles,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { PaymentMethodSelect } from "@/components/ui/payment-method/payment-method-select";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { Button } from "@/components/ui/button";
import { AmountInput } from "@/components/ui/amount-input";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface LandedCostDraftItem {
  id: string;
  costTypeId: string;
  costTypeCode?: string;
  description: string;
  /**
   * لم يعد يُعرض في الشاشة: يُحفظ فقط لبنود قديمة سُجّلت آجلًا على مورد خدمة
   * حتى لا يتغير قيدها المحاسبي عند تعديل الفاتورة.
   */
  supplierId?: string;
  amount: number | string;
  taxRate: number;
  /**
   * نوع التسوية الذي يفهمه الخادم: `cash` يُرحَّل على الصندوق، `bank` على
   * البنك/المحفظة المختارة. `credit` يبقى فقط لبنود قديمة سُجّلت آجلًا.
   */
  paymentMethod: "credit" | "cash" | "bank";
  /** المعرّف الكتالوجي لطريقة الدفع المختارة من المنتقي الموحد (cash, kuraimi_bank, jaib…). */
  paymentMethodId?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentReference?: string | null;
}

export interface PurchaseLandedCostsSectionProps {
  isRtl: boolean;
  costTypes: Array<{
    id: string;
    code: string;
    name: string;
    name_ar: string;
    default_split_method?: string;
  }>;
  items: Array<{
    lineKey: string;
    product: { id: string; name: string; sku?: string | null; tracking?: string | null };
    quantity: number | string;
    unitPrice: number | string;
    uomLabel?: string;
  }>;
  subtotal: number;
  costs: LandedCostDraftItem[];
  splitMethod: "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT";
  onAddCost: (initialData?: Partial<LandedCostDraftItem>) => void;
  onUpdateCost: (index: number, patch: Partial<LandedCostDraftItem>) => void;
  onRemoveCost: (index: number) => void;
  onSplitMethodChange: (method: "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT") => void;
  onBackToItems: () => void;
}

/** تحويل قيمة طريقة الدفع من الكتالوج إلى نوع التسوية الذي يرحّله الخادم. */
function toLandedCostSettlement(legacyValue?: string | null): LandedCostDraftItem["paymentMethod"] {
  if (legacyValue === "credit") return "credit";
  if (!legacyValue || legacyValue === "cash") return "cash";
  return "bank";
}

export function PurchaseLandedCostsSection({
  isRtl,
  costTypes,
  items,
  subtotal,
  costs,
  splitMethod,
  onAddCost,
  onUpdateCost,
  onRemoveCost,
  onSplitMethodChange,
  onBackToItems,
}: PurchaseLandedCostsSectionProps) {
  // طرق الدفع المفعّلة لقسم المشتريات (نفس مصدر المنتقي الموحد في الفاتورة).
  // الشيكات مستبعدة لأن بند التكلفة لا يحمل بيانات الشيك.
  const { methods: allPaymentMethods, isLoading: paymentMethodsLoading } =
    usePaymentMethodsForContext("purchases", { includeCredit: true });
  const paymentMethods = React.useMemo(
    () => allPaymentMethods.filter((m) => m.legacyValue !== "cheque"),
    [allPaymentMethods],
  );

  // حساب إجمالي تكاليف الشراء
  const totalLandedCost = React.useMemo(() => {
    return costs.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
  }, [costs]);

  // إجمالي كميات الأصناف
  const totalQuantity = React.useMemo(() => {
    return items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  }, [items]);

  // نسبة التحميل على الفاتورة
  const costPercentage = React.useMemo(() => {
    if (subtotal <= 0 || totalLandedCost <= 0) return 0;
    return (totalLandedCost / subtotal) * 100;
  }, [subtotal, totalLandedCost]);

  // حساب توزيع التكاليف الفوري على الأصناف
  const allocationPreview = React.useMemo(() => {
    if (items.length === 0 || totalLandedCost <= 0) return [];

    let totalWeight = 0;
    const itemWeights = items.map((item) => {
      const q = Math.max(0, Number(item.quantity) || 0);
      const p = Math.max(0, Number(item.unitPrice) || 0);
      let weight = 0;
      if (splitMethod === "BY_QUANTITY") {
        weight = q;
      } else {
        // BY_VALUE هو الافتراضي
        weight = q * p;
      }
      totalWeight += weight;
      return weight;
    });

    const effectiveTotalWeight = totalWeight > 0 ? totalWeight : items.length;

    let runningAllocated = 0;
    return items.map((item, idx) => {
      const q = Math.max(0, Number(item.quantity) || 0);
      const p = Math.max(0, Number(item.unitPrice) || 0);
      const weight = totalWeight > 0 ? itemWeights[idx] : 1;
      const isLast = idx === items.length - 1;

      let lineAllocated = 0;
      if (isLast) {
        lineAllocated = Math.round((totalLandedCost - runningAllocated) * 100) / 100;
      } else {
        lineAllocated = Math.round(((totalLandedCost * weight) / effectiveTotalWeight) * 100) / 100;
        runningAllocated += lineAllocated;
      }

      const costPerUnit = q > 0 ? lineAllocated / q : 0;
      const effectiveUnitCost = p + costPerUnit;
      const lineTotalLanded = q * effectiveUnitCost;

      return {
        lineKey: item.lineKey,
        productName: item.product.name,
        sku: item.product.sku,
        quantity: q,
        uomLabel: item.uomLabel,
        originalUnitCost: p,
        allocatedAmount: lineAllocated,
        allocatedPerUnit: costPerUnit,
        effectiveUnitCost,
        lineTotalLanded,
      };
    });
  }, [items, totalLandedCost, splitMethod]);

  // أيقونة حسب نوع التكلفة
  const getCostTypeIcon = (code?: string) => {
    switch (code) {
      case "FREIGHT":
        return <Truck className="size-4 text-sky-500" />;
      case "CUSTOMS":
      case "CLEARANCE":
        return <Building2 className="size-4 text-amber-500" />;
      case "INSURANCE":
        return <ShieldCheck className="size-4 text-emerald-500" />;
      case "HANDLING":
        return <Boxes className="size-4 text-purple-500" />;
      default:
        return <Tag className="size-4 text-primary" />;
    }
  };

  return (
    <div className="space-y-3 pb-4">
      {/* ─── الرأس وشريط الإجراءات السريعة ─── */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-amber-500/20 bg-gradient-to-br from-amber-500/[0.08] via-card to-card p-2.5 shadow-xs sm:flex-row sm:items-center sm:justify-between sm:p-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 shadow-sm">
            <Truck className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-sm font-bold text-foreground">
                {isRtl ? "تكاليف ومصاريف الشراء الإضافية" : "Additional Landed Costs"}
              </h3>
              <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                {toSystemDigits(costs.length)} {isRtl ? "تكاليف" : "costs"}
              </span>
            </div>
            <p className="mt-0.5 hidden text-[11px] text-muted-foreground sm:line-clamp-1">
              {isRtl
                ? "أضف أجور الشحن، الرسوم الجمركية، والتخليص لتوزيعها ورسملتها آلياً على المخزون"
                : "Add freight, customs, and clearance to automatically allocate and capitalize on inventory"}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:items-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onBackToItems}
            className="h-8 gap-1.5 border-border/80 bg-background text-xs font-semibold"
          >
            {isRtl ? <ArrowRight className="size-3.5" /> : <ArrowLeft className="size-3.5" />}
            <span>{isRtl ? "العودة للأصناف" : "Back to Items"}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => onAddCost()}
            className="h-8 gap-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-sm"
          >
            <Plus className="size-3.5" />
            <span>{isRtl ? "إضافة تكلفة شراء" : "Add Landed Cost"}</span>
          </Button>
        </div>
      </div>

      {/* ─── أزرار الإضافة السريعة للتكاليف الشائعة ─── */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold text-muted-foreground me-0.5">
          {isRtl ? "إضافة سريعة:" : "Quick add:"}
        </span>
        <button
          type="button"
          onClick={() => {
            const t = costTypes.find((c) => c.code === "FREIGHT");
            onAddCost({
              costTypeId: t?.id || "",
              costTypeCode: "FREIGHT",
              description: isRtl ? "أجور شحن ونقل بضاعة" : "Freight & Transport",
            });
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/25 bg-sky-500/10 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 transition active:scale-95"
        >
          <Truck className="size-3.5" />
          <span>{isRtl ? "+ شحن ونقل" : "+ Freight"}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const t = costTypes.find((c) => c.code === "CUSTOMS");
            onAddCost({
              costTypeId: t?.id || "",
              costTypeCode: "CUSTOMS",
              description: isRtl ? "رسوم وضرائب جمركية" : "Customs & Duties",
            });
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 transition active:scale-95"
        >
          <Building2 className="size-3.5" />
          <span>{isRtl ? "+ رسوم جمركية" : "+ Customs"}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const t = costTypes.find((c) => c.code === "CLEARANCE");
            onAddCost({
              costTypeId: t?.id || "",
              costTypeCode: "CLEARANCE",
              description: isRtl ? "أتعاب تخليص جمركي وميناء" : "Customs Clearance",
            });
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition active:scale-95"
        >
          <FileText className="size-3.5" />
          <span>{isRtl ? "+ تخليص جمركي" : "+ Clearance"}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const t = costTypes.find((c) => c.code === "HANDLING");
            onAddCost({
              costTypeId: t?.id || "",
              costTypeCode: "HANDLING",
              description: isRtl ? "مصاريف تحميل وتنزيل وعمالة" : "Handling & Labor",
            });
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/25 bg-purple-500/10 px-2 py-0.5 text-[11px] font-semibold text-purple-700 dark:text-purple-300 hover:bg-purple-500/20 transition active:scale-95"
        >
          <Boxes className="size-3.5" />
          <span>{isRtl ? "+ تحميل وتنزيل" : "+ Handling"}</span>
        </button>
      </div>

      {/* ─── قائمة بنود التكاليف الإضافية ─── */}
      {costs.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-border/80 bg-surface/40 p-4 text-center sm:p-5">
          <div className="grid size-10 place-items-center rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <Truck className="size-5" />
          </div>
          <h4 className="mt-2 text-sm font-bold text-foreground">
            {isRtl ? "لا توجد تكاليف إضافية مضافة لهذه الفاتورة" : "No Landed Costs Added Yet"}
          </h4>
          <p className="mt-1 max-w-sm text-xs text-muted-foreground">
            {isRtl
              ? "إذا كانت هناك أجور شحن، تخليص جمركي، أو مصاريف تحميل، أضفها هنا لتوزع تلقائياً على سعر التكلفة لكل صنف."
              : "Add shipping, customs, or handling expenses here to distribute them automatically onto item unit costs."}
          </p>
          <Button
            type="button"
            size="sm"
            onClick={() => onAddCost()}
            className="mt-3 h-8 gap-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
          >
            <Plus className="size-3.5" />
            <span>{isRtl ? "إضافة أول تكلفة شراء" : "Add First Landed Cost"}</span>
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {costs.map((cost, index) => {
            const selectedType = costTypes.find((t) => t.id === cost.costTypeId);
            return (
              <div
                key={cost.id}
                className="group relative rounded-xl border border-border/80 bg-card p-2.5 shadow-xs transition hover:border-amber-500/40 hover:shadow-sm sm:p-3"
              >
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:items-start lg:grid-cols-12">
                  {/* نوع التكلفة */}
                  <div className="lg:col-span-3">
                    <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                      {isRtl ? "نوع التكلفة" : "Cost Type"}
                    </label>
                    <Select
                      value={cost.costTypeId || ""}
                      onValueChange={(val) => {
                        const t = costTypes.find((x) => x.id === val);
                        onUpdateCost(index, {
                          costTypeId: val,
                          costTypeCode: t?.code,
                          description:
                            !cost.description ||
                            costTypes.some(
                              (x) => x.name_ar === cost.description || x.name === cost.description,
                            )
                              ? (isRtl ? t?.name_ar : t?.name) || cost.description
                              : cost.description,
                        });
                      }}
                    >
                      <SelectTrigger className="h-9 text-xs font-semibold">
                        <div className="flex items-center gap-1.5 truncate">
                          {getCostTypeIcon(selectedType?.code)}
                          <SelectValue
                            placeholder={isRtl ? "اختر نوع التكلفة" : "Select cost type"}
                          />
                        </div>
                      </SelectTrigger>
                      <SelectContent>
                        {costTypes.map((t) => (
                          <SelectItem key={t.id} value={t.id} className="text-xs">
                            <div className="flex items-center gap-2">
                              {getCostTypeIcon(t.code)}
                              <span>{isRtl ? t.name_ar : t.name}</span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* البيان / الوصف */}
                  <div className="lg:col-span-3">
                    <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                      {isRtl ? "البيان / الوصف" : "Description"}
                    </label>
                    <Input
                      value={cost.description}
                      onChange={(e) => onUpdateCost(index, { description: e.target.value })}
                      placeholder={
                        isRtl ? "مثال: أجور شاحنة / بيان جمركي" : "e.g. Truck Freight #102"
                      }
                      className="h-9 text-xs"
                    />
                  </div>

                  {/* طريقة الدفع لهذا البند (المنتقي الموحد) */}
                  <div className="lg:col-span-3">
                    <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                      {isRtl ? "طريقة الدفع" : "Payment Method"}
                    </label>
                    <PaymentMethodSelect
                      context="purchases"
                      methods={paymentMethods}
                      loading={paymentMethodsLoading}
                      triggerClassName="h-9 rounded-lg"
                      // البنود القديمة المسجلة آجلًا تبقى ظاهرة كما هي، والجديدة بلا آجل.
                      includeCredit={cost.paymentMethod === "credit"}
                      value={
                        cost.paymentMethodId ||
                        (cost.paymentMethod === "bank" ? "bank_transfer" : cost.paymentMethod)
                      }
                      onChange={(method) =>
                        onUpdateCost(index, {
                          paymentMethodId: method.id,
                          paymentMethod: toLandedCostSettlement(method.legacyValue),
                        })
                      }
                      settlement={{
                        method:
                          cost.paymentMethod === "bank" ? "bank_transfer" : cost.paymentMethod,
                        paymentMethodId: cost.paymentMethodId ?? null,
                        cashboxId: cost.cashboxId ?? null,
                        bankAccountId: cost.bankAccountId ?? null,
                        reference: cost.paymentReference ?? "",
                      }}
                      onSettlementChange={(next) =>
                        onUpdateCost(index, {
                          paymentMethodId: next.paymentMethodId ?? cost.paymentMethodId ?? null,
                          paymentMethod: toLandedCostSettlement(next.method),
                          cashboxId: next.cashboxId ?? null,
                          bankAccountId: next.bankAccountId ?? null,
                          paymentReference: next.reference?.trim() ? next.reference : null,
                        })
                      }
                    />
                  </div>

                  {/* المبلغ وزر الحذف */}
                  <div className="flex items-end gap-2 lg:col-span-3">
                    <div className="flex-1 min-w-0">
                      <label className="mb-1 block text-[11px] font-bold text-amber-700 dark:text-amber-400">
                        {isRtl ? "المبلغ (ر.ي)" : "Amount"}
                      </label>
                      <AmountInput
                        value={cost.amount === "" ? null : Number(cost.amount)}
                        onValueChange={(v) => onUpdateCost(index, { amount: v ?? "" })}
                        placeholder="0"
                        className="h-9 text-xs font-bold text-end border-amber-500/30 bg-amber-500/5 focus-visible:ring-amber-500/30"
                        aria-label={isRtl ? "مبلغ التكلفة" : "Cost Amount"}
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => onRemoveCost(index)}
                      title={isRtl ? "حذف هذا البند" : "Remove cost item"}
                      className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ─── خيارات طريقة التوزيع (Split Method) ─── */}
      <div className="rounded-xl border border-border/80 bg-card p-2.5 shadow-xs sm:p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h4 className="text-xs font-bold text-foreground flex items-center gap-1.5">
              <Scale className="size-3.5 text-primary" />
              <span>{isRtl ? "طريقة توزيع التكاليف على الأصناف:" : "Cost Allocation Method:"}</span>
            </h4>
            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
              {splitMethod === "BY_VALUE" &&
                (isRtl
                  ? "حسب القيمة (المعيار المحاسبي الموصى به): الصنف الأغلى يتحمل نسبة أكبر من التكلفة."
                  : "By Value (IAS 2 standard): higher value items absorb proportional cost.")}
              {splitMethod === "BY_QUANTITY" &&
                (isRtl
                  ? "حسب الكمية: كل وحدة من البضاعة تتحمل نفس المبلغ تماماً من أجور الشحن."
                  : "By Quantity: every unit absorbs an identical share of landed costs.")}
              {splitMethod === "BY_WEIGHT" &&
                (isRtl
                  ? "حسب الوزن: للأصناف الثقيلة التي تستهلك شحناً أكبر بناءً على أوزان العبوات."
                  : "By Weight: heavier packages absorb more transport costs.")}
            </p>
          </div>

          <div className="grid w-full grid-cols-3 rounded-lg border border-border/80 bg-muted/50 p-0.5 sm:inline-grid sm:w-auto sm:shrink-0">
            <button
              type="button"
              onClick={() => onSplitMethodChange("BY_VALUE")}
              className={cn(
                "flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-bold transition sm:px-3",
                splitMethod === "BY_VALUE"
                  ? "bg-background text-foreground shadow-xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Coins className="size-3" />
              <span>{isRtl ? "حسب القيمة" : "By Value"}</span>
            </button>
            <button
              type="button"
              onClick={() => onSplitMethodChange("BY_QUANTITY")}
              className={cn(
                "flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-bold transition sm:px-3",
                splitMethod === "BY_QUANTITY"
                  ? "bg-background text-foreground shadow-xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Boxes className="size-3" />
              <span>{isRtl ? "حسب الكمية" : "By Quantity"}</span>
            </button>
            <button
              type="button"
              onClick={() => onSplitMethodChange("BY_WEIGHT")}
              className={cn(
                "flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-bold transition sm:px-3",
                splitMethod === "BY_WEIGHT"
                  ? "bg-background text-foreground shadow-xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Scale className="size-3" />
              <span>{isRtl ? "حسب الوزن" : "By Weight"}</span>
            </button>
          </div>
        </div>
      </div>

      {/* ─── بطاقة المعاينة والتحليل المباشر لتأثير التكاليف على الأصناف ─── */}
      {totalLandedCost > 0 && items.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/[0.04] via-card to-card shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-emerald-500/20 bg-emerald-500/10 px-3 py-2">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-emerald-600 dark:text-emerald-400" />
              <h4 className="whitespace-nowrap text-xs font-bold text-foreground">
                {isRtl ? "معاينة التوزيع" : "Allocation Preview"}
              </h4>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono font-bold">
              <span className="whitespace-nowrap text-muted-foreground">
                {isRtl ? "البضاعة:" : "Items:"}{" "}
                <strong className="text-foreground">{toSystemDigits(money(subtotal))}</strong>
              </span>
              <span className="whitespace-nowrap text-amber-600 dark:text-amber-400">
                {isRtl ? "+ التكاليف:" : "+ Costs:"}{" "}
                <strong>{toSystemDigits(money(totalLandedCost))}</strong>
              </span>
              <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">
                +{toSystemDigits(costPercentage.toFixed(1))}%
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] whitespace-nowrap text-start text-xs">
              <thead>
                <tr className="border-b border-border/70 bg-muted/40 text-[11px] font-semibold text-muted-foreground [&>th]:whitespace-nowrap">
                  <th className="px-3 py-1.5 text-start">{isRtl ? "الصنف" : "Product"}</th>
                  <th className="px-2 py-1.5 text-center">{isRtl ? "الكمية" : "Qty"}</th>
                  <th className="px-2 py-1.5 text-end">{isRtl ? "السعر" : "Cost"}</th>
                  <th className="px-2 py-1.5 text-end text-amber-600 dark:text-amber-400">
                    {isRtl ? "+ للوحدة" : "+ /Unit"}
                  </th>
                  <th className="px-2 py-1.5 text-end font-bold text-emerald-600 dark:text-emerald-400">
                    {isRtl ? "التكلفة الفعلية" : "Unit Cost"}
                  </th>
                  <th className="px-3 py-1.5 text-end">{isRtl ? "الإجمالي" : "Total"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {allocationPreview.map((line) => (
                  <tr key={line.lineKey} className="hover:bg-muted/30 transition-colors">
                    <td
                      className="max-w-[180px] truncate px-3 py-1.5 font-medium text-foreground sm:max-w-[260px]"
                      title={line.sku ? `${line.productName} (${line.sku})` : line.productName}
                    >
                      <span>{line.productName}</span>
                      {line.sku && (
                        <span className="ms-1.5 hidden font-mono text-[10px] text-muted-foreground md:inline">
                          ({line.sku})
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-center font-mono">
                      {toSystemDigits(String(line.quantity))}{" "}
                      <span className="text-[10px] text-muted-foreground">
                        {line.uomLabel || ""}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-end font-mono text-muted-foreground">
                      {toSystemDigits(money(line.originalUnitCost))}
                    </td>
                    <td className="px-2 py-1.5 text-end font-mono font-semibold text-amber-600 dark:text-amber-400">
                      +{toSystemDigits(money(line.allocatedPerUnit))}
                    </td>
                    <td className="px-2 py-1.5 text-end font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {toSystemDigits(money(line.effectiveUnitCost))}
                    </td>
                    <td className="px-3 py-1.5 text-end font-mono font-bold text-foreground">
                      {toSystemDigits(money(line.lineTotalLanded))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
