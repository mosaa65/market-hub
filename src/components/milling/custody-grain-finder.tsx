/**
 * CustodyGrainFinder — باحث أصناف الحبوب في شاشات أمانات المطحنة.
 *
 * نفس محرك باحث فاتورة المبيعات الموحّد (`InvoiceProductFinder`): حقل واحد،
 * نتائج تتحرك بينها ↑/↓ وتُضاف بـ Enter، تحميل تدريجي عند التمرير، وكاش
 * React Query نفسه. الفرق في الهوية فقط حتى يفهم المستخدم بنظرة أن هذه حبوب
 * **العميل** المحفوظة أمانة لدينا وليست بضاعة المنشأة:
 *
 *   • لون السنابل الذهبي وأيقونة السنبلة بدل أيقونة دور الصنف.
 *   • شارة «أمانة» بدل شارة الدور، ولا سعر بيع ولا مخزون منشأة.
 *   • سعة العبوة على الطرف، ورصيد العميل الحالي من الصنف تحت الاسم.
 */
import * as React from "react";
import { PackageCheck, Plus, Wheat } from "lucide-react";

import { cn } from "@/lib/utils";
import type { SellableProduct } from "@/lib/sales-invoice";
import type { ProductOption } from "@/lib/milling";
import { InvoiceProductFinder } from "@/components/sales/invoice-product-finder";
import { CustodyGrainAvatar, CustodyBadge, CustodyClassBadge } from "./custody-grain-visual";
import { fmtGrainQty } from "./custody-grain-format";

export interface CustodyGrainBalance {
  bags: number;
  kg: number;
}

export interface CustodyGrainFinderProps {
  grains: ProductOption[];
  /** رصيد أمانة العميل الحالي لكل صنف (في المستودع المختار). */
  balances?: Map<string, CustodyGrainBalance>;
  /** الأصناف المضافة فعلاً للسند — تظهر عليها علامة «في السند». */
  addedIds?: Set<string>;
  hasCustomer?: boolean;
  loading?: boolean;
  disabled?: boolean;
  placeholder?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  listId?: string;
  onPick: (grain: ProductOption) => void;
  onTabForward?: () => void;
  onCreateNew?: () => void;
  className?: string;
  /** «output»: البحث في أصناف نواتج الطحن (لون أخضر وأيقونة كيس) بنفس المحرك. */
  variant?: "grain" | "output";
}

function toFinderProduct(grain: ProductOption): SellableProduct {
  return {
    id: grain.id,
    name_ar: grain.name_ar,
    name: grain.name_ar || grain.name || "",
    base_unit_label: "كيس",
    default_unit_label: "كيس",
    default_sales_factor: 1,
    sale_uoms: [],
    sku: grain.sku || null,
    barcode: null,
    sale_price: 0,
    cost_price: 0,
    unit_id: grain.unit_id ?? null,
    base_uom_id: grain.base_uom_id ?? null,
    on_hand: 0,
    item_class: grain.item_class ?? "RAW_MATERIAL",
    item_nature: null,
    inventory_policy: null,
    tracking: null,
  } as unknown as SellableProduct;
}

