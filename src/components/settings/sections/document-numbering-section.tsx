import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  FileText,
  Hash,
  Layers,
  LoaderCircle,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sliders,
  Sparkles,
  X,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { setDocumentNumberingFn } from "@/functions/catalog/set-document-numbering";
import { ActionButton } from "@/components/ui/action-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuantityInput } from "@/components/ui/quantity-input";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  NUMBERING_PRESETS,
  NUMBERING_TOKENS,
  PADDING_OPTIONS,
  detectPreset,
  formatHasToken,
  parseFormatParts,
  previewDocumentNumber,
  previewDocumentNumberSegments,
  type DocumentNumberingRow,
  type FormattedSegmentKind,
  type NumberingDatePart,
} from "@/lib/document-numbering";

export interface DocumentNumberingSectionProps {
  canEdit: boolean;
  lang: string;
}

const SEPARATOR_PRESETS = ["-", "/", "_", "."] as const;

const DEFAULT_ROWS: DocumentNumberingRow[] = [
  {
    id: "sales_invoice",
    document_type: "sales_invoice",
    scope: "global",
    scope_id: null,
    section: "sales",
    label_ar: "فاتورة مبيعات",
    label_en: "Sales Invoice",
    prefix: "INV",
    separator: "-",
    format_tokens: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    date_part: "year_month",
    reset_policy: "never",
    current_value: 0,
    is_active: true,
  },
  {
    id: "sales_return",
    document_type: "sales_return",
    scope: "global",
    scope_id: null,
    section: "sales",
    label_ar: "مرتجع مبيعات",
    label_en: "Sales Return",
    prefix: "SR",
    separator: "-",
    format_tokens: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    date_part: "year_month",
    reset_policy: "never",
    current_value: 0,
    is_active: true,
  },
  {
    id: "purchase_invoice",
    document_type: "purchase_invoice",
    scope: "global",
    scope_id: null,
    section: "purchase",
    label_ar: "فاتورة مشتريات",
    label_en: "Purchase Invoice",
    prefix: "PO",
    separator: "-",
    format_tokens: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    date_part: "year_month",
    reset_policy: "never",
    current_value: 0,
    is_active: true,
  },
  {
    id: "customer_payment",
    document_type: "customer_payment",
    scope: "global",
    scope_id: null,
    section: "receipts",
    label_ar: "سند قبض عميل",
    label_en: "Customer Receipt Voucher",
    prefix: "REC",
    separator: "-",
    format_tokens: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    date_part: "year_month",
    reset_policy: "never",
    current_value: 0,
    is_active: true,
  },
  {
    id: "supplier_payment",
    document_type: "supplier_payment",
    scope: "global",
    scope_id: null,
    section: "payments",
    label_ar: "سند صرف مورد",
    label_en: "Supplier Payment Voucher",
    prefix: "PV",
    separator: "-",
    format_tokens: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    date_part: "year_month",
    reset_policy: "never",
    current_value: 0,
    is_active: true,
  },
  {
    id: "expense",
    document_type: "expense",
    scope: "global",
    scope_id: null,
    section: "payments",
    label_ar: "سند مصروف",
    label_en: "Expense Voucher",
    prefix: "EXP",
    separator: "-",
    format_tokens: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    date_part: "year_month",
    reset_policy: "never",
    current_value: 0,
    is_active: true,
  },
  {
    id: "stock_adjustment",
    document_type: "stock_adjustment",
    scope: "global",
    scope_id: null,
    section: "stock",
    label_ar: "تسوية مخزنية",
    label_en: "Stock Adjustment",
    prefix: "ADJ",
    separator: "-",
    format_tokens: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    date_part: "year_month",
    reset_policy: "never",
    current_value: 0,
    is_active: true,
  },
  {
    id: "journal_entry",
    document_type: "journal_entry",
    scope: "global",
    scope_id: null,
    section: "accounting",
    label_ar: "قيد محاسبي",
    label_en: "Journal Entry",
    prefix: "JE",
    separator: "-",
    format_tokens: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    date_part: "year_month",
    reset_policy: "never",
    current_value: 0,
    is_active: true,
  },
  {
    id: "milling_service",
    document_type: "milling_service",
    scope: "global",
    scope_id: null,
    section: "milling",
    label_ar: "مستند خدمة وطحن",
    label_en: "Milling Service",
    prefix: "MIL",
    separator: "-",
    format_tokens: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    date_part: "year_month",
    reset_policy: "never",
    current_value: 0,
    is_active: true,
  },
  {
    id: "treasury_receipt_voucher",
    document_type: "treasury_receipt_voucher",
    scope: "global",
    scope_id: null,
    section: "treasury",
    label_ar: "سند قبض عام",
    label_en: "General Receipt Voucher",
    prefix: "RV",
    separator: "-",
    format_tokens: "{PREFIX}-{YYYY}-{SEQ}",
    padding: 4,
    date_part: "year",
    reset_policy: "never",
    current_value: 0,
    is_active: true,
  },
  {
    id: "treasury_payment_voucher",
    document_type: "treasury_payment_voucher",
    scope: "global",
    scope_id: null,
    section: "treasury",
    label_ar: "سند صرف عام",
    label_en: "General Payment Voucher",
    prefix: "PV",
    separator: "-",
    format_tokens: "{PREFIX}-{YYYY}-{SEQ}",
    padding: 4,
    date_part: "year",
    reset_policy: "never",
    current_value: 0,
    is_active: true,
  },
  {
    id: "opening_balance",
    document_type: "opening_balance",
    scope: "global",
    scope_id: null,
    section: "opening",
    label_ar: "رصيد افتتاحي",
    label_en: "Opening Balance",
    prefix: "OB",
    separator: "-",
    format_tokens: "{PREFIX}-{YYYY}{MM}{DD}-{SEQ}",
    padding: 3,
    date_part: "full",
    reset_policy: "never",
    current_value: 0,
    is_active: true,
  },
];

