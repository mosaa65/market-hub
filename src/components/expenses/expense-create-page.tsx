/**
 * Expense Create Page — نفس هيكل «إنشاء فاتورة مبيعات» حرفيًا:
 *
 * - عمود المستند: ترويسة «بنود المستند» ثم حقل بحث موحّد دائم لبنود المصروف
 *   (نفس باحث الأصناف: كاش React Query + تحديث لحظي عند إضافة/تعديل بند من
 *   أي جهاز)، وتحته جدول البنود (البند • البيان • الكمية • المبلغ • الإجمالي).
 * - لوحة القرار الجانبية: التاريخ والمستودع، مصدر الصرف، عملة المصروف،
 *   معلومات إضافية مطوية، ثم بطاقة الإجماليات الموحدة وزر الحفظ — بلا «سلة» مكررة.
 * - الكيبورد: F2 / Alt+N للبحث، Enter يضيف البند ويركّز مبلغه، Enter من المبلغ
 *   إلى البيان ثم البند التالي، Enter في بحث فارغ إلى مصدر الصرف، Ctrl+Enter حفظ.
 * - متعدد العملات: عملة المستند وسعرها المجمّد يُرسلان للخادم (يحوّل للأساسية).
 */

import { isCommonExpenseCategory } from "@/lib/expenses/category-catalog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, FileText, ReceiptText } from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { CurrencySelect } from "@/components/currency/currency-select";
import {
  formatExchangeLabel,
  type SettlementRow,
} from "@/components/commerce/invoice-settlement-card";
import { ExpenseCategoryFinder } from "@/components/expenses/expense-category-finder";
import {
  ExpenseLinesGrid,
  lineAmount,
  type ExpenseFocusRequest,
  type ExpenseGridLine,
} from "@/components/expenses/expense-lines-grid";
import { ExpenseSummaryPanel } from "@/components/expenses/expense-summary-panel";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useEffectiveRate } from "@/hooks/use-effective-rate";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import {
  useExpenseLookups,
  useExpenseMutations,
  useExpenseRealtime,
  type ExpenseLineInput,
} from "@/hooks/use-expenses";
import { expenseKeys, parseAmount, roundMoney, today } from "@/lib/expenses/query-keys";
import type { ExpenseLookupCategory } from "@/lib/expenses/types";

const FALLBACK_BASE = "YER";
let lineCounter = 0;
const newLineKey = () => `line-${++lineCounter}-${Date.now().toString(36)}`;

function newLine(categoryId: string): ExpenseGridLine {
  return {
    key: newLineKey(),
    category_id: categoryId,
    description: "",
    quantity: "1",
    unit_price: "",
  };
}

