/**
 * مكون عرض تفاصيل مستند تكاليف المشتريات الإضافية (Landed Cost Details Sheet)
 * مصمم بنمط Drawer/Sheet المعتمد في نظام فورتيكس ERP.
 */

import { useState } from "react";
import {
  Truck,
  Calendar,
  Warehouse,
  CheckCircle2,
  Clock,
  Receipt,
  Printer,
  X,
  Copy,
  Check,
  Package,
  Layers,
  ArrowUpRight,
  TrendingUp,
} from "lucide-react";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { toast } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { useQuery } from "@tanstack/react-query";

interface LandedCostDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  voucherId: string | null;
}

export function LandedCostDetailsSheet({
  open,
  onOpenChange,
  voucherId,
}: LandedCostDetailsSheetProps) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const [copiedId, setCopiedId] = useState(false);

  // جلب البيانات الكاملة للمستند
  const { data: details, isLoading } = useQuery({
    queryKey: ["landed-cost-voucher-details", voucherId],
    enabled: open && !!voucherId,
    queryFn: async () => {
      if (!voucherId) return null;

      const [voucherRes, itemsRes, allocationsRes, invoicesRes] = await Promise.all([
        supabase
          .from("landed_cost_vouchers" as any)
          .select(
            `
            id,
            voucher_number,
            voucher_date,
            status,
            split_method,
            total_cost_amount,
            total_tax_amount,
            grand_total,
            inventory_absorbed_total,
            cogs_absorbed_total,
            journal_entry_id,
            note,
            created_at,
            warehouses (name, name_ar)
          `,
          )
          .eq("id", voucherId)
          .single(),

        supabase
          .from("landed_cost_items" as any)
          .select(
            `
            id,
            description,
            amount,
            tax_rate,
            tax_amount,
            total_amount,
            payment_method,
            suppliers (name),
            landed_cost_types (name, name_ar)
          `,
          )
          .eq("voucher_id", voucherId),

        supabase
          .from("landed_cost_allocations" as any)
          .select(
            `
            id,
            original_qty,
            remaining_qty,
            original_unit_cost,
            allocated_cost,
            cost_per_unit,
            inventory_absorbed,
            cogs_absorbed,
            new_unit_cost,
            products (name, name_ar, sku)
          `,
          )
          .eq("voucher_id", voucherId),

        supabase
          .from("landed_cost_target_invoices" as any)
          .select(
            `
            purchase_invoice_id,
            purchase_invoices (invoice_number, total, created_at, suppliers (name))
          `,
          )
          .eq("voucher_id", voucherId),
      ]);

      if (voucherRes.error) throw voucherRes.error;

      return {
        voucher: voucherRes.data as any,
        items: (itemsRes.data ?? []) as any[],
        allocations: (allocationsRes.data ?? []) as any[],
        targetInvoices: (invoicesRes.data ?? []) as any[],
      };
    },
  });

  if (!open) return null;

  const voucher = details?.voucher;

  const handleCopyNumber = () => {
    if (!voucher?.voucher_number) return;
    navigator.clipboard.writeText(voucher.voucher_number);
    setCopiedId(true);
    toast.success(isRtl ? "تم نسخ رقم المستند" : "Voucher number copied");
    setTimeout(() => setCopiedId(false), 2000);
  };

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      eyebrow={isRtl ? "تفاصيل مستند التكاليف" : "Landed Cost Details"}
      icon={<Truck className="size-5 text-primary" />}
      title={
        <div className="flex items-center gap-2">
          <span>{voucher?.voucher_number || (isRtl ? "جاري التحميل..." : "Loading...")}</span>
          <button
            type="button"
            onClick={handleCopyNumber}
            className="rounded p-1 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
            title={isRtl ? "نسخ" : "Copy"}
          >
            {copiedId ? (
              <Check className="size-3.5 text-emerald-500" />
            ) : (
              <Copy className="size-3.5" />
            )}
          </button>
        </div>
      }
      subtitle={
        voucher ? (
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span>{voucher.voucher_date}</span>
            <span>•</span>
            <span>
              {isRtl
                ? voucher.warehouses?.name_ar || voucher.warehouses?.name
                : voucher.warehouses?.name || "—"}
            </span>
            <span>•</span>
            <StatusBadge tone={voucher.status === "POSTED" ? "success" : "neutral"}>
              {voucher.status === "POSTED"
                ? isRtl
                  ? "مرحّل ومُرسمل"
                  : "Posted"
                : isRtl
                  ? "مسودة"
                  : "Draft"}
            </StatusBadge>
          </div>
        ) : null
      }
      bodyClassName="flex flex-col gap-6"
    >
      {isLoading ? (
        <div className="py-12 text-center text-xs text-muted-foreground">
          {isRtl ? "جاري تحميل تفاصيل المستند..." : "Loading voucher details..."}
        </div>
      ) : voucher ? (
        <div className="space-y-6">
          {/* كروت الملخص المالي */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-border/70 bg-surface-1 p-3.5 shadow-2xs">
              <span className="text-[11px] font-medium text-muted-foreground">
                {isRtl ? "إجمالي التكاليف الصافية" : "Net Costs"}
              </span>
              <div className="mt-1 font-mono text-base font-bold text-foreground">
                {money(Number(voucher.total_cost_amount) || 0)}
              </div>
            </div>

            <div className="rounded-xl border border-border/70 bg-surface-1 p-3.5 shadow-2xs">
              <span className="text-[11px] font-medium text-muted-foreground">
                {isRtl ? "الضريبة المدخلة (1316)" : "Input Tax (1316)"}
              </span>
              <div className="mt-1 font-mono text-base font-bold text-foreground">
                {money(Number(voucher.total_tax_amount) || 0)}
              </div>
            </div>

            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3.5 shadow-2xs">
              <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                {isRtl ? "رسملة المخزون (131x)" : "Capitalized to Inventory"}
              </span>
              <div className="mt-1 font-mono text-base font-bold text-emerald-600 dark:text-emerald-400">
                {money(Number(voucher.inventory_absorbed_total) || 0)}
              </div>
            </div>

            <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3.5 shadow-2xs">
              <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                {isRtl ? "محمل لـ COGS (مباع)" : "Absorbed to COGS"}
              </span>
              <div className="mt-1 font-mono text-base font-bold text-amber-600 dark:text-amber-400">
                {money(Number(voucher.cogs_absorbed_total) || 0)}
              </div>
            </div>
          </div>

          {/* فواتير الشراء المستهدفة */}
          <div className="rounded-xl border border-border/70 bg-surface-2/20 p-4 space-y-2">
            <h4 className="text-xs font-semibold text-foreground flex items-center gap-2">
              <Receipt className="size-4 text-primary" />
              {isRtl ? "فواتير الشراء المحملة" : "Target Purchase Invoices"}
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {details.targetInvoices.map((inv: any) => (
                <div
                  key={inv.purchase_invoice_id}
                  className="flex items-center justify-between p-2.5 rounded-lg border border-border/60 bg-background text-xs"
                >
                  <div>
                    <span className="font-mono font-bold text-foreground">
                      {inv.purchase_invoices?.invoice_number}
                    </span>
                    <div className="text-[11px] text-muted-foreground">
                      {inv.purchase_invoices?.suppliers?.name}
                    </div>
                  </div>
                  <div className="font-mono font-medium text-foreground">
                    {money(Number(inv.purchase_invoices?.total) || 0)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* بنود التكاليف الإضافية ومقدمو الخدمات */}
          <div className="rounded-xl border border-border/70 bg-surface-2/20 p-4 space-y-3">
            <h4 className="text-xs font-semibold text-foreground flex items-center gap-2">
              <Truck className="size-4 text-primary" />
              {isRtl ? "بنود التكاليف ومقدمو الخدمات" : "Cost Line Items & Service Providers"}
            </h4>
            <div className="overflow-x-auto rounded-lg border border-border/60">
              <table className="w-full text-xs text-start">
                <thead className="bg-surface-2/60 text-muted-foreground border-b border-border/60">
                  <tr>
                    <th className="p-2 text-start font-medium">{isRtl ? "النوع" : "Type"}</th>
                    <th className="p-2 text-start font-medium">
                      {isRtl ? "البيان / الوصف" : "Description"}
                    </th>
                    <th className="p-2 text-start font-medium">
                      {isRtl ? "مقدم الخدمة (المورد)" : "Supplier"}
                    </th>
                    <th className="p-2 text-end font-medium">{isRtl ? "المبلغ الصافي" : "Net"}</th>
                    <th className="p-2 text-end font-medium">{isRtl ? "الضريبة" : "Tax"}</th>
                    <th className="p-2 text-end font-medium">{isRtl ? "الإجمالي" : "Total"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40 bg-background font-mono">
                  {details.items.map((it: any) => (
                    <tr key={it.id}>
                      <td className="p-2 font-sans font-medium text-foreground">
                        {isRtl
                          ? it.landed_cost_types?.name_ar || it.landed_cost_types?.name || "تكلفة"
                          : it.landed_cost_types?.name || "Cost"}
                      </td>
                      <td className="p-2 font-sans text-muted-foreground">{it.description}</td>
                      <td className="p-2 font-sans text-foreground">{it.suppliers?.name || "—"}</td>
                      <td className="p-2 text-end">{money(Number(it.amount) || 0)}</td>
                      <td className="p-2 text-end">{money(Number(it.tax_amount) || 0)}</td>
                      <td className="p-2 text-end font-bold text-foreground">
                        {money(Number(it.total_amount) || 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* تفاصيل التوزيع على الأصناف ورسملة التكلفة */}
          <div className="rounded-xl border border-border/70 bg-surface-2/20 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-foreground flex items-center gap-2">
                <Layers className="size-4 text-primary" />
                {isRtl
                  ? "توزيع التكاليف وأثرها على تكلفة الوحدة"
                  : "Item Allocations & Unit Cost Impact"}
              </h4>
              <span className="text-[11px] font-medium text-muted-foreground">
                {isRtl ? "طريقة التوزيع:" : "Split Method:"}{" "}
                <span className="font-mono font-bold text-foreground">{voucher.split_method}</span>
              </span>
            </div>

            <div className="overflow-x-auto rounded-lg border border-border/60">
              <table className="w-full text-xs text-start">
                <thead className="bg-surface-2/60 text-muted-foreground border-b border-border/60">
                  <tr>
                    <th className="p-2 text-start font-medium">{isRtl ? "الصنف" : "Product"}</th>
                    <th className="p-2 text-end font-medium">{isRtl ? "الكمية" : "Qty"}</th>
                    <th className="p-2 text-end font-medium">
                      {isRtl ? "التكلفة السابقة" : "Old Cost"}
                    </th>
                    <th className="p-2 text-end font-medium">
                      {isRtl ? "التكلفة الموزعة" : "Allocated"}
                    </th>
                    <th className="p-2 text-end font-medium">
                      {isRtl ? "التكلفة الجديدة" : "New Unit Cost"}
                    </th>
                    <th className="p-2 text-end font-medium">
                      {isRtl ? "للمخزون" : "To Inventory"}
                    </th>
                    <th className="p-2 text-end font-medium">{isRtl ? "لـ COGS" : "To COGS"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40 bg-background font-mono">
                  {details.allocations.map((al: any) => (
                    <tr key={al.id} className="hover:bg-surface-2/30">
                      <td className="p-2 font-sans font-medium text-foreground">
                        {isRtl ? al.products?.name_ar || al.products?.name : al.products?.name}
                      </td>
                      <td className="p-2 text-end">{Number(al.original_qty) || 0}</td>
                      <td className="p-2 text-end">{money(Number(al.original_unit_cost) || 0)}</td>
                      <td className="p-2 text-end text-primary font-bold">
                        +{money(Number(al.allocated_cost) || 0)}
                      </td>
                      <td className="p-2 text-end font-bold text-foreground">
                        {money(Number(al.new_unit_cost) || 0)}
                      </td>
                      <td className="p-2 text-end text-emerald-600 font-semibold">
                        {money(Number(al.inventory_absorbed) || 0)}
                      </td>
                      <td className="p-2 text-end text-amber-600 font-semibold">
                        {money(Number(al.cogs_absorbed) || 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </VortexDrawerDialog>
  );
}
