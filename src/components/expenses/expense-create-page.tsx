/**
 * Expense Create Page — Composer layout (same family as the purchase invoice
 * and the grain intake screens).
 *
 * - Main column: expense lines as a "cart" (category • description • amount),
 *   then one tidy "document details" block (description, receipt/note, warehouse).
 * - Side column (left in RTL): sticky decision panel — date, payment source,
 *   per-category breakdown, totals card and ONE primary action.
 * - Keyboard first: Enter walks category → description → amount → next line,
 *   Alt+N adds a line, Alt+Delete removes the focused line, Ctrl+Enter posts.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { AmountInput } from "@/components/commerce/amount-input";
import {
  PosLabeledField,
  POS_FIELD_CLASS,
  POS_FIELD_EMPHASIS_CLASS,
} from "@/components/commerce/pos-labeled-field";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import {
  ExpenseCategoryPicker,
  CategoryAvatar,
} from "@/components/expenses/expense-category-picker";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import {
  useExpenseLookups,
  useExpenseMutations,
  type ExpenseLineInput,
} from "@/hooks/use-expenses";
import { parseAmount, roundMoney, today } from "@/lib/expenses/query-keys";
import type {
  ExpenseFormHeader,
  ExpenseLineDraft,
  ExpenseLookupCategory,
} from "@/lib/expenses/types";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Hash,
  Landmark,
  Loader2,
  NotebookPen,
  Plus,
  Receipt,
  Send,
  StickyNote,
  Trash2,
  Wallet,
} from "lucide-react";

let lineCounter = 0;
const newLineKey = () => `line-${++lineCounter}-${Date.now().toString(36)}`;

function blankLine(overrides: Partial<ExpenseLineDraft> = {}): ExpenseLineDraft {
  return {
    key: newLineKey(),
    description: "",
    category_id: "",
    quantity: "1",
    unit_price: "",
    tax_rate: "0",
    cost_center_id: "",
    project_id: "",
    note: "",
    ...overrides,
  };
}

function blankHeader(): ExpenseFormHeader {
  return {
    expense_date: today(),
    due_date: "",
    supplier_invoice_number: "",
    entry_type: "DIRECT",
    payee_type: "NONE",
    payee_name: "",
    supplier_id: "",
    employee_id: "",
    warehouse_id: "",
    cost_center_id: "",
    project_id: "",
    description: "",
    note: "",
    tax_mode: "NONE",
    tax_recoverable: false,
  };
}

function createRequestKey() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `expense-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
}

function lineGross(line: ExpenseLineDraft): number | null {
  const qty = parseAmount(line.quantity || "1");
  const price = parseAmount(line.unit_price || "0");
  if (!qty.ok || !price.ok) return null;
  return roundMoney(qty.value * price.value);
}

const stepLabel =
  "flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

function StepBadge({ n }: { n: string }) {
  return (
    <span className="grid size-4 place-items-center rounded-full bg-primary/10 font-mono text-[9px] text-primary">
      {n}
    </span>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-border/70 bg-surface px-1 font-mono text-[9px]">
      {children}
    </kbd>
  );
}

export function ExpenseCreatePage({ initialCategoryId }: { initialCategoryId?: string }) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const navigate = useNavigate();
  const { hasRole, isPlatformSuperadmin } = useAuth();
  const mutations = useExpenseMutations();
  const lookups = useExpenseLookups();
  const { currencySymbol } = useCompanyCurrency();
  const canDirectApproveAndPost = hasRole("owner") || hasRole("manager") || isPlatformSuperadmin;
  const scopeRef = useFormNavigationScope<HTMLDivElement>();

  const [header, setHeader] = useState<ExpenseFormHeader>(() => blankHeader());
  const [lines, setLines] = useState<ExpenseLineDraft[]>([
    blankLine({ category_id: initialCategoryId ?? "" }),
  ]);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [accountId, setAccountId] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  /** المصدر الوحيد لطريقة الدفع: الاختيار الفعلي في `settlement`. */
  const effectiveMethod = settlement.paymentMethodId || settlement.method || paymentMethod;
  const idempotencyKeyRef = useRef(createRequestKey());
  const descriptionTouchedRef = useRef(false);

  /* ─── التركيز ─── */
  const focusLineCategory = useCallback(
    (key: string) => {
      requestAnimationFrame(() => {
        scopeRef.current
          ?.querySelector<HTMLElement>(`[data-line-key="${key}"] [role="combobox"]`)
          ?.focus();
      });
    },
    [scopeRef],
  );

  const focusField = useCallback(
    (selector: string) => {
      requestAnimationFrame(() => {
        const el = scopeRef.current?.querySelector<HTMLElement>(selector);
        el?.focus();
        if (el instanceof HTMLInputElement) el.select();
      });
    },
    [scopeRef],
  );

  useEffect(() => {
    const handle = setTimeout(() => {
      const first = lines[0];
      if (!first) return;
      if (first.category_id) focusField(`[data-line-key="${first.key}"] [data-line-amount] input`);
      else focusLineCategory(first.key);
    }, 150);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ─── الحسابات ─── */
  const categoriesById = useMemo(() => {
    const map = new Map<string, ExpenseLookupCategory>();
    for (const category of lookups.data?.categories ?? []) map.set(category.id, category);
    return map;
  }, [lookups.data?.categories]);

  const categoryName = useCallback(
    (id: string) => {
      const category = categoriesById.get(id);
      if (!category) return "";
      return (ar ? category.name_ar || category.name : category.name || category.name_ar) ?? "";
    },
    [categoriesById, ar],
  );

  const selectedCategoryIds = useMemo(() => new Set(lines.map((l) => l.category_id)), [lines]);

  const availableCategories = useMemo(() => {
    const categories = (lookups.data?.categories ?? [])
      .filter(
        (category) =>
          category.account_costing_scope == null ||
          category.account_costing_scope === "GENERAL" ||
          category.account_costing_scope === "MILLING_SERVICE" ||
          selectedCategoryIds.has(category.id),
      )
      .sort((a, b) => Number(Boolean(b.account_id)) - Number(Boolean(a.account_id)));
    const seen = new Set<string>();
    const result: typeof categories = [];
    for (const category of categories) {
      const label = (ar ? category.name_ar || category.name : category.name || "")
        .trim()
        .toLocaleLowerCase();
      const key = label || category.id;
      if (!seen.has(key) || selectedCategoryIds.has(category.id)) {
        seen.add(key);
        result.push(category);
      }
    }
    return result;
  }, [lookups.data?.categories, ar, selectedCategoryIds]);

  const enteredAmount = useMemo(
    () => roundMoney(lines.reduce((sum, line) => sum + (lineGross(line) ?? 0), 0)),
    [lines],
  );

  const activeLines = useMemo(() => lines.filter((line) => (lineGross(line) ?? 0) > 0), [lines]);

  const breakdown = useMemo(() => {
    const map = new Map<string, { id: string; name: string; amount: number; mapped: boolean }>();
    for (const line of activeLines) {
      const id = line.category_id || "__none";
      const current = map.get(id) ?? {
        id,
        name: line.category_id
          ? categoryName(line.category_id)
          : ar
            ? "بدون تصنيف"
            : "Uncategorized",
        amount: 0,
        mapped: Boolean(categoriesById.get(line.category_id)?.account_id),
      };
      current.amount = roundMoney(current.amount + (lineGross(line) ?? 0));
      map.set(id, current);
    }
    return [...map.values()].sort((a, b) => b.amount - a.amount);
  }, [activeLines, categoryName, categoriesById, ar]);

  const unmappedCount = breakdown.filter((row) => row.id !== "__none" && !row.mapped).length;

  /* ─── تعديل البيانات ─── */
  const setHeaderField = useCallback(
    <K extends keyof ExpenseFormHeader>(key: K, value: ExpenseFormHeader[K]) => {
      setHeader((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const updateLine = (key: string, patch: Partial<ExpenseLineDraft>) => {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const updateCategory = (key: string, catId: string) => {
    updateLine(key, { category_id: catId });
    // البيان العام يُقترح من أول تصنيف ما دام المستخدم لم يكتبه بنفسه.
    if (!descriptionTouchedRef.current && lines[0]?.key === key) {
      setHeaderField("description", categoryName(catId));
    }
  };

  const addLine = useCallback(() => {
    const line = blankLine();
    setLines((prev) => [...prev, line]);
    focusLineCategory(line.key);
  }, [focusLineCategory]);

  const removeLine = useCallback(
    (key: string) => {
      setLines((prev) => {
        if (prev.length <= 1) return [blankLine()];
        const index = prev.findIndex((line) => line.key === key);
        const next = prev.filter((line) => line.key !== key);
        const target = next[Math.min(index, next.length - 1)];
        if (target) focusLineCategory(target.key);
        return next;
      });
    },
    [focusLineCategory],
  );

  /** Enter على مبلغ البند: البند التالي، أو بند جديد إن كان هذا آخر بند ومعبأ. */
  const handleAmountEnter = (index: number) => {
    const line = lines[index];
    const next = lines[index + 1];
    if (next) {
      focusLineCategory(next.key);
      return;
    }
    if (line && (lineGross(line) ?? 0) > 0 && line.category_id) {
      addLine();
      return;
    }
    focusField("#expense-description");
  };

  /* ─── التحقق ─── */
  const validation = useMemo(() => {
    const errors: Record<string, string> = {};
    if (!header.expense_date) {
      errors.expense_date = ar ? "تاريخ المصروف مطلوب" : "Expense date is required";
    }
    if (enteredAmount <= 0) {
      errors.amount = ar ? "أدخل مبلغ بند واحد على الأقل" : "Enter at least one line amount";
    }
    if (activeLines.some((line) => !line.category_id)) {
      errors.category = ar ? "اختر تصنيفاً لكل بند له مبلغ" : "Select a category for every line";
    }
    if (!header.description.trim() && !activeLines.some((line) => line.description.trim())) {
      errors.description = ar ? "اكتب بياناً مختصراً للمصروف" : "A brief description is required";
    }
    return { valid: Object.keys(errors).length === 0, errors };
  }, [header.expense_date, header.description, enteredAmount, activeLines, ar]);

  const buildLinePayload = (): ExpenseLineInput[] =>
    lines
      .map((line) => {
        const qty = parseAmount(line.quantity || "1");
        const price = parseAmount(line.unit_price || "0");
        if (!qty.ok || !price.ok) return null;
        if (roundMoney(qty.value * price.value) <= 0) return null;
        return {
          description: line.description.trim() || header.description.trim() || null,
          category_id: line.category_id || null,
          quantity: qty.value,
          unit_price: price.value,
          tax_rate: 0,
          cost_center_id: header.cost_center_id || null,
          project_id: null,
          note: line.note || header.note || null,
        } as ExpenseLineInput;
      })
      .filter(Boolean) as ExpenseLineInput[];

  const isBusy = mutations.isBusy;
  const primaryAction: "direct" | "submit" = canDirectApproveAndPost ? "direct" : "submit";

  async function handleSave(action: "direct" | "submit" | "draft") {
    if (isBusy) return;
    if (!validation.valid) {
      setShowErrors(true);
      toast.error(Object.values(validation.errors)[0]);
      return;
    }
    const payloadLines = buildLinePayload();
    if (payloadLines.length === 0) {
      toast.error(ar ? "يرجى إدخال مبلغ صحيح للمصروف" : "Enter a valid expense amount");
      return;
    }

    const isDirectPost = action === "direct" && canDirectApproveAndPost;
    const isSubmitForApproval = action === "submit";

    if (isDirectPost) {
      const unmapped = payloadLines.some(
        (line) => !categoriesById.get(line.category_id ?? "")?.account_id,
      );
      if (unmapped) {
        toast.error(
          ar
            ? "اربط تصنيف المصروف بحساب نشط في دليل الحسابات قبل الترحيل المباشر، أو أرسله للاعتماد."
            : "Map category to an active account before posting directly.",
        );
        return;
      }
    }

    try {
      const created = await mutations.create.mutateAsync({
        lines: payloadLines,
        expense_date: header.expense_date,
        due_date: null,
        supplier_invoice_number: null,
        entry_type: "DIRECT" as const,
        payee_type: "NONE" as const,
        payee_name: null,
        supplier_id: null,
        employee_id: null,
        warehouse_id: header.warehouse_id || null,
        cost_center_id: header.cost_center_id || null,
        project_id: null,
        description: header.description.trim() || null,
        note: header.note.trim() || null,
        tax_mode: "NONE" as const,
        tax_recoverable: false,
        submit: isSubmitForApproval || isDirectPost,
        silent: isDirectPost,
        idempotency_key: idempotencyKeyRef.current,
      });

      if (isDirectPost && created?.id) {
        if (created.status !== "SUBMITTED") {
          throw new Error(
            ar
              ? "تعذر إرسال المصروف للاعتماد قبل الصرف المباشر"
              : "Expense was not submitted for approval before direct payment",
          );
        }
        const approved = await mutations.decide.mutateAsync({
          id: created.id,
          approve: true,
          version: created.version,
          reason: ar ? "صرف واعتماد مباشر بصلاحية الإدارة" : "Direct approval by management",
          silent: true,
        });
        await mutations.post.mutateAsync({
          id: created.id,
          version: approved?.version ?? created.version,
          payNow: true,
          paymentMethod: effectiveMethod,
          paymentMethodId: effectiveMethod,
          cashboxId: settlement.cashboxId || null,
          bankAccountId: settlement.bankAccountId || null,
          accountId: settlement.chartAccountId || accountId || null,
          accountLabel: null,
          paymentDate: header.expense_date,
          referenceNo: settlement.reference || null,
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
      void navigate({ to: "/expenses" as any });
    } catch (e: any) {
      toast.error(e?.message || (ar ? "تعذر حفظ المصروف" : "Failed to save expense"));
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
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === "n" || key === "ى" || event.code === "KeyN") {
          event.preventDefault();
          addLine();
          return;
        }
        if (event.key === "Delete" || event.key === "Backspace") {
          const lineEl = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
            "[data-line-key]",
          );
          const key = lineEl?.dataset.lineKey;
          if (key) {
            event.preventDefault();
            removeLine(key);
          }
          return;
        }
        if (event.key === "s" || event.code === "KeyS") {
          event.preventDefault();
          void saveRef.current("draft");
        }
      }
      if (event.key === "F2") {
        event.preventDefault();
        const last = scopeRef.current?.querySelectorAll<HTMLElement>(
          '[data-line-key] [role="combobox"]',
        );
        last?.[last.length - 1]?.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [addLine, removeLine, primaryAction, scopeRef]);

  const err = (key: string) => (showErrors ? validation.errors[key] : undefined);
  const warehouses = lookups.data?.warehouses ?? [];
  const lineCount = activeLines.length;

  return (
    <div
      ref={scopeRef}
      data-form-nav-scope
      dir={ar ? "rtl" : "ltr"}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-2 sm:p-3 lg:grid lg:grid-cols-[minmax(0,1fr)_370px] lg:gap-3 lg:overflow-hidden">
        {/* ═════════ العمود الرئيسي: البنود + تفاصيل المستند ═════════ */}
        <section className="flex min-w-0 flex-col gap-3 lg:min-h-0 lg:overflow-y-auto lg:pe-1 custom-scrollbar">
          {/* ترويسة مدمجة */}
          <header className="flex items-center gap-3 rounded-2xl border border-border/80 bg-card px-3 py-2.5 shadow-sm">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <Receipt className="size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-sm font-bold text-foreground sm:text-base">
                {ar ? "مصروف جديد" : "New expense"}
              </h1>
              <p className="truncate text-[11px] text-muted-foreground">
                {ar
                  ? "أضف بنود المصروف ثم اختر مصدر الصرف من اللوحة الجانبية"
                  : "Add expense lines, then choose the payment source"}
              </p>
            </div>
            <Link
              to="/expenses"
              search={{
                create: false,
                costCenterId: undefined,
                categoryId: undefined,
                section: undefined,
              }}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-3 text-xs font-semibold text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
            >
              <ArrowRight className="size-3.5 rtl:rotate-180" />
              <span className="hidden sm:inline">{ar ? "سجل المصروفات" : "Register"}</span>
            </Link>
          </header>

          {/* بنود المصروف */}
          <div className="rounded-2xl border border-border/80 bg-card shadow-sm">
            <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2.5">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-foreground">
                  {ar ? "بنود المصروف" : "Expense lines"}
                </h2>
                <p className="truncate text-[11px] text-muted-foreground">
                  {ar
                    ? "سطر لكل بند: التصنيف، البيان، ثم المبلغ"
                    : "One row per item: category, description, amount"}
                </p>
              </div>
              <span className="shrink-0 rounded-full border border-border/70 bg-surface px-2 py-0.5 font-mono text-[10px] font-bold text-muted-foreground">
                {toSystemDigits(lines.length)}
              </span>
            </div>

            {/* ترويسة أعمدة للشاشات الكبيرة */}
            <div className="hidden grid-cols-[28px_minmax(0,1.1fr)_minmax(0,1fr)_150px_36px] gap-2 border-b border-border/50 bg-muted/30 px-3 py-1.5 text-[10px] font-bold text-muted-foreground md:grid">
              <span className="text-center">#</span>
              <span>{ar ? "التصنيف" : "Category"}</span>
              <span>{ar ? "البيان" : "Description"}</span>
              <span>{ar ? `المبلغ (${currencySymbol})` : `Amount (${currencySymbol})`}</span>
              <span />
            </div>

            <ul className="divide-y divide-border/50">
              {lines.map((line, index) => {
                const category = categoriesById.get(line.category_id);
                const gross = lineGross(line) ?? 0;
                const missingCategory = showErrors && gross > 0 && !line.category_id;
                return (
                  <li
                    key={line.key}
                    data-line-key={line.key}
                    className={cn(
                      "group relative px-3 py-2.5 transition-colors focus-within:bg-primary/[0.035] animate-in fade-in slide-in-from-top-1 duration-200",
                    )}
                  >
                    <span
                      className="absolute inset-y-2 start-0 w-0.5 rounded-full bg-primary opacity-0 transition-opacity group-focus-within:opacity-100"
                      aria-hidden
                    />
                    <div className="grid grid-cols-[28px_minmax(0,1fr)_36px] items-center gap-2 md:grid-cols-[28px_minmax(0,1.1fr)_minmax(0,1fr)_150px_36px]">
                      <span className="grid size-7 place-items-center rounded-full bg-muted font-mono text-[11px] font-bold text-muted-foreground group-focus-within:bg-primary/10 group-focus-within:text-primary">
                        {toSystemDigits(index + 1)}
                      </span>

                      <div className="min-w-0">
                        <ExpenseCategoryPicker
                          categories={availableCategories}
                          value={line.category_id}
                          onChange={(value) => updateCategory(line.key, value)}
                          lang={lang}
                          label={ar ? "تصنيف البند" : "Line category"}
                          emptyLabel={ar ? "اختر التصنيف..." : "Select category..."}
                          loading={lookups.isLoading}
                          error={Boolean(lookups.error)}
                          onRetry={() => void lookups.refetch()}
                          invalid={missingCategory}
                        />
                      </div>

                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={() => removeLine(line.key)}
                        aria-label={ar ? "حذف البند" : "Remove line"}
                        title={ar ? "حذف البند — Alt+Delete" : "Remove line — Alt+Delete"}
                        className="grid size-9 place-items-center rounded-xl text-muted-foreground/70 transition hover:bg-destructive/10 hover:text-destructive md:order-last"
                      >
                        <Trash2 className="size-4" />
                      </button>

                      <input
                        value={line.description}
                        onChange={(e) => updateLine(line.key, { description: e.target.value })}
                        data-form-nav
                        aria-label={ar ? "بيان البند" : "Line description"}
                        placeholder={ar ? "بيان البند (اختياري)" : "Line note (optional)"}
                        className={cn(
                          POS_FIELD_CLASS,
                          "col-span-2 col-start-2 h-10 w-full md:col-span-1 md:col-start-auto",
                        )}
                      />

                      <div
                        data-line-amount
                        data-form-nav-skip
                        className="col-start-2 md:col-start-auto"
                        onKeyDownCapture={(e) => {
                          if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
                            if (e.shiftKey) return;
                            handleAmountEnter(index);
                          }
                        }}
                      >
                        <AmountInput
                          label={ar ? "مبلغ البند" : "Line amount"}
                          dir={ar ? "rtl" : "ltr"}
                          value={line.unit_price}
                          onValueChange={(value) =>
                            updateLine(line.key, { unit_price: value, quantity: "1" })
                          }
                          data-form-nav
                          placeholder={`0 ${currencySymbol}`}
                          className={cn(POS_FIELD_EMPHASIS_CLASS, "h-10 w-full text-sm font-bold")}
                        />
                      </div>
                    </div>

                    {line.category_id ? (
                      <div className="mt-1.5 flex items-center gap-1.5 ps-9 text-[10px]">
                        {category?.account_id ? (
                          <span className="inline-flex min-w-0 items-center gap-1 truncate text-muted-foreground">
                            <Landmark className="size-3 shrink-0 text-primary/80" />
                            <span className="font-mono">{category.account_code}</span>
                            {category.account_name_ar || category.account_name ? (
                              <span className="truncate">
                                · {category.account_name_ar || category.account_name}
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400">
                            <AlertTriangle className="size-3" />
                            {ar ? "التصنيف غير مربوط بحساب" : "Category not linked to an account"}
                          </span>
                        )}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>

            <div className="p-3 pt-1">
              <button
                type="button"
                onClick={addLine}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-primary/35 bg-primary/[0.03] text-xs font-bold text-primary transition hover:border-primary/60 hover:bg-primary/[0.07] active:scale-[0.99]"
              >
                <Plus className="size-4" />
                {ar ? "إضافة بند آخر" : "Add another line"}
                <span className="hidden sm:inline">
                  <Kbd>Alt+N</Kbd>
                </span>
              </button>

              {(err("category") || err("amount")) && (
                <p className="mt-2 flex items-center gap-1.5 text-[11px] font-semibold text-destructive">
                  <AlertTriangle className="size-3.5" />
                  {err("category") || err("amount")}
                </p>
              )}
            </div>
          </div>

          {/* تفاصيل المستند */}
          <div className="rounded-2xl border border-border/80 bg-card p-3 shadow-sm">
            <h2 className="mb-2.5 text-sm font-bold text-foreground">
              {ar ? "بيان المستند" : "Document details"}
            </h2>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <PosLabeledField
                label={ar ? "البيان العام *" : "Description *"}
                icon={<NotebookPen className="size-3" />}
                htmlFor="expense-description"
                className="sm:col-span-2"
              >
                <input
                  id="expense-description"
                  value={header.description}
                  onChange={(e) => {
                    descriptionTouchedRef.current = true;
                    setHeaderField("description", e.target.value);
                  }}
                  data-form-nav
                  placeholder={
                    ar
                      ? "مثال: فاتورة كهرباء المطحنة لشهر نوفمبر"
                      : "e.g. Mill electricity bill for November"
                  }
                  className={cn(
                    POS_FIELD_CLASS,
                    "h-10 w-full",
                    err("description") && "border-destructive focus:ring-destructive/15",
                  )}
                />
                {err("description") && (
                  <span className="text-[10px] font-semibold text-destructive">
                    {err("description")}
                  </span>
                )}
              </PosLabeledField>

              <PosLabeledField
                label={ar ? "رقم الإيصال / المرجع" : "Receipt / reference"}
                icon={<Hash className="size-3" />}
                htmlFor="expense-note"
                className={warehouses.length > 1 ? undefined : "sm:col-span-2"}
              >
                <input
                  id="expense-note"
                  value={header.note}
                  onChange={(e) => setHeaderField("note", e.target.value)}
                  data-form-nav
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && warehouses.length <= 1) {
                      e.preventDefault();
                      focusField("[data-expense-submit]");
                    }
                  }}
                  placeholder={ar ? "رقم الفاتورة الورقية أو ملاحظة (اختياري)" : "Optional"}
                  className={cn(POS_FIELD_CLASS, "h-10 w-full")}
                />
              </PosLabeledField>

              {warehouses.length > 1 ? (
                <PosLabeledField label={ar ? "المستودع (اختياري)" : "Warehouse (optional)"}>
                  <WarehousePicker
                    options={warehouses}
                    value={header.warehouse_id}
                    onChange={(value) => setHeaderField("warehouse_id", value)}
                    lang={lang}
                    emptyLabel={ar ? "بدون مستودع" : "No warehouse"}
                    dataFormNav
                    className="h-10"
                  />
                </PosLabeledField>
              ) : null}
            </div>
          </div>
        </section>

        {/* ═════════ اللوحة الجانبية الثابتة (يسار في العربية) ═════════ */}
        <aside className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full">
          <div className="min-h-0 flex-1 lg:overflow-y-auto overscroll-contain custom-scrollbar">
            {/* التاريخ */}
            <div className="flex items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2">
              <PosDatePicker
                value={header.expense_date}
                onChange={(value) => setHeaderField("expense_date", value)}
                lang={lang}
                label={ar ? "تاريخ المصروف" : "Expense date"}
              />
              <span className="ms-auto inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                <FileText className="size-3.5" />
                {ar ? "مصروف مباشر" : "Direct expense"}
              </span>
            </div>

            {/* ① مصدر الصرف */}
            <div className="space-y-1.5 px-3 py-2.5">
              <span className={stepLabel}>
                <StepBadge n={ar ? "١" : "1"} />
                {ar ? "مصدر الصرف" : "Paid from"}
              </span>
              <DynamicPaymentSelector
                context="expenses"
                value={paymentMethod}
                onChange={setPaymentMethod}
                settlement={settlement}
                onSettlementChange={(next) => {
                  setSettlement(next);
                  if (next.paymentMethodId) setPaymentMethod(next.paymentMethodId);
                  if (next.chartAccountId) setAccountId(next.chartAccountId);
                }}
                includeCredit={false}
              />
              {!canDirectApproveAndPost && (
                <p className="text-[10px] leading-relaxed text-muted-foreground">
                  {ar
                    ? "يُستخدم المصدر عند الصرف بعد اعتماد المصروف."
                    : "Used when the expense is paid after approval."}
                </p>
              )}
            </div>

            <div className="h-px bg-border/60" aria-hidden />

            {/* ② توزيع البنود على التصنيفات */}
            <div className="space-y-1.5 px-3 py-2.5">
              <span className={stepLabel}>
                <StepBadge n={ar ? "٢" : "2"} />
                {ar ? "سلة المصروف" : "Expense basket"}
              </span>
              {breakdown.length === 0 ? (
                <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-border/80 px-3 py-4 text-center">
                  <Wallet className="size-5 text-muted-foreground/60" />
                  <span className="text-[11px] text-muted-foreground">
                    {ar
                      ? "ستظهر البنود هنا بعد إدخال المبالغ"
                      : "Lines appear here once amounts are entered"}
                  </span>
                </div>
              ) : (
                <ul className="space-y-1">
                  {breakdown.map((row) => (
                    <li
                      key={row.id}
                      className="flex items-center gap-2 rounded-xl border border-border/60 bg-surface/50 px-2 py-1.5 animate-in fade-in duration-200"
                    >
                      <CategoryAvatar name={row.name} className="size-7" />
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-foreground">
                          {row.name}
                        </span>
                        {!row.mapped && row.id !== "__none" ? (
                          <span className="block text-[9px] font-semibold text-amber-700 dark:text-amber-400">
                            {ar ? "غير مربوط بحساب" : "Not linked"}
                          </span>
                        ) : null}
                      </div>
                      <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-foreground">
                        {toSystemDigits(money(row.amount))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* بطاقة الإجماليات + الإجراء — ثابتة أسفل اللوحة */}
          <div className="sticky bottom-0 z-10 shrink-0 border-t border-border/70 bg-card/95 px-3 pb-2.5 pt-2 backdrop-blur lg:static">
            <div className="mb-2 hidden sm:block">
              <PosTotalsCard
                countLabel={ar ? "عدد البنود" : "Lines"}
                count={lineCount}
                rows={[
                  {
                    label: ar ? "عدد التصنيفات" : "Categories",
                    value: toSystemDigits(breakdown.length),
                  },
                  ...(unmappedCount > 0
                    ? [
                        {
                          label: ar ? "تصنيفات بلا حساب" : "Unlinked categories",
                          value: toSystemDigits(unmappedCount),
                          className: "font-semibold text-amber-700 dark:text-amber-400",
                        },
                      ]
                    : []),
                ]}
                totalLabel=""
                total=""
                showTotal={false}
              />
            </div>

            <div className="relative overflow-hidden rounded-xl border border-primary/25 bg-gradient-to-br from-primary/[0.08] via-card to-card px-3 py-2.5 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="block text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                    {ar ? "إجمالي المصروف" : "Expense total"}
                  </span>
                  <span className="block font-mono text-2xl font-black leading-tight tabular-nums text-foreground">
                    {toSystemDigits(money(enteredAmount))}
                  </span>
                </div>
                <span
                  className={cn(
                    "shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold",
                    canDirectApproveAndPost
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                  )}
                >
                  {canDirectApproveAndPost
                    ? ar
                      ? "صرف مباشر"
                      : "Direct"
                    : ar
                      ? "يحتاج اعتماد"
                      : "Needs approval"}
                </span>
              </div>
            </div>

            <div className="mt-2 flex gap-2">
              <button
                type="button"
                data-expense-submit
                data-form-nav
                onClick={() => void handleSave(primaryAction)}
                disabled={isBusy}
                className={cn(
                  "inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-bold text-white shadow-md transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50",
                  canDirectApproveAndPost
                    ? "bg-emerald-600 shadow-emerald-600/20 hover:bg-emerald-700"
                    : "bg-primary shadow-primary/20 hover:bg-primary/90",
                )}
              >
                {isBusy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : canDirectApproveAndPost ? (
                  <CheckCircle2 className="size-4" />
                ) : (
                  <Send className="size-4" />
                )}
                <span className="truncate">
                  {canDirectApproveAndPost
                    ? ar
                      ? "اعتماد وصرف"
                      : "Approve & pay"
                    : ar
                      ? "إرسال للاعتماد"
                      : "Submit for approval"}
                </span>
                <kbd className="ms-1 hidden rounded border border-current/30 px-1 text-[9px] font-medium opacity-80 sm:inline">
                  Ctrl+↵
                </kbd>
              </button>
            </div>

            <div className="mt-1.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleSave("draft")}
                disabled={isBusy}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border/80 bg-surface text-xs font-semibold text-muted-foreground transition hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
              >
                <StickyNote className="size-3.5" />
                {ar ? "حفظ مسودة" : "Save draft"}
              </button>
              {canDirectApproveAndPost ? (
                <button
                  type="button"
                  onClick={() => void handleSave("submit")}
                  disabled={isBusy}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border/80 bg-surface text-xs font-semibold text-muted-foreground transition hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
                >
                  <Send className="size-3.5" />
                  {ar ? "إرسال للاعتماد" : "Submit"}
                </button>
              ) : (
                <Link
                  to="/expenses"
                  search={{
                    create: false,
                    costCenterId: undefined,
                    categoryId: undefined,
                    section: undefined,
                  }}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border/80 bg-surface text-xs font-semibold text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
                >
                  {ar ? "إلغاء" : "Cancel"}
                </Link>
              )}
            </div>

            <p className="mt-1.5 hidden flex-wrap items-center justify-center gap-2 text-[9px] text-muted-foreground sm:flex">
              <span className="inline-flex items-center gap-0.5">
                <Kbd>↵</Kbd>
                {ar ? "التالي" : "next"}
              </span>
              <span className="inline-flex items-center gap-0.5">
                <Kbd>Alt+N</Kbd>
                {ar ? "بند" : "line"}
              </span>
              <span className="inline-flex items-center gap-0.5">
                <Kbd>Alt+Del</Kbd>
                {ar ? "حذف" : "remove"}
              </span>
              <span className="inline-flex items-center gap-0.5">
                <Kbd>Alt+S</Kbd>
                {ar ? "مسودة" : "draft"}
              </span>
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
