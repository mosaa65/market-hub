import { ModuleGuard } from "@/lib/modules";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Barcode,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Layers,
  ListPlus,
  Minus,
  Package,
  Pencil,
  Plus,
  Printer,
  ScanBarcode,
  Settings2,
  Sparkles,
  Trash2,
  Usb,
  Wand2,
  X,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { toast } from "@/components/ui/sonner";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/modal";
import { InvoiceProductFinder } from "@/components/sales/invoice-product-finder";
import { FinderLoadingRows } from "@/components/documents/finder-loading-rows";
import { BarcodeLinesGrid } from "@/components/barcode/barcode-lines-grid";
import { BarcodeSummaryPanel } from "@/components/barcode/barcode-summary-panel";
import type { SellableProduct } from "@/lib/sales-invoice";
import { toSystemDigits } from "@/lib/format-preferences";
import { BarcodeScanner, type ScanOutcome } from "@/components/barcode-scanner";
import { renderBarcodeSvgString } from "@/components/barcode/barcode-svg";
import {
  BarcodeEditDialog,
  type BarcodeEditTarget,
} from "@/components/barcode/barcode-edit-dialog";
import { useKeyboardWedge } from "@/hooks/use-keyboard-wedge";
import { openPrintWindow } from "@/lib/print/print-window";
import { getCachedCompanyProfile } from "@/lib/printing/company-profile";
import { playScanFeedback } from "@/lib/barcode/scan-feedback";
import {
  barcodeLookupCandidates,
  generateInStoreEan13,
  isValidGtin,
  normalizeScannedCode,
  type LabelFormat,
} from "@/lib/barcode/symbology";
import {
  barHeightFor,
  buildLabelsHtml,
  DEFAULT_LABEL_DESIGN,
  expandQueue,
  getLayout,
  LABEL_LAYOUTS,
  labelsPerPage,
  pageCount,
  resolveLabelFormat,
  type LabelDesign,
  type LabelItem,
} from "@/lib/barcode/labels";

export const Route = createFileRoute("/_app/barcodes")({
  head: () => ({ meta: [{ title: "Barcode Studio — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="barcode">
      <BarcodesPage />
    </ModuleGuard>
  ),
});

interface Product {
  id: string;
  name: string;
  name_ar: string | null;
  sku: string | null;
  barcode: string | null;
  sale_price: number;
  unit_id?: string | null;
  item_class?: string | null;
  item_nature?: string | null;
  inventory_policy?: string | null;
}

interface QueueEntry {
  productId: string;
  copies: number;
}

const DESIGN_KEY = "vortex.barcode-studio.design.v1";
const QUEUE_KEY = "vortex.barcode-studio.queue.v1";
const READER_KEY = "vortex.barcode-studio.reader.v1";

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? ({ ...fallback, ...JSON.parse(raw) } as T) : fallback;
  } catch {
    return fallback;
  }
}

function readQueue(): QueueEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(QUEUE_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((e) => e && typeof e.productId === "string" && e.copies > 0)
      : [];
  } catch {
    return [];
  }
}

function codeStatus(code: string | null): "none" | "valid" | "invalid" | "custom" {
  if (!code) return "none";
  const c = normalizeScannedCode(code);
  if (/^\d+$/.test(c) && [8, 12, 13, 14].includes(c.length)) {
    return isValidGtin(c) ? "valid" : "invalid";
  }
  return "custom";
}