export function CustodyGrainFinder({
  grains,
  balances,
  addedIds,
  hasCustomer = false,
  loading = false,
  disabled,
  placeholder,
  inputRef,
  listId = "custody-grain-results",
  onPick,
  onTabForward,
  onCreateNew,
  className,
  variant = "grain",
}: CustodyGrainFinderProps) {
  const output = variant === "output";
  const byId = React.useMemo(() => new Map(grains.map((g) => [g.id, g])), [grains]);
  const products = React.useMemo(() => grains.map(toFinderProduct), [grains]);

  return (
    <InvoiceProductFinder
      products={products}
      isRtl
      tone={output ? "delivery" : "custody"}
      searchIcon={output ? PackageCheck : Wheat}
      hideRoleBadge
      showStock={false}
      loading={loading}
      disabled={disabled}
      inputRef={inputRef}
      listId={listId}
      className={className}
      placeholder={
        placeholder ??
        (output
          ? "ابحث عن ناتج الطحن (دقيق، نخالة، سميد…)"
          : "ابحث عن صنف حبوب العميل بالاسم أو الكود… ( / )")
      }
      ariaLabel={output ? "ابحث عن ناتج طحن لإضافته" : "ابحث عن صنف حبوب لإضافته لسند الاستلام"}
      emptyTitle={output ? "لا يوجد ناتج مطابق" : "لا يوجد صنف حبوب مطابق"}
      emptyHint="جرّب اسماً آخر، أو أضف الصنف مباشرة."
      emptyAction={
        onCreateNew ? (
          <button
            type="button"
            onClick={onCreateNew}
            className={cn(
              "mt-1.5 inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-bold ring-1 transition",
              output
                ? "bg-emerald-500/12 text-emerald-700 ring-emerald-500/25 hover:bg-emerald-500/20 dark:text-emerald-300"
                : "bg-amber-500/12 text-amber-700 ring-amber-500/25 hover:bg-amber-500/20 dark:text-amber-300",
            )}
          >
            <Plus className="size-3.5" />
            {output ? "صنف ناتج جديد" : "صنف حبوب جديد"}
          </button>
        ) : null
      }
      onTabForward={onTabForward}
      onPick={(product) => {
        const grain = byId.get(product.id);
        if (grain) onPick(grain);
      }}
      renderLeading={(_product, active) => (
        <CustodyGrainAvatar active={active} variant={output ? "product" : "grain"} />
      )}
      renderMeta={(product) => {
        const balance = balances?.get(product.id);
        const hasBalance = Boolean(
          balance && (Math.abs(balance.bags) > 0.0005 || Math.abs(balance.kg) > 0.0005),
        );
        const negativeBalance = Boolean(
          balance && (balance.bags < -0.0005 || balance.kg < -0.0005),
        );
        const inDoc = addedIds?.has(product.id);
        return (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground">
            {output ? (
              <CustodyClassBadge itemClass={byId.get(product.id)?.item_class ?? "FINISHED_GOOD"} />
            ) : (
              <CustodyBadge />
            )}
            {hasCustomer ? (
              hasBalance ? (
                <span>
                  رصيد العميل:{" "}
                  <strong
                    className={cn(
                      "font-mono font-semibold",
                      negativeBalance ? "text-rose-600 dark:text-rose-400" : "text-foreground/85",
                    )}
                  >
                    {fmtGrainQty(balance!.bags)}
                  </strong>{" "}
                  كيس ·{" "}
                  <strong
                    className={cn(
                      "font-mono font-semibold",
                      negativeBalance ? "text-rose-600 dark:text-rose-400" : "text-foreground/85",
                    )}
                  >
                    {fmtGrainQty(balance!.kg)}
                  </strong>{" "}
                  كجم
                </span>
              ) : (
                <span
                  className={
                    negativeBalance
                      ? "font-semibold text-rose-600 dark:text-rose-400"
                      : "text-muted-foreground/80"
                  }
                >
                  {negativeBalance ? "الرصيد الحالي سالب" : "لا رصيد سابق للعميل"}
                </span>
              )
            ) : null}
            {inDoc && (
              <span className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                {output ? "في الطحنة" : "في السند"}
              </span>
            )}
          </div>
        );
      }}
      renderTrailing={(product, active) => {
        // الطرف الأيمن يعرض رصيد العميل الفعلي بالأكياس، لا سعة الكيس
        // المسجلة على الصنف؛ فالمستخدم يحتاج معرفة «50 كيس» لا «50 كجم للكيس».
        const balance = balances?.get(product.id);
        const bags = Number(balance?.bags ?? 0);
        const kg = Number(balance?.kg ?? 0);
        return (
          <div className="shrink-0 text-end">
            <div
              className={cn(
                "font-mono text-sm font-bold tabular-nums",
                bags < -0.0005 || kg < -0.0005
                  ? "text-rose-600 dark:text-rose-400"
                  : active
                    ? output
                      ? "text-emerald-700 dark:text-emerald-300"
                      : "text-amber-700 dark:text-amber-300"
                    : "text-foreground",
              )}
            >
              {fmtGrainQty(bags)} كيس
            </div>
            <div className="text-[10px] text-muted-foreground">{fmtGrainQty(kg)} كجم</div>
          </div>
        );
      }}
    />
  );
}
