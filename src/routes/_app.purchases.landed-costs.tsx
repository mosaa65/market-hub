/**
 * صفحة إدارة تكاليف المشتريات الإضافية (Landed Costs Management Page).
 * مسار: /purchases/landed-costs
 */

import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Truck,
  Plus,
  RefreshCw,
  Eye,
  CheckCircle2,
  Receipt,
  ArrowUpRight,
  Calculator,
  Search,
} from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { InvoiceSectionTabs } from "@/components/invoices/invoice-section-tabs";
import { PrimaryAction } from "@/components/ui/primary-action";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { LandedCostVoucherDialog } from "@/components/purchases/landed-cost-voucher-dialog";

export const Route = createFileRoute("/_app/purchases/landed-costs")({
  head: () => ({ meta: [{ title: "تكاليف المشتريات الإضافية — فورتيكس ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="purchases">
      <LandedCostsPage />
    </ModuleGuard>
  ),
});

function LandedCostsPage() {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const queryClient = useQueryClient();

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [search, setSearch] = useState("");

  // استعلام جلب مستندات تكاليف المشتريات
  const {
    data: vouchers,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["landed-cost-vouchers"],
    queryFn: async () => {
      const { data, error } = await supabase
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
          created_at,
          warehouses (name, name_ar)
        `,
        )
        .order("created_at", { ascending: false });

      if (error) throw error;
      return (data ?? []) as any[];
    },
  });

  const filteredVouchers = (vouchers ?? []).filter((v) =>
    search ? v.voucher_number.toLowerCase().includes(search.toLowerCase()) : true,
  );

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6 max-w-7xl mx-auto">
      {/* الترويسة الرئيسية والتبويبات */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-primary/10 text-primary">
              <Truck className="size-5" />
            </span>
            <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              {ar ? "تكاليف المشتريات الإضافية (Landed Costs)" : "Purchase Landed Costs"}
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground">
            {ar
              ? "رسملة وتوزيع تكاليف النقل والشحن والجمارك والتخليص على تكلفة أصناف المخزون بدقة تامة"
              : "Capitalize shipping, customs and freight into inventory cost layers"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            className="h-9 gap-1 text-xs"
          >
            <RefreshCw className="size-3.5" />
            {ar ? "تحديث" : "Refresh"}
          </Button>

          <Button
            variant="default"
            size="sm"
            onClick={() => setIsDialogOpen(true)}
            className="h-9 gap-2 text-xs shadow-sm"
          >
            <Plus className="size-4" />
            {ar ? "مستند تكاليف جديد" : "New Landed Cost"}
          </Button>
        </div>
      </div>

      {/* شريط تبويبات المشتريات المشترك */}
      <div className="flex items-center justify-between border-b border-border/60 pb-3">
        <InvoiceSectionTabs kind="purchase" active="landed-costs" />
      </div>

      {/* قائمة المستندات */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="relative w-full max-w-xs">
            <Search className="absolute start-3 top-2.5 size-4 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={ar ? "بحث برقم المستند..." : "Search voucher..."}
              className="w-full rounded-lg border border-border/70 bg-background ps-9 pe-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>
        </div>

        {isLoading ? (
          <div className="p-12 text-center text-xs text-muted-foreground">
            {ar ? "جاري تحميل مستندات التكاليف..." : "Loading landed cost vouchers..."}
          </div>
        ) : filteredVouchers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/80 p-12 text-center">
            <Truck className="mx-auto size-10 text-muted-foreground/40 mb-3" />
            <h3 className="text-sm font-semibold text-foreground">
              {ar ? "لا توجد مستندات تكاليف مشتريات" : "No landed cost vouchers"}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {ar
                ? "ابدأ بتوزيع تكاليف الشحن والجمارك على فواتير الشراء المؤكدة"
                : "Create a new voucher to allocate freight and customs on purchases"}
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsDialogOpen(true)}
              className="mt-4 gap-2 text-xs"
            >
              <Plus className="size-3.5" />
              {ar ? "إنشاء أول مستند تكاليف" : "Create Landed Cost"}
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border/70 bg-background">
            <table className="w-full text-xs text-start">
              <thead className="bg-surface-2/60 text-muted-foreground border-b border-border/60">
                <tr>
                  <th className="p-3 text-start font-medium">{ar ? "رقم المستند" : "Voucher #"}</th>
                  <th className="p-3 text-start font-medium">{ar ? "التاريخ" : "Date"}</th>
                  <th className="p-3 text-start font-medium">{ar ? "المستودع" : "Warehouse"}</th>
                  <th className="p-3 text-start font-medium">
                    {ar ? "أساس التوزيع" : "Split Method"}
                  </th>
                  <th className="p-3 text-end font-medium">
                    {ar ? "صافي التكاليف" : "Cost Amount"}
                  </th>
                  <th className="p-3 text-end font-medium">
                    {ar ? "رسملة المخزون" : "Capitalized"}
                  </th>
                  <th className="p-3 text-end font-medium">
                    {ar ? "محمل لـ COGS" : "COGS Absorbed"}
                  </th>
                  <th className="p-3 text-center font-medium">{ar ? "الحالة" : "Status"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40 font-mono">
                {filteredVouchers.map((v) => (
                  <tr key={v.id} className="hover:bg-surface-2/30">
                    <td className="p-3 font-semibold text-foreground">{v.voucher_number}</td>
                    <td className="p-3 text-muted-foreground font-sans">{v.voucher_date}</td>
                    <td className="p-3 font-sans text-muted-foreground">
                      {ar ? v.warehouses?.name_ar || v.warehouses?.name : v.warehouses?.name || "—"}
                    </td>
                    <td className="p-3 font-sans">
                      <span className="rounded bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-foreground">
                        {v.split_method}
                      </span>
                    </td>
                    <td className="p-3 text-end font-bold text-foreground">
                      {money(v.total_cost_amount)}
                    </td>
                    <td className="p-3 text-end text-emerald-600 font-medium">
                      {money(v.inventory_absorbed_total)}
                    </td>
                    <td className="p-3 text-end text-amber-600 font-medium">
                      {money(v.cogs_absorbed_total)}
                    </td>
                    <td className="p-3 text-center font-sans">
                      <StatusBadge tone={v.status === "POSTED" ? "success" : "muted"}>
                        {v.status === "POSTED"
                          ? ar
                            ? "مرحّل ومُرسمل"
                            : "Posted"
                          : ar
                            ? "مسودة"
                            : "Draft"}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* حوار إنشاء وتوزيع التكاليف */}
      <LandedCostVoucherDialog
        open={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["landed-cost-vouchers"] });
          queryClient.invalidateQueries({ queryKey: ["purchases"] });
        }}
      />
    </div>
  );
}
