/**
 * OpeningBalanceForm — واجهة إنشاء وتعديل القيد الافتتاحي بتصميم إنشاء الفاتورة.
 *
 * تصميم مطابق لشاشة إنشاء فاتورة المبيعات والمرتجعات:
 *   - بدون ترويسة علوية مزدحمة أو أزرار اختصارات أعلى الصفحة.
 *   - عمود مستند رئيسي: بحث موحد (مخزون · عملاء · موردين · صناديق وبنوك) + جدول بنود تفاعلي.
 *   - سلة جانبية ثابتة (360px): تاريخ السريان + ملخص الترحيلات + توازن حـ/ 3111 + الحفظ والترحيل.
 */
import { AutoFitText } from "@/components/ui/auto-fit-text";
import { isDocumentFinderSlash } from "@/lib/keyboard/document-shortcuts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  Receipt,
  Save,
  Scale,
  Trash2,
} from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { toast } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { playSuccessChime } from "@/lib/communication/audio";
import {
  fetchAccounts,
  fetchBankAccounts,
  fetchCashboxes,
  fetchCustomers,
  fetchStockWarehouses,
  fetchStockableItems,
  fetchSuppliers,
} from "@/lib/opening-balances";
import { nextOpeningLineKey, useOpeningEntry } from "./use-opening-entry";
import {
  OpeningItemFinder,
  type OpeningFinderCategory,
  type OpeningFinderSelection,
} from "./opening-item-finder";
import { OpeningLinesGrid } from "./opening-lines-grid";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { FinderLoadingRows } from "@/components/documents/finder-loading-rows";
import { OpeningSummaryPanel } from "./opening-summary-panel";
import { useBaseCurrency } from "@/hooks/use-base-currency";
import { useCurrencies } from "@/hooks/use-currencies";
import {
  defaultTreasuryCurrency,
  hydrateTreasuryLine,
  isTreasuryVesselLine,
  nextUnusedTreasuryCurrency,
  treasuryLinesIssue,
  treasuryVesselKey,
} from "@/lib/opening-balances/treasury-lines";
import { normalizeCurrencyCode } from "@/lib/payments/vessel-currency";

export interface OpeningBalanceFormProps {
  editDocumentId?: string;
}

