/**
 * شاشة تكاليف الشراء.
 *
 * - «تكاليف على كل الأصناف»: بند واحد (مثل أجرة شاحنة) يُكتب مرة واحدة بنوعه
 *   وطريقة دفعه ومبلغه، ويُحفظ بنداً واحداً يوزعه الخادم على كل الأصناف حسب
 *   القيمة أو الكمية — لا يُنشأ بند منفصل لكل صنف.
 * - جدول الأصناف: لتكلفة تخص صنفاً بعينه فقط (اختياري)، وتظهر فيه تكلفة الوحدة
 *   الفعلية لكل صنف بعد التوزيع. إجمالي التكاليف في لوحة الملخص الجانبية.
 */
import * as React from "react";
import { ArrowLeft, ArrowRight, Eraser, Layers, Package, Plus, Truck, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { landedCostTypeLabel } from "@/lib/purchases/landed-cost-types";
import type { LineAllocationPreview } from "@/lib/purchases/landed-cost-allocation";
import { PaymentMethodSelect } from "@/components/ui/payment-method/payment-method-select";
import {
  usePaymentMethodsForContext,
  type ResolvedPaymentMethod,
} from "@/hooks/use-payment-methods";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { AmountInput } from "@/components/ui/amount-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface LandedCostDraftItem {
  id: string;
  /** مفتاح سطر الفاتورة الذي تخصه التكلفة؛ فارغ = بند واحد موزع على كل الأصناف. */
  lineKey?: string | null;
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

type SplitMethod = "BY_VALUE" | "BY_QUANTITY";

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
    product: { id: string; name: string; sku?: string | null };
    quantity: number | string;
    unitPrice: number | string;
    uomLabel?: string;
  }>;
  costs: LandedCostDraftItem[];
  allocations: Map<string, LineAllocationPreview>;
  splitMethod: SplitMethod;
  onLineCostChange: (lineKey: string, patch: Partial<LandedCostDraftItem>) => void;
  onLineCostClear: (lineKey: string) => void;
  onAddSharedCost: (patch?: Partial<LandedCostDraftItem>) => void;
  onSharedCostChange: (id: string, patch: Partial<LandedCostDraftItem>) => void;
  onRemoveSharedCost: (id: string) => void;
  onSplitMethodChange: (method: SplitMethod) => void;
  onBackToItems: () => void;
}

/** تحويل قيمة طريقة الدفع من الكتالوج إلى نوع التسوية الذي يرحّله الخادم. */
function toLandedCostSettlement(legacyValue?: string | null): LandedCostDraftItem["paymentMethod"] {
  if (legacyValue === "credit") return "credit";
  if (!legacyValue || legacyValue === "cash") return "cash";
  return "bank";
}

const ROW_GRID =
  "md:grid-cols-[1.75rem_minmax(9rem,1.3fr)_minmax(7.5rem,1fr)_minmax(8.5rem,1fr)_7rem_6.5rem_1.75rem]";

const SHARED_ROW_GRID =
  "md:grid-cols-[1.75rem_minmax(7.5rem,1fr)_minmax(8.5rem,1.2fr)_8rem_1.75rem]";

type CostTypeOption = PurchaseLandedCostsSectionProps["costTypes"][number];

interface CostFieldsProps {
  isRtl: boolean;
  cost: LandedCostDraftItem | undefined;
  costTypes: CostTypeOption[];
  defaultTypeId: string;
  paymentMethods: ResolvedPaymentMethod[];
  paymentMethodsLoading: boolean;
  amountLabel: string;
  autoFocusAmount?: boolean;
  onChange: (patch: Partial<LandedCostDraftItem>) => void;
}

