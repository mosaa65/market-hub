﻿import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Boxes, Calculator, FileText, Scale, Wrench } from "lucide-react";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import {
  loadProductionOrderCostDetail,
  type ProductionOrderCostDetail,
  type ProductionOrderSummary,
} from "@/lib/production/production-orders";
import { formatFormalDate } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";

/**
 * تفاصيل تكلفة أمر الإنتاج — تقرأ من production_order_cost_detail (9917).
 * لا تحسب أي تكلفة هنا؛ كل رقم معروض مصدره الخادم:
 *   • مصادر التكلفة: المواد + المصروفات المؤهلة المحمّلة (بحسابها وأساسها).
 *   • التوزيع: نصيب كل ناتج من التكلفة المشتركة ووزن التوزيع (قيمة بيع/وحدة أساس).
 *   • الفاقد: الطبيعي يظل تكلفة الناتج، وغير الطبيعي إلى 5911 (فروق التكلفة) كما يفعل المحرك.
 *   • القيود: صرف المواد، تحميل المصروف، إقفال WIP.
 *   • المصروفات المستبعدة مع سبب الاستبعاد.
 */
type TabKey = "sources" | "distribution" | "losses" | "journals";

/** سجل الإنتاج يُجلب عبر دالة خادم، والمفاتيح تأتي camelCase مع كائنات متداخلة. */
type DrawerMaterial = ProductionOrderCostDetail["materials"][number];
type DrawerOutput = ProductionOrderCostDetail["outputs"][number];
type DrawerLoss = ProductionOrderCostDetail["losses"][number];
type DrawerCostSource = ProductionOrderCostDetail["cost_sources"][number];

const pick = (source: any, key: string) => source?.[key];