/* -------------------------------------------------------------------------- */
/*                               Small primitives                             */
/* -------------------------------------------------------------------------- */

function Panel({
  icon,
  title,
  meta,
  children,
  className,
  bodyClassName,
}: {
  icon: ReactNode;
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      className={cn(
        "min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card shadow-sm",
        className,
      )}
    >
      <header className="flex min-h-10 items-center gap-2 border-b border-border/50 px-3 py-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-tone-primary text-tone-primary-fg [&_svg]:size-3.5">
          {icon}
        </span>
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">
          {title}
        </h3>
        {meta}
      </header>
      <div className={cn("p-3", bodyClassName)}>{children}</div>
    </section>
  );
}

function StatTile({
  icon,
  tone,
  label,
  value,
}: {
  icon: ReactNode;
  tone: "success" | "info" | "primary" | "warning";
  label: string;
  value: ReactNode;
}) {
  const toneClass = {
    success: "bg-tone-success text-tone-success-fg",
    info: "bg-tone-info text-tone-info-fg",
    primary: "bg-tone-primary text-tone-primary-fg",
    warning: "bg-tone-warning text-tone-warning-fg",
  }[tone];
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-xl border border-border/60 bg-card px-3 py-2 shadow-sm">
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4",
          toneClass,
        )}
      >
        {icon}
      </span>
      <div className="min-w-0">
        <div className="truncate text-sm font-bold leading-5 text-foreground tabular-nums">
          {value}
        </div>
        <div className="truncate text-[11px] leading-4 text-muted-foreground">{label}</div>
      </div>
    </div>
  );
}

function segmentChipClass(kind: FormattedSegmentKind): string {
  switch (kind) {
    case "prefix":
      return "bg-tone-primary text-tone-primary-fg border-transparent";
    case "year":
      return "bg-tone-info text-tone-info-fg border-transparent";
    case "month":
      return "bg-tone-warning text-tone-warning-fg border-transparent";
    case "day":
      return "bg-tone-neutral text-tone-neutral-fg border-border/60";
    case "seq":
      return "bg-tone-success text-tone-success-fg border-transparent font-extrabold";
    case "separator":
      return "bg-transparent text-muted-foreground border-transparent px-0.5";
    default:
      return "bg-muted text-foreground border-border/60";
  }
}

function tokenKind(token: string): FormattedSegmentKind {
  switch (token) {
    case "{PREFIX}":
      return "prefix";
    case "{YYYY}":
    case "{YY}":
      return "year";
    case "{MM}":
      return "month";
    case "{DD}":
      return "day";
    case "{SEQ}":
      return "seq";
    default:
      return "literal";
  }
}

function sectionLabel(section: string, isAr: boolean): string {
  const key = section.toLowerCase();
  const map: Record<string, { ar: string; en: string }> = {
    sales: { ar: "المبيعات والفواتير", en: "Sales & Invoices" },
    purchase: { ar: "المشتريات", en: "Purchases" },
    purchases: { ar: "المشتريات", en: "Purchases" },
    receipts: { ar: "سندات القبض", en: "Receipts" },
    payments: { ar: "سندات الصرف والمصروفات", en: "Payments & Expenses" },
    inventory: { ar: "المخزون", en: "Inventory" },
    production: { ar: "الإنتاج", en: "Production" },
    milling: { ar: "المطحنة والأمانات", en: "Milling & Custody" },
    finance: { ar: "المالية والمحاسبة", en: "Finance & Ledger" },
    contacts: { ar: "العملاء والموردون", en: "Contacts" },
    operations: { ar: "العمليات", en: "Operations" },
    general: { ar: "مستندات عامة", en: "General" },
  };
  const found = map[key];
  if (found) return isAr ? found.ar : found.en;
  return isAr ? "مستندات أخرى" : section;
}

function datePartForFormat(format: string): NumberingDatePart {
  const hasY = formatHasToken(format, "{YYYY}") || formatHasToken(format, "{YY}");
  const hasM = formatHasToken(format, "{MM}");
  const hasD = formatHasToken(format, "{DD}");
  if (hasY && hasM && hasD) return "full";
  if (hasY && hasM) return "year_month";
  if (hasY) return "year";
  return "none";
}

function rowEquals(a: DocumentNumberingRow, b: DocumentNumberingRow): boolean {
  return (
    a.prefix === b.prefix &&
    a.separator === b.separator &&
    a.format_tokens === b.format_tokens &&
    a.padding === b.padding
  );
}

/* -------------------------------------------------------------------------- */
/*                                Main Section                                */
/* -------------------------------------------------------------------------- */