/** حقول البند الثلاثة (النوع، طريقة الدفع، المبلغ) — مشتركة بين البند العام وتكلفة الصنف. */
function CostFields({
  isRtl,
  cost,
  costTypes,
  defaultTypeId,
  paymentMethods,
  paymentMethodsLoading,
  amountLabel,
  autoFocusAmount,
  onChange,
}: CostFieldsProps) {
  const settlementMethod = cost
    ? cost.paymentMethod === "bank"
      ? "bank_transfer"
      : cost.paymentMethod
    : "cash";

  return (
    <>
      {/* نوع التكلفة */}
      <Select
        value={cost?.costTypeId || defaultTypeId}
        onValueChange={(val) => {
          const t = costTypes.find((x) => x.id === val);
          onChange({
            costTypeId: val,
            costTypeCode: t?.code,
            description: landedCostTypeLabel(t, isRtl),
          });
        }}
      >
        <SelectTrigger
          className="h-8 min-w-0 text-xs"
          aria-label={isRtl ? "نوع التكلفة" : "Cost type"}
        >
          <SelectValue placeholder={isRtl ? "النوع" : "Type"} />
        </SelectTrigger>
        <SelectContent>
          {costTypes.map((t) => (
            <SelectItem key={t.id} value={t.id} className="text-xs">
              {landedCostTypeLabel(t, isRtl)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {/* طريقة الدفع (المنتقي الموحد) */}
      <div className="min-w-0">
        <PaymentMethodSelect
          context="purchases"
          methods={paymentMethods}
          loading={paymentMethodsLoading}
          triggerClassName="h-8 rounded-md text-xs"
          hideReference
          // البنود القديمة المسجلة آجلًا تبقى ظاهرة كما هي، والجديدة بلا آجل.
          includeCredit={cost?.paymentMethod === "credit"}
          value={cost?.paymentMethodId || settlementMethod}
          onChange={(method) =>
            onChange({
              paymentMethodId: method.id,
              paymentMethod: toLandedCostSettlement(method.legacyValue),
            })
          }
          settlement={{
            method: settlementMethod,
            paymentMethodId: cost?.paymentMethodId ?? null,
            cashboxId: cost?.cashboxId ?? null,
            bankAccountId: cost?.bankAccountId ?? null,
            reference: cost?.paymentReference ?? "",
          }}
          onSettlementChange={(next) =>
            onChange({
              paymentMethodId: next.paymentMethodId ?? cost?.paymentMethodId ?? null,
              paymentMethod: toLandedCostSettlement(next.method),
              cashboxId: next.cashboxId ?? null,
              bankAccountId: next.bankAccountId ?? null,
              paymentReference: next.reference?.trim() ? next.reference : null,
            })
          }
        />
      </div>

      {/* المبلغ */}
      <AmountInput
        value={!cost || cost.amount === "" ? null : Number(cost.amount)}
        onValueChange={(v) => onChange({ amount: v ?? "" })}
        placeholder={isRtl ? "المبلغ" : "Amount"}
        className="h-8 text-xs font-bold text-end"
        autoFocus={autoFocusAmount}
        aria-label={amountLabel}
      />
    </>
  );
}

export function PurchaseLandedCostsSection({
  isRtl,
  costTypes,
  items,
  costs,
  allocations,
  splitMethod,
  onLineCostChange,
  onLineCostClear,
  onAddSharedCost,
  onSharedCostChange,
  onRemoveSharedCost,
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

  const costByLine = React.useMemo(() => {
    const map = new Map<string, LandedCostDraftItem>();
    for (const c of costs) if (c.lineKey) map.set(c.lineKey, c);
    return map;
  }, [costs]);
  const sharedCosts = React.useMemo(() => costs.filter((c) => !c.lineKey), [costs]);

  // آخر بند عام أُضيف يأخذ التركيز على حقل المبلغ مباشرة.
  const [focusSharedId, setFocusSharedId] = React.useState<string | null>(null);
  const prevSharedCount = React.useRef(sharedCosts.length);
  React.useEffect(() => {
    if (sharedCosts.length > prevSharedCount.current) {
      setFocusSharedId(sharedCosts[sharedCosts.length - 1]?.id ?? null);
    }
    prevSharedCount.current = sharedCosts.length;
  }, [sharedCosts]);

  const defaultTypeId = costTypes[0]?.id ?? "";
  const BackIcon = isRtl ? ArrowRight : ArrowLeft;
  const fieldProps = {
    isRtl,
    costTypes,
    defaultTypeId,
    paymentMethods,
    paymentMethodsLoading,
  };

  return (
    <div className="flex min-h-0 flex-col gap-2 pb-4">
      {/* ─── شريط العنوان ─── */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/80 bg-card px-2 py-1.5 shadow-xs">
        <button
          type="button"
          onClick={onBackToItems}
          className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <BackIcon className="size-3.5" />
          <span>{isRtl ? "الأصناف" : "Items"}</span>
        </button>
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-foreground">
          <Truck className="size-4 text-amber-600 dark:text-amber-400" />
          {isRtl ? "تكاليف الشراء" : "Purchase Costs"}
        </h3>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 bg-surface/40 p-6 text-center">
          <Package className="size-6 text-muted-foreground" />
          <p className="mt-2 text-xs font-semibold text-foreground">
            {isRtl ? "أضف أصناف الفاتورة أولاً" : "Add invoice items first"}
          </p>
          <button
            type="button"
            onClick={onBackToItems}
            className="mt-3 inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/20"
          >
            <BackIcon className="size-3.5" />
            {isRtl ? "إلى الأصناف" : "To items"}
          </button>
        </div>
      ) : (
        <>
          {/* ─── تكاليف على كل الأصناف: بند واحد يوزَّع على الأصناف ─── */}
          <div className="overflow-hidden rounded-xl border border-amber-500/30 bg-surface shadow-xs">
            <div className="flex flex-wrap items-center gap-2 border-b border-amber-500/20 bg-amber-500/[0.06] px-2 py-1.5">
              <Layers className="size-3.5 text-amber-600 dark:text-amber-400" />
              <span className="text-xs font-bold text-foreground">
                {isRtl ? "تكاليف على كل الأصناف" : "Costs for all items"}
              </span>
              <span className="hidden text-[11px] text-muted-foreground sm:inline">
                {isRtl
                  ? "بند واحد يوزَّع تلقائياً على الأصناف"
                  : "One line, split automatically across items"}
              </span>

              <div className="ms-auto flex items-center gap-1.5">
                <div
                  role="radiogroup"
                  aria-label={isRtl ? "طريقة التوزيع" : "Split method"}
                  className="inline-grid shrink-0 grid-cols-2 rounded-lg border border-border/80 bg-muted/50 p-0.5"
                >
                  {(["BY_VALUE", "BY_QUANTITY"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={splitMethod === m}
                      onClick={() => onSplitMethodChange(m)}
                      className={cn(
                        "h-7 rounded-md px-2 text-[11px] font-semibold transition",
                        splitMethod === m
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {m === "BY_VALUE" ? (isRtl ? "بالقيمة" : "Value") : isRtl ? "بالكمية" : "Qty"}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => onAddSharedCost()}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-amber-600 px-2.5 text-xs font-semibold text-white transition hover:bg-amber-700"
                >
                  <Plus className="size-3.5" />
                  {isRtl ? "بند" : "Line"}
                </button>
              </div>
            </div>

            {sharedCosts.length === 0 ? (
              <button
                type="button"
                onClick={() => onAddSharedCost()}
                className="flex w-full items-center justify-center gap-1.5 px-2 py-3 text-xs text-muted-foreground transition hover:bg-muted/50 hover:text-foreground"
              >
                <Plus className="size-3.5" />
                {isRtl
                  ? "أضف تكلفة واحدة (شحن، تنزيل، جمارك…) تتوزع على كل الأصناف"
                  : "Add one cost (freight, handling, customs…) split across all items"}
              </button>
            ) : (
              <div className="divide-y divide-border/60">
                {sharedCosts.map((cost, idx) => (
                  <div
                    key={cost.id}
                    className={cn("grid grid-cols-2 items-center gap-2 px-2 py-2", SHARED_ROW_GRID)}
                  >
                    <span className="hidden text-center font-mono text-[11px] text-muted-foreground md:block">
                      {toSystemDigits(idx + 1)}
                    </span>
                    <CostFields
                      {...fieldProps}
                      cost={cost}
                      autoFocusAmount={cost.id === focusSharedId}
                      amountLabel={
                        isRtl ? "مبلغ التكلفة على كل الأصناف" : "Cost amount for all items"
                      }
                      onChange={(patch) => onSharedCostChange(cost.id, patch)}
                    />
                    <button
                      type="button"
                      onClick={() => onRemoveSharedCost(cost.id)}
                      title={isRtl ? "حذف البند" : "Remove line"}
                      aria-label={isRtl ? "حذف البند" : "Remove line"}
                      className="grid size-7 shrink-0 place-items-center justify-self-end rounded-md text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500 md:justify-self-center"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ─── الأصناف: تكلفة خاصة بصنف (اختياري) + تكلفة الوحدة الفعلية ─── */}
          <div className="overflow-hidden rounded-xl border border-border/80 bg-surface shadow-xs">
            <div className="flex items-center gap-2 border-b border-border/70 px-2 py-1.5">
              <Package className="size-3.5 text-muted-foreground" />
              <span className="text-xs font-bold text-foreground">
                {isRtl ? "تكلفة خاصة بصنف" : "Item-specific cost"}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {isRtl ? "(اختياري)" : "(optional)"}
              </span>
            </div>
            {/* رأس الجدول — من التابلت فأكبر */}
            <div
              className={cn(
                "hidden items-center gap-2 border-b border-border/70 bg-muted px-2 py-2 text-[11px] font-semibold text-muted-foreground md:grid",
                ROW_GRID,
              )}
            >
              <span className="text-center">م</span>
              <span>{isRtl ? "الصنف" : "Item"}</span>
              <span>{isRtl ? "نوع التكلفة" : "Cost type"}</span>
              <span>{isRtl ? "طريقة الدفع" : "Payment"}</span>
              <span className="text-end">{isRtl ? "المبلغ" : "Amount"}</span>
              <span className="text-end">{isRtl ? "التكلفة الفعلية" : "Unit cost"}</span>
              <span />
            </div>

            <div className="divide-y divide-border/60">
              {items.map((item, idx) => {
                const cost = costByLine.get(item.lineKey);
                const alloc = allocations.get(item.lineKey);
                const qty = Number(item.quantity) || 0;
                const price = Number(item.unitPrice) || 0;
                const hasCost = !!cost && Number(cost.amount) > 0;
                const effective = alloc?.effectiveUnitCost ?? price;

                const clearButton = cost ? (
                  <button
                    type="button"
                    onClick={() => onLineCostClear(item.lineKey)}
                    title={isRtl ? "مسح تكلفة الصنف" : "Clear item cost"}
                    className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500"
                  >
                    <Eraser className="size-3.5" />
                  </button>
                ) : null;

                return (
                  <div
                    key={item.lineKey}
                    className={cn(
                      "grid grid-cols-2 items-center gap-2 px-2 py-2 transition-colors md:gap-2",
                      ROW_GRID,
                      hasCost && "bg-amber-500/[0.04]",
                    )}
                  >
                    <span className="hidden text-center font-mono text-[11px] text-muted-foreground md:block">
                      {toSystemDigits(idx + 1)}
                    </span>

                    {/* الصنف */}
                    <div className="col-span-2 flex min-w-0 items-center gap-2 md:col-span-1">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-foreground">
                          {item.product.name}
                        </p>
                        <p className="truncate font-mono text-[10px] tabular-nums text-muted-foreground">
                          {toSystemDigits(qty)} {item.uomLabel} × {toSystemDigits(money(price))}
                        </p>
                      </div>
                      <span className="md:hidden">{clearButton}</span>
                    </div>

                    <CostFields
                      {...fieldProps}
                      cost={cost}
                      amountLabel={
                        isRtl
                          ? `مبلغ تكلفة ${item.product.name}`
                          : `Cost amount for ${item.product.name}`
                      }
                      onChange={(patch) => onLineCostChange(item.lineKey, patch)}
                    />

                    {/* تكلفة الوحدة الفعلية (تشمل حصته من التكاليف العامة) */}
                    <div className="text-end font-mono text-xs tabular-nums">
                      <span className="me-1 text-[10px] text-muted-foreground md:hidden">
                        {isRtl ? "الفعلية" : "Unit"}
                      </span>
                      <span
                        className={cn(
                          "font-semibold",
                          effective > price + 0.0001
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-foreground",
                        )}
                      >
                        {toSystemDigits(money(effective))}
                      </span>
                    </div>

                    <span className="hidden md:flex md:justify-center">{clearButton}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
