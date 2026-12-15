import { AlertCircle, Fuel, Plus, Sparkles, Trash2, Users } from "lucide-react";
import type { MillingConsumablesLookups } from "@/lib/milling";
import {
  evaluateConsumableLine,
  type ConsumableDraft,
  type DirectCostDraft,
} from "@/lib/milling/consumables-helpers";
import { fmtNum } from "@/components/milling/milling-ui";
import { ExpenseCategoryPicker } from "@/components/expenses/expense-category-picker";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import { cn } from "@/lib/utils";
import type { ExpenseLookupCategory } from "@/lib/expenses/types";

interface WarehouseOption {
  id: string;
  name_ar: string | null;
  name: string;
  is_default?: boolean;
}

interface MillingOperationalCostsSectionProps {
  lookups: MillingConsumablesLookups;
  warehouses: WarehouseOption[];
  defaultWarehouseId: string;
  currencySymbol: string;
  lang: string;
  consumables: ConsumableDraft[];
  onAddConsumable: () => void;
  onUpdateConsumable: (idx: number, patch: Partial<ConsumableDraft>) => void;
  onRemoveConsumable: (idx: number) => void;
  directCosts: DirectCostDraft[];
  onAddDirectCost: () => void;
  onUpdateDirectCost: (idx: number, patch: Partial<DirectCostDraft>) => void;
  onRemoveDirectCost: (idx: number) => void;
}