export function DocumentNumberingSection({ canEdit, lang }: DocumentNumberingSectionProps) {
  const isAr = lang === "ar";
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);

  const [rows, setRows] = useState<DocumentNumberingRow[]>([]);
  const [savedRows, setSavedRows] = useState<DocumentNumberingRow[]>([]);
  const [nextValues, setNextValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [savingTypes, setSavingTypes] = useState<Set<string>>(new Set());
  const [savingAll, setSavingAll] = useState(false);
  const [activeType, setActiveType] = useState<string>("sales_invoice");
  const [search, setSearch] = useState("");
  const [customBuilderOpen, setCustomBuilderOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);

    supabase
      .from("document_numbering")
      .select("*")
      .eq("scope", "global")
      .order("section")
      .order("document_type")
      .then(({ data, error }) => {
        if (cancelled) return;
        let resolved: DocumentNumberingRow[];
        if (error || !data || data.length === 0) {
          let fromLocal: DocumentNumberingRow[] | null = null;
          try {
            const raw = localStorage.getItem("vortex_custom_document_numbering");
            if (raw) {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed) && parsed.length > 0) {
                fromLocal = parsed as DocumentNumberingRow[];
              }
            }
          } catch {
            // ignore storage errors
          }
          resolved = fromLocal ?? DEFAULT_ROWS;
          if (error) setLoadError(false);
        } else {
          const fetched = data as DocumentNumberingRow[];
          const missingDefaults = DEFAULT_ROWS.filter(
            (d) => !fetched.some((f) => f.document_type === d.document_type),
          );
          resolved = [...fetched, ...missingDefaults];
        }

        setRows(resolved);
        setSavedRows(resolved);
        setNextValues({});
        setActiveType((prev) =>
          resolved.some((r) => r.document_type === prev)
            ? prev
            : (resolved[0]?.document_type ?? "sales_invoice"),
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const savedMap = useMemo(() => {
    const map = new Map<string, DocumentNumberingRow>();
    for (const r of savedRows) map.set(r.document_type, r);
    return map;
  }, [savedRows]);

  const dirtyTypes = useMemo(() => {
    const set = new Set<string>();
    for (const row of rows) {
      const saved = savedMap.get(row.document_type);
      const customNext = (nextValues[row.document_type] ?? "").trim();
      if (!saved || !rowEquals(row, saved) || customNext !== "") {
        set.add(row.document_type);
      }
    }
    return set;
  }, [rows, savedMap, nextValues]);

  const activeRow = useMemo(
    () => rows.find((r) => r.document_type === activeType) ?? rows[0],
    [rows, activeType],
  );
  const activeSavedRow = activeRow
    ? (savedMap.get(activeRow.document_type) ?? activeRow)
    : undefined;

  const docLabel = useCallback(
    (row: DocumentNumberingRow) => (isAr ? row.label_ar : row.label_en) || row.document_type,
    [isAr],
  );

  // Auto-open custom builder when switching to a document with a non-preset format
  const activeDocType = activeRow?.document_type;
  const activeFormatTokens = activeRow?.format_tokens;
  useEffect(() => {
    if (!activeDocType || !activeFormatTokens) return;
    setCustomBuilderOpen(!detectPreset(activeFormatTokens));
    // Only re-evaluate when switching the selected document type
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocType]);

  const patchRow = useCallback((documentType: string, patch: Partial<DocumentNumberingRow>) => {
    setRows((current) =>
      current.map((r) => (r.document_type === documentType ? { ...r, ...patch } : r)),
    );
  }, []);

  const discardOne = useCallback(
    (documentType: string) => {
      const saved = savedMap.get(documentType);
      if (!saved) return;
      setRows((current) =>
        current.map((r) => (r.document_type === documentType ? { ...saved } : r)),
      );
      setNextValues((prev) => {
        const next = { ...prev };
        delete next[documentType];
        return next;
      });
    },
    [savedMap],
  );

  const persistOne = useCallback(
    async (row: DocumentNumberingRow, silent = false): Promise<boolean> => {
      const saved = savedMap.get(row.document_type) ?? row;
      const rawNext = (nextValues[row.document_type] ?? "").trim();
      let parsedNext: number | undefined;

      if (rawNext !== "") {
        const num = Number(rawNext);
        if (!Number.isInteger(num) || num <= saved.current_value) {
          toast.error(
            t(
              `يجب أن يكون الرقم القادم أكبر من آخر رقم صادر (${saved.current_value}).`,
              `Next number must be greater than the last issued number (${saved.current_value}).`,
            ),
          );
          return false;
        }
        parsedNext = num;
      }

      setSavingTypes((prev) => new Set(prev).add(row.document_type));
      try {
        const res = await setDocumentNumberingFn({
          data: {
            documentType: row.document_type,
            prefix: row.prefix,
            formatTokens: row.format_tokens,
            padding: row.padding,
            datePart: datePartForFormat(row.format_tokens),
            separator: row.separator || "-",
            nextValue: parsedNext,
          },
        });

        const updatedRow: DocumentNumberingRow = {
          ...row,
          date_part: datePartForFormat(row.format_tokens),
          separator: row.separator || "-",
          current_value:
            typeof (res as any)?.numbering?.current_value === "number"
              ? (res as any).numbering.current_value
              : parsedNext !== undefined
                ? parsedNext - 1
                : row.current_value,
        };

        setRows((current) =>
          current.map((r) => (r.document_type === row.document_type ? updatedRow : r)),
        );
        setSavedRows((current) =>
          current.map((r) => (r.document_type === row.document_type ? updatedRow : r)),
        );
        setNextValues((prev) => {
          const next = { ...prev };
          delete next[row.document_type];
          return next;
        });

        try {
          const snapshot = rows.map((r) =>
            r.document_type === row.document_type ? updatedRow : r,
          );
          localStorage.setItem("vortex_custom_document_numbering", JSON.stringify(snapshot));
        } catch {
          // ignore
        }

        if (!silent) {
          toast.success(t("تم حفظ إعداد الترقيم بنجاح", "Numbering settings saved"));
        }
        return true;
      } catch (err) {
        console.error("Could not save document numbering settings", err);
        if (!silent) {
          toast.error(
            err instanceof Error && err.message
              ? err.message
              : t(
                  "تعذر حفظ إعداد الترقيم. تأكد من الاتصال ثم حاول مجدداً.",
                  "Could not save numbering settings. Please try again.",
                ),
          );
        }
        return false;
      } finally {
        setSavingTypes((prev) => {
          const next = new Set(prev);
          next.delete(row.document_type);
          return next;
        });
      }
    },
    [nextValues, rows, savedMap, t],
  );

  const persistAll = useCallback(async () => {
    if (!canEdit || dirtyTypes.size === 0 || savingAll) return;
    setSavingAll(true);
    const targets = rows.filter((r) => dirtyTypes.has(r.document_type));
    let okCount = 0;
    let failCount = 0;

    for (const row of targets) {
      const ok = await persistOne(row, true);
      if (ok) okCount += 1;
      else failCount += 1;
    }

    setSavingAll(false);
    if (failCount === 0) {
      toast.success(
        t(`تم حفظ تعديلات ${okCount} مستندات بنجاح`, `Saved changes for ${okCount} document types`),
      );
    } else if (okCount > 0) {
      toast.warning(
        t(
          `تم حفظ ${okCount} وتعذر حفظ ${failCount} مستندات`,
          `Saved ${okCount}, failed to save ${failCount}`,
        ),
      );
    } else {
      toast.error(t("تعذر حفظ التعديلات. راجع القيم المدخلة.", "Could not save changes."));
    }
  }, [canEdit, dirtyTypes, persistOne, rows, savingAll, t]);

  const filteredGrouped = useMemo(() => {
    const q = search.trim().toLocaleLowerCase(isAr ? "ar" : "en");
    const matching = q
      ? rows.filter((r) =>
          [r.label_ar, r.label_en, r.prefix, r.document_type, sectionLabel(r.section, isAr)].some(
            (v) => v.toLocaleLowerCase(isAr ? "ar" : "en").includes(q),
          ),
        )
      : rows;

    const map = new Map<string, DocumentNumberingRow[]>();
    for (const r of matching) {
      const list = map.get(r.section) ?? [];
      list.push(r);
      map.set(r.section, list);
    }
    return Array.from(map.entries());
  }, [isAr, rows, search]);

  const sectionCount = useMemo(() => new Set(rows.map((r) => r.section)).size, [rows]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
        {t("جارٍ تحميل إعدادات ترقيم المستندات…", "Loading document numbering settings…")}
      </div>
    );
  }

  if (!activeRow || !activeSavedRow) {
    return (
      <div className="rounded-xl border border-dashed border-border/70 p-6 text-center text-xs text-muted-foreground">
        <p>
          {t(
            "إعدادات ترقيم المستندات غير جاهزة حالياً. تواصل مع مسؤول النظام لتجهيزها.",
            "Document numbering settings are not ready yet. Contact your administrator.",
          )}
        </p>
        {loadError && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3 h-8 text-xs"
            onClick={() => setReloadKey((v) => v + 1)}
          >
            {t("إعادة المحاولة", "Retry")}
          </Button>
        )}
      </div>
    );
  }

  const activeCustomNextRaw = (nextValues[activeRow.document_type] ?? "").trim();
  const activeCustomNextNum =
    activeCustomNextRaw !== "" && Number.isInteger(Number(activeCustomNextRaw))
      ? Number(activeCustomNextRaw)
      : null;
  const activeNextInvalid =
    activeCustomNextNum !== null && activeCustomNextNum <= activeSavedRow.current_value;
  const effectiveNextSeq =
    activeCustomNextNum !== null && !activeNextInvalid
      ? activeCustomNextNum
      : activeSavedRow.current_value + 1;

  const activeDirty = dirtyTypes.has(activeRow.document_type);
  const activeSaving = savingTypes.has(activeRow.document_type) || savingAll;
  const activePresetId = detectPreset(activeRow.format_tokens);
  const nextSegments = previewDocumentNumberSegments(activeRow, effectiveNextSeq);
  const nextFormatted = previewDocumentNumber(activeRow, effectiveNextSeq);
  const lastIssuedFormatted =
    activeSavedRow.current_value > 0
      ? previewDocumentNumber(activeSavedRow, activeSavedRow.current_value)
      : null;

  const presentKinds = new Set(nextSegments.map((s) => s.kind));

  return (
    <div className="flex flex-col gap-3" dir={isAr ? "rtl" : "ltr"}>
      {/* ------------------------------ Header ------------------------------ */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-tone-primary text-tone-primary-fg">
          <Hash className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-bold leading-6 text-foreground">
            {t("ترقيم المستندات", "Document Numbering")}
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            {t(
              "تخصيص البادئة والفاصل وشكل الرقم والتسلسل لجميع الفواتير والسندات في النظام",
              "Customize prefix, separator, format, and sequence for all invoices and vouchers",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            role="status"
            aria-live="polite"
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium",
              dirtyTypes.size > 0
                ? "border-transparent bg-tone-warning text-tone-warning-fg"
                : "border-transparent bg-tone-success text-tone-success-fg",
            )}
          >
            {dirtyTypes.size > 0 ? (
              <>
                <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
                {t(`${dirtyTypes.size} غير محفوظ`, `${dirtyTypes.size} unsaved`)}
              </>
            ) : (
              <>
                <Check className="size-3" aria-hidden="true" />
                {t("الكل محفوظ", "All saved")}
              </>
            )}
          </span>

          {canEdit && dirtyTypes.size > 0 && (
            <ActionButton
              type="button"
              size="sm"
              icon={<Save />}
              loading={savingAll}
              disabled={savingAll}
              onClick={persistAll}
            >
              {t(`حفظ الكل (${dirtyTypes.size})`, `Save all (${dirtyTypes.size})`)}
            </ActionButton>
          )}
        </div>
      </div>

      {!canEdit && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-border/60 bg-tone-warning px-3 py-2 text-xs text-tone-warning-fg"
        >
          <Lock className="size-3.5 shrink-0" aria-hidden="true" />
          {t(
            "عرض فقط — تحتاج صلاحية المالك أو المدير لتعديل قواعد الترقيم.",
            "View only — owner or manager access is required to change numbering rules.",
          )}
        </p>
      )}

      {/* ------------------------------- Stats ------------------------------ */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <StatTile
          tone="primary"
          icon={<FileText />}
          label={t("أنواع المستندات", "Document types")}
          value={rows.length}
        />
        <StatTile
          tone="info"
          icon={<Layers />}
          label={t("الأقسام المغطاة", "Sections")}
          value={sectionCount}
        />
        <StatTile
          tone={dirtyTypes.size > 0 ? "warning" : "success"}
          icon={<Sparkles />}
          label={t("تعديلات غير محفوظة", "Unsaved edits")}
          value={dirtyTypes.size}
        />
        <StatTile
          tone="success"
          icon={<Hash />}
          label={t("الرقم القادم للمحدد", "Selected next #")}
          value={
            <span className="font-mono text-xs" dir="ltr">
              {nextFormatted}
            </span>
          }
        />
      </div>

      {/* ------------------------------- Body ------------------------------- */}
      <div className="grid items-start gap-3 lg:grid-cols-[270px_minmax(0,1fr)]">
        {/* Sidebar: Document Picker */}
        <Panel
          icon={<FileText />}
          title={t("أنواع المستندات", "Document types")}
          meta={
            <span className="inline-flex h-5 items-center rounded-full bg-tone-neutral px-2 text-[10.5px] font-semibold tabular-nums text-tone-neutral-fg">
              {rows.length}
            </span>
          }
          bodyClassName="p-2 space-y-2"
          className="lg:sticky lg:top-3"
        >
          <div className="relative">
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("ابحث باسم المستند أو البادئة…", "Search document or prefix…")}
              aria-label={t("البحث في أنواع المستندات", "Search document types")}
              className="h-8 rounded-lg pe-7 ps-8 text-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label={t("مسح البحث", "Clear search")}
                className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            )}
          </div>

          <div className="max-h-[520px] space-y-2.5 overflow-y-auto pe-0.5 custom-scrollbar">
            {filteredGrouped.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {t("لا توجد مستندات تطابق البحث.", "No document types match your search.")}
              </p>
            ) : (
              filteredGrouped.map(([section, items]) => (
                <div key={section} className="space-y-1">
                  <div className="flex items-center justify-between px-2 pt-1 text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground">
                    <span>{sectionLabel(section, isAr)}</span>
                    <span className="tabular-nums opacity-70">{items.length}</span>
                  </div>
                  <div className="space-y-0.5">
                    {items.map((row) => {
                      const active = row.document_type === activeRow.document_type;
                      const isDirty = dirtyTypes.has(row.document_type);
                      const saved = savedMap.get(row.document_type) ?? row;
                      const sampleSeq = saved.current_value + 1;
                      return (
                        <button
                          key={row.document_type}
                          type="button"
                          onClick={() => setActiveType(row.document_type)}
                          aria-current={active ? "true" : undefined}
                          className={cn(
                            "flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-start transition-all",
                            active
                              ? "border-primary/40 bg-primary/10 text-foreground shadow-xs"
                              : "border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            {isDirty && (
                              <span
                                className="size-2 shrink-0 rounded-full bg-amber-500"
                                title={t("تعديلات غير محفوظة", "Unsaved changes")}
                              />
                            )}
                            <span className={cn("truncate text-xs", active && "font-semibold")}>
                              {docLabel(row)}
                            </span>
                          </span>
                          <span
                            className="shrink-0 rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                            dir="ltr"
                          >
                            {previewDocumentNumber(row, sampleSeq)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </Panel>

        {/* Main Editor Column */}
        <div className="flex min-w-0 flex-col gap-3">
          {/* 1. Large Color-Coded Preview + Last Issued vs Next Number */}
          <Panel
            icon={<Hash />}
            title={docLabel(activeRow)}
            meta={
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span>{sectionLabel(activeRow.section, isAr)}</span>
                {activeDirty && (
                  <span className="rounded-full bg-tone-warning px-2 py-0.5 text-[10px] font-semibold text-tone-warning-fg">
                    {t("معدّل", "Edited")}
                  </span>
                )}
              </span>
            }
            bodyClassName="space-y-3 p-3.5"
          >
            {/* Large colorized number display */}
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-border/60 bg-muted/30 px-4 py-4">
              <span className="text-[11px] font-medium text-muted-foreground">
                {t("معاينة الرقم القادم الذي سيصدر", "Preview of the next issued number")}
              </span>

              <div
                className="flex flex-wrap items-center justify-center gap-1 font-mono text-2xl font-bold tracking-wide sm:text-3xl"
                dir="ltr"
              >
                {nextSegments.map((seg, idx) => (
                  <span
                    key={`${seg.kind}-${idx}`}
                    className={cn(
                      "rounded-lg border px-2 py-0.5 leading-tight",
                      segmentChipClass(seg.kind),
                    )}
                  >
                    {seg.value}
                  </span>
                ))}
              </div>

              {/* Color legend */}
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
                {presentKinds.has("prefix") && (
                  <LegendChip kind="prefix" label={t("البادئة", "Prefix")} />
                )}
                {presentKinds.has("year") && <LegendChip kind="year" label={t("السنة", "Year")} />}
                {presentKinds.has("month") && (
                  <LegendChip kind="month" label={t("الشهر", "Month")} />
                )}
                {presentKinds.has("day") && <LegendChip kind="day" label={t("اليوم", "Day")} />}
                {presentKinds.has("seq") && (
                  <LegendChip kind="seq" label={t("التسلسل", "Sequence")} />
                )}
              </div>
            </div>

            {/* Last issued vs Next number comparison */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/60 px-3 py-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-muted-foreground">
                    {t("آخر رقم صادر", "Last issued number")}
                  </div>
                  <div
                    className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground"
                    dir="ltr"
                  >
                    {lastIssuedFormatted ?? t("لم يصدر أي مستند بعد", "None issued yet")}
                  </div>
                </div>
                <span className="shrink-0 rounded-md bg-tone-neutral px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-tone-neutral-fg">
                  {activeSavedRow.current_value > 0 ? `#${activeSavedRow.current_value}` : "—"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span>{t("الرقم القادم", "Next number")}</span>
                    {activeCustomNextNum !== null && !activeNextInvalid && (
                      <span className="rounded bg-tone-warning px-1.5 py-0.2 text-[10px] font-semibold text-tone-warning-fg">
                        {t("بداية مخصصة", "Custom start")}
                      </span>
                    )}
                  </div>
                  <div
                    className="mt-0.5 truncate font-mono text-xs font-bold text-foreground"
                    dir="ltr"
                  >
                    {nextFormatted}
                  </div>
                </div>
                <span className="shrink-0 rounded-md bg-tone-success px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-tone-success-fg">
                  #{effectiveNextSeq}
                </span>
              </div>
            </div>
          </Panel>

          {/* 2. Core Parameters: Prefix, Separator, Padding, Custom Next Number */}
          <Panel
            icon={<Sliders />}
            title={t("خصائص الرقم والتسلسل", "Number properties & sequence")}
            bodyClassName="space-y-3"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {/* Prefix */}
              <div className="grid gap-1.5">
                <Label htmlFor="doc-num-prefix" className="text-xs font-semibold">
                  {t("البادئة", "Prefix")}
                </Label>
                <Input
                  id="doc-num-prefix"
                  value={activeRow.prefix}
                  onChange={(e) => patchRow(activeRow.document_type, { prefix: e.target.value })}
                  disabled={!canEdit}
                  placeholder="INV"
                  maxLength={12}
                  dir="ltr"
                  className="h-9 rounded-lg font-mono text-xs"
                />
              </div>

              {/* Separator */}
              <div className="grid gap-1.5">
                <Label htmlFor="doc-num-separator" className="text-xs font-semibold">
                  {t("الفاصل", "Separator")}
                </Label>
                <div className="flex items-center gap-1">
                  {SEPARATOR_PRESETS.map((sep) => {
                    const selected = (activeRow.separator || "-") === sep;
                    return (
                      <button
                        key={sep}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => patchRow(activeRow.document_type, { separator: sep })}
                        aria-pressed={selected}
                        className={cn(
                          "grid h-9 w-9 shrink-0 place-items-center rounded-lg border font-mono text-sm font-bold transition-colors",
                          selected
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border/70 bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                          "disabled:pointer-events-none disabled:opacity-50",
                        )}
                      >
                        {sep}
                      </button>
                    );
                  })}
                  <Input
                    id="doc-num-separator"
                    value={activeRow.separator}
                    onChange={(e) =>
                      patchRow(activeRow.document_type, { separator: e.target.value })
                    }
                    disabled={!canEdit}
                    placeholder="-"
                    maxLength={2}
                    dir="ltr"
                    aria-label={t("فاصل مخصص", "Custom separator")}
                    className="h-9 min-w-0 flex-1 rounded-lg px-2 text-center font-mono text-xs"
                  />
                </div>
              </div>

              {/* Padding */}
              <div className="grid gap-1.5">
                <Label htmlFor="doc-num-padding" className="text-xs font-semibold">
                  {t("خانات التسلسل", "Sequence digits")}
                </Label>
                <select
                  id="doc-num-padding"
                  value={String(activeRow.padding)}
                  onChange={(e) =>
                    patchRow(activeRow.document_type, { padding: Number(e.target.value) })
                  }
                  disabled={!canEdit}
                  className="h-9 rounded-lg border border-input bg-background px-2.5 font-mono text-xs disabled:opacity-50"
                  dir="ltr"
                >
                  {PADDING_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {p === 0
                        ? `${t("بدون أصفار", "No padding")} (${effectiveNextSeq})`
                        : `${p} — ${String(effectiveNextSeq).padStart(p, "0")}`}
                    </option>
                  ))}
                </select>
              </div>

              {/* Custom starting number */}
              <div className="grid gap-1.5">
                <Label htmlFor="doc-num-next" className="text-xs font-semibold">
                  {t("تحديد الرقم القادم (اختياري)", "Set next number (optional)")}
                </Label>
                <QuantityInput
                  id="doc-num-next"
                  decimals={0}
                  min={activeSavedRow.current_value + 1}
                  value={activeCustomNextRaw === "" ? null : Number(activeCustomNextRaw)}
                  onValueChange={(v) =>
                    setNextValues((prev) => ({
                      ...prev,
                      [activeRow.document_type]: v == null ? "" : String(v),
                    }))
                  }
                  disabled={!canEdit}
                  placeholder={String(activeSavedRow.current_value + 1)}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            {activeNextInvalid && (
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-destructive">
                <AlertTriangle className="size-3.5 shrink-0" />
                {t(
                  `يجب أن يكون الرقم القادم أكبر من آخر رقم صادر (${activeSavedRow.current_value}).`,
                  `Next number must be greater than last issued (${activeSavedRow.current_value}).`,
                )}
              </p>
            )}
          </Panel>

          {/* 3. Ready-made Format Presets as Cards + Easier Manual Customizer */}
          <Panel
            icon={<Layers />}
            title={t("شكل الرقم", "Number format")}
            meta={
              <button
                type="button"
                onClick={() => setCustomBuilderOpen((v) => !v)}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors",
                  customBuilderOpen
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Sliders className="size-3" />
                {customBuilderOpen
                  ? t("إخفاء التخصيص اليدوي", "Hide custom builder")
                  : t("تخصيص يدوي", "Customize parts")}
              </button>
            }
            bodyClassName="space-y-3"
          >
            {/* Preset Cards Grid */}
            <div
              role="radiogroup"
              aria-label={t("الأشكال الجاهزة للرقم", "Number format presets")}
              className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3"
            >
              {NUMBERING_PRESETS.map((preset) => {
                const selected = activePresetId === preset.id;
                const sample = previewDocumentNumber(
                  { ...activeRow, format_tokens: preset.format },
                  effectiveNextSeq,
                );
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={!canEdit}
                    onClick={() => {
                      patchRow(activeRow.document_type, {
                        format_tokens: preset.format,
                        date_part: datePartForFormat(preset.format),
                      });
                    }}
                    className={cn(
                      "flex flex-col items-start gap-1.5 rounded-xl border p-2.5 text-start transition-all",
                      selected
                        ? "border-primary/50 bg-primary/10 shadow-xs"
                        : "border-border/60 bg-background/60 hover:border-border hover:bg-muted/40",
                      "disabled:pointer-events-none disabled:opacity-50",
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {isAr ? preset.labelAr : preset.labelEn}
                      </span>
                      <span
                        className={cn(
                          "grid size-4 shrink-0 place-items-center rounded-full border",
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border",
                        )}
                      >
                        {selected && <Check className="size-2.5 stroke-[3]" />}
                      </span>
                    </div>
                    <span
                      className="w-full truncate rounded-md bg-muted/60 px-2 py-1 font-mono text-xs font-semibold text-foreground"
                      dir="ltr"
                    >
                      {sample}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Easier Manual Token Customizer */}
            {customBuilderOpen && (
              <ManualTokenBuilder
                row={activeRow}
                isAr={isAr}
                canEdit={canEdit}
                onPatch={(patch) => patchRow(activeRow.document_type, patch)}
              />
            )}
          </Panel>

          {/* 4. Save / Discard Footer for Active Document */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-card px-3.5 py-2.5 shadow-sm">
            <div className="flex min-w-0 items-start gap-2 text-[11px] text-muted-foreground">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
              <span>
                {t(
                  "المستندات الصادرة سابقاً لا تتغير أرقامها عند تعديل التنسيق، ولكل نوع مستند تسلسل مستقل.",
                  "Already-issued documents keep their numbers when you change the format, and each type has its own sequence.",
                )}
              </span>
            </div>

            {canEdit && (
              <div className="flex shrink-0 items-center gap-2">
                <ActionButton
                  type="button"
                  size="sm"
                  tone="ghost"
                  icon={<RotateCcw />}
                  disabled={!activeDirty || activeSaving}
                  onClick={() => discardOne(activeRow.document_type)}
                >
                  {t("تراجع", "Discard")}
                </ActionButton>
                <ActionButton
                  type="button"
                  size="sm"
                  icon={<Save />}
                  loading={activeSaving}
                  disabled={!activeDirty || activeSaving || activeNextInvalid}
                  onClick={() => void persistOne(activeRow)}
                >
                  {t("حفظ المستند", "Save document")}
                </ActionButton>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               Helper subviews                              */
/* -------------------------------------------------------------------------- */

function LegendChip({ kind, label }: { kind: FormattedSegmentKind; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold",
        segmentChipClass(kind),
      )}
    >
      {label}
    </span>
  );
}

function ManualTokenBuilder({
  row,
  isAr,
  canEdit,
  onPatch,
}: {
  row: DocumentNumberingRow;
  isAr: boolean;
  canEdit: boolean;
  onPatch: (patch: Partial<DocumentNumberingRow>) => void;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const parts = parseFormatParts(row.format_tokens);
  const activeTokens = parts.filter((p) => NUMBERING_TOKENS.some((nt) => nt.token === p));

  const rebuildFormat = (tokens: string[]) => {
    const safe = tokens.includes("{SEQ}") ? tokens : [...tokens, "{SEQ}"];
    const nextFormat = safe.join("-");
    onPatch({
      format_tokens: nextFormat,
      date_part: datePartForFormat(nextFormat),
    });
  };

  const addToken = (token: string) => {
    if (activeTokens.includes(token)) return;
    // Insert before {SEQ} by default for natural ordering
    const seqIdx = activeTokens.indexOf("{SEQ}");
    if (seqIdx === -1) {
      rebuildFormat([...activeTokens, token]);
    } else {
      const next = [...activeTokens];
      next.splice(seqIdx, 0, token);
      rebuildFormat(next);
    }
  };

  const removeToken = (token: string) => {
    if (token === "{SEQ}") return;
    rebuildFormat(activeTokens.filter((p) => p !== token));
  };

  const moveToken = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= activeTokens.length) return;
    const next = [...activeTokens];
    const item = next[index];
    const other = next[target];
    if (!item || !other) return;
    next[index] = other;
    next[target] = item;
    rebuildFormat(next);
  };

  const tokenLabel = (token: string) => {
    const found = NUMBERING_TOKENS.find((nt) => nt.token === token);
    if (!found) return token;
    return isAr ? found.labelAr : found.labelEn;
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-border/60 bg-muted/25 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">
          {t("ترتيب أجزاء الرقم (من اليسار إلى اليمين)", "Order of number parts (left to right)")}
        </span>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() =>
            onPatch({
              format_tokens: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
              date_part: "year_month",
            })
          }
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
        >
          <RotateCcw className="size-3" />
          {t("استعادة الافتراضي", "Reset default")}
        </button>
      </div>

      {/* Active chips in LTR order matching the actual number */}
      <div className="flex flex-wrap items-center gap-1.5" dir="ltr">
        {activeTokens.map((token, index) => {
          const isSeq = token === "{SEQ}";
          return (
            <div
              key={`${token}-${index}`}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold",
                segmentChipClass(tokenKind(token)),
              )}
            >
              <span>{tokenLabel(token)}</span>
              <span className="font-mono text-[10px] opacity-75">{token}</span>
              <div className="ms-1 inline-flex items-center gap-0.5">
                <button
                  type="button"
                  disabled={!canEdit || index === 0}
                  onClick={() => moveToken(index, -1)}
                  aria-label={t("تحريك لليسار", "Move left")}
                  className="rounded p-0.5 hover:bg-black/10 disabled:opacity-30 dark:hover:bg-white/10"
                >
                  <ArrowLeft className="size-3" />
                </button>
                <button
                  type="button"
                  disabled={!canEdit || index === activeTokens.length - 1}
                  onClick={() => moveToken(index, 1)}
                  aria-label={t("تحريك لليمين", "Move right")}
                  className="rounded p-0.5 hover:bg-black/10 disabled:opacity-30 dark:hover:bg-white/10"
                >
                  <ArrowRight className="size-3" />
                </button>
                {!isSeq && (
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => removeToken(token)}
                    aria-label={t("حذف الجزء", "Remove part")}
                    className="rounded p-0.5 hover:bg-destructive/20 hover:text-destructive disabled:opacity-30"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Add available tokens */}
      <div className="flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2">
        <span className="text-[11px] text-muted-foreground">{t("إضافة جزء:", "Add part:")}</span>
        {NUMBERING_TOKENS.filter((nt) => nt.token !== "{SEQ}").map((nt) => {
          const alreadyUsed = activeTokens.includes(nt.token);
          // Prevent mixing YYYY and YY at the same time
          const yearConflict =
            (nt.token === "{YYYY}" && activeTokens.includes("{YY}")) ||
            (nt.token === "{YY}" && activeTokens.includes("{YYYY}"));
          const disabled = !canEdit || alreadyUsed || yearConflict;
          return (
            <button
              key={nt.token}
              type="button"
              disabled={disabled}
              onClick={() => addToken(nt.token)}
              className="inline-flex items-center gap-1 rounded-md border border-dashed border-border/80 bg-background px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus className="size-3" />
              {isAr ? nt.labelAr : nt.labelEn}
            </button>
          );
        })}
      </div>
    </div>
  );
}
