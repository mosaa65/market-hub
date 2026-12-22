/**
 * خطوات المستند الموحد داخل كاونتر المطحنة.
 * لا تنشئ هذه الواجهة فاتورة أو مخزوناً مستقلاً: كل حركة تمر برقم المستند
 * الذي أُنشئ في الاستلام مع فاتورة أجور الطحن الرسمية.
 */
import { useState, type Dispatch, type SetStateAction, useEffect, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Cog,
  PackageCheck,
  Plus,
  Trash2,
  Printer,
  Share2,
  Receipt,
  Scale,
  CheckCircle2,
  Clock,
  ArrowUpRight,
  AlertCircle,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { toast } from "@/components/ui/sonner";
import {
  deliverMillingServiceDocument,
  fetchMillingDocumentDetails,
  fetchOutputItems,
  processMillingServiceDocument,
  buildMillingDocumentUnifiedDoc,
  type CustodyLine,
  type MillingServiceDocumentCreated,
  type MillingDocumentDetails,
} from "@/lib/milling";
import {
  MillingField,
  MillingPanel,
  MillingSectionTitle,
  MillingSelect,
  MillingTextarea,
  Pill,
  Mono,
  fmtNum,
} from "@/components/milling/milling-ui";
import { QuantityInput } from "@/components/ui/quantity-input";
import { ProductPicker } from "@/components/products/product-picker";
import { UniversalPrintPreview } from "@/components/universal-print-preview";
import { cn } from "@/lib/utils";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { type MillingTicketStage } from "@/components/milling/unified-print-modal";
import { DocumentShareDialog } from "@/components/communication/document-share-dialog";
import type { PrintRequest } from "@/lib/printing";
import { useNegativeCustodySetting } from "@/hooks/use-negative-custody-setting";
import { useMillingCostsSettings } from "@/hooks/use-milling-costs-settings";
import {
  MillingOperationCosts,
  type MillingOperationCostInput,
} from "@/components/milling/milling-operation-costs";

export function MillingDocumentWorkflow({
  document,
  onClose,
}: {
  document: MillingServiceDocumentCreated;
  onClose?: () => void;
}) {
  const qc = useQueryClient();
  const negativeCustody = useNegativeCustodySetting();
  const costsSettings = useMillingCostsSettings();
  const allowNegativeCustodyDelivery = negativeCustody.data === true;
  const [grainItemId, setGrainItemId] = useState("");
  const [bagsOut, setBagsOut] = useState("");
  const [kgOut, setKgOut] = useState("");
  const [outputs, setOutputs] = useState<CustodyLine[]>([{ itemId: "", bags: 0, kg: 0 }]);
  const [millingNotes, setMillingNotes] = useState("");
  const [operationCosts, setOperationCosts] = useState<MillingOperationCostInput>({
    dieselProductId: "",
    dieselQuantity: "",
    directLaborCost: "",
  });
  const [deliveryLines, setDeliveryLines] = useState<CustodyLine[]>([
    { itemId: "", bags: 0, kg: 0 },
  ]);
  const [deliveryNotes, setDeliveryNotes] = useState("");

  // الطباعة والمشاركة
  const [printRequest, setPrintRequest] = useState<PrintRequest | null>(null);
  const [printStage, setPrintStage] = useState<MillingTicketStage>("intake");
  const [shareOpen, setShareOpen] = useState(false);

  const outputsCatalog = useQuery({
    queryKey: ["milling", "output-items"],
    queryFn: fetchOutputItems,
  });

  const docQuery = useQuery({
    queryKey: ["milling", "document-details", document.document_id],
    queryFn: () => fetchMillingDocumentDetails(document.document_id),
  });

  const details = docQuery.data;

  // الضبط التلقائي: يستخدم أول سطر حبوب لم يُطحن بعد من المستند
  const grainOptions = useMemo(
    () => details?.intakeGrains ?? (details?.intakeGrain ? [details.intakeGrain] : []),
    [details?.intakeGrains, details?.intakeGrain],
  );
  useEffect(() => {
    if (grainOptions.length > 0 && !grainItemId) {
      const first = grainOptions[0];
      setGrainItemId(first.itemId);
      if (first.bagsRemaining > 0) setBagsOut(String(first.bagsRemaining));
      if (first.kgRemaining > 0) setKgOut(String(first.kgRemaining));
    }
  }, [grainOptions, grainItemId]);

  const process = useMutation({
    mutationFn: () =>
      processMillingServiceDocument({
        documentId: document.document_id,
        grainItemId,
        bagsOut: Number(bagsOut) || 0,
        kgOut: Number(kgOut) || 0,
        outputs,
        dieselProductId: operationCosts.dieselProductId || "",
        dieselQuantity: Number(operationCosts.dieselQuantity) || 0.001,
        directLaborCost: Number(operationCosts.directLaborCost) || 0,
        // مستند الطحن محمي بحالة المستند داخل معاملة، والمفتاح هنا حماية إضافية من أي إعادة إرسال.
        idempotencyKey: `doc-${document.document_id.slice(0, 8)}-${Number(bagsOut) || 0}-${Number(kgOut) || 0}`,
        notes: millingNotes || undefined,
      }),
    onSuccess: (result) => {
      if (!result.ok) return toast.error(result.message || "تعذر تسجيل الطحن.");
      setBagsOut("");
      setKgOut("");
      setOutputs([{ itemId: "", bags: 0, kg: 0 }]);
      setMillingNotes("");
      setOperationCosts({ dieselProductId: "", dieselQuantity: "", directLaborCost: "" });
      void qc.invalidateQueries({ queryKey: ["milling"] });
      void qc.invalidateQueries({
        queryKey: ["milling", "document-details", document.document_id],
      });
      toast.success("تم تسجيل نواتج الطحن على المستند نفسه.");
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "خطأ غير متوقع"),
  });

  const deliver = useMutation({
    mutationFn: () =>
      deliverMillingServiceDocument({
        documentId: document.document_id,
        lines: deliveryLines,
        notes: deliveryNotes || undefined,
      }),
    onSuccess: (result) => {
      if (!result.ok) return toast.error(result.message || "تعذر تسجيل التسليم.");
      setDeliveryLines([{ itemId: "", bags: 0, kg: 0 }]);
      setDeliveryNotes("");
      void qc.invalidateQueries({ queryKey: ["milling"] });
      toast.success("تم تسجيل تسليم النواتج للعميل على المستند نفسه.");
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "خطأ غير متوقع"),
  });

  const hasGrainToProcess = grainOptions.some((g) => g.bagsRemaining > 0 || g.kgRemaining > 0);

  const canProcess = Boolean(
    grainItemId &&
    (Number(bagsOut) > 0 || Number(kgOut) > 0) &&
    outputs.some((line) => line.itemId && (line.bags > 0 || line.kg > 0)) &&
    operationCosts.dieselProductId &&
    Number(operationCosts.dieselQuantity) > 0,
  );

  const availableOutputsForDelivery = (details?.outputsSummary ?? []).filter(
    (o) => allowNegativeCustodyDelivery || o.bagsRemaining > 0 || o.kgRemaining > 0,
  );

  const canDeliver =
    Boolean(details?.outputsSummary?.length) &&
    deliveryLines.some((line) => line.itemId && (line.bags > 0 || line.kg > 0));

  const handlePrint = (stage: "intake" | "milled" | "delivery") => {
    if (!details) return;
    setPrintStage(stage);
    const docData = buildMillingDocumentUnifiedDoc(details, stage);
    setPrintRequest({
      documentType: stage === "delivery" ? "delivery_note" : "mill_document",
      doc: docData,
    });
  };

  const invoice = details?.sales_invoices;
  const invTotal = Number(invoice?.total ?? 0);
  const invPaid = Number(invoice?.paid ?? 0);
  const invRemaining = Math.max(0, invTotal - invPaid);

  return (
    <section className="space-y-4">
      {/* شريط رأس المستند المفتوح */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-amber-500/15 p-2 text-amber-600 dark:text-amber-400">
            <Scale className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-foreground">
                مستند المطحنة:{" "}
                <Mono className="text-primary font-bold">{document.document_number}</Mono>
              </h3>
              {details?.status === "DELIVERED" ? (
                <Pill tone="emerald">تم التسليم بالكامل</Pill>
              ) : details?.status === "PROCESSED" ? (
                <Pill tone="amber">تم الطحن — بانتظار التسليم</Pill>
              ) : (
                <Pill tone="neutral">مستلم — بانتظار الطحن</Pill>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              العميل: <strong className="text-foreground">{details?.customers?.name || "—"}</strong>
              {details?.customers?.phone ? ` (${details.customers.phone})` : ""} | المخزن:{" "}
              {details?.warehouses?.name_ar || details?.warehouses?.name || "—"}
            </p>
          </div>
        </div>

        {/* أزرار الإجراءات السريعة: طباعة ومشاركة */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              handlePrint(
                details?.status === "DELIVERED"
                  ? "delivery"
                  : details?.status === "PROCESSED"
                    ? "milled"
                    : "intake",
              )
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-bold text-foreground shadow-xs transition hover:bg-muted"
          >
            <Printer className="h-3.5 w-3.5 text-primary" />
            طباعة المستند
          </button>
          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700"
          >
            <Share2 className="h-3.5 w-3.5" />
            واتساب ومشاركة
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted"
            >
              إغلاق المستند
            </button>
          )}
        </div>
      </div>

      {/* بطاقة الفاتورة الرسمية المرتبطة دائماً */}
      <div className="grid gap-3 sm:grid-cols-4 rounded-xl border border-border/80 bg-card p-3.5 text-xs">
        <div>
          <span className="text-muted-foreground block text-[11px]">فاتورة الأجور:</span>
          <div className="flex items-center gap-1.5 mt-0.5">
            <Receipt className="h-3.5 w-3.5 text-amber-500" />
            <Mono className="font-bold">{document.invoice_number}</Mono>
            <Link
              to="/sales"
              className="text-primary hover:underline text-[11px] inline-flex items-center gap-0.5"
            >
              عرض <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
        </div>
        <div>
          <span className="text-muted-foreground block text-[11px]">إجمالي الأجور:</span>
          <span className="font-bold text-foreground text-sm">{fmtNum(invTotal)}</span>
        </div>
        <div>
          <span className="text-muted-foreground block text-[11px]">المدفوع:</span>
          <span className="font-bold text-emerald-600">{fmtNum(invPaid)}</span>
        </div>
        <div>
          <span className="text-muted-foreground block text-[11px]">المتبقي (ذمة):</span>
          {invRemaining > 0 ? (
            <span className="font-bold text-rose-600">{fmtNum(invRemaining)}</span>
          ) : (
            <span className="font-bold text-emerald-600">مسدد بالكامل</span>
          )}
        </div>
      </div>

      {/* الحبوب المستلمة في هذا المستند — سطر لكل نوع حبوب (متعدد الأصناف) */}
      {(details?.intakeGrains ?? (details?.intakeGrain ? [details.intakeGrain] : [])).length >
        0 && (
        <div className="rounded-xl border border-blue-500/20 bg-blue-500/5 px-4 py-3 text-xs space-y-1.5">
          <span className="font-bold text-blue-900 dark:text-blue-200 block">
            الحبوب المستلمة في هذا المستند:
          </span>
          {(details?.intakeGrains ?? (details?.intakeGrain ? [details.intakeGrain] : [])).map(
            (g) => (
              <div
                key={g.itemId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background/60 px-2.5 py-1.5"
              >
                <div className="flex items-center gap-2">
                  <span className="font-bold text-foreground">{g.nameAr}</span>
                  {g.packageWeightKg && (
                    <span className="text-muted-foreground">(سعة {g.packageWeightKg} كجم)</span>
                  )}
                </div>
                <div className="flex items-center gap-3 font-mono">
                  <span>
                    المستلم: {fmtNum(g.bagsReceived)} / {fmtNum(g.kgReceived)} كجم
                  </span>
                  <span className="font-bold text-foreground">
                    المتبقي للطحن: {fmtNum(g.bagsRemaining)} / {fmtNum(g.kgRemaining)} كجم
                  </span>
                </div>
              </div>
            ),
          )}
        </div>
      )}

      {/* منطقتا الطحن والتسليم */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* 2. عملية الطحن */}
        <MillingPanel>
          <MillingSectionTitle
            icon={<Cog className="h-4 w-4" />}
            title="2. عملية الطحن"
            subtitle="تسجيل الحبوب المطحونة ونواتجها تحت نفس المستند والفاتورة."
          />
          {allowNegativeCustodyDelivery && (
            <div className="mx-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-5 text-amber-800 dark:text-amber-200">
              التسليم بالسالب مفعّل. تجاوز النواتج المسجلة سيُظهر عجزاً على رصيد العميل.
            </div>
          )}
          <div className="space-y-3 p-4">
            {!hasGrainToProcess ? (
              <div className="flex items-center gap-2 rounded-xl bg-emerald-500/10 p-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                تم طحن جميع الحبوب المستلمة في هذا المستند بنجاح.
              </div>
            ) : details && !details.sales_invoice_id ? (
              // سند استلام عيني: أجور الطحن والدفع تُسجَّل في شاشة طحن الحبوب لا هنا.
              <div className="space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-900 dark:text-sky-100">
                <p className="font-semibold">
                  هذا سند استلام فقط — تُسجَّل عملية الطحن مع أجور الطحن والدفع في شاشة طحن الحبوب.
                </p>
                <Link
                  to="/milling/milling"
                  search={{
                    customerId: details.customer_id ?? undefined,
                    warehouseId: details.warehouse_id ?? undefined,
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 font-bold text-primary-foreground hover:opacity-95"
                >
                  الانتقال إلى شاشة طحن الحبوب
                </Link>
              </div>
            ) : (
              <>
                <MillingField
                  label="الحبوب المطحونة (خاصة بهذا المستند)"
                  hint="لا يُخلط رصيد مستند آخر مع هذا المستند."
                >
                  <ProductPicker
                    value={grainItemId}
                    items={grainOptions.map((g) => ({
                      id: g.itemId,
                      nameAr: g.nameAr,
                      item_class: "RAW_MATERIAL",
                      package_weight_kg: g.packageWeightKg,
                      balanceKg: g.kgRemaining,
                      balanceBags: g.bagsRemaining,
                    }))}
                    classes={["RAW_MATERIAL"]}
                    onChange={(item) => {
                      setGrainItemId(item.id);
                      const chosen = grainOptions.find((g) => g.itemId === item.id);
                      if (chosen) {
                        if (chosen.bagsRemaining > 0) setBagsOut(String(chosen.bagsRemaining));
                        if (chosen.kgRemaining > 0) setKgOut(String(chosen.kgRemaining));
                      }
                    }}
                    placeholder="اختر الحبوب المطحونة…"
                    ariaLabel="الحبوب المطحونة لهذا المستند"
                  />
                </MillingField>

                <div className="grid grid-cols-2 gap-3">
                  <MillingField label="العدد المطحون">
                    <QuantityInput
                      value={bagsOut === "" ? null : Number(bagsOut)}
                      onValueChange={(v) => setBagsOut(v == null ? "" : String(v))}
                      decimals={0}
                      min={0}
                      placeholder="0"
                    />
                  </MillingField>
                  <MillingField label="الوزن المطحون (كجم)">
                    <QuantityInput
                      value={kgOut === "" ? null : Number(kgOut)}
                      onValueChange={(v) => setKgOut(v == null ? "" : String(v))}
                      decimals={3}
                      min={0}
                      unit="kg"
                      placeholder="0"
                    />
                  </MillingField>
                </div>

                {(() => {
                  const selectedGrainOpt = grainOptions.find((g) => g.itemId === grainItemId);
                  return selectedGrainOpt ? (
                    <div className="rounded-xl border border-blue-500/20 bg-blue-500/5 p-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                      <span className="text-blue-900 dark:text-blue-200">
                        <strong>المتبقي كحبوب خام لم تُطحن ({selectedGrainOpt.nameAr}):</strong>{" "}
                        {fmtNum(
                          Math.max(0, selectedGrainOpt.bagsRemaining - (Number(bagsOut) || 0)),
                        )}{" "}
                        ({fmtNum(Math.max(0, selectedGrainOpt.kgRemaining - (Number(kgOut) || 0)))}{" "}
                        كجم)
                      </span>
                      <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                        ✓ يبقى في رصيد العميل العيني ولا يُسجل كفاقد.
                      </span>
                    </div>
                  ) : null;
                })()}

                <LinesEditor
                  lines={outputs}
                  setLines={setOutputs}
                  items={outputsCatalog.data ?? []}
                  label="نواتج الطحن المسجلة للعميل (دقيق / نخالة / إلخ)"
                />

                {costsSettings.data?.enabled ? (
                  <MillingOperationCosts
                    key={document.document_id}
                    warehouseId={details?.warehouse_id ?? ""}
                    milledBags={Number(bagsOut) || 0}
                    value={operationCosts}
                    onChange={setOperationCosts}
                  />
                ) : null}

                <MillingField label="ملاحظات الطحن">
                  <MillingTextarea
                    value={millingNotes}
                    onChange={(e) => setMillingNotes(e.target.value)}
                    placeholder="ملاحظات تشغيلية اختيارية…"
                  />
                </MillingField>

                <button
                  type="button"
                  disabled={!canProcess || process.isPending}
                  onClick={() => process.mutate()}
                  className="w-full rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-amber-600 disabled:opacity-50"
                >
                  {process.isPending ? "جارٍ تسجيل الطحن…" : "تسجيل نواتج الطحن"}
                </button>
              </>
            )}

            {details?.operationCosts && details.operationCosts.length > 0 && (
              <div className="mt-3 space-y-1.5 border-t border-border/70 pt-3">
                <span className="text-[11px] font-bold text-muted-foreground block">
                  تكاليف عمليات الطحن على هذا المستند:
                </span>
                {details.operationCosts.map((cost) => (
                  <div
                    key={cost.operation_id}
                    className={cn(
                      "flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs",
                      cost.reversed_at
                        ? "bg-destructive/5 line-through opacity-70"
                        : "bg-amber-500/5",
                    )}
                  >
                    <span>
                      {cost.products?.name_ar || cost.products?.name || "ديزل"} ·{" "}
                      {fmtNum(cost.diesel_quantity)} × {fmtNum(cost.diesel_unit_cost)}
                      {cost.reversed_at && (
                        <span className="ms-2 rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-bold text-destructive no-underline">
                          معكوسة
                        </span>
                      )}
                    </span>
                    <span className="font-bold">
                      وقود: {fmtNum(cost.diesel_total_cost)} · عمالة:{" "}
                      {fmtNum(cost.direct_labor_cost)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* ملخص النواتج المسجلة */}
            {details?.outputsSummary && details.outputsSummary.length > 0 && (
              <div className="mt-3 space-y-1.5 border-t border-border/70 pt-3">
                <span className="text-[11px] font-bold text-muted-foreground block">
                  النواتج المقيدة على هذا المستند:
                </span>
                {details.outputsSummary.map((out) => (
                  <div
                    key={out.itemId}
                    className="flex items-center justify-between rounded-lg bg-surface-2/60 px-2.5 py-1.5 text-xs"
                  >
                    <span className="font-bold text-foreground">{out.nameAr}</span>
                    <Mono>
                      المسجل: {fmtNum(out.bagsProduced)} ({fmtNum(out.kgProduced)} كجم) · المتبقي:{" "}
                      {fmtNum(out.bagsRemaining)}
                    </Mono>
                  </div>
                ))}
              </div>
            )}
          </div>
        </MillingPanel>

        {/* 3. تسليم العميل */}
        <MillingPanel>
          <MillingSectionTitle
            icon={<PackageCheck className="h-4 w-4" />}
            title="3. تسليم العميل"
            subtitle="يسلم فقط ما تم طحنه وما تبقى من هذا المستند حصراً."
          />
          <div className="space-y-3 p-4">
            {availableOutputsForDelivery.length === 0 ? (
              <div className="rounded-xl bg-muted/60 p-4 text-center text-xs text-muted-foreground">
                {details?.status === "DELIVERED" ? (
                  <div className="flex items-center justify-center gap-2 font-bold text-emerald-600">
                    <CheckCircle2 className="h-4 w-4" />
                    تم تسليم كل نواتج المستند للعميل بالكامل.
                  </div>
                ) : (
                  "سجّل نواتج الطحن أولاً لتتمكن من تسليمها للعميل."
                )}
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-2.5 text-xs">
                  <span className="font-bold text-emerald-900 dark:text-emerald-200 block mb-1">
                    المتاح للتسليم من هذا المستند:
                  </span>
                  {availableOutputsForDelivery.map((o) => (
                    <div key={o.itemId} className="flex justify-between text-[11px]">
                      <span>{o.nameAr}</span>
                      <Mono>
                        {fmtNum(o.bagsRemaining)} / {fmtNum(o.kgRemaining)} كجم
                      </Mono>
                    </div>
                  ))}
                </div>

                <LinesEditor
                  lines={deliveryLines}
                  setLines={setDeliveryLines}
                  items={availableOutputsForDelivery.map((b) => ({
                    id: b.itemId,
                    name: b.nameAr,
                    name_ar: b.nameAr,
                  }))}
                  label="الأصناف والكميات المسلّمة الآن"
                />

                <MillingField label="ملاحظات التسليم">
                  <MillingTextarea
                    value={deliveryNotes}
                    onChange={(e) => setDeliveryNotes(e.target.value)}
                    placeholder="اسم المستلم، رقم السند اليدوي، إلخ…"
                  />
                </MillingField>

                <button
                  type="button"
                  disabled={!canDeliver || deliver.isPending}
                  onClick={() => deliver.mutate()}
                  className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  {deliver.isPending ? "جارٍ تسجيل التسليم…" : "تسجيل تسليم للعميل"}
                </button>
              </>
            )}
          </div>
        </MillingPanel>
      </div>

      {/* سند المستند وفاتورة الأجور — القالب الموحد */}
      {printRequest && details && (
        <LuxuryPrintPreviewModal
          open={Boolean(printRequest)}
          onClose={() => setPrintRequest(null)}
          doc={printRequest.doc}
          documentType={printStage === "delivery" ? "delivery_note" : "mill_document"}
          title={
            printStage === "delivery"
              ? "معاينة وطباعة سند تسليم النواتج"
              : "معاينة وطباعة سند استلام حبوب وفاتورة أجور"
          }
          customerName={details.customers?.name || undefined}
          customerPhone={details.customers?.phone || undefined}
        />
      )}

      {/* نافذة مشاركة الواتساب الموحدة */}
      {shareOpen && details && (
        <DocumentShareDialog
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          title="مشاركة مستند المطحنة وفاتورة الأجور"
          documentType="milling_document"
          millingDocumentNumber={details.document_number}
          millingStatus={
            details.status === "DELIVERED"
              ? "تم التسليم بالكامل"
              : details.status === "PROCESSED"
                ? "تم الطحن"
                : "مستلم"
          }
          customer={{
            id: details.customer_id,
            name: details.customers?.name || "العميل",
            phone: details.customers?.phone || null,
            balance: invRemaining,
          }}
          invoice={{
            id: details.sales_invoice_id ?? "",
            invoiceNumber: document.invoice_number ?? "",
            date: details.received_at,
            subtotal: invTotal,
            total: invTotal,
            paid: invPaid,
            remaining: invRemaining,
          }}
        />
      )}
    </section>
  );
}

function LinesEditor({
  lines,
  setLines,
  items,
  label,
}: {
  lines: CustodyLine[];
  setLines: Dispatch<SetStateAction<CustodyLine[]>>;
  items: {
    id: string;
    name: string;
    name_ar: string | null;
    sku?: string | null;
    item_class?: string | null;
    package_weight_kg?: number | null;
  }[];
  label: string;
}) {
  const update = (index: number, patch: Partial<CustodyLine>) =>
    setLines((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="text-xs font-semibold text-muted-foreground">{label}</label>
        <button
          type="button"
          onClick={() => setLines((rows) => [...rows, { itemId: "", bags: 0, kg: 0 }])}
          className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
        >
          <Plus className="h-3.5 w-3.5" />
          إضافة سطر
        </button>
      </div>
      {lines.map((line, index) => (
        <div key={index} className="grid grid-cols-[1fr_72px_88px_28px] gap-2 items-center">
          <ProductPicker
            value={line.itemId}
            items={items.map((item) => ({
              id: item.id,
              nameAr: item.name_ar || item.name,
              sku: item.sku ?? null,
              item_class: item.item_class ?? "FINISHED_GOOD",
              package_weight_kg: item.package_weight_kg ?? null,
            }))}
            classes={["FINISHED_GOOD", "BY_PRODUCT"]}
            onChange={(item) => update(index, { itemId: item.id })}
            placeholder="اختر الصنف…"
            ariaLabel={`ناتج الطحن في السطر ${index + 1}`}
          />
          <QuantityInput
            decimals={0}
            min={0}
            emptyAsZero
            placeholder="العدد"
            aria-label="العدد"
            value={line.bags || null}
            onValueChange={(v) => update(index, { bags: v ?? 0 })}
          />
          <QuantityInput
            decimals={3}
            min={0}
            emptyAsZero
            placeholder="كجم"
            aria-label="كجم"
            unit="kg"
            value={line.kg || null}
            onValueChange={(v) => update(index, { kg: v ?? 0 })}
          />
          <button
            type="button"
            disabled={lines.length === 1}
            onClick={() => setLines((rows) => rows.filter((_, i) => i !== index))}
            className="text-rose-500 hover:text-rose-700 disabled:opacity-30"
            aria-label="حذف السطر"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