export function ProductionCostDetailDrawer({
  order,
  open,
  onOpenChange,
}: {
  order: ProductionOrderSummary | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [tab, setTab] = useState<TabKey>("sources");
  const query = useQuery({
    queryKey: ["production-order-cost-detail", order?.id],
    queryFn: () => loadProductionOrderCostDetail(order!.id),
    enabled: Boolean(open && order?.id),
  });

  const detail: ProductionOrderCostDetail | undefined = query.data;
  /*
   * تفاصيل التكلفة تُبنى على الخادم بالكامل: الأسماء camelCase (productionOrderCostDetail)
   * أو snake_case (JSON الأدمن/القاعدة). قراءة مباشرة بـ `header.material_cost` تعطي
   * undefined فتُعرض كل المبالغ صفراً. نقرأ المفتاحين معاً، والقيمة المالية واحدة.
   */
  const detailView = useMemo((): {
    header: {
      order_number: string;
      material_cost: number | string | null | undefined;
      conversion_cost: number | string | null | undefined;
      total_cost: number | string | null | undefined;
      output_cost: number | string | null | undefined;
      abnormal_loss_cost: number | string | null | undefined;
    };
    materials: DrawerMaterial[];
    cost_sources: DrawerCostSource[];
    outputs: DrawerOutput[];
    losses: DrawerLoss[];
    journals: ProductionOrderCostDetail["journals"];
    excluded_expenses: ProductionOrderCostDetail["excluded_expenses"];
    summary: ProductionOrderCostDetail["summary"];
  } | null => {
    if (!detail) return null;
    const header: any = detail.order;
    return {
      header: {
        order_number: pick(header, "order_number") ?? pick(header, "orderNumber") ?? "",
        material_cost: pick(header, "material_cost") ?? pick(header, "materialCost"),
        conversion_cost: pick(header, "conversion_cost") ?? pick(header, "conversionCost"),
        total_cost: pick(header, "total_cost") ?? pick(header, "totalCost"),
        output_cost: pick(header, "output_cost") ?? pick(header, "outputCost"),
        abnormal_loss_cost: pick(header, "abnormal_loss_cost") ?? pick(header, "abnormalLossCost"),
      },
      materials: (detail.materials ?? []) as DrawerMaterial[],
      cost_sources: (detail.cost_sources ?? []) as DrawerCostSource[],
      outputs: (detail.outputs ?? []) as DrawerOutput[],
      losses: (detail.losses ?? []) as DrawerLoss[],
      journals: detail.journals ?? [],
      excluded_expenses: detail.excluded_expenses ?? [],
      summary: detail.summary ?? ({} as ProductionOrderCostDetail["summary"]),
    };
  }, [detail]);
  const money = (value: number | string | null | undefined) =>
    new Intl.NumberFormat("ar-YE", { maximumFractionDigits: 2 }).format(Number(value) || 0);
  const qty = (value: number | string | null | undefined) =>
    new Intl.NumberFormat("ar-YE", { maximumFractionDigits: 3 }).format(Number(value) || 0);

  /** مجموعة الحقائق المعروضة أعلى النافذة — كل قيمة من الخادم. */
  const totals = useMemo(() => {
    if (!detailView) return null;
    const { header, summary } = detailView;
    const materials = Number(header.material_cost) || 0;
    const conversion = Number(header.conversion_cost) || 0;
    const wip = Number(header.total_cost) || 0;
    const outputs = Number(header.output_cost) || 0;
    const abnormal = Number(header.abnormal_loss_cost) || 0;
    // يفضَّل فرق التقريب الذي يقيّمه الخادم (summary.rounding_variance) إن وصَل،
    // وإلا فالفرق الحسابي من رؤوس الأرقام — لا ربط منطقي إضافي هنا.
    const variance =
      summary?.rounding_variance === undefined || summary.rounding_variance === null
        ? Math.round((wip - outputs - abnormal) * 100) / 100
        : Number(summary.rounding_variance);
    return {
      materials,
      // مجموع سطور المواد كما يعرضها الجدول (لا رأس الرقم المخزّن) — كان الفرق
      // السالب للفاقد الطبيعي يبدو كخطأ في التذييل.
      materialLines: (detailView.materials as any[]).reduce(
        (sum, m) => sum + Number(m.total_cost ?? m.totalCost ?? 0),
        0,
      ),
      conversion,
      wip,
      outputs,
      abnormal,
      variance,
      wipBalanced: summary?.wip_balanced ?? Math.abs(variance) < 0.01,
      wipDebit: Number(summary?.wip_debit) || 0,
      wipCredit: Number(summary?.wip_credit) || 0,
      conversionAllocated: Number(summary?.conversion_from_expenses) || 0,
    };
  }, [detailView]);

  const tabs: { key: TabKey; label: string; icon: React.ReactNode }[] = [
    { key: "sources", label: "مصادر التكلفة", icon: <Wrench className="size-4" /> },
    { key: "distribution", label: "توزيع التكلفة", icon: <Boxes className="size-4" /> },
    { key: "losses", label: "الفاقد", icon: <Scale className="size-4" /> },
    { key: "journals", label: "القيود", icon: <FileText className="size-4" /> },
  ];

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`تفاصيل تكلفة التشغيلة ${detailView?.header.order_number || order?.order_number || ""}`}
      subtitle="مصادر التكلفة، توزيعها على المخرجات، الفاقد، والقيود المرتبطة."
      icon={<Calculator className="size-5" />}
      size="lg"
    >
      {query.isLoading ? (
        <div className="p-10 text-center text-sm text-muted-foreground">
          جارٍ تحميل تفاصيل التكلفة…
        </div>
      ) : query.error ? (
        <div className="m-4 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          تعذر تحميل تفاصيل التكلفة. {String(query.error)}
        </div>
      ) : !detailView || !totals ? (
        <div className="p-10 text-center text-sm text-muted-foreground">
          لا توجد تفاصيل لهذه التشغيلة.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <SummaryCard label="مواد مصروفة" value={money(totals.materials)} />
            <SummaryCard label="تحويل محمّل" value={money(totals.conversion)} />
            <SummaryCard label="إجمالي WIP" value={money(totals.wip)} strong />
            <SummaryCard label="تكلفة النواتج" value={money(totals.outputs)} />
            <SummaryCard
              label="فاقد غير طبيعي"
              value={money(totals.abnormal)}
              tone={totals.abnormal > 0 ? "warn" : undefined}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {tabs.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition",
                  tab === item.key
                    ? "bg-primary text-primary-foreground"
                    : "border border-border bg-surface text-foreground hover:bg-muted",
                )}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </div>

          {tab === "sources" && (
            <div className="space-y-4">
              <Section title="المواد المصروفة" icon={<Boxes className="size-4" />}>
                {detailView.materials.length === 0 ? (
                  <EmptyRow text="لا توجد مواد مسجلة." />
                ) : (
                  <Table
                    head={[
                      "الصنف",
                      "الكمية المدخلة",
                      "كمية الأساس",
                      "الكتلة (كجم)",
                      "تكلفة الوحدة",
                      "التكلفة",
                    ]}
                    rows={detailView.materials.map((raw) => {
                      const m = raw as any;
                      // الخادم يعيد camelCase؛ ندعم snake_case أيضاً إن وصل مدفوعاً من القاعدة.
                      const enteredQty = m.entered_quantity ?? m.enteredQuantity;
                      const enteredUom = m.entered_uom ?? m.enteredUom;
                      const baseQty = m.base_quantity ?? m.baseQuantity;
                      const baseUom = m.base_uom ?? m.baseUom;
                      const mass = m.mass_kg ?? m.massKg;
                      const totalCost = Number(m.total_cost ?? m.totalCost ?? 0);
                      return [
                        m.product_name ?? m.productName ?? m.product_id ?? m.productId ?? "—",
                        `${qty(enteredQty)} ${enteredUom ?? ""}`.trim(),
                        `${qty(baseQty)} ${baseUom ?? ""}`.trim(),
                        mass == null ? "—" : qty(mass),
                        money(m.unit_cost ?? m.unitCost),
                        // آخر عمود يطابق مجموع الصفوف بالضبط فلا يظهر فرق وهمي في التذييل.
                        money(totalCost),
                      ];
                    })}
                    footer={["الإجمالي", "", "", "", "", money(totals.materialLines)]}
                  />
                )}
              </Section>

              <Section title="مصروفات التحويل المحمّلة" icon={<Wrench className="size-4" />}>
                {detailView.cost_sources.length === 0 ? (
                  <EmptyRow text="لم يُحمَّل أي مصروف على هذه التشغيلة." />
                ) : (
                  <Table
                    head={["المرجع", "التصنيف", "الحساب", "المبلغ", "أساس التوزيع"]}
                    rows={detailView.cost_sources.map((raw) => {
                      const s = raw as any;
                      return [
                        `${s.reference ?? "—"} · ${formatFormalDate(s.expense_date ?? s.expenseDate)}`,
                        s.category ?? "—",
                        s.expense_account_code ?? s.expenseAccountCode ?? "—",
                        money(s.amount),
                        s.allocation_basis ?? s.allocationBasis ?? "—",
                      ];
                    })}
                    footer={["الإجمالي", "", "", money(totals.conversionAllocated), ""]}
                  />
                )}
              </Section>

              {detailView.excluded_expenses.length > 0 && (
                <Section
                  title="مصروفات لم تُحمَّل"
                  icon={<AlertTriangle className="size-4 text-amber-600" />}
                  note="تُعرض للتفسير فقط، ولا تدخل تكلفة هذه التشغيلة."
                >
                  <Table
                    head={["المرجع", "التصنيف", "الصافي", "الضريبة", "السبب"]}
                    rows={detailView.excluded_expenses.map((raw) => {
                      const e = raw as any;
                      return [
                        `${e.reference ?? "—"} · ${formatFormalDate(e.expense_date ?? e.expenseDate)}`,
                        e.category ?? "—",
                        money(e.net_amount ?? e.netAmount),
                        (e.tax_recoverable ?? e.taxRecoverable)
                          ? `${money(e.tax_amount ?? e.taxAmount)} (قابلة للاسترداد)`
                          : money(e.tax_amount ?? e.taxAmount),
                        e.reason ?? "—",
                      ];
                    })}
                  />
                </Section>
              )}
            </div>
          )}

          {tab === "distribution" && (
            <Section
              title="توزيع التكلفة المشتركة"
              icon={<Boxes className="size-4" />}
              note="الأساس: قيمة البيع التقديرية لوحدة الأساس (RELATIVE_SALES_VALUE)."
            >
              {detailView.outputs.length === 0 ? (
                <EmptyRow text="لا توجد مخرجات." />
              ) : (
                <Table
                  head={[
                    "الناتج",
                    "الكمية",
                    "الكتلة (كجم)",
                    "قيمة/وحدة أساس",
                    "وزن التوزيع",
                    "التكلفة الموزعة",
                    "التكلفة الفعلية",
                    "تكلفة الوحدة",
                  ]}
                  rows={detailView.outputs.map((raw) => {
                    const o = raw as any;
                    const itemClass = o.item_class ?? o.itemClass;
                    return [
                      `${o.product_name ?? o.productName ?? o.product_id ?? o.productId}${
                        itemClass === "BY_PRODUCT" ? " (ناتج جانبي)" : ""
                      }`,
                      `${qty(o.base_quantity ?? o.baseQuantity)} ${o.base_uom ?? o.baseUom ?? ""}`.trim(),
                      (o.mass_kg ?? o.massKg) == null ? "—" : qty(o.mass_kg ?? o.massKg),
                      money(o.allocation_value_per_base ?? o.allocationValuePerBase),
                      money(o.allocation_weight ?? o.allocationWeight),
                      money(o.allocated_cost ?? o.allocatedCost),
                      money(o.actual_stock_cost ?? o.actualStockCost),
                      money(o.unit_cost ?? o.unitCost),
                    ];
                  })}
                  footer={[
                    "الإجمالي",
                    "",
                    "",
                    "",
                    "",
                    money(
                      detailView.outputs.reduce(
                        (sum, raw) =>
                          sum +
                          Number((raw as any).allocated_cost ?? (raw as any).allocatedCost ?? 0),
                        0,
                      ),
                    ),
                    money(totals.outputs),
                    "",
                  ]}
                />
              )}
              <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
                فرق التقريب بين WIP والنواتج:{" "}
                <span className="font-bold">{money(totals.variance)}</span> — يُحمَّل على حساب فروق
                التكلفة عند الاستلام ولا يبقى WIP مفتوحاً.
              </p>
              <p
                className={cn(
                  "mt-1 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold",
                  totals.wipBalanced
                    ? "bg-emerald-500/10 text-emerald-700"
                    : "bg-amber-500/10 text-amber-700",
                )}
              >
                {totals.wipBalanced ? "توازن WIP مطابق للسجلات" : "توازن WIP يحتاج مراجعة محاسبية"}
              </p>
            </Section>
          )}

          {tab === "losses" && (
            <Section
              title="الفاقد الإنتاجي"
              icon={<Scale className="size-4" />}
              note="الطبيعي يبقى ضمن تكلفة النواتج، وغير الطبيعي يُحمَّل على حساب فروق التكلفة (5911) — كما يفعل محرك الترحيل."
            >
              {detailView.losses.length === 0 ? (
                <EmptyRow text="لم يُسجل فاقد لهذه التشغيلة." />
              ) : (
                <Table
                  head={["النوع", "الكمية", "الكتلة (كجم)", "التكلفة المحمّلة", "السبب"]}
                  rows={detailView.losses.map((raw) => {
                    const l = raw as any;
                    return [
                      (l.loss_type ?? l.lossType) === "ABNORMAL" ? "غير طبيعي" : "طبيعي",
                      `${qty(l.quantity)} ${l.uom ?? ""}`.trim(),
                      qty(l.mass_kg ?? l.massKg),
                      money(l.charged_cost ?? l.chargedCost),
                      l.reason,
                    ];
                  })}
                  footer={["الإجمالي", "", "", money(totals.abnormal), ""]}
                />
              )}
            </Section>
          )}

          {tab === "journals" && (
            <div className="space-y-4">
              <Section title="القيود المرتبطة" icon={<FileText className="size-4" />}>
                {detailView.journals.length === 0 ? (
                  <EmptyRow text="لا توجد قيود مرتبطة." />
                ) : (
                  <Table
                    head={["رقم القيد", "التاريخ", "النوع", "الحالة", "البيان"]}
                    rows={detailView.journals.map((raw) => {
                      const j = raw as any;
                      const sourceType = j.source_type ?? j.sourceType;
                      return [
                        j.entry_number ?? j.entryNumber,
                        formatFormalDate(j.entry_date ?? j.entryDate),
                        sourceType === "production_completion"
                          ? "إقفال الإنتاج"
                          : sourceType === "production_material_issue"
                            ? "صرف مواد"
                            : "تحميل مصروف",
                        j.status,
                        j.memo,
                      ];
                    })}
                  />
                )}
              </Section>
              <div className="grid gap-3 sm:grid-cols-2">
                <SummaryCard label="مدين الإنتاج تحت التنفيذ 1312" value={money(totals.wipDebit)} />
                <SummaryCard
                  label="دائن الإنتاج تحت التنفيذ 1312"
                  value={money(totals.wipCredit)}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </VortexDrawerDialog>
  );
}

function SummaryCard({
  label,
  value,
  strong,
  tone,
}: {
  label: string;
  value: string;
  strong?: boolean;
  tone?: "warn";
}) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border/70 bg-surface-1/80 p-3",
        tone === "warn" && "border-amber-500/30 bg-amber-500/5",
      )}
    >
      <p className="text-[11px] font-semibold text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-sm tabular-nums", strong && "text-base font-black")}>{value}</p>
    </div>
  );
}

