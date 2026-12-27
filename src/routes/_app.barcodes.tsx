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
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { toast } from "@/components/ui/sonner";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ui/modal";
import { RecordsEmpty } from "@/components/ui/records-states";
import { BarcodeScanner, type ScanOutcome } from "@/components/barcode-scanner";
import { BarcodeSvg, renderBarcodeSvgString } from "@/components/barcode/barcode-svg";
import {
  BarcodeEditDialog,
  type BarcodeEditTarget,
} from "@/components/barcode/barcode-edit-dialog";
import { useKeyboardWedge } from "@/hooks/use-keyboard-wedge";
import { useMediaQuery } from "@/hooks/use-media-query";
import { fuzzyMatch } from "@/lib/fuzzy-search";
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
}

interface QueueEntry {
  productId: string;
  copies: number;
}

type CodeFilter = "all" | "with" | "missing" | "invalid";
type MobilePane = "products" | "queue" | "design";

const DESIGN_KEY = "vortex.barcode-studio.design.v1";
const QUEUE_KEY = "vortex.barcode-studio.queue.v1";
const READER_KEY = "vortex.barcode-studio.reader.v1";
const LIST_PAGE = 60;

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
  const isWide = useMediaQuery("(min-width: 1024px)");

  const [products, setProducts] = useState<Product[]>([]);
  const [unitCodes, setUnitCodes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<CodeFilter>("all");
  const [visibleCount, setVisibleCount] = useState(LIST_PAGE);
  const [pane, setPane] = useState<MobilePane>("products");

  const [queue, setQueue] = useState<QueueEntry[]>(() => readQueue());
  const [design, setDesign] = useState<LabelDesign>(() =>
    readJson(DESIGN_KEY, DEFAULT_LABEL_DESIGN),
  );
  const [readerEnabled, setReaderEnabled] = useState<boolean>(
    () => readJson(READER_KEY, { on: true }).on,
  );
  const [previewPage, setPreviewPage] = useState(0);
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
      .select("id,name,name_ar,sku,barcode,sale_price")
      .eq("is_active", true)
      .order("name")
      .limit(5000);
    if (error) {
      setLoadError(error.message);
      setLoading(false);
      return;
    }
    setProducts((data ?? []) as Product[]);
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

  const filtered = useMemo(() => {
    const q = search.trim();
    const qCode = normalizeScannedCode(q);
    return products.filter((p) => {
      const s = codeStatus(p.barcode);
      if (filter === "with" && s === "none") return false;
      if (filter === "missing" && s !== "none") return false;
      if (filter === "invalid" && s !== "invalid") return false;
      if (!q) return true;
      return (
        fuzzyMatch(p.name_ar ?? p.name, q) ||
        fuzzyMatch(p.name ?? "", q) ||
        (p.sku ?? "").toLowerCase().includes(q.toLowerCase()) ||
        (p.barcode ?? "").includes(qCode)
      );
    });
  }, [products, search, filter]);

  useEffect(() => setVisibleCount(LIST_PAGE), [search, filter]);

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

  const addVisibleToQueue = () => {
    const targets = filtered.filter((p) => p.barcode && !queueCopies.has(p.id)).slice(0, 300);
    if (!targets.length) return;
    setQueue((q) => [...targets.map((p) => ({ productId: p.id, copies: 1 })), ...q]);
    toast.success(
      isAr ? `أُضيف ${targets.length} منتج للطباعة` : `Added ${targets.length} products`,
    );
  };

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

  const missingInView = filtered.filter((p) => !p.barcode);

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

  /* ---------------- preview ---------------- */
  const previewItems = useMemo(() => {
    const items = labelItems();
    const per = layout.kind === "roll" ? 6 : labelsPerPage(layout);
    const maxPage = Math.max(0, Math.ceil(items.length / per) - 1);
    const page = Math.min(previewPage, maxPage);
    return { page, maxPage, items: items.slice(page * per, page * per + per), per };
  }, [labelItems, layout, previewPage]);

  useEffect(() => setPreviewPage(0), [design.layout]);

  /* ---------------- render ---------------- */
  const productsPane = (
    <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/70 bg-surface shadow-sm">
      <div className="space-y-2.5 border-b border-border/60 p-3">
        <SearchInput
          value={search}
          onValueChange={setSearch}
          placeholder={isAr ? "ابحث بالاسم أو SKU أو الباركود…" : "Search name, SKU or barcode…"}
          resultCount={filtered.length}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", isAr ? "الكل" : "All", stats.total],
              ["with", isAr ? "لها باركود" : "Coded", stats.withCode],
              ["missing", isAr ? "بدون باركود" : "Missing", stats.missing],
              ["invalid", isAr ? "تحقق خاطئ" : "Bad check", stats.invalid],
            ] as const
          ).map(([value, label, count]) => (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              aria-pressed={filter === value}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-semibold transition",
                filter === value
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border/70 text-muted-foreground hover:bg-muted/60",
              )}
            >
              {label}
              <span className="rounded-full bg-background/80 px-1.5 font-mono text-[10px]">
                {count}
              </span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="xs" variant="outline" icon={<ListPlus />} onClick={addVisibleToQueue}>
            {isAr ? "إضافة الظاهر للطباعة" : "Queue visible"}
          </Button>
          {missingInView.length > 0 && (
            <Button size="xs" variant="outline" icon={<Wand2 />} onClick={() => setBulkOpen(true)}>
              {isAr
                ? `توليد لـ ${missingInView.length} ناقص`
                : `Generate ${missingInView.length} missing`}
            </Button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {loading ? (
          <ul className="divide-y divide-border/50">
            {Array.from({ length: 8 }).map((_, i) => (
              <li key={i} className="flex items-center gap-3 p-3">
                <div className="size-9 animate-pulse rounded-xl bg-muted" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
                  <div className="h-2.5 w-1/3 animate-pulse rounded bg-muted/70" />
                </div>
              </li>
            ))}
          </ul>
        ) : loadError ? (
          <div className="p-6 text-center text-sm text-destructive">
            {loadError}
            <div className="mt-3">
              <Button size="sm" variant="outline" onClick={() => void load()}>
                {isAr ? "إعادة المحاولة" : "Retry"}
              </Button>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <RecordsEmpty
            className="py-10"
            icon={<Package />}
            title={isAr ? "لا توجد منتجات مطابقة" : "No matching products"}
          />
        ) : (
          <ul className="divide-y divide-border/50">
            {filtered.slice(0, visibleCount).map((p) => {
              const status = codeStatus(p.barcode);
              const copies = queueCopies.get(p.id);
              return (
                <li
                  key={p.id}
                  className={cn(
                    "group flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-muted/40",
                    flashId === p.id && "bg-emerald-500/10",
                  )}
                >
                  <div
                    className={cn(
                      "grid size-9 shrink-0 place-items-center rounded-xl",
                      status === "none"
                        ? "bg-muted text-muted-foreground"
                        : status === "invalid"
                          ? "bg-amber-500/12 text-amber-600"
                          : "bg-primary/10 text-primary",
                    )}
                  >
                    {status === "invalid" ? (
                      <AlertTriangle className="size-4" />
                    ) : (
                      <Barcode className="size-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-foreground">
                      {displayName(p)}
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      {p.barcode ? (
                        <span dir="ltr" className="font-mono tracking-wide">
                          {p.barcode}
                        </span>
                      ) : (
                        <span className="text-amber-600">
                          {isAr ? "بدون باركود" : "No barcode"}
                        </span>
                      )}
                      <span className="opacity-50">·</span>
                      <span className="tabular-nums">{money(Number(p.sale_price ?? 0))}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setEditTarget({ id: p.id, name: displayName(p), barcode: p.barcode })
                    }
                    className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
                    aria-label={isAr ? "تعديل الباركود" : "Edit barcode"}
                    title={isAr ? "تعديل الباركود" : "Edit barcode"}
                  >
                    {p.barcode ? (
                      <Pencil className="size-3.5" />
                    ) : (
                      <Sparkles className="size-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={!p.barcode}
                    onClick={() => addToQueue(p.id)}
                    className={cn(
                      "relative grid size-8 shrink-0 place-items-center rounded-full border transition active:scale-95 disabled:opacity-30",
                      copies
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-primary/30 text-primary hover:bg-primary/10",
                    )}
                    aria-label={isAr ? "إضافة للطباعة" : "Add to print queue"}
                  >
                    {copies ? (
                      <span className="font-mono text-[11px] font-bold">{copies}</span>
                    ) : (
                      <Plus className="size-4" />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {!loading && filtered.length > visibleCount && (
          <div className="p-3">
            <Button
              block
              variant="ghost"
              size="sm"
              onClick={() => setVisibleCount((n) => n + LIST_PAGE)}
            >
              {isAr
                ? `عرض المزيد (${filtered.length - visibleCount})`
                : `Show more (${filtered.length - visibleCount})`}
            </Button>
          </div>
        )}
      </div>
    </section>
  );

  const queuePane = (
    <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/70 bg-surface shadow-sm">
      <header className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Layers className="size-4 text-primary" />
          <h2 className="text-sm font-bold">{isAr ? "قائمة الطباعة" : "Print queue"}</h2>
          <span className="rounded-full bg-primary/10 px-2 py-0.5 font-mono text-[10px] font-bold text-primary">
            {totalLabels} {isAr ? "ملصق" : "labels"} · {pages}{" "}
            {isAr
              ? layout.kind === "roll"
                ? "ملصق لفة"
                : "صفحة"
              : layout.kind === "roll"
                ? "roll"
                : "pages"}
          </span>
        </div>
        {queue.length > 0 && (
          <Button
            size="xs"
            variant="ghost"
            className="text-destructive"
            icon={<Trash2 />}
            onClick={() => setQueue([])}
          >
            {isAr ? "تفريغ" : "Clear"}
          </Button>
        )}
      </header>
      <div className="max-h-[38dvh] min-h-[120px] overflow-y-auto overscroll-contain lg:max-h-none lg:flex-1">
        {queueRows.length === 0 ? (
          <div className="grid h-full place-items-center p-6 text-center">
            <div className="space-y-2">
              <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary">
                <ScanBarcode className="size-6" />
              </div>
              <p className="text-sm font-semibold">{isAr ? "القائمة فارغة" : "Queue is empty"}</p>
              <p className="max-w-[260px] text-xs text-muted-foreground">
                {isAr
                  ? "امسح منتجاً بالقارئ أو الكاميرا، أو اضغط + بجانب أي منتج."
                  : "Scan with a reader or the camera, or tap + next to a product."}
              </p>
            </div>
          </div>
        ) : (
          <ul className="divide-y divide-border/50">
            {queueRows.map(({ entry, product }) => (
              <li
                key={entry.productId}
                className={cn(
                  "flex items-center gap-2 px-3 py-2",
                  flashId === product.id && "bg-emerald-500/10",
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold">{displayName(product)}</div>
                  <div dir="ltr" className="text-start font-mono text-[10px] text-muted-foreground">
                    {product.barcode ?? (isAr ? "بدون باركود — لن يُطبع" : "No barcode — skipped")}
                  </div>
                </div>
                <div className="flex shrink-0 items-center rounded-full border border-border/70 bg-background">
                  <button
                    type="button"
                    className="grid size-7 place-items-center text-muted-foreground hover:text-foreground"
                    onClick={() => setCopies(entry.productId, entry.copies - 1)}
                    aria-label="-"
                  >
                    <Minus className="size-3.5" />
                  </button>
                  <input
                    dir="ltr"
                    inputMode="numeric"
                    value={entry.copies}
                    onChange={(e) =>
                      setCopies(entry.productId, Number(e.target.value.replace(/\D/g, "")) || 0)
                    }
                    className="h-7 w-10 bg-transparent text-center font-mono text-xs font-bold outline-none"
                    aria-label={isAr ? "عدد النسخ" : "Copies"}
                  />
                  <button
                    type="button"
                    className="grid size-7 place-items-center text-muted-foreground hover:text-foreground"
                    onClick={() => setCopies(entry.productId, entry.copies + 1)}
                    aria-label="+"
                  >
                    <Plus className="size-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setCopies(entry.productId, 0)}
                  className="grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  aria-label={isAr ? "إزالة" : "Remove"}
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );

  const toggle = (key: keyof LabelDesign, label: string) => (
    <label className="flex items-center justify-between gap-3 rounded-xl px-1 py-1.5 text-xs font-medium">
      <span>{label}</span>
      <Switch
        checked={Boolean(design[key])}
        onCheckedChange={(v: boolean) => setDesign((d) => ({ ...d, [key]: v }))}
      />
    </label>
  );

  const formats: { value: LabelFormat; label: string }[] = [
    { value: "AUTO", label: isAr ? "تلقائي" : "Auto" },
    { value: "EAN13", label: "EAN-13" },
    { value: "EAN8", label: "EAN-8" },
    { value: "UPC", label: "UPC-A" },
    { value: "CODE128", label: "Code 128" },
    { value: "CODE39", label: "Code 39" },
  ];

  const designPane = (
    <section className="space-y-4 rounded-2xl border border-border/70 bg-surface p-3 shadow-sm">
      <div>
        <h3 className="mb-2 flex items-center gap-2 text-xs font-bold text-muted-foreground">
          <Settings2 className="size-3.5" /> {isAr ? "مقاس الملصق" : "Label size"}
        </h3>
        <div className="grid grid-cols-2 gap-1.5">
          {LABEL_LAYOUTS.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => setDesign((d) => ({ ...d, layout: l.id }))}
              aria-pressed={design.layout === l.id}
              className={cn(
                "flex items-center gap-2 rounded-xl border p-2 text-start transition",
                design.layout === l.id
                  ? "border-primary bg-primary/8 ring-1 ring-primary/30"
                  : "border-border/70 hover:bg-muted/50",
              )}
            >
              <span
                className="grid shrink-0 gap-[1.5px] rounded-[3px] border border-border bg-background p-[2px]"
                style={{
                  gridTemplateColumns: `repeat(${Math.min(l.cols, 5)}, 4px)`,
                  gridAutoRows: l.kind === "roll" ? "10px" : "3px",
                }}
                aria-hidden
              >
                {Array.from({ length: Math.min(l.cols * Math.min(l.rows, 5), 25) }).map((_, i) => (
                  <span
                    key={i}
                    className={cn(
                      "rounded-[1px]",
                      design.layout === l.id ? "bg-primary/60" : "bg-muted-foreground/30",
                    )}
                  />
                ))}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[11px] font-bold">
                  {isAr ? l.labelAr : l.labelEn}
                </span>
                <span className="block font-mono text-[10px] text-muted-foreground">
                  {l.widthMm}×{l.heightMm}mm
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <h3 className="mb-2 text-xs font-bold text-muted-foreground">
          {isAr ? "نوع الرمز" : "Symbology"}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {formats.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setDesign((d) => ({ ...d, format: f.value }))}
              aria-pressed={design.format === f.value}
              className={cn(
                "h-7 rounded-full border px-2.5 text-[11px] font-semibold transition",
                design.format === f.value
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border/70 text-muted-foreground hover:bg-muted/60",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-[10px] text-muted-foreground">
          {isAr
            ? "الأكواد التي لا تناسب النوع المختار تُطبع تلقائياً كـ Code 128."
            : "Codes that don't fit the chosen type print as Code 128."}
        </p>
      </div>

      <div className="divide-y divide-border/40">
        {toggle("showName", isAr ? "اسم المنتج" : "Product name")}
        {toggle("showPrice", isAr ? "السعر" : "Price")}
        {toggle("showDigits", isAr ? "أرقام الباركود" : "Barcode digits")}
        {toggle("showSku", "SKU")}
        {toggle("showCompany", isAr ? "اسم المنشأة" : "Company name")}
        {toggle("showBorder", isAr ? "حدود القص" : "Cut guides")}
      </div>

      {layout.kind === "sheet" && (
        <label className="flex items-center justify-between gap-3 text-xs font-medium">
          <span>{isAr ? "تخطي مواضع مستخدمة في الورقة" : "Skip used positions"}</span>
          <input
            dir="ltr"
            inputMode="numeric"
            value={design.skipPositions}
            onChange={(e) =>
              setDesign((d) => ({
                ...d,
                skipPositions: Math.min(
                  labelsPerPage(layout) - 1,
                  Number(e.target.value.replace(/\D/g, "")) || 0,
                ),
              }))
            }
            className="h-8 w-16 rounded-lg border border-input bg-background text-center font-mono text-sm"
          />
        </label>
      )}
    </section>
  );

  const sheetScale = layout.kind === "sheet" ? 0.62 : 1.6;
  const previewPane = (
    <section className="overflow-hidden rounded-2xl border border-border/70 bg-surface shadow-sm">
      <header className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2.5">
        <h2 className="flex items-center gap-2 text-sm font-bold">
          <Eye className="size-4 text-primary" /> {isAr ? "معاينة حية" : "Live preview"}
        </h2>
        {previewItems.maxPage > 0 && (
          <div className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
            <button
              type="button"
              className="grid size-7 place-items-center rounded-full hover:bg-muted disabled:opacity-30"
              disabled={previewItems.page === 0}
              onClick={() => setPreviewPage((p) => Math.max(0, p - 1))}
              aria-label="prev"
            >
              {isAr ? <ChevronRight className="size-4" /> : <ChevronLeft className="size-4" />}
            </button>
            <span className="font-mono">
              {previewItems.page + 1}/{previewItems.maxPage + 1}
            </span>
            <button
              type="button"
              className="grid size-7 place-items-center rounded-full hover:bg-muted disabled:opacity-30"
              disabled={previewItems.page >= previewItems.maxPage}
              onClick={() => setPreviewPage((p) => p + 1)}
              aria-label="next"
            >
              {isAr ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}
            </button>
          </div>
        )}
      </header>
      <div className="overflow-auto bg-[radial-gradient(circle_at_1px_1px,hsl(var(--border))_1px,transparent_0)] [background-size:14px_14px] p-4">
        {previewItems.items.length === 0 ? (
          <div className="grid h-48 place-items-center text-xs text-muted-foreground">
            {isAr ? "ستظهر الملصقات هنا فور إضافتها" : "Labels appear here as you add them"}
          </div>
        ) : (
          <div
            className={cn(
              "mx-auto grid w-max bg-white text-black shadow-lg ring-1 ring-black/5",
              layout.kind === "sheet"
                ? "p-[3mm]"
                : "gap-[3mm] bg-transparent p-0 shadow-none ring-0",
            )}
            style={{
              gridTemplateColumns: `repeat(${layout.kind === "sheet" ? layout.cols : Math.min(3, previewItems.items.length)}, ${layout.widthMm}mm)`,
              gridAutoRows: `${layout.heightMm}mm`,
              zoom: sheetScale,
            }}
            dir={isAr ? "rtl" : "ltr"}
          >
            {previewItems.items.map((item, i) => (
              <div
                key={i}
                className={cn(
                  "flex flex-col items-center justify-center gap-[0.3mm] overflow-hidden px-[1.6mm] py-[1.2mm] text-center",
                  layout.kind === "roll" && "rounded-[1.5mm] bg-white shadow ring-1 ring-black/5",
                  design.showBorder &&
                    "outline-dashed outline-[0.2mm] -outline-offset-[0.2mm] outline-gray-400",
                  !item && "bg-gray-100/70",
                )}
              >
                {item && (
                  <>
                    {design.showCompany && companyName && (
                      <div className="text-[6.5pt] leading-tight text-gray-600">{companyName}</div>
                    )}
                    {design.showName && (
                      <div className="line-clamp-2 text-[7.5pt] font-bold leading-tight">
                        {item.name}
                      </div>
                    )}
                    <BarcodeSvg
                      value={normalizeScannedCode(item.code)}
                      format={resolveLabelFormat(normalizeScannedCode(item.code), design.format)}
                      height={barHeightFor(layout, design)}
                      showDigits={design.showDigits}
                      className="h-auto max-w-full"
                    />
                    {design.showSku && item.sku && (
                      <div dir="ltr" className="font-mono text-[6pt] text-gray-700">
                        {item.sku}
                      </div>
                    )}
                    {design.showPrice && item.priceText && (
                      <div className="text-[9pt] font-extrabold leading-tight">
                        {item.priceText}
                      </div>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );

  const coverage = stats.total ? Math.round((stats.withCode / stats.total) * 100) : 0;

  return (
    <div className="space-y-4 pb-24 lg:pb-4">
      <PageHeader
        title={isAr ? "استوديو الباركود" : "Barcode studio"}
        subtitle={
          isAr
            ? "امسح، رتّب، صمّم واطبع ملصقات منتجاتك من مكان واحد"
            : "Scan, queue, design and print product labels in one place"
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => setReaderEnabled((v) => !v)}
              aria-pressed={readerEnabled}
              title={isAr ? "قارئ الباركود (USB/Bluetooth)" : "Barcode reader (USB/Bluetooth)"}
              className={cn(
                "hidden h-9 items-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold transition sm:inline-flex",
                readerEnabled
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  : "border-border text-muted-foreground",
              )}
            >
              <Usb className="size-3.5" />
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  readerEnabled ? "animate-pulse bg-emerald-500" : "bg-muted-foreground/40",
                )}
              />
              {readerEnabled
                ? isAr
                  ? "القارئ جاهز"
                  : "Reader ready"
                : isAr
                  ? "القارئ متوقف"
                  : "Reader off"}
            </button>
            <Button variant="outline" icon={<Camera />} onClick={() => setScannerOpen(true)}>
              <span className="hidden sm:inline">{isAr ? "مسح بالكاميرا" : "Camera scan"}</span>
            </Button>
            <Button
              className="hidden lg:inline-flex"
              icon={<Printer />}
              loading={printing}
              disabled={!totalLabels}
              onClick={() => void print()}
            >
              {isAr ? `طباعة ${totalLabels || ""}` : `Print ${totalLabels || ""}`}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[
          {
            icon: <Package className="size-4" />,
            label: isAr ? "المنتجات" : "Products",
            value: stats.total,
            tone: "text-primary bg-primary/10",
          },
          {
            icon: <CheckCircle2 className="size-4" />,
            label: isAr ? "تغطية الباركود" : "Coverage",
            value: `${coverage}%`,
            tone: "text-emerald-600 bg-emerald-500/10",
            bar: coverage,
          },
          {
            icon: <AlertTriangle className="size-4" />,
            label: isAr ? "بدون باركود" : "Missing",
            value: stats.missing,
            tone: "text-amber-600 bg-amber-500/10",
            onClick: () => {
              setFilter("missing");
              setPane("products");
            },
          },
          {
            icon: <Printer className="size-4" />,
            label: isAr ? "جاهز للطباعة" : "Ready to print",
            value: totalLabels,
            tone: "text-sky-600 bg-sky-500/10",
            onClick: () => setPane("queue"),
          },
        ].map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={card.onClick}
            disabled={!card.onClick}
            className="group rounded-2xl border border-border/70 bg-surface p-3 text-start shadow-sm transition enabled:hover:border-primary/30 disabled:cursor-default"
          >
            <div className="flex items-center gap-2">
              <span className={cn("grid size-8 place-items-center rounded-xl", card.tone)}>
                {card.icon}
              </span>
              <span className="text-[11px] font-medium text-muted-foreground">{card.label}</span>
            </div>
            <div className="mt-1.5 font-mono text-xl font-bold tabular-nums">
              {loading ? "—" : card.value}
            </div>
            {"bar" in card && card.bar !== undefined && (
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${card.bar}%` }}
                />
              </div>
            )}
          </button>
        ))}
      </div>

      {isWide ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(300px,360px)_minmax(0,1fr)] xl:grid-cols-[minmax(320px,380px)_minmax(0,1fr)_300px]">
          <div className="h-[calc(100dvh-260px)] min-h-[480px]">{productsPane}</div>
          <div className="flex min-h-0 flex-col gap-4">
            <div className="h-[260px]">{queuePane}</div>
            {previewPane}
            <div className="xl:hidden">{designPane}</div>
          </div>
          <div className="hidden xl:block">{designPane}</div>
        </div>
      ) : (
        <div className="space-y-3">
          <SegmentedTabs
            value={pane}
            onChange={setPane}
            ariaLabel={isAr ? "أقسام الاستوديو" : "Studio sections"}
            items={[
              { value: "products", label: isAr ? "المنتجات" : "Products", badge: filtered.length },
              {
                value: "queue",
                label: isAr ? "الطباعة" : "Queue",
                badge: totalLabels || undefined,
              },
              { value: "design", label: isAr ? "التصميم" : "Design" },
            ]}
          />
          {pane === "products" && (
            <div className="h-[calc(100dvh-330px)] min-h-[420px]">{productsPane}</div>
          )}
          {pane === "queue" && (
            <div className="space-y-3">
              {queuePane}
              {previewPane}
            </div>
          )}
          {pane === "design" && (
            <div className="space-y-3">
              {designPane}
              {previewPane}
            </div>
          )}
        </div>
      )}

      {!isWide && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border/70 bg-surface/95 px-3 pt-2 backdrop-blur pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto flex max-w-xl items-center gap-2">
            <Button
              variant="outline"
              size="lg"
              className="rounded-full"
              icon={<Camera />}
              onClick={() => setScannerOpen(true)}
              aria-label={isAr ? "مسح بالكاميرا" : "Camera scan"}
            />
            <Button
              block
              size="lg"
              className="rounded-full"
              icon={<Printer />}
              loading={printing}
              disabled={!totalLabels}
              onClick={() => void print()}
            >
              {isAr
                ? `طباعة ${totalLabels} ملصق · ${pages} ${layout.kind === "roll" ? "" : "صفحة"}`
                : `Print ${totalLabels} labels`}
            </Button>
          </div>
        </div>
      )}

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
  );
}