export function MillingOperationalCostsSection({
  lookups,
  warehouses,
  defaultWarehouseId,
  currencySymbol,
  lang,
  consumables,
  onAddConsumable,
  onUpdateConsumable,
  onRemoveConsumable,
  directCosts,
  onAddDirectCost,
  onUpdateDirectCost,
  onRemoveDirectCost,
}: MillingOperationalCostsSectionProps) {
  const allowNegativeSales = lookups.settings.allowNegativeSales;
  const usedFuelInventory = consumables.some(
    (c) => c.productId && (Number(c.quantity) || 0) > 0 && c.expenseAccountCode === "5352",
  );

  // استبعاد تصنيفات 5352 في حال صرف ديزل/وقود من المخزون لمنع الازدواج، مع إظهار المسموح
  const eligibleCategories: ExpenseLookupCategory[] = lookups.directCostCategories
    .filter((c) => !(usedFuelInventory && c.account_code === "5352"))
    .map((c, idx) => ({
      id: c.id,
      name: c.name,
      name_ar: c.name_ar,
      account_id: c.account_id,
      account_code: c.account_code,
      account_name: c.account_name,
      account_name_ar: c.account_name_ar,
      is_active: true,
      sort_order: idx,
      usage_count: 0,
    }));

  const totalConsumablesEstimated = consumables.reduce((sum, line) => {
    const item = lookups.items.find((i) => i.id === line.productId);
    const ev = evaluateConsumableLine({
      line,
      defaultWarehouseId,
      item,
      allowNegativeSales,
    });
    return sum + ev.estimatedTotalCost;
  }, 0);

  return (
    <div className="space-y-3">
      {/* ─── قسم المواد التشغيلية المصروفة (الديزل والوقود من المخزون) ─── */}
      <div className="rounded-2xl border border-sky-500/25 bg-sky-500/[0.03] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Fuel className="size-4 text-sky-600 dark:text-sky-400" />
            <div>
              <h4 className="text-xs font-bold text-foreground">
                المواد التشغيلية المصروفة (الديزل والوقود)
              </h4>
              <span className="text-[10px] text-muted-foreground">
                يُخصم من مخزون المنشأة ويُحمّل كتكلفة تشغيلية — لا يضاف لفاتورة العميل
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {totalConsumablesEstimated > 0 && (
              <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-bold text-sky-700 dark:text-sky-300 tabular-nums">
                {fmtNum(totalConsumablesEstimated)} {currencySymbol}
              </span>
            )}
            <button
              type="button"
              onClick={onAddConsumable}
              disabled={lookups.items.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-background px-2.5 py-1 text-[11px] font-bold text-sky-700 dark:text-sky-300 transition hover:bg-sky-500/10 disabled:opacity-40 cursor-pointer"
            >
              <Plus className="size-3.5" />
              <span>إضافة مادة تشغيلية</span>
            </button>
          </div>
        </div>

        {lookups.items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 p-3 text-center text-[11px] text-muted-foreground">
            لا توجد أصناف مخزنية غير مخصصة للأمانات (مثل الديزل) في الدليل حالياً.
          </div>
        ) : consumables.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 px-3 py-2.5 text-center text-[11px] text-muted-foreground">
            اختياري — اضغط «إضافة مادة تشغيلية» لخصم الديزل أو مواد التشغيل من المخزون لهذه العملية.
          </div>
        ) : (
          <div className="space-y-2">
            {consumables.map((line, idx) => {
              const item = lookups.items.find((i) => i.id === line.productId) ?? null;
              const evalRes = evaluateConsumableLine({
                line,
                defaultWarehouseId,
                item,
                allowNegativeSales,
              });
              const uomLabel =
                item?.uoms.find((u) => u.unitId === line.uomId)?.name ??
                item?.baseUnitName ??
                "وحدة";

              return (
                <div
                  key={idx}
                  className={cn(
                    "rounded-xl border bg-card p-2.5 space-y-2 shadow-2xs transition",
                    evalRes.blockedByStock
                      ? "border-destructive/60 bg-destructive/[0.03]"
                      : "border-border/80 focus-within:border-sky-500/60",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-sky-500/15 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                        {idx + 1}
                      </span>
                      <span className="text-[11px] font-bold text-foreground">
                        {item ? item.nameAr : "مادة تشغيلية"}
                      </span>
                      {line.isAutoSuggested && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                          <Sparkles className="size-2.5" />
                          مقترح تلقائياً — قابل للتعديل
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onRemoveConsumable(idx)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                      title="حذف السطر"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    {/* الصنف المخزني */}
                    <div className="sm:col-span-4">
                      <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                        الصنف المخزني
                      </label>
                      <select
                        data-form-nav
                        value={line.productId}
                        onChange={(e) => {
                          const nextProduct = lookups.items.find((i) => i.id === e.target.value);
                          onUpdateConsumable(idx, {
                            productId: e.target.value,
                            uomId: nextProduct?.baseUnitId ?? nextProduct?.uoms[0]?.unitId ?? "",
                            isAutoSuggested: false,
                          });
                        }}
                        className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-sky-500"
                      >
                        <option value="">اختر المادة التشغيلية…</option>
                        {lookups.items.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.nameAr}
                            {p.sku ? ` (${p.sku})` : ""}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* مستودع الصرف */}
                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                        مستودع الصرف
                      </label>
                      <select
                        data-form-nav
                        value={line.warehouseId || defaultWarehouseId}
                        onChange={(e) =>
                          onUpdateConsumable(idx, {
                            warehouseId: e.target.value,
                            isAutoSuggested: false,
                          })
                        }
                        className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-sky-500"
                      >
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name_ar || w.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* الوحدة */}
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                        الوحدة
                      </label>
                      <select
                        data-form-nav
                        disabled={!item}
                        value={line.uomId}
                        onChange={(e) =>
                          onUpdateConsumable(idx, {
                            uomId: e.target.value,
                            isAutoSuggested: false,
                          })
                        }
                        className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-sky-500 disabled:opacity-50"
                      >
                        {item ? (
                          item.uoms.map((u) => (
                            <option key={u.unitId} value={u.unitId}>
                              {u.name}
                            </option>
                          ))
                        ) : (
                          <option value="">—</option>
                        )}
                      </select>
                    </div>

                    {/* الكمية */}
                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                        الكمية المصروفة
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        data-form-nav
                        value={line.quantity}
                        onChange={(e) =>
                          onUpdateConsumable(idx, {
                            quantity: e.target.value.replace(/[^0-9.]/g, ""),
                            isAutoSuggested: false,
                          })
                        }
                        placeholder="0.00"
                        className="h-9 w-full rounded-lg border border-border bg-background px-2 text-center text-xs font-bold text-foreground outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500/20"
                      />
                    </div>
                  </div>

                  {/* حساب التحميل + الرصيد والتكلفة التقديرية الحية */}
                  {item && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1.5 text-[11px]">
                      <div className="flex flex-wrap items-center gap-3">
                        <span>
                          الرصيد المتاح:{" "}
                          <strong
                            className={cn(
                              "tabular-nums",
                              evalRes.availableInUom <= 0
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-foreground",
                            )}
                          >
                            {fmtNum(evalRes.availableInUom)} {uomLabel}
                          </strong>
                        </span>
                        <span>•</span>
                        <span>
                          التكلفة المقدرة:{" "}
                          <strong className="text-sky-700 dark:text-sky-300 tabular-nums">
                            {fmtNum(evalRes.estimatedTotalCost)} {currencySymbol}
                          </strong>
                        </span>
                      </div>

                      <select
                        data-form-nav
                        value={line.expenseAccountCode}
                        onChange={(e) =>
                          onUpdateConsumable(idx, {
                            expenseAccountCode: e.target.value as "5352" | "5354",
                          })
                        }
                        className="h-7 rounded-md border border-border bg-background px-2 text-[10px] font-semibold text-foreground outline-none focus:border-sky-500"
                        aria-label="حساب تحميل المادة التشغيلية"
                      >
                        <option value="5352">5352 · طاقة ووقود خدمة الطحن</option>
                        <option value="5354">5354 · مواد تشغيل خدمة الطحن</option>
                      </select>
                    </div>
                  )}

                  {evalRes.exceedsStock && (
                    <div
                      className={cn(
                        "flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold",
                        evalRes.blockedByStock
                          ? "border-destructive/30 bg-destructive/10 text-destructive"
                          : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                      )}
                    >
                      <AlertCircle className="size-3.5 shrink-0" />
                      <span>
                        {evalRes.blockedByStock
                          ? `الرصيد غير كافٍ في المستودع (${fmtNum(evalRes.availableInUom)} ${uomLabel}) — البيع/الصرف بالسالب غير مفعّل في إعدادات المنشأة.`
                          : `الكمية تتجاوز الرصيد الحالي (${fmtNum(evalRes.availableInUom)} ${uomLabel})؛ سيتم الخصم من الرصيد السالب حسب إعدادات المنشأة.`}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ─── قسم عمالة وتكاليف الطحن المباشرة (5351-5354) ─── */}
      <div className="rounded-2xl border border-border/80 bg-surface-2/30 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="size-4 text-violet-600 dark:text-violet-400" />
            <div>
              <h4 className="text-xs font-bold text-foreground">
                عمالة وتكاليف الطحن المباشرة (اختياري)
              </h4>
              <span className="text-[10px] text-muted-foreground">
                أجرة العامل أو الصيانة الفورية للعملية من الصندوق/البنك
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onAddDirectCost}
            disabled={eligibleCategories.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-bold text-foreground transition hover:border-violet-500/40 hover:bg-violet-500/10 disabled:opacity-40 cursor-pointer"
          >
            <Plus className="size-3.5 text-violet-600 dark:text-violet-400" />
            <span>إضافة أجر عامل / تكلفة مباشرة</span>
          </button>
        </div>

        {directCosts.length > 0 && (
          <div className="space-y-2" data-cost-focus-next>
            {directCosts.map((dc, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-border/80 bg-card p-2.5 space-y-2 shadow-2xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-muted-foreground">
                    بند تكلفة مباشرة #{idx + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveDirectCost(idx)}
                    className="rounded-lg p-1 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                    title="حذف التكلفة"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                      التصنيف (عمالة / صيانة)
                    </label>
                    <ExpenseCategoryPicker
                      categories={eligibleCategories}
                      value={dc.categoryId}
                      onChange={(nextCatId) => onUpdateDirectCost(idx, { categoryId: nextCatId })}
                      lang={lang}
                      label="اختر تصنيف تكلفة الطحن"
                      emptyLabel="اختر التصنيف (مثل عمالة 5351)…"
                      className="h-9 rounded-lg text-xs"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                      المبلغ ({currencySymbol})
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      data-form-nav
                      value={dc.amount}
                      onChange={(e) =>
                        onUpdateDirectCost(idx, {
                          amount: e.target.value.replace(/[^0-9.]/g, ""),
                        })
                      }
                      placeholder="0.00"
                      className="h-9 w-full rounded-lg border border-border bg-background px-2 text-center text-xs font-bold text-foreground outline-none focus:border-violet-500"
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                      وعاء الصرف
                    </label>
                    <DynamicPaymentSelector
                      context="expenses"
                      includeCredit={false}
                      value={dc.paymentMethod}
                      onChange={(method) => onUpdateDirectCost(idx, { paymentMethod: method })}
                      settlement={dc.settlement}
                      onSettlementChange={(settlement) => onUpdateDirectCost(idx, { settlement })}
                      triggerClassName="h-9 rounded-lg text-xs"
                    />
                  </div>
                </div>

                <input
                  type="text"
                  data-form-nav
                  value={dc.note}
                  onChange={(e) => onUpdateDirectCost(idx, { note: e.target.value })}
                  placeholder="ملاحظة اختيارية (مثلاً: أجر عامل الوردية المسائية)…"
                  className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-violet-500"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