function BarcodesPage() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();

  const [products, setProducts] = useState<Product[]>([]);
  const [unitCodes, setUnitCodes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [queue, setQueue] = useState<QueueEntry[]>(() => readQueue());
  const [design, setDesign] = useState<LabelDesign>(() =>
    readJson(DESIGN_KEY, DEFAULT_LABEL_DESIGN),
  );
  const [readerEnabled, setReaderEnabled] = useState<boolean>(
    () => readJson(READER_KEY, { on: true }).on,
  );
  const [flashId, setFlashId] = useState<string | null>(null);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<BarcodeEditTarget | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [printing, setPrinting] = useState(false);

  const companyName = useMemo(() => {
    const profile = getCachedCompanyProfile();
    return (isAr ? profile.arabicName || profile.name : profile.englishName || profile.name) ?? "";
  }, [isAr]);

  /* ---------------- data ---------------- */
  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const { data, error } = await supabase
      .from("products")
      .select(
        "id,name,name_ar,sku,barcode,sale_price,unit_id,item_class,item_nature,inventory_policy",
      )
      .eq("is_active", true)
      .order("name")
      .limit(5000);
    if (error) {
      setLoadError(error.message);
      setLoading(false);
      return;
    }
    setProducts((data ?? []) as unknown as Product[]);
    setLoading(false);

    // Unit-level barcodes (carton, pack…) also resolve to their product.
    try {
      const { data: rows } = await (supabase as any)
        .from("product_uom_barcodes")
        .select("barcode, product_uom_id")
        .eq("company_id", 1)
        .eq("is_active", true)
        .limit(5000);
      const uomIds = Array.from(new Set((rows ?? []).map((r: any) => r.product_uom_id)));
      const uomToProduct: Record<string, string> = {};
      for (let i = 0; i < uomIds.length; i += 400) {
        const { data: uoms } = await (supabase as any)
          .from("product_uoms")
          .select("id, product_id")
          .in("id", uomIds.slice(i, i + 400));
        for (const u of uoms ?? []) uomToProduct[u.id] = u.product_id;
      }
      const map: Record<string, string> = {};
      for (const r of rows ?? []) {
        const pid = uomToProduct[r.product_uom_id];
        if (pid && r.barcode) map[normalizeScannedCode(r.barcode)] = pid;
      }
      setUnitCodes(map);
    } catch {
      setUnitCodes({});
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    localStorage.setItem(DESIGN_KEY, JSON.stringify(design));
  }, [design]);
  useEffect(() => {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  }, [queue]);
  useEffect(() => {
    localStorage.setItem(READER_KEY, JSON.stringify({ on: readerEnabled }));
  }, [readerEnabled]);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const codeIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products) {
      if (p.barcode) map.set(normalizeScannedCode(p.barcode), p.id);
    }
    return map;
  }, [products]);
  const skuIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products) if (p.sku) map.set(p.sku.trim().toLowerCase(), p.id);
    return map;
  }, [products]);

  const displayName = useCallback(
    (p: Product) => (isAr ? p.name_ar || p.name : p.name || p.name_ar) ?? "",
    [isAr],
  );

  const stats = useMemo(() => {
    let withCode = 0;
    let invalid = 0;
    for (const p of products) {
      const s = codeStatus(p.barcode);
      if (s !== "none") withCode += 1;
      if (s === "invalid") invalid += 1;
    }
    return { total: products.length, withCode, missing: products.length - withCode, invalid };
  }, [products]);

  /** المنتجات بصيغة الباحث الموحّد (نفس باحث فاتورة المبيعات والتسوية الجردية). */
  const finderProducts = useMemo<SellableProduct[]>(
    () =>
      products.map((p) => ({
        id: p.id,
        sku: p.sku,
        barcode: p.barcode,
        name: displayName(p) || "—",
        sale_price: Number(p.sale_price ?? 0) || 0,
        tax_rate: 0,
        unit_id: p.unit_id ?? null,
        item_class: p.item_class ?? null,
        item_nature: p.item_nature ?? null,
        inventory_policy: p.inventory_policy ?? null,
        on_hand: 0,
        base_unit_label: null,
        sale_uoms: [],
        default_sales_uom_id: null,
        default_sales_factor: 1,
        default_unit_label: null,
      })),
    [products, displayName],
  );

  /* ---------------- queue ---------------- */
  const queueCopies = useMemo(() => new Map(queue.map((e) => [e.productId, e.copies])), [queue]);
  const queueRows = useMemo(
    () =>
      queue
        .map((entry) => ({ entry, product: byId.get(entry.productId) }))
        .filter((r): r is { entry: QueueEntry; product: Product } => Boolean(r.product)),
    [queue, byId],
  );
  const printableRows = queueRows.filter((r) => r.product.barcode);
  const totalLabels = printableRows.reduce((sum, r) => sum + r.entry.copies, 0);
  const layout = getLayout(design.layout);
  const skip =
    layout.kind === "sheet" ? Math.min(design.skipPositions, labelsPerPage(layout) - 1) : 0;
  const pages = pageCount(totalLabels, layout, skip);

  const addToQueue = useCallback((productId: string, copies = 1) => {
    setQueue((q) => {
      const found = q.find((e) => e.productId === productId);
      if (found) {
        return q.map((e) =>
          e.productId === productId ? { ...e, copies: Math.min(999, e.copies + copies) } : e,
        );
      }
      return [{ productId, copies }, ...q];
    });
    setFlashId(productId);
    window.setTimeout(() => setFlashId((id) => (id === productId ? null : id)), 900);
  }, []);

  const setCopies = (productId: string, copies: number) =>
    setQueue((q) =>
      copies <= 0
        ? q.filter((e) => e.productId !== productId)
        : q.map((e) => (e.productId === productId ? { ...e, copies: Math.min(999, copies) } : e)),
    );

  /* ---------------- scanning ---------------- */
  const lookup = useCallback(
    (raw: string): Product | null => {
      for (const candidate of barcodeLookupCandidates(raw)) {
        const id =
          codeIndex.get(candidate) ?? unitCodes[candidate] ?? skuIndex.get(candidate.toLowerCase());
        if (id && byId.has(id)) return byId.get(id)!;
      }
      return null;
    },
    [codeIndex, unitCodes, skuIndex, byId],
  );

  const handleScan = useCallback(
    (raw: string): ScanOutcome => {
      const code = normalizeScannedCode(raw);
      const product = lookup(code);
      if (!product) {
        toast.error(isAr ? `لا يوجد منتج بالباركود ${code}` : `No product for ${code}`, {
          action: {
            label: isAr ? "إنشاء منتج" : "Create product",
            onClick: () => void navigate({ to: "/products", search: { barcode: code } as never }),
          },
        });
        return { ok: false, label: isAr ? "باركود غير مرتبط بمنتج" : "Barcode not linked" };
      }
      const repeat = queueCopies.has(product.id);
      addToQueue(product.id, 1);
      return {
        ok: true,
        label: displayName(product),
        detail: `${isAr ? "النسخ" : "Copies"}: ${(queueCopies.get(product.id) ?? 0) + 1}`,
        tone: repeat ? "repeat" : "success",
      };
    },
    [lookup, isAr, navigate, queueCopies, addToQueue, displayName],
  );

  useKeyboardWedge({
    onScan: (code) => {
      const result = handleScan(code);
      playScanFeedback(
        result && typeof result === "object" && result.ok === false ? "error" : "success",
      );
    },
    disabled: scannerOpen || Boolean(editTarget) || !readerEnabled,
  });

  /* ---------------- barcode writes ---------------- */
  const findOwner = useCallback(
    (code: string, exceptId: string) => {
      for (const candidate of barcodeLookupCandidates(code)) {
        const id = codeIndex.get(candidate) ?? unitCodes[candidate];
        if (id && id !== exceptId) {
          const p = byId.get(id);
          return p ? displayName(p) : isAr ? "منتج آخر" : "another product";
        }
      }
      return null;
    },
    [codeIndex, unitCodes, byId, displayName, isAr],
  );

  const saveBarcode = useCallback(
    async (productId: string, barcode: string | null): Promise<boolean> => {
      const { error } = await supabase.from("products").update({ barcode }).eq("id", productId);
      if (error) {
        const duplicate = error.code === "23505" || /duplicate|unique/i.test(error.message);
        toast.error(
          duplicate
            ? isAr
              ? "هذا الباركود مستخدم لمنتج آخر"
              : "This barcode is already used by another product"
            : isAr
              ? "تعذّر حفظ الباركود"
              : "Could not save the barcode",
        );
        return false;
      }
      setProducts((list) => list.map((p) => (p.id === productId ? { ...p, barcode } : p)));
      toast.success(isAr ? "تم حفظ الباركود" : "Barcode saved");
      return true;
    },
    [isAr],
  );

  const missingInView = useMemo(() => products.filter((p) => !p.barcode), [products]);

  const runBulkGenerate = async () => {
    setBulkBusy(true);
    const used = new Set<string>([...codeIndex.keys(), ...Object.keys(unitCodes)]);
    let done = 0;
    for (const p of missingInView.slice(0, 500)) {
      let code = generateInStoreEan13();
      for (let i = 0; i < 20 && used.has(code); i++) code = generateInStoreEan13();
      used.add(code);
      const { error } = await supabase.from("products").update({ barcode: code }).eq("id", p.id);
      if (!error) {
        done += 1;
        setProducts((list) => list.map((x) => (x.id === p.id ? { ...x, barcode: code } : x)));
      }
    }
    setBulkBusy(false);
    setBulkOpen(false);
    toast.success(isAr ? `تم توليد ${done} باركود` : `Generated ${done} barcodes`);
  };

  /* ---------------- printing ---------------- */
  const labelItems = useCallback(
    (): (LabelItem | null)[] =>
      expandQueue(
        printableRows.map(({ entry, product }) => ({
          copies: entry.copies,
          id: product.id,
          name: displayName(product),
          code: product.barcode!,
          sku: product.sku,
          priceText: money(Number(product.sale_price ?? 0)),
        })),
        skip,
      ),
    [printableRows, displayName, skip],
  );

  const print = async () => {
    if (!totalLabels) {
      toast.error(isAr ? "أضف منتجات لها باركود إلى قائمة الطباعة" : "Add products with barcodes");
      return;
    }
    setPrinting(true);
    try {
      const items = labelItems();
      const height = barHeightFor(layout, design);
      const svgByKey = new Map<string, string>();
      for (const item of items) {
        if (!item) continue;
        const code = normalizeScannedCode(item.code);
        const fmt = resolveLabelFormat(code, design.format);
        const key = `${code}|${fmt}`;
        if (!svgByKey.has(key)) {
          svgByKey.set(key, await renderBarcodeSvgString(code, fmt, height, design.showDigits));
        }
      }
      const html = buildLabelsHtml({
        items,
        design,
        companyName,
        rtl: isAr,
        renderSvg: (code, fmt) => svgByKey.get(`${code}|${fmt}`) ?? "",
      });
      openPrintWindow(html);
    } catch {
      toast.error(isAr ? "تعذّر تجهيز الطباعة" : "Could not prepare printing");
    } finally {
      setPrinting(false);
    }
  };

  const previewItems = useMemo(() => labelItems(), [labelItems]);
  const missingInQueue = queueRows.length - printableRows.length;
  const coverage = stats.total ? Math.round((stats.withCode / stats.total) * 100) : 0;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const finderRef = useRef<HTMLInputElement | null>(null);
  const focusFinder = useCallback(() => {
    finderRef.current?.focus();
    finderRef.current?.scrollIntoView({ block: "nearest" });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "F2" || (event.key === "/" && !typing)) {
        event.preventDefault();
        focusFinder();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusFinder]);

  const pickProduct = (productId: string) => {
    const product = byId.get(productId);
    if (!product) return;
    addToQueue(product.id, 1);
    // منتج بلا باركود: يُضاف للقائمة ويُفتح إنشاء الباركود مباشرة.
    if (!product.barcode) {
      setEditTarget({ id: product.id, name: displayName(product), barcode: null });
    }
  };

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
          <div
            ref={rootRef}
            dir={isAr ? "rtl" : "ltr"}
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-visible lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-3 lg:overflow-hidden"
          >
            {/* ───────────── عمود المستند والبنود */}
            <div className="flex min-w-0 flex-col gap-2 overflow-visible px-1 lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-0">
              <div className="flex min-h-0 flex-1 flex-col overflow-visible rounded-2xl border border-border/80 bg-card shadow-sm lg:overflow-hidden">
                {/* ترويسة المستند المدمجة */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-gradient-to-b from-muted/40 to-transparent px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-border/70 bg-surface text-primary">
                      <ScanBarcode className="size-3.5" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-xs font-bold text-foreground">
                        {isAr ? "إنشاء وطباعة الباركود" : "Create & print barcodes"}
                      </h2>
                      <p className="hidden text-[10px] text-muted-foreground sm:block">
                        {isAr
                          ? `${toSystemDigits(stats.total)} منتج · تغطية ${toSystemDigits(coverage)}%`
                          : `${stats.total} products · ${coverage}% coverage`}
                      </p>
                    </div>
                    <span className="rounded-full border border-border/70 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                      {toSystemDigits(queueRows.length)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setReaderEnabled((v) => !v)}
                      aria-pressed={readerEnabled}
                      title={
                        isAr ? "قارئ الباركود (USB/Bluetooth)" : "Barcode reader (USB/Bluetooth)"
                      }
                      className={cn(
                        "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-[10px] font-semibold transition",
                        readerEnabled
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                          : "border-border/70 bg-surface text-muted-foreground",
                      )}
                    >
                      <Usb className="size-3.5" />
                      <span
                        className={cn(
                          "size-1.5 rounded-full",
                          readerEnabled ? "animate-pulse bg-emerald-500" : "bg-muted-foreground/40",
                        )}
                      />
                      <span className="hidden sm:inline">
                        {readerEnabled
                          ? isAr
                            ? "القارئ جاهز"
                            : "Reader on"
                          : isAr
                            ? "القارئ متوقف"
                            : "Reader off"}
                      </span>
                    </button>
                    {stats.missing > 0 && (
                      <button
                        type="button"
                        onClick={() => setBulkOpen(true)}
                        title={isAr ? "توليد باركود للمنتجات الناقصة" : "Generate missing barcodes"}
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 text-[10px] font-bold text-amber-700 transition hover:bg-amber-500/15 dark:text-amber-400"
                      >
                        <Wand2 className="size-3.5" />
                        <span>
                          {isAr
                            ? `توليد للناقص (${toSystemDigits(stats.missing)})`
                            : `Generate missing (${stats.missing})`}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setScannerOpen(true)}
                      title={isAr ? "مسح بالكاميرا" : "Camera scan"}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2 text-[10px] font-bold text-primary transition hover:bg-primary/15"
                    >
                      <Camera className="size-3.5" />
                      <span className="hidden sm:inline">{isAr ? "الكاميرا" : "Camera"}</span>
                    </button>
                    {queue.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setQueue([])}
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border/70 bg-surface px-2 text-[10px] font-semibold text-muted-foreground transition hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-600"
                        title={isAr ? "تفريغ قائمة الطباعة" : "Clear queue"}
                      >
                        <Trash2 className="size-3.5" />
                        <span className="hidden sm:inline">{isAr ? "تفريغ" : "Clear"}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* البحث + جدول البنود */}
                <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3">
                  <div className="shrink-0">
                    {loadError ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                        <span className="min-w-0 truncate">{loadError}</span>
                        <Button size="xs" variant="outline" onClick={() => void load()}>
                          {isAr ? "إعادة المحاولة" : "Retry"}
                        </Button>
                      </div>
                    ) : (
                      <InvoiceProductFinder
                        products={finderProducts}
                        isRtl={isAr}
                        loading={loading}
                        inputRef={finderRef}
                        listId="barcode-product-results"
                        showStock={false}
                        placeholder={
                          isAr
                            ? "ابحث باسم المنتج أو SKU أو الباركود… ( / )"
                            : "Search product, SKU or barcode… ( / )"
                        }
                        renderMeta={(product) => (
                          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                            {product.barcode ? (
                              <span
                                dir="ltr"
                                className="font-mono tracking-wide text-foreground/80"
                              >
                                {product.barcode}
                              </span>
                            ) : (
                              <span className="font-semibold text-rose-600 dark:text-rose-400">
                                {isAr
                                  ? "بدون باركود — سيُنشأ عند الإضافة"
                                  : "No barcode — create on add"}
                              </span>
                            )}
                            {queueCopies.get(product.id) ? (
                              <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[9px] font-bold text-primary">
                                {isAr
                                  ? `في القائمة × ${toSystemDigits(queueCopies.get(product.id) ?? 0)}`
                                  : `Queued × ${queueCopies.get(product.id)}`}
                              </span>
                            ) : null}
                          </div>
                        )}
                        onPick={(product) => pickProduct(product.id)}
                        emptyAction={
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => void navigate({ to: "/products", search: {} as never })}
                          >
                            {isAr ? "إضافة منتج جديد" : "New product"}
                          </Button>
                        }
                      />
                    )}
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
                    {loading && !products.length ? (
                      <div className="rounded-2xl border border-border/80 bg-surface shadow-xs">
                        <FinderLoadingRows
                          isRtl={isAr}
                          rows={4}
                          label={isAr ? "جارٍ تحميل المنتجات…" : "Loading products…"}
                        />
                      </div>
                    ) : (
                      <BarcodeLinesGrid
                        rows={queueRows.map(({ entry, product }) => ({
                          product,
                          copies: entry.copies,
                        }))}
                        isRtl={isAr}
                        flashId={flashId}
                        displayName={(p) => displayName(p as Product)}
                        onCopiesChange={setCopies}
                        onEdit={(p) =>
                          setEditTarget({
                            id: p.id,
                            name: displayName(p as Product),
                            barcode: p.barcode,
                          })
                        }
                        onRemove={(id) => setCopies(id, 0)}
                        onRequestAdd={focusFinder}
                      />
                    )}
                  </div>

                  <p className="hidden shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[9px] text-muted-foreground md:flex">
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">/</kbd>
                      {isAr ? "بحث سريع" : "quick find"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">↵</kbd>
                      {isAr ? "إضافة للطباعة" : "add to queue"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">USB</kbd>
                      {isAr ? "امسح بالقارئ مباشرة" : "scan with a reader anytime"}
                    </span>
                  </p>
                </div>
              </div>
            </div>

            {/* ───────────── لوحة التصميم والطباعة */}
            <div className="w-full shrink-0 overflow-visible px-1 pb-24 lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-0 lg:pb-0">
              <BarcodeSummaryPanel
                isRtl={isAr}
                design={design}
                layout={layout}
                onDesignChange={setDesign}
                previewItems={previewItems}
                companyName={companyName}
                totalLabels={totalLabels}
                pages={pages}
                missingInQueue={missingInQueue}
                printing={printing}
                onPrint={() => void print()}
              />
            </div>
          </div>
        </div>

        {/* شريط الإجراء المثبت للجوال */}
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-2 border-t border-border/80 bg-card/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] shadow-[0_-8px_24px_rgba(0,0,0,0.12)] backdrop-blur lg:hidden">
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            aria-label={isAr ? "مسح بالكاميرا" : "Camera scan"}
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl border border-primary/30 bg-primary/10 text-primary active:scale-95"
          >
            <Camera className="size-5" />
          </button>
          <div className="min-w-0 flex-1">
            <span className="block text-[10px] text-muted-foreground">
              {isAr ? "جاهز للطباعة" : "Ready to print"}
            </span>
            <span className="block truncate font-mono text-sm font-black tabular-nums text-foreground">
              {isAr
                ? `${toSystemDigits(totalLabels)} ملصق${layout.kind === "sheet" ? ` · ${toSystemDigits(pages)} صفحة` : ""}`
                : `${totalLabels} labels${layout.kind === "sheet" ? ` · ${pages} pages` : ""}`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void print()}
            disabled={!totalLabels || printing}
            className="inline-flex h-11 min-w-32 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground shadow-md shadow-primary/20 transition active:scale-[0.99] disabled:opacity-45"
          >
            <Printer className="size-4" />
            {isAr ? "طباعة" : "Print"}
          </button>
        </div>

        <BarcodeScanner
          open={scannerOpen}
          onClose={() => setScannerOpen(false)}
          continuous
          onDetected={handleScan}
        />

        <BarcodeEditDialog
          target={editTarget}
          onClose={() => setEditTarget(null)}
          findOwner={findOwner}
          onSave={saveBarcode}
        />

        <ConfirmDialog
          open={bulkOpen}
          title={isAr ? "توليد باركود للمنتجات الناقصة" : "Generate missing barcodes"}
          description={
            isAr
              ? `سيُنشأ باركود EAN-13 داخلي فريد (يبدأ بـ 20) لـ ${Math.min(500, missingInView.length)} منتج ظاهر بلا باركود. لن يُستبدل أي باركود موجود.`
              : `A unique in-store EAN-13 (prefix 20) will be created for ${Math.min(500, missingInView.length)} visible products without one. Existing barcodes are never replaced.`
          }
          confirmLabel={isAr ? "توليد" : "Generate"}
          loading={bulkBusy}
          onConfirm={() => void runBulkGenerate()}
          onClose={() => !bulkBusy && setBulkOpen(false)}
        />
      </div>
    </div>
  );
}