function Section({
  title,
  icon,
  note,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border/70 bg-surface-1/60">
      <header className="flex items-start gap-2 border-b border-border/60 px-4 py-3">
        <span className="mt-0.5 text-muted-foreground">{icon}</span>
        <div>
          <h3 className="text-sm font-bold">{title}</h3>
          {note ? (
            <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">{note}</p>
          ) : null}
        </div>
      </header>
      {children}
    </section>
  );
}

function Table({
  head,
  rows,
  footer,
}: {
  head: string[];
  rows: (string | number)[][];
  footer?: (string | number)[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-start text-xs">
        <thead>
          <tr className="bg-muted/40 text-muted-foreground">
            {head.map((h) => (
              <th key={h} className="whitespace-nowrap p-2.5 text-start font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-t border-border/50">
              {row.map((cell, cellIndex) => (
                <td
                  key={cellIndex}
                  className={cn("p-2.5", cellIndex === 0 ? "font-semibold" : "tabular-nums")}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {footer ? (
          <tfoot>
            <tr className="border-t border-border bg-muted/30 font-bold">
              {footer.map((cell, index) => (
                <td key={index} className="p-2.5 tabular-nums">
                  {cell}
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

function EmptyRow({ text }: { text: string }) {
  return <p className="p-4 text-xs text-muted-foreground">{text}</p>;
}