export function OpeningBalanceForm({ editDocumentId }: OpeningBalanceFormProps) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const isEditMode = Boolean(editDocumentId);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const rootRef = useFormNavigationScope<HTMLDivElement>();
  const finderRef = useRef<HTMLDivElement>(null);

  const [finderCategory, setFinderCategory] = useState<OpeningFinderCategory>("STOCK");
  const [defaultWarehouseId, setDefaultWarehouseId] = useState("");
  const [warehouseDialogOpen, setWarehouseDialogOpen] = useState(false);
  const [focusLineKey, setFocusLineKey] = useState<string | null>(null);
  const [focusLineRequest, setFocusLineRequest] = useState(0);
  const [lastSavedDoc, setLastSavedDoc] = useState<{
    id: string;
    number: string | null;
    total: number;
    posted: boolean;
  } | null>(null);

  const baseCurrency = useBaseCurrency();
  const baseCurrencyCode = baseCurrency.isLoading ? null : baseCurrency.code;
  const { activeCurrencies } = useCurrencies();
  const entry = useOpeningEntry(editDocumentId, baseCurrencyCode);
  const { draft: entryDraft, editHydrated: entryHydrated, setDraft: setEntryDraft } = entry;

  /** E7: آخر سعر صرف معروف لعملة — مقترح فقط ويبقى قابلاً للتعديل على السطر. */
  const rateFor = useCallback(
    (code: string | null | undefined): number | null => {
      const ccy = normalizeCurrencyCode(code);
      if (!ccy) return null;
      if (ccy === normalizeCurrencyCode(baseCurrencyCode)) return 1;
      const row = activeCurrencies.find((c) => c.code === ccy);
      return row?.last_rate != null && row.last_rate > 0 ? Number(row.last_rate) : null;
    },
    [activeCurrencies, baseCurrencyCode],
  );

  // مستند قديم حُمّل قبل معرفة العملة الأساسية: نُكمل عملة سطور الخزينة عند وصولها.
  useEffect(() => {
    if (!baseCurrencyCode || !entryHydrated) return;
    if (!entryDraft.some((l) => isTreasuryVesselLine(l) && !l.currency_code)) return;
    setEntryDraft((current) => current.map((l) => hydrateTreasuryLine(l, baseCurrencyCode)));
  }, [baseCurrencyCode, entryHydrated, entryDraft, setEntryDraft]);

  const stockItemsQ = useQuery({
    queryKey: ["opening", "stock-items"],
    queryFn: fetchStockableItems,
    staleTime: 5 * 60_000,
  });
  const warehousesQ = useQuery({
    queryKey: ["opening", "warehouses"],
    queryFn: fetchStockWarehouses,
    staleTime: 5 * 60_000,
  });
  const customersQ = useQuery({
    queryKey: ["opening", "customers"],
    queryFn: fetchCustomers,
    staleTime: 5 * 60_000,
  });
  const suppliersQ = useQuery({
    queryKey: ["opening", "suppliers"],
    queryFn: fetchSuppliers,
    staleTime: 5 * 60_000,
  });
  const cashboxesQ = useQuery({
    queryKey: ["opening", "cashboxes"],
    queryFn: fetchCashboxes,
    staleTime: 5 * 60_000,
  });
  const bankAccountsQ = useQuery({
    queryKey: ["opening", "bankAccounts"],
    queryFn: fetchBankAccounts,
    staleTime: 5 * 60_000,
  });
  const accountsQ = useQuery({
    queryKey: ["opening", "accounts"],
    queryFn: fetchAccounts,
    staleTime: 60_000,
  });

  /*
   * تحديث لحظي لمصادر الباحث: صنف جديد أو عميل/مورد/صندوق/بنك يُضاف أو يُعدَّل
   * من أي جهاز يظهر فوراً في التبويب المفتوح دون إعادة تحميل الشاشة. كل جدول
   * يبطل مفتاحه فقط حتى لا يُعاد تحميل المستند المفتوح أو بنوده.
   */
  useRealtimeInvalidate("opening:stock", ["products", "units"], [["opening", "stock-items"]]);
  useRealtimeInvalidate("opening:warehouses", ["warehouses"], [["opening", "warehouses"]]);
  useRealtimeInvalidate("opening:customers", ["customers"], [["opening", "customers"]]);
  useRealtimeInvalidate("opening:suppliers", ["suppliers"], [["opening", "suppliers"]]);
  useRealtimeInvalidate("opening:cashboxes", ["cashboxes"], [["opening", "cashboxes"]]);
  useRealtimeInvalidate("opening:banks", ["company_bank_accounts"], [["opening", "bankAccounts"]]);

  const stockItems = useMemo(() => stockItemsQ.data ?? [], [stockItemsQ.data]);
  const warehouses = useMemo(() => warehousesQ.data ?? [], [warehousesQ.data]);
  const customers = useMemo(() => customersQ.data ?? [], [customersQ.data]);
  const suppliers = useMemo(() => suppliersQ.data ?? [], [suppliersQ.data]);
  const cashboxes = useMemo(() => cashboxesQ.data ?? [], [cashboxesQ.data]);
  const bankAccounts = useMemo(() => bankAccountsQ.data ?? [], [bankAccountsQ.data]);
  const accounts = useMemo(() => accountsQ.data ?? [], [accountsQ.data]);

  useEffect(() => {
    if (!defaultWarehouseId && warehouses.length > 0) {
      const preferred = warehouses.find((w) => w.is_default) ?? warehouses[0];
      setDefaultWarehouseId(preferred.id);
    }
  }, [defaultWarehouseId, warehouses]);

  const dataLoading =
    stockItemsQ.isLoading ||
    warehousesQ.isLoading ||
    customersQ.isLoading ||
    suppliersQ.isLoading ||
    cashboxesQ.isLoading ||
    bankAccountsQ.isLoading;

  const focusFinder = useCallback(() => {
    window.setTimeout(() => {
      const input = rootRef.current?.querySelector<HTMLInputElement>("[data-document-finder]");
      input?.focus();
    }, 30);
  }, [rootRef]);

  const handlePickFromFinder = useCallback(
    (selection: OpeningFinderSelection) => {
      const targetWhId = defaultWarehouseId || warehouses[0]?.id || null;

      if (selection.category === "STOCK") {
        const p = selection.product;
        if (!targetWhId) {
          toast.error(isRtl ? "أنشئ مستودعاً أولاً قبل إضافة المخزون" : "Create a warehouse first");
          return;
        }
        // إذا كان نفس الصنف في نفس المستودع موجوداً مسبقاً نُركّز صفّه مباشرة لتفادي التكرار غير المقصود
        const existing = entry.draft.find(
          (line) =>
            line.section === "STOCK" &&
            line.product_id === p.id &&
            line.warehouse_id === targetWhId,
        );
        if (existing) {
          setFocusLineKey(existing.lineKey);
          setFocusLineRequest((n) => n + 1);
          return;
        }

        const cost = Number(p.cost_price ?? 0);
        const key = nextOpeningLineKey();
        entry.addLine(
          {
            section: "STOCK",
            side: "DEBIT",
            product_id: p.id,
            warehouse_id: targetWhId,
            ref_type: "product",
            ref_id: p.id,
            quantity: 1,
            unit_cost: cost,
            amount: Math.round(cost * 100) / 100,
            description: (isRtl ? p.name_ar || p.name : p.name) || p.name,
            ledger_account_code: null,
          },
          key,
        );
        setFocusLineKey(key);
        setFocusLineRequest((n) => n + 1);
        return;
      }

      if (selection.category === "RECEIVABLE") {
        const c = selection.customer;
        const key = nextOpeningLineKey();
        entry.addLine(
          {
            section: "RECEIVABLE",
            side: "DEBIT",
            customer_id: c.id,
            ref_type: "customer",
            ref_id: c.id,
            description: c.name,
            amount: 0,
            ledger_account_code: "1211",
          },
          key,
        );
        setFocusLineKey(key);
        setFocusLineRequest((n) => n + 1);
        return;
      }

      if (selection.category === "PAYABLE") {
        const s = selection.supplier;
        const key = nextOpeningLineKey();
        entry.addLine(
          {
            section: "PAYABLE",
            side: "CREDIT",
            supplier_id: s.id,
            ref_type: "supplier",
            ref_id: s.id,
            description: s.name,
            amount: 0,
            ledger_account_code: "2111",
          },
          key,
        );
        setFocusLineKey(key);
        setFocusLineRequest((n) => n + 1);
        return;
      }

      // الصناديق والبنوك وما في حكمها مباشرة دون وضعها تحت الأصول المتداولة
      const key = nextOpeningLineKey();
      const cashboxId = selection.cashboxId ?? null;
      const bankAccountId = selection.bankAccountId ?? null;
      // E7: كل رصيد عملة سطر مستقل — البنك بعملته الثابتة، والصندوق بأول عملة
      // لم تُضف له بعد (الأساسية أولاً)، فاختيار الصندوق مرة ثانية يضيف عملة أخرى.
      let currencyFields: { currency_code?: string | null; exchange_rate?: number | null } = {};
      if (cashboxId || bankAccountId) {
        const bank = bankAccountId ? bankAccounts.find((b) => b.id === bankAccountId) : undefined;
        const vesselKey = treasuryVesselKey({
          cashbox_id: cashboxId,
          bank_account_id: bankAccountId,
        });
        const currency = bank
          ? defaultTreasuryCurrency(bank, baseCurrencyCode)
          : vesselKey
            ? (nextUnusedTreasuryCurrency(
                entry.draft,
                vesselKey,
                activeCurrencies.map((c) => c.code),
                baseCurrencyCode,
              ) ?? defaultTreasuryCurrency(null, baseCurrencyCode))
            : null;
        currencyFields = { currency_code: currency, exchange_rate: rateFor(currency) };
      }
      entry.addLine(
        {
          section: selection.section,
          side: "DEBIT",
          cashbox_id: cashboxId,
          bank_account_id: bankAccountId,
          ...currencyFields,
          original_amount: cashboxId || bankAccountId ? 0 : null,
          ref_type:
            selection.treasuryKind === "CASHBOX"
              ? "cashbox"
              : selection.treasuryKind === "GL"
                ? "account"
                : "bank_account",
          ref_id: selection.id,
          description: selection.title,
          amount: 0,
          ledger_account_code: selection.accountCode,
        },
        key,
      );
      setFocusLineKey(key);
      setFocusLineRequest((n) => n + 1);
    },
    [
      defaultWarehouseId,
      warehouses,
      entry,
      isRtl,
      bankAccounts,
      baseCurrencyCode,
      activeCurrencies,
      rateFor,
    ],
  );

  /** E7: رصيد بعملة أخرى للصندوق نفسه (مثال: 2,000$ بجانب 5,000,000 ريال). */
  const addTreasuryCurrency = useCallback(
    (index: number) => {
      const source = entry.draft[index];
      if (!source?.cashbox_id) return;
      const vesselKey = treasuryVesselKey(source);
      const currency = vesselKey
        ? nextUnusedTreasuryCurrency(
            entry.draft,
            vesselKey,
            activeCurrencies.map((c) => c.code),
            baseCurrencyCode,
          )
        : null;
      if (!currency) {
        toast.error(
          isRtl
            ? "أُضيفت كل العملات النشطة لهذا الصندوق"
            : "Every active currency is already on this cashbox",
        );
        return;
      }
      const key = nextOpeningLineKey();
      entry.addLine(
        {
          section: source.section,
          side: source.side ?? "DEBIT",
          cashbox_id: source.cashbox_id,
          bank_account_id: null,
          ref_type: source.ref_type ?? "cashbox",
          ref_id: source.ref_id ?? source.cashbox_id,
          description: source.description,
          amount: 0,
          ledger_account_code: source.ledger_account_code ?? null,
          currency_code: currency,
          exchange_rate: rateFor(currency),
          original_amount: 0,
        },
        key,
      );
      setFocusLineKey(key);
      setFocusLineRequest((n) => n + 1);
    },
    [entry, activeCurrencies, baseCurrencyCode, rateFor, isRtl],
  );

  const validateAndSubmit = useCallback(
    async (postImmediate: boolean) => {
      if (entry.save.isPending) return;
      if (entry.draft.length === 0) {
        toast.error(isRtl ? "أضف بنداً واحداً على الأقل" : "Add at least one line");
        return;
      }

      // E7: عملة وسعر كل رصيد خزينة — بنفس قواعد الخادم (M4) قبل الإرسال.
      const treasuryIssue = treasuryLinesIssue(entry.draft, {
        baseCurrency: baseCurrencyCode,
        bankById: new Map(bankAccounts.map((b) => [b.id, b])),
        lang: isRtl ? "ar" : "en",
      });
      if (treasuryIssue) {
        toast.error(treasuryIssue.message);
        setFocusLineKey(entry.draft[treasuryIssue.index]?.lineKey ?? null);
        setFocusLineRequest((n) => n + 1);
        return;
      }

      for (let i = 0; i < entry.draft.length; i += 1) {
        const line = entry.draft[i];
        const rowNum = toSystemDigits(i + 1);
        if (line.section === "STOCK") {
          if (!line.warehouse_id) {
            toast.error(
              isRtl ? `اختر المستودع للبند رقم ${rowNum}` : `Select warehouse for line ${rowNum}`,
            );
            setFocusLineKey(line.lineKey);
            setFocusLineRequest((n) => n + 1);
            return;
          }
          if ((Number(line.quantity) || 0) <= 0) {
            toast.error(
              isRtl
                ? `أدخل كمية موجبة لبند المخزون رقم ${rowNum}`
                : `Enter positive quantity for line ${rowNum}`,
            );
            setFocusLineKey(line.lineKey);
            setFocusLineRequest((n) => n + 1);
            return;
          }
          if ((Number(line.unit_cost) || 0) <= 0 || (Number(line.amount) || 0) <= 0) {
            toast.error(
              isRtl
                ? `أدخل سعر تكلفة أكبر من صفر لبند المخزون رقم ${rowNum}`
                : `Enter unit cost > 0 for line ${rowNum}`,
            );
            setFocusLineKey(line.lineKey);
            setFocusLineRequest((n) => n + 1);
            return;
          }
        } else if ((Number(line.amount) || 0) <= 0) {
          toast.error(
            isRtl
              ? `أدخل مبلغاً أكبر من صفر للبند رقم ${rowNum}`
              : `Enter amount > 0 for line ${rowNum}`,
          );
          setFocusLineKey(line.lineKey);
          setFocusLineRequest((n) => n + 1);
          return;
        }
      }

      if (entry.isPostedEdit && !entry.adjustReason.trim()) {
        toast.error(
          isRtl
            ? "اكتب سبب تعديل القيد المرحّل — يُحفظ في سجل المراجعات"
            : "Enter a reason for editing the posted entry",
        );
        rootRef.current?.querySelector<HTMLElement>("[data-adjust-reason]")?.focus();
        return;
      }

      try {
        const result = await entry.save.mutateAsync(postImmediate);
        playSuccessChime({ volume: 0.2 });
        setLastSavedDoc({
          id: result.documentId,
          number: result.documentNumber,
          total: result.totalBalanced,
          posted: postImmediate,
        });
        toast.success(
          result.adjusted
            ? isRtl
              ? `تم اعتماد تعديل القيد ${result.documentNumber ?? ""} وترحيل الفرق بقيد تسوية`
              : "Edit approved — difference posted as an adjustment"
            : postImmediate
              ? isRtl
                ? `تم ترحيل القيد الافتتاحي ${result.documentNumber ? `${result.documentNumber}` : ""} بنجاح`
                : `Opening entry posted`
              : isRtl
                ? `تم حفظ المسودة ${result.documentNumber ? `${result.documentNumber}` : ""} بنجاح`
                : `Draft saved`,
        );
        if (isEditMode) {
          void navigate({ to: "/opening-balances" } as never);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "تعذّر حفظ القيد الافتتاحي";
        toast.error(msg);
      }
    },
    [entry, isEditMode, isRtl, navigate, baseCurrencyCode, bankAccounts],
  );

  // اختصارات لوحة المفاتيح المطابقة لشاشات الفاتورة والمرتجعات
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isDocumentFinderSlash(event, finderRef.current)) {
        event.preventDefault();
        focusFinder();
        return;
      }
      if (event.key === "F2") {
        event.preventDefault();
        focusFinder();
        return;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        if (event.key === "1") {
          event.preventDefault();
          setFinderCategory("STOCK");
          focusFinder();
          return;
        }
        if (event.key === "2") {
          event.preventDefault();
          setFinderCategory("RECEIVABLE");
          focusFinder();
          return;
        }
        if (event.key === "3") {
          event.preventDefault();
          setFinderCategory("PAYABLE");
          focusFinder();
          return;
        }
        if (event.key === "4") {
          event.preventDefault();
          setFinderCategory("TREASURY");
          focusFinder();
          return;
        }
      }
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void validateAndSubmit(true);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusFinder, validateAndSubmit]);

  const selectedWarehouse = warehouses.find((w) => w.id === defaultWarehouseId) ?? warehouses[0];
  const warehouseLabel =
    (isRtl ? selectedWarehouse?.name_ar || selectedWarehouse?.name : selectedWarehouse?.name) ||
    (isRtl ? "المستودع الرئيسي" : "Main warehouse");

  const grandBalanced = Math.max(entry.totals.debit, entry.totals.credit);
  const canSubmit = entry.draft.length > 0 && (!isEditMode || entry.editHydrated);

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
          {isEditMode && (
            <div className="shrink-0 space-y-2 border-b border-border/70 bg-amber-500/[0.06] px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2.5 py-1 text-xs font-black text-amber-700 dark:text-amber-300">
                    <Pencil className="size-3.5" />
                    {entry.isPostedEdit
                      ? isRtl
                        ? "تعديل قيد افتتاحي مرحّل"
                        : "Editing Posted Opening Entry"
                      : isRtl
                        ? "تعديل مسودة قيد افتتاحي"
                        : "Editing Opening Balance Draft"}
                  </span>
                  {entry.editDocumentNumber && (
                    <span className="rounded-lg border border-primary/25 bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                      {toSystemDigits(entry.editDocumentNumber)}
                    </span>
                  )}
                  {(entry.editLoading || !entry.editHydrated) && !entry.editLoadError && (
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin text-primary" />
                      {isRtl ? "جاري تحميل بنود المسودة..." : "Loading draft lines..."}
                    </span>
                  )}
                  {entry.editLoadError && (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-xs font-bold text-rose-700 dark:text-rose-300">
                      <AlertCircle className="size-3.5 shrink-0" />
                      {entry.editLoadError}
                    </span>
                  )}
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void navigate({ to: "/opening-balances" } as never)}
                  className="h-8 gap-1.5 rounded-xl text-xs"
                >
                  {isRtl ? <ArrowRight className="size-3.5" /> : <ArrowLeft className="size-3.5" />}
                  <span>{isRtl ? "سجل الأرصدة الافتتاحية" : "Opening Balances"}</span>
                </Button>
              </div>
              {entry.isPostedEdit && (
                <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                  <p className="text-[11px] leading-relaxed text-amber-800 dark:text-amber-200 sm:flex-1">
                    {isRtl
                      ? "القيد مرحّل: عند الاعتماد يُرحَّل الفرق فقط بقيد تسوية إلى الأستاذ والمخزون والذمم، ويُحفظ القيد قبل التعديل وبعده في سجل المراجعات. تاريخ القيد ثابت."
                      : "Posted entry: on approval only the difference is posted as an adjustment to the ledger, stock and party balances; before/after is kept in the revision log. The date is fixed."}
                  </p>
                  <input
                    data-adjust-reason
                    data-form-nav
                    value={entry.adjustReason}
                    onChange={(event) => entry.setAdjustReason(event.target.value)}
                    placeholder={isRtl ? "سبب التعديل (إلزامي)" : "Reason for edit (required)"}
                    aria-label={isRtl ? "سبب التعديل" : "Reason for edit"}
                    className="h-9 w-full rounded-xl border border-amber-500/40 bg-background px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 sm:w-80"
                  />
                </div>
              )}
            </div>
          )}

          <div
            ref={rootRef}
            data-form-nav-scope
            dir={isRtl ? "rtl" : "ltr"}
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-visible lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-0 lg:overflow-hidden"
          >
            {/* ───────────────────────────── عمود المستند والبنود */}
            <div className="flex min-w-0 flex-col gap-2 overflow-visible px-1 pb-app-safe lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-0">
              <div className="flex min-h-0 flex-1 flex-col overflow-visible rounded-2xl border border-border/80 bg-card shadow-sm lg:overflow-hidden">
                {/* ترويسة المستند المدمجة */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-gradient-to-b from-muted/40 to-transparent px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="grid size-7 place-items-center rounded-lg border border-border/70 bg-surface text-primary">
                      <Scale className="size-3.5" />
                    </span>
                    <h2 className="text-xs font-bold text-foreground">
                      {isRtl ? "بنود القيد الافتتاحي" : "Opening balance lines"}
                    </h2>
                    <span className="rounded-full border border-border/70 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                      {toSystemDigits(entry.draft.length)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {lastSavedDoc && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={() => void navigate({ to: "/opening-balances" } as never)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary transition hover:bg-primary/20"
                        title={isRtl ? "عرض في سجل الأرصدة الافتتاحية" : "Open register"}
                      >
                        <Receipt className="size-3" />
                        <span>
                          {isRtl ? "آخر قيد:" : "Last:"}{" "}
                          {lastSavedDoc.number ? `${toSystemDigits(lastSavedDoc.number)}` : "✓"}
                        </span>
                      </button>
                    )}

                    {warehouses.length > 0 && (
                      <select
                        value={defaultWarehouseId}
                        onChange={(e) => setDefaultWarehouseId(e.target.value)}
                        data-form-nav
                        aria-label={isRtl ? "المستودع الافتراضي" : "Default warehouse"}
                        className="rounded-md border border-border/70 bg-surface px-1.5 py-0.5 text-[11px] text-foreground outline-none focus:border-primary"
                      >
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {isRtl ? w.name_ar || w.name : w.name}
                          </option>
                        ))}
                      </select>
                    )}

                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setWarehouseDialogOpen(true)}
                      className="grid size-6 cursor-pointer place-items-center rounded-md border border-border/70 bg-surface text-muted-foreground transition hover:border-primary/40 hover:text-primary"
                      title={isRtl ? "إضافة مستودع جديد" : "New warehouse"}
                      aria-label={isRtl ? "إضافة مستودع جديد" : "New warehouse"}
                    >
                      <Plus className="size-3.5" />
                    </button>

                    {entry.draft.length > 0 && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={entry.removeAllLines}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border/70 bg-surface px-2 py-0.5 text-[10px] font-semibold text-muted-foreground transition hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-600"
                        title={isRtl ? "تفريغ كل البنود" : "Clear all lines"}
                      >
                        <Trash2 className="size-3" />
                        <span className="hidden sm:inline">{isRtl ? "تفريغ" : "Clear"}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* البحث + جدول البنود */}
                <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3">
                  <div ref={finderRef} className="shrink-0">
                    <OpeningItemFinder
                      category={finderCategory}
                      onCategoryChange={setFinderCategory}
                      stockItems={stockItems}
                      customers={customers}
                      suppliers={suppliers}
                      cashboxes={cashboxes}
                      bankAccounts={bankAccounts}
                      accounts={accounts}
                      isRtl={isRtl}
                      disabled={isEditMode && !entry.editHydrated}
                      loading={{
                        STOCK: stockItemsQ.isPending,
                        RECEIVABLE: customersQ.isPending,
                        PAYABLE: suppliersQ.isPending,
                        TREASURY:
                          cashboxesQ.isPending || bankAccountsQ.isPending || accountsQ.isPending,
                      }}
                      onPick={handlePickFromFinder}
                      onTabForward={() =>
                        rootRef.current
                          ?.querySelector<HTMLInputElement>("[data-line-grid] input")
                          ?.focus()
                      }
                    />
                  </div>

                  <div
                    className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar"
                    data-line-grid
                  >
                    {dataLoading || (isEditMode && !entry.editHydrated && !entry.editLoadError) ? (
                      <div className="rounded-2xl border border-border/80 bg-surface shadow-xs">
                        <FinderLoadingRows
                          isRtl={isRtl}
                          rows={4}
                          label={isRtl ? "جارٍ تحميل البيانات…" : "Loading data…"}
                        />
                      </div>
                    ) : (
                      <OpeningLinesGrid
                        lines={entry.draft}
                        focusLineKey={focusLineKey}
                        focusLineRequest={focusLineRequest}
                        isRtl={isRtl}
                        stockItems={stockItems}
                        warehouses={warehouses}
                        customers={customers}
                        suppliers={suppliers}
                        cashboxes={cashboxes}
                        bankAccounts={bankAccounts}
                        onUpdate={entry.updateLine}
                        onRemove={entry.removeLine}
                        onMove={entry.moveLine}
                        onRequestAdd={focusFinder}
                        baseCurrency={baseCurrencyCode}
                        rateFor={rateFor}
                        onAddCurrency={addTreasuryCurrency}
                        onExitForward={() => {
                          const target =
                            rootRef.current?.querySelector<HTMLElement>("[data-opening-note]") ??
                            rootRef.current?.querySelector<HTMLElement>("[data-summary-submit]");
                          target?.focus();
                        }}
                      />
                    )}
                  </div>

                  <p className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[9px] text-muted-foreground">
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">↑↓</kbd>
                      {isRtl ? "بين البنود" : "lines"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">↵</kbd>
                      {isRtl ? "الخلية التالية" : "next cell"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">Alt</kbd>
                      <ArrowUpDown className="size-2.5" />
                      {isRtl ? "ترتيب" : "reorder"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">/</kbd>
                      {isRtl ? "بحث سريع" : "quick find"}
                    </span>
                  </p>
                </div>
              </div>
            </div>

            {/* ───────────────────────────── السلة الجانبية (لوحة القرار) */}
            <div className="w-full shrink-0 overflow-visible bg-background/95 pb-24 lg:sticky lg:top-0 lg:h-full lg:min-h-0 lg:overflow-hidden lg:pb-0">
              <div data-summary-panel className="flex h-full min-h-0 flex-col">
                <OpeningSummaryPanel
                  isRtl={isRtl}
                  lines={entry.draft}
                  totals={entry.totals}
                  autoCapital={entry.autoCapital}
                  effectiveDate={entry.effectiveDate}
                  onEffectiveDateChange={entry.setEffectiveDate}
                  warehouseLabel={warehouseLabel}
                  notes={entry.notes}
                  onNotesChange={entry.setNotes}
                  isEditMode={isEditMode}
                  isPostedEdit={entry.isPostedEdit}
                  editHydrated={entry.editHydrated}
                  saving={entry.save.isPending}
                  canSubmit={canSubmit}
                  onSaveDraft={() => void validateAndSubmit(false)}
                  onSaveAndPost={() => void validateAndSubmit(true)}
                />
              </div>
            </div>
          </div>
        </div>

        {/* شريط الإجراء المثبّت للجوال */}
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-2 border-t border-border/80 bg-card/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] shadow-[0_-8px_24px_rgba(0,0,0,0.12)] backdrop-blur lg:hidden">
          <div className="min-w-0 flex-1">
            <span className="block text-[10px] text-muted-foreground">
              {isRtl ? "إجمالي القيد المتوازن" : "Balanced total"}
            </span>
            <AutoFitText className="font-mono text-base font-black tabular-nums text-foreground">
              {toSystemDigits(money(grandBalanced))}
            </AutoFitText>
          </div>
          {!entry.isPostedEdit && (
            <button
              type="button"
              onClick={() => void validateAndSubmit(false)}
              disabled={!canSubmit || entry.save.isPending}
              className="inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-foreground px-3 text-xs font-bold text-background shadow-sm transition active:scale-[0.99] disabled:opacity-45"
            >
              <Save className="size-4" />
              <span>{isRtl ? "مسودة" : "Draft"}</span>
            </button>
          )}
          <button
            type="button"
            data-mobile-summary-submit
            onClick={() => void validateAndSubmit(true)}
            disabled={!canSubmit || entry.save.isPending}
            className="inline-flex h-11 min-w-36 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground shadow-md shadow-primary/20 transition active:scale-[0.99] disabled:opacity-45"
          >
            {entry.save.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CheckCircle2 className="size-4" />
            )}
            <span>
              {entry.isPostedEdit
                ? isRtl
                  ? "اعتماد التعديل"
                  : "Approve"
                : isRtl
                  ? "ترحيل"
                  : "Post"}
            </span>
          </button>
        </div>

        <WarehouseFormDialog
          open={warehouseDialogOpen}
          onClose={() => setWarehouseDialogOpen(false)}
          onSaved={(created) => {
            setDefaultWarehouseId(created.id);
            void qc.invalidateQueries({ queryKey: ["opening", "warehouses"] });
          }}
        />
      </div>
    </div>
  );
}