function createRequestKey() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `expense-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
}

/** المبلغ بعملة المستند → الأساسية (للتلميح فقط؛ الخادم هو المرجع). */
function toBase(amount: number, rate: number) {
  return Math.round(amount * rate * 100) / 100;
}

/** وعاء مالي محدد مسبقًا عند فتح المصروف من شاشة الصناديق والخزينة. */
export interface ExpenseVesselPreset {
  kind: "CASH" | "BANK" | "WALLET";
  cashboxId?: string | null;
  bankAccountId?: string | null;
}

export function ExpenseCreatePage({
  initialCategoryId,
  presetVessel,
  returnTo,
}: {
  initialCategoryId?: string;
  presetVessel?: ExpenseVesselPreset | null;
  /** المسار الذي يُعاد إليه بعد الحفظ (افتراضيًا سجل المصروفات). */
  returnTo?: "/expenses" | "/treasury";
}) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const navigate = useNavigate();
  const { hasRole, isPlatformSuperadmin } = useAuth();
  const mutations = useExpenseMutations();
  const lookups = useExpenseLookups();
  const { currencyCode: companyCurrency } = useCompanyCurrency();
  const baseCode = (companyCurrency || FALLBACK_BASE).trim().toUpperCase();
  const canDirect = hasRole("owner") || hasRole("manager") || isPlatformSuperadmin;
  const scopeRef = useFormNavigationScope<HTMLDivElement>();
  const finderRef = useRef<HTMLInputElement | null>(null);

  /* ─── تحديث لحظي: بنود المصروفات (إضافة/تعديل/ربط حساب) وعدادات الاستخدام ─── */
  useRealtimeInvalidate("expense-categories", ["expense_categories"], [expenseKeys.lookups()]);
  useExpenseRealtime();

  const [expenseDate, setExpenseDate] = useState(() => today());
  const [warehouseId, setWarehouseId] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<ExpenseGridLine[]>(() =>
    initialCategoryId ? [newLine(initialCategoryId)] : [],
  );
  const [focusRequest, setFocusRequest] = useState<ExpenseFocusRequest | null>(null);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  /** عملة المستند: الفارغ = الأساسية. */
  const [currencyCode, setCurrencyCode] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const effectiveMethod = settlement.paymentMethodId || settlement.method || paymentMethod;
  const idempotencyKeyRef = useRef(createRequestKey());

  const docCurrency = (currencyCode || baseCode).trim().toUpperCase();
  const isForeign = docCurrency !== baseCode;
  const fx = useEffectiveRate(docCurrency, baseCode, expenseDate, isForeign);
  const docRate = isForeign ? fx.rate : 1;
  const rateReady = !isForeign || fx.rateReady;
  const docMoney = useCallback((n: number) => toSystemDigits(money(n, docCurrency)), [docCurrency]);

  /* ─── تثبيت الوعاء المالي المحدد مسبقًا (من شاشة الصناديق والخزينة) ─── */
  const { methods: expenseMethods } = usePaymentMethodsForContext("expenses", {
    includeCredit: false,
  });
  const presetAppliedRef = useRef(false);
  useEffect(() => {
    if (!presetVessel || presetAppliedRef.current || expenseMethods.length === 0) return;
    const method =
      expenseMethods.find((m) => m.ledgerKind === presetVessel.kind) ??
      (presetVessel.kind === "BANK"
        ? expenseMethods.find((m) => m.ledgerKind === "CARD")
        : undefined);
    if (!method) return;
    presetAppliedRef.current = true;
    setPaymentMethod(method.id);
    setSettlement({
      method: method.legacyValue,
      paymentMethodId: method.id,
      cashboxId: presetVessel.kind === "CASH" ? (presetVessel.cashboxId ?? null) : null,
      bankAccountId: presetVessel.kind === "CASH" ? null : (presetVessel.bankAccountId ?? null),
      chartAccountId: null,
      reference: "",
    });
  }, [presetVessel, expenseMethods]);

  /* ─── التركيز ─── */
  const focusFinder = useCallback(() => {
    requestAnimationFrame(() => finderRef.current?.focus());
  }, []);

  const focusPayment = useCallback(() => {
    requestAnimationFrame(() => {
      const el =
        scopeRef.current?.querySelector<HTMLElement>(
          "[data-expense-payment] button, [data-expense-payment] [role='combobox']",
        ) ?? scopeRef.current?.querySelector<HTMLElement>("[data-expense-submit]");
      el?.focus();
    });
  }, [scopeRef]);

  useEffect(() => {
    const handle = setTimeout(() => {
      const first = lines[0];
      if (first) setFocusRequest({ key: first.key, field: "price", nonce: Date.now() });
      else focusFinder();
    }, 150);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ─── المراجع ─── */
  const allCategories = lookups.data?.categories;
  const categoriesById = useMemo(() => {
    const map = new Map<string, ExpenseLookupCategory>();
    for (const category of allCategories ?? []) map.set(category.id, category);
    return map;
  }, [allCategories]);

  const categoryName = useCallback(
    (id: string) => {
      const category = categoriesById.get(id);
      if (!category) return "";
      return (ar ? category.name_ar || category.name : category.name || category.name_ar) ?? "";
    },
    [categoriesById, ar],
  );

  /** البنود الظاهرة: الإنتاج والمطحنة والرواتب تُدار من شاشاتها (إخفاء لا حذف)، بلا تكرار أسماء. */
  const availableCategories = useMemo(() => {
    const seen = new Set<string>();
    const result: ExpenseLookupCategory[] = [];
    for (const category of allCategories ?? []) {
      if (category.is_active === false || !isCommonExpenseCategory(category)) continue;
      const label = (ar ? category.name_ar || category.name : category.name || "")
        .trim()
        .toLocaleLowerCase();
      const key = label || category.id;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(category);
    }
    return result;
  }, [allCategories, ar]);

  /* ─── الحسابات ─── */
  const total = useMemo(
    () => roundMoney(lines.reduce((sum, line) => sum + lineAmount(line), 0)),
    [lines],
  );
  const totalQuantity = useMemo(
    () =>
      lines.reduce((sum, line) => sum + (Number(line.quantity === "" ? 1 : line.quantity) || 0), 0),
    [lines],
  );
  const categoryCount = useMemo(() => new Set(lines.map((l) => l.category_id)).size, [lines]);
  const unmappedCount = useMemo(
    () =>
      new Set(
        lines
          .filter((line) => !categoriesById.get(line.category_id)?.account_id)
          .map((line) => line.category_id),
      ).size,
    [lines, categoriesById],
  );

  /* ─── تعديل البنود ─── */
  const addCategory = useCallback((category: ExpenseLookupCategory) => {
    const line = newLine(category.id);
    setLines((prev) => [...prev, line]);
    setFocusRequest({ key: line.key, field: "price", nonce: Date.now() });
  }, []);

  const updateLine = useCallback((key: string, patch: Partial<ExpenseGridLine>) => {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }, []);

  const removeLine = useCallback(
    (key: string) => {
      setLines((prev) => {
        const index = prev.findIndex((line) => line.key === key);
        const next = prev.filter((line) => line.key !== key);
        const target = next[Math.min(index, next.length - 1)];
        if (target) setFocusRequest({ key: target.key, field: "price", nonce: Date.now() });
        else focusFinder();
        return next;
      });
    },
    [focusFinder],
  );

  /* ─── التحقق ─── */
  const validation = useMemo(() => {
    const errors: string[] = [];
    if (!expenseDate) errors.push(ar ? "تاريخ المصروف مطلوب" : "Expense date is required");
    if (lines.length === 0) {
      errors.push(ar ? "أضف بند مصروف واحدًا على الأقل" : "Add at least one expense item");
    } else if (lines.some((line) => lineAmount(line) <= 0)) {
      errors.push(ar ? "أدخل مبلغ كل بند أو احذفه" : "Enter an amount for every line or remove it");
    }
    if (lines.some((line) => !categoriesById.has(line.category_id)) && !lookups.isLoading) {
      errors.push(ar ? "أحد البنود لم يعد متاحًا — احذفه" : "An item is no longer available");
    }
    if (!rateReady) {
      errors.push(
        fx.isLoading
          ? ar
            ? "جارٍ جلب سعر الصرف…"
            : "Loading exchange rate…"
          : ar
            ? `لا يوجد سعر صرف لـ ${docCurrency} — أضفه من إعدادات العملات`
            : `No exchange rate for ${docCurrency}`,
      );
    }
    return { valid: errors.length === 0, errors };
  }, [
    expenseDate,
    lines,
    categoriesById,
    lookups.isLoading,
    rateReady,
    fx.isLoading,
    docCurrency,
    ar,
  ]);

  const derivedDescription = useMemo(() => {
    const lineDescriptions = Array.from(
      new Set(lines.map((line) => line.description.trim()).filter(Boolean)),
    );
    if (lineDescriptions.length > 0) return lineDescriptions.join(" · ");
    return Array.from(
      new Set(lines.map((line) => categoryName(line.category_id)).filter(Boolean)),
    ).join(" · ");
  }, [lines, categoryName]);

  const buildLinePayload = (): ExpenseLineInput[] =>
    lines
      .map((line) => {
        const qty = parseAmount(line.quantity || "1");
        const price = parseAmount(line.unit_price || "0");
        if (!qty.ok || !price.ok) return null;
        if (roundMoney(qty.value * price.value) <= 0) return null;
        return {
          description: line.description.trim() || categoryName(line.category_id) || null,
          category_id: line.category_id || null,
          quantity: qty.value,
          unit_price: price.value,
          tax_rate: 0,
          cost_center_id: null,
          project_id: null,
          note: null,
        } as ExpenseLineInput;
      })
      .filter(Boolean) as ExpenseLineInput[];

  const isBusy = mutations.isBusy;
  const primaryAction: "direct" | "submit" = canDirect ? "direct" : "submit";

  async function handleSave(action: "direct" | "submit" | "draft") {
    if (isBusy) return;
    if (!validation.valid) {
      setShowErrors(true);
      toast.error(validation.errors[0]);
      return;
    }
    const payloadLines = buildLinePayload();
    if (payloadLines.length === 0) {
      toast.error(ar ? "يرجى إدخال مبلغ صحيح للمصروف" : "Enter a valid expense amount");
      return;
    }

    const isDirectPost = action === "direct" && canDirect;
    const isSubmitForApproval = action === "submit";

    if (isDirectPost) {
      const unmapped = payloadLines.some(
        (line) => !categoriesById.get(line.category_id ?? "")?.account_id,
      );
      if (unmapped) {
        toast.error(
          ar
            ? "اربط بند المصروف بحساب نشط في دليل الحسابات قبل الصرف المباشر، أو أرسله للاعتماد."
            : "Map the item to an active account before posting directly.",
        );
        return;
      }
    }

    const headerPayload = {
      lines: payloadLines,
      expense_date: expenseDate,
      due_date: null,
      supplier_invoice_number: null,
      entry_type: "DIRECT" as const,
      payee_type: "NONE" as const,
      payee_name: null,
      supplier_id: null,
      employee_id: null,
      warehouse_id: warehouseId || null,
      cost_center_id: null,
      project_id: null,
      description: derivedDescription || null,
      note: note.trim() || null,
      tax_mode: "NONE" as const,
      tax_recoverable: false,
      idempotency_key: idempotencyKeyRef.current,
      currency_code: isForeign ? docCurrency : null,
      exchange_rate: isForeign ? docRate : null,
    };

    try {
      if (isDirectPost) {
        /* الصرف المباشر في طلب واحد ذري على الخادم (إنشاء ← اعتماد ← ترحيل ← سداد). */
        await mutations.createDirect.mutateAsync({
          ...headerPayload,
          submit: true,
          silent: true,
          approval_reason: ar
            ? "صرف واعتماد مباشر بصلاحية الإدارة"
            : "Direct approval by management",
          payment: {
            paymentMethod: effectiveMethod,
            paymentMethodId: effectiveMethod,
            cashboxId: settlement.cashboxId || null,
            bankAccountId: settlement.bankAccountId || null,
            paymentDate: expenseDate,
            referenceNo: settlement.reference || null,
            // الصرف بنفس عملة المستند وسعرها المجمّد.
            currencyCode: isForeign ? docCurrency : null,
            exchangeRate: isForeign ? docRate : null,
          },
        });
      } else {
        await mutations.create.mutateAsync({
          ...headerPayload,
          submit: isSubmitForApproval,
          silent: true,
        });
      }

      toast.success(
        isDirectPost
          ? ar
            ? "تم صرف وسداد المصروف بنجاح"
            : "Expense disbursed and settled directly"
          : isSubmitForApproval
            ? ar
              ? "تم حفظ المصروف وإرساله للاعتماد"
              : "Expense submitted for approval"
            : ar
              ? "تم حفظ مسودة المصروف"
              : "Expense draft saved",
      );
      void navigate({ to: (returnTo ?? "/expenses") as any });
    } catch (e: any) {
      toast.error(
        mutations.describeError(e) || (ar ? "تعذر حفظ المصروف" : "Failed to save expense"),
      );
    }
  }

  /* ─── اختصارات لوحة المفاتيح العامة ─── */
  const saveRef = useRef(handleSave);
  saveRef.current = handleSave;
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void saveRef.current(primaryAction);
        return;
      }
      if (event.key === "F2") {
        event.preventDefault();
        focusFinder();
        return;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === "n" || key === "ى" || event.code === "KeyN") {
          event.preventDefault();
          focusFinder();
          return;
        }
        if (event.key === "Delete" || event.key === "Backspace") {
          const lineEl = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
            "[data-line-key]",
          );
          const lineKey = lineEl?.dataset.lineKey;
          if (lineKey) {
            event.preventDefault();
            removeLine(lineKey);
          }
          return;
        }
        if (key === "s" || event.code === "KeyS") {
          event.preventDefault();
          void saveRef.current("draft");
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [focusFinder, removeLine, primaryAction]);

  /* ─── بطاقة الإجماليات ─── */
  const settlementRows: SettlementRow[] = [
    ...(categoryCount > 1
      ? [{ label: ar ? "أنواع المصروف" : "Expense types", value: toSystemDigits(categoryCount) }]
      : []),
    ...(unmappedCount > 0 && lines.length > 0
      ? [
          {
            label: ar ? "بنود بلا حساب (للاعتماد فقط)" : "Unlinked items (approval only)",
            value: toSystemDigits(unmappedCount),
            tone: "amber" as const,
          },
        ]
      : []),
    ...(isForeign && rateReady
      ? [
          {
            label: ar ? "سعر الصرف" : "Exchange rate",
            value: formatExchangeLabel(docCurrency, baseCode, docRate) ?? "—",
            tone: "sky" as const,
          },
        ]
      : []),
  ];

  const warehouses = lookups.data?.warehouses ?? [];
  const errorMessage = showErrors && !validation.valid ? validation.errors[0] : null;

  return (
    <div
      ref={scopeRef}
      data-form-nav-scope
      dir={ar ? "rtl" : "ltr"}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-1 sm:p-2 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-3 lg:overflow-hidden">
        {/* ═════════ عمود المستند ═════════ */}
        <section className="flex min-w-0 flex-col lg:h-full lg:min-h-0 lg:overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col overflow-visible rounded-2xl border border-border/80 bg-card shadow-sm lg:overflow-hidden">
            {/* ترويسة المستند */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-gradient-to-b from-muted/40 to-transparent px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="grid size-7 place-items-center rounded-lg border border-border/70 bg-surface text-primary">
                  <FileText className="size-3.5" />
                </span>
                <h2 className="text-xs font-bold text-foreground">
                  {ar ? "بنود المصروف" : "Expense lines"}
                </h2>
                <span className="rounded-full border border-border/70 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                  {toSystemDigits(lines.length)}
                </span>
              </div>
              <Link
                to="/expenses"
                search={{
                  create: false,
                  costCenterId: undefined,
                  categoryId: undefined,
                  section: undefined,
                }}
                className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-surface px-2 py-0.5 text-[10px] font-bold text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
              >
                <ReceiptText className="size-3" />
                {ar ? "سجل المصروفات" : "Register"}
                <ArrowRight className="size-3 rtl:rotate-180" />
              </Link>
            </div>

            {/* البحث + البنود */}
            <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-2.5 sm:p-3">
              <ExpenseCategoryFinder
                inputRef={finderRef}
                categories={availableCategories}
                isRtl={ar}
                disabled={isBusy}
                loading={lookups.isLoading}
                error={lookups.isError}
                onRetry={() => void lookups.refetch()}
                onPick={addCategory}
                onEmptyEnter={lines.length > 0 ? focusPayment : undefined}
                onTabForward={() => {
                  const first = lines[0];
                  if (first) setFocusRequest({ key: first.key, field: "price", nonce: Date.now() });
                  else focusPayment();
                }}
                className="shrink-0"
              />

              <div className="min-h-0 flex-1 overflow-visible custom-scrollbar lg:overflow-y-auto lg:overscroll-contain">
                <ExpenseLinesGrid
                  lines={lines}
                  categoriesById={categoriesById}
                  isRtl={ar}
                  currencyCode={docCurrency}
                  showErrors={showErrors}
                  focusRequest={focusRequest}
                  onUpdate={updateLine}
                  onRemove={removeLine}
                  onAppend={focusFinder}
                  onRequestAdd={focusFinder}
                  loading={lookups.isLoading}
                />
              </div>

              <p className="hidden shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[9px] text-muted-foreground md:flex">
                <span className="inline-flex items-center gap-0.5">
                  <kbd className="rounded border border-border/70 bg-surface px-1">↵</kbd>
                  {ar ? "الخلية التالية" : "next cell"}
                </span>
                <span className="inline-flex items-center gap-0.5">
                  <kbd className="rounded border border-border/70 bg-surface px-1">↑↓</kbd>
                  {ar ? "بين البنود" : "lines"}
                </span>
                <span className="inline-flex items-center gap-0.5">
                  <kbd className="rounded border border-border/70 bg-surface px-1">F2</kbd>
                  {ar ? "بند آخر" : "another item"}
                </span>
                <span className="inline-flex items-center gap-0.5">
                  <kbd className="rounded border border-border/70 bg-surface px-1">Ctrl+↵</kbd>
                  {ar ? "حفظ" : "save"}
                </span>
              </p>
            </div>
          </div>
        </section>

        {/* ═════════ لوحة القرار (يسار في العربية) ═════════ */}
        <ExpenseSummaryPanel
          isRtl={ar}
          date={expenseDate}
          onDateChange={setExpenseDate}
          warehouseSlot={
            warehouses.length > 1 ? (
              <WarehousePicker
                options={warehouses}
                value={warehouseId}
                onChange={setWarehouseId}
                lang={lang}
                emptyLabel={ar ? "بدون مستودع" : "No warehouse"}
                variant="pill"
              />
            ) : undefined
          }
          paymentMethod={paymentMethod}
          onPaymentMethodChange={setPaymentMethod}
          settlement={settlement}
          onSettlementChange={(next) => {
            setSettlement(next);
            if (next.paymentMethodId) setPaymentMethod(next.paymentMethodId);
          }}
          currencySlot={
            <CurrencySelect
              value={currencyCode}
              onChange={setCurrencyCode}
              baseCurrency={baseCode}
              rateDate={expenseDate}
              disabled={isBusy}
              label={ar ? "عملة المصروف" : "Expense currency"}
            />
          }
          note={note}
          onNoteChange={setNote}
          lineCount={lines.length}
          totalQuantity={Math.round(totalQuantity * 1000) / 1000}
          rows={settlementRows}
          total={docMoney(total)}
          totalHints={[
            isForeign && rateReady
              ? `${ar ? "≈ بالأساسي" : "≈ in base"} ${toSystemDigits(money(toBase(total, docRate), baseCode))}`
              : null,
          ]}
          canDirect={canDirect}
          paidValue={canDirect ? docMoney(total) : "—"}
          errorMessage={errorMessage}
          canSubmit={lines.length > 0}
          submitting={isBusy}
          onSubmitPrimary={() => void handleSave(primaryAction)}
          onSubmitForApproval={() => void handleSave("submit")}
          onSaveDraft={() => void handleSave("draft")}
        />
      </div>
    </div>
  );
}
