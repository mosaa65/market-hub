/**
 * CustodyDeliveryFinder — باحث أرصدة العميل في سند تسليم الحبوب والنواتج.
 *
 * نفس محرك الباحث الموحّد (`InvoiceProductFinder`) المستخدم في الاستلام والفواتير:
 * حقل واحد، ↑/↓ و Enter، تحميل تدريجي وكاش React Query. يعرض فقط ما يملكه العميل
 * لدينا أمانةً في المستودع المختار: سنبلة ذهبية للحبوب الخام، وكيس أخضر لنواتج
 * الطحن، والرصيد المتاح للتسليم على الطرف بدل السعر والمخزون.
 */
import * as React from "react";
import { Cog, Plus, Truck } from "lucide-react";

import { cn } from "@/lib/utils";
import type { SellableProduct } from "@/lib/sales-invoice";
import type { CustodyBalance } from "@/lib/milling";
import { InvoiceProductFinder } from "@/components/sales/invoice-product-finder";
import { CustodyClassBadge, CustodyGrainAvatar } from "./custody-grain-visual";
import { fmtGrainQty, isRawGrainClass } from "./custody-grain-format";

export interface CustodyDeliveryFinderProps {
  balances: CustodyBalance[];
  addedIds?: Set<string>;
  hasCustomer?: boolean;
  loading?: boolean;
  disabled?: boolean;
  placeholder?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  onPick: (balance: CustodyBalance) => void;
  onTabForward?: () => void;
  onCreateNew?: () => void;
  className?: string;
  /** «milling»: نفس الباحث في شاشة الطحن (حبوب العميل الخام المتاحة للطحن). */
  mode?: "delivery" | "milling";
  listId?: string;
}

function toFinderProduct(balance: CustodyBalance): SellableProduct {
  return {
    id: balance.item_id,
    name_ar: balance.name_ar,
    name: balance.name_ar || "",
    base_unit_label: "كيس",
    default_unit_label: "كيس",
    default_sales_factor: 1,
    sale_uoms: [],
    sku: balance.sku || null,
    barcode: null,
    sale_price: 0,
    cost_price: 0,
    unit_id: null,
    base_uom_id: null,
    on_hand: 0,
    item_class: balance.item_class ?? "FINISHED_GOOD",
    item_nature: null,
    inventory_policy: null,
    tracking: null,
  } as unknown as SellableProduct;
}

export function CustodyDeliveryFinder({
  balances,
  addedIds,
  hasCustomer = false,
  loading = false,
  disabled,
  placeholder,
  inputRef,
  onPick,
  onTabForward,
  onCreateNew,
  className,
  mode = "delivery",
  listId,
}: CustodyDeliveryFinderProps) {
  const milling = mode === "milling";
  const byId = React.useMemo(() => new Map(balances.map((b) => [b.item_id, b])), [balances]);
  const products = React.useMemo(() => balances.map(toFinderProduct), [balances]);

  return (
    <InvoiceProductFinder
      products={products}
      isRtl
      tone={milling ? "custody" : "delivery"}
      searchIcon={milling ? Cog : Truck}
      hideRoleBadge
      showStock={false}
      loading={loading}
      disabled={disabled || !hasCustomer}
      inputRef={inputRef}
      listId={listId ?? (milling ? "custody-milling-results" : "custody-delivery-results")}
      className={className}
      placeholder={
        !hasCustomer
          ? "اختر العميل والمستودع أولاً لعرض أرصدته…"
          : (placeholder ??
            (milling
              ? "ابحث في حبوب العميل المتاحة للطحن… ( / )"
              : "ابحث في حبوب ونواتج العميل الجاهزة للتسليم… ( / )"))
      }
      ariaLabel={
        milling
          ? "ابحث عن صنف من حبوب العميل لإضافته لعملية الطحن"
          : "ابحث عن صنف من أرصدة العميل لإضافته لسند التسليم"
      }
      emptyTitle={
        balances.length === 0
          ? milling
            ? "لا توجد حبوب خام لهذا العميل في المستودع"
            : "لا توجد أرصدة لهذا العميل في المستودع"
          : "لا يوجد صنف مطابق"
      }
      emptyHint={
        balances.length === 0
          ? "استلم حبوب العميل أولاً، أو اختر مستودعاً آخر."
          : "جرّب اسماً آخر من أرصدة العميل."
      }
      emptyAction={
        onCreateNew ? (
          <button
            type="button"
            onClick={onCreateNew}
            className="mt-1.5 inline-flex h-8 items-center gap-1.5 rounded-full bg-emerald-500/12 px-3 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-500/25 transition hover:bg-emerald-500/20 dark:text-emerald-300"
          >
            <Plus className="size-3.5" />
            صنف جديد
          </button>
        ) : null
      }
      onTabForward={onTabForward}
      onPick={(product) => {
        const balance = byId.get(product.id);
        if (balance) onPick(balance);
      }}
      renderLeading={(product, active) => (
        <CustodyGrainAvatar
          active={active}
          variant={isRawGrainClass(byId.get(product.id)?.item_class) ? "grain" : "product"}
        />
      )}
      renderMeta={(product) => {
        const balance = byId.get(product.id);
        const bags = Number(balance?.bags_balance ?? 0);
        return (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <CustodyClassBadge itemClass={balance?.item_class} />
            <span>
              المتاح:{" "}
              <strong
                className={cn(
                  "font-mono font-semibold",
                  bags < 0 ? "text-rose-600 dark:text-rose-400" : "text-foreground/85",
                )}
              >
                {fmtGrainQty(bags)}
              </strong>{" "}
              كيس
            </span>
            {addedIds?.has(product.id) && (
              <span className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                {milling ? "في الطحنة" : "في السند"}
              </span>
            )}
          </div>
        );
      }}
      renderTrailing={(product, active) => {
        // توحيد الطرف الجانبي مع الاستلام والطحن: الأكياس هي الرقم الرئيسي
        // والوزن يظهر تحته، بدل عرض الوزن وحده للمستخدم.
        const bags = Number(byId.get(product.id)?.bags_balance ?? 0);
        const kg = Number(byId.get(product.id)?.kg_balance ?? 0);
        return (
          <div className="shrink-0 text-end">
            <div
              className={cn(
                "font-mono text-sm font-bold tabular-nums",
                bags < -0.0005 || kg < -0.0005
                  ? "text-rose-600 dark:text-rose-400"
                  : active
                    ? milling
                      ? "text-amber-700 dark:text-amber-300"
                      : "text-emerald-700 dark:text-emerald-300"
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
