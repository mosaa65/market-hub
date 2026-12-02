/**
 * Expense Create Page — Standardized 2-Column Responsive Layout.
 *
 * Designed like the POS and Custody interfaces:
 * - Right column: Core expense details (amount, category, memo, and date).
 * - Left column: Payment method selector (DynamicPaymentSelector) and summary card with direct actions.
 * - Removed redundant payee selector (no platform admin leakage).
 * - Standardized inputs and typography matching the whole system.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FieldInput } from "@/components/ui/input";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { AmountInput } from "@/components/commerce/amount-input";
import { POS_FIELD_EMPHASIS_CLASS } from "@/components/commerce/pos-labeled-field";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { ExpenseCategoryPicker } from "@/components/expenses/expense-category-picker";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import {
  useExpenseLookups,
  useExpenseMutations,
  type ExpenseLineInput,
} from "@/hooks/use-expenses";
import { parseAmount, roundMoney, today } from "@/lib/expenses/query-keys";
import type { ExpenseFormHeader, ExpenseLineDraft } from "@/lib/expenses/types";
import {
  ArrowRight,
  CircleDollarSign,
  Coins,
  FileCheck2,
  FileText,
  Landmark,
  Plus,
  Send,
  Trash2,
  Wallet,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";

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

const selectClass =
  "h-10 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-xs font-semibold text-foreground transition focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20";

export function ExpenseCreatePage({ initialCategoryId }: { initialCategoryId?: string }) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const navigate = useNavigate();
  const { hasRole, isPlatformSuperadmin } = useAuth();
  const mutations = useExpenseMutations();
  const lookups = useExpenseLookups();
  const { currencySymbol } = useCompanyCurrency();
  const canDirectApproveAndPost = hasRole("owner") || hasRole("manager") || isPlatformSuperadmin;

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
  const [accountLabel, setAccountLabel] = useState("");

  /*
   * إصلاح التزامن: كان `paymentMethod` يُرسل منفصلًا عن `settlement` فيحدث أن
   * المستخدم يختار البنك ثم يذهب `paymentMethod` = cash من القيمة القديمة.
   * الآن حالة واحدة: `settlement` هي المصدر، و`paymentMethod` مُشتقة منها.
   */
  const effectiveMethod = settlement.paymentMethodId || settlement.method || paymentMethod;
  const amountInputRef = useRef<HTMLInputElement>(null);
  const idempotencyKeyRef = useRef(createRequestKey());

  useEffect(() => {
    const handle = setTimeout(() => amountInputRef.current?.focus(), 100);
    return () => clearTimeout(handle);
  }, []);

  const primaryLine = lines[0] ?? blankLine();
  const enteredAmount = useMemo(
    () => roundMoney(lines.reduce((sum, line) => sum + (lineGross(line) ?? 0), 0)),
    [lines],
  );

  const availableCategories = useMemo(() => {
    const categories = (lookups.data?.categories ?? [])
      .filter(
        (category) =>
          category.account_costing_scope == null ||
          category.account_costing_scope === "GENERAL" ||
          category.account_costing_scope === "MILLING_SERVICE" ||
          category.id === primaryLine.category_id,
      )
      .sort((a, b) => Number(Boolean(b.account_id)) - Number(Boolean(a.account_id)));
    const seen = new Set<string>();
    const result: typeof categories = [];
    for (const category of categories) {
      const label = (ar ? category.name_ar || category.name : category.name || "")
        .trim()
        .toLocaleLowerCase();
      const key = label || category.id;
      if (!seen.has(key) || category.id === primaryLine.category_id) {
        seen.add(key);
        result.push(category);
      }
    }
    return result;
  }, [lookups.data?.categories, ar, primaryLine.category_id]);

  const selectedCategory = useMemo(() => {
    return lookups.data?.categories?.find((c) => c.id === primaryLine.category_id);
  }, [lookups.data?.categories, primaryLine.category_id]);

  const selectedCategoryName = selectedCategory
    ? ar
      ? selectedCategory.name_ar || selectedCategory.name
      : selectedCategory.name
    : "";

  const setHeaderField = useCallback(
    <K extends keyof ExpenseFormHeader>(key: K, value: ExpenseFormHeader[K]) => {
      setHeader((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const updateAmount = (val: string, index = 0) => {
    setLines((prev) =>
      prev.map((line, i) => (i === index ? { ...line, unit_price: val, quantity: "1" } : line)),
    );
  };

  const updateCategory = (catId: string, index = 0) => {
    setLines((prev) =>
      prev.map((line, i) => (i === index ? { ...line, category_id: catId } : line)),
    );

    // الملء التلقائي للبيان من التصنيف: فقط للبند الأول وعندما يكون البيان فارغًا.
    if (index === 0 && !header.description.trim()) {
      const cat = lookups.data?.categories?.find((c) => c.id === catId);
      if (cat) {
        const catName = ar ? cat.name_ar || cat.name : cat.name;
        setHeader((h) => ({ ...h, description: catName }));
      }
    }
  };

  const updateLineDescription = (desc: string, index: number) => {
    setLines((prev) =>
      prev.map((line, i) => (i === index ? { ...line, description: desc } : line)),
    );
  };

  const addLine = () => {
    setLines((prev) => [...prev, blankLine({ category_id: prev[0]?.category_id ?? "" })]);
  };

  const removeLine = (index: number) => {
    setLines((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
  };

  const updateDescription = (desc: string) => {
    setHeaderField("description", desc);
    // البيان العام يُعكس على السطر الأول فقط (باقي الأسطر لها بياناتها الخاصة).
    setLines((prev) => prev.map((line, i) => (i === 0 ? { ...line, description: desc } : line)));
  };

  const validation = useMemo(() => {
    const errors: Record<string, string> = {};

    if (!header.expense_date) {
      errors.expense_date = ar ? "تاريخ المصروف مطلوب" : "Expense date is required";
    }

    if (enteredAmount <= 0) {
      errors.amount = ar ? "يرجى إدخال مبلغ المصروف" : "Please enter the expense amount";
    }

    // كل سطر له مبلغ يجب أن يحمل تصنيفًا؛ السطر الفارغ يُتجاهل عند الترحيل.
    const hasMissingCategory = lines.some(
      (line) => (lineGross(line) ?? 0) > 0 && !line.category_id,
    );
    if (!primaryLine.category_id || hasMissingCategory) {
      errors.category = ar ? "يرجى اختيار تصنيف لكل بند" : "Select a category for every line";
    }

    if (!header.description.trim() && !lines.some((line) => line.description.trim())) {
      errors.description = ar ? "يرجى كتابة بيان مختصر للمصروف" : "A brief description is required";
    }

    return {
      valid: Object.keys(errors).length === 0,
      errors,
    };
  }, [header.expense_date, header.description, enteredAmount, primaryLine.category_id, lines, ar]);

  const buildLinePayload = (): ExpenseLineInput[] => {
    return lines
      .map((line) => {
        const qty = parseAmount(line.quantity || "1");
        const price = parseAmount(line.unit_price || "0");
        if (!qty.ok || !price.ok) return null;
        if (roundMoney(qty.value * price.value) <= 0) return null;

        return {
          description: line.description || header.description || null,
          // كل سطر يحمل تصنيفه الخاص؛ لا وراثة من السطر الأول.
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
  };

  async function handleSave(action: "direct" | "submit" | "draft") {
    if (!validation.valid) {
      const first = Object.values(validation.errors)[0];
      toast.error(first);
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
      const unmappedCategory = payloadLines.some((line) => {
        const category = lookups.data?.categories.find((item) => item.id === line.category_id);
        return !category?.account_id;
      });
      if (unmappedCategory) {
        toast.error(
          ar
            ? "اربط تصنيف المصروف بحساب نشط في دليل الحسابات قبل الترحيل المباشر، أو أرسله للاعتماد."
            : "Map category to an active account before posting directly.",
        );
        return;
      }
    }

    const payload = {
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
      description: header.description || null,
      note: header.note || null,
      tax_mode: "NONE" as const,
      tax_recoverable: false,
    };

    try {
      const created = await mutations.create.mutateAsync({
        ...payload,
        submit: isSubmitForApproval,
        idempotency_key: idempotencyKeyRef.current,
      });

      if (isDirectPost && created?.id && created.status === "DRAFT") {
        const approved = await mutations.decide.mutateAsync({
          id: created.id,
          approve: true,
          version: created.version,
          reason: ar ? "صرف واعتماد مباشر بصلاحية الإدارة" : "Direct approval by management",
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
          accountLabel: accountLabel || null,
          paymentDate: header.expense_date,
          referenceNo: settlement.reference || null,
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

  const isBusy = mutations.isBusy;

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-4">
      <PageHeader
        title={ar ? "مصروف جديد" : "New expense"}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link
              to="/expenses"
              search={{
                create: false,
                costCenterId: undefined,
                categoryId: undefined,
                section: undefined,
              }}
            >
              <ArrowRight className="me-1.5 size-4 rtl:rotate-180" />
              {ar ? "السجل" : "Register"}
            </Link>
          </Button>
        }
      />

      {/* ─── تخطيط أفقي وعمودي منظم شاشتين (مثل نقطة البيع واستلام أمانة) ─── */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* ── العمود الأيمن: بيانات المصروف الأساسية (7 أعمدة) ── */}
        <div className="space-y-4 lg:col-span-7">
          <div className="rounded-2xl border border-border/70 bg-card p-5 shadow-xs space-y-4">
            <div className="flex items-center gap-2 border-b border-border/50 pb-3">
              <Coins className="size-4 text-primary" />
              <h3 className="text-sm font-bold text-foreground">
                {ar ? "تفاصيل المصروف والمبلغ" : "Expense Details"}
              </h3>
            </div>

            {/* بنود المصروف — قابلة للتكرار (سلة): تصنيف + مبلغ + بيان لكل سطر */}
            <div className="space-y-2.5">
              {lines.map((line, index) => {
                const category = lookups.data?.categories?.find((c) => c.id === line.category_id);
                const accountLabel = category?.account_code
                  ? `${category.account_code}${category.account_name_ar ? ` · ${category.account_name_ar}` : ""}`
                  : null;
                return (
                  <div
                    key={line.key}
                    className="rounded-xl border border-border/60 bg-surface/40 p-2.5"
                  >
                    <div className="grid items-start gap-2.5 sm:grid-cols-[minmax(0,1fr)_150px_auto]">
                      <div>
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-foreground">
                            {ar ? `البند ${index + 1}` : `Line ${index + 1}`}
                          </span>
                          {accountLabel ? (
                            <span className="inline-flex items-center gap-1 truncate text-[10px] text-muted-foreground">
                              <Landmark className="size-3 shrink-0 text-primary" />
                              {accountLabel}
                            </span>
                          ) : line.category_id ? (
                            <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                              {ar ? "غير مربوط بحساب" : "No account"}
                            </span>
                          ) : null}
                        </div>
                        <ExpenseCategoryPicker
                          categories={availableCategories}
                          value={line.category_id}
                          onChange={(value) => updateCategory(value, index)}
                          lang={lang}
                          label={ar ? "تصنيف البند" : "Line category"}
                          emptyLabel={ar ? "اختر التصنيف..." : "Select category..."}
                          loading={lookups.isLoading}
                          error={Boolean(lookups.error)}
                          onRetry={() => void lookups.refetch()}
                          invalid={Boolean(validation.errors.category) && !line.category_id}
                        />
                      </div>

                      <div>
                        <span className="mb-1 block text-[11px] font-bold text-foreground">
                          {ar ? `المبلغ (${currencySymbol})` : `Amount (${currencySymbol})`}
                        </span>
                        <AmountInput
                          ref={index === 0 ? amountInputRef : undefined}
                          label={ar ? "مبلغ البند" : "Line amount"}
                          dir={ar ? "rtl" : "ltr"}
                          value={line.unit_price}
                          onValueChange={(value) => updateAmount(value, index)}
                          placeholder="0"
                          className={cn(
                            POS_FIELD_EMPHASIS_CLASS,
                            "h-10 w-full rounded-xl px-3 text-sm font-bold",
                          )}
                        />
                      </div>

                      <div className="flex items-end pb-0.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={lines.length <= 1}
                          onClick={() => removeLine(index)}
                          aria-label={ar ? "حذف البند" : "Remove line"}
                          className="size-10 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </div>

                    <FieldInput
                      value={line.description}
                      onValueChange={(value) => updateLineDescription(value, index)}
                      placeholder={ar ? "بيان هذا البند (اختياري)" : "Line description (optional)"}
                      className="mt-2 text-xs"
                    />
                  </div>
                );
              })}

              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addLine}
                  className="rounded-xl"
                >
                  <Plus className="me-1.5 size-4" />
                  {ar ? "إضافة بند" : "Add line"}
                </Button>
                {lines.length > 1 ? (
                  <span className="text-xs font-semibold text-muted-foreground">
                    {ar ? "الإجمالي" : "Total"}:{" "}
                    <span className="font-mono text-foreground">
                      {toSystemDigits(money(enteredAmount))}
                    </span>
                  </span>
                ) : null}
              </div>
              {validation.errors.category ? (
                <p className="text-[11px] font-semibold text-destructive">
                  {validation.errors.category}
                </p>
              ) : null}
              {validation.errors.amount ? (
                <p className="text-[11px] font-semibold text-destructive">
                  {validation.errors.amount}
                </p>
              ) : null}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {/* تاريخ المصروف */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-foreground">
                  {ar ? "تاريخ المصروف *" : "Expense Date *"}
                </label>
                <PosDatePicker
                  value={header.expense_date}
                  onChange={(val) => setHeaderField("expense_date", val)}
                  lang={lang}
                  label={ar ? "تاريخ المصروف" : "Expense date"}
                  className="w-full"
                  controlClassName="h-10"
                />
                {validation.errors.expense_date && (
                  <span className="mt-1 block text-[11px] font-semibold text-destructive">
                    {validation.errors.expense_date}
                  </span>
                )}
              </div>
            </div>

            {/* البيان / الوصف */}
            <div>
              <label className="mb-1.5 block text-xs font-bold text-foreground">
                {ar ? "البيان / الوصف *" : "Description / Memo *"}
              </label>
              <FieldInput
                value={header.description}
                onValueChange={updateDescription}
                placeholder={
                  ar
                    ? "مثال: فاتورة كهرباء المطحنة، صيانة الآلات، مواد تغليف وتعبئة..."
                    : "e.g. Electricity bill, maintenance, packaging..."
                }
              />
              {validation.errors.description && (
                <span className="mt-1 block text-[11px] font-semibold text-destructive">
                  {validation.errors.description}
                </span>
              )}
            </div>

            {/* خيارات اختيارية (المستودع وملاحظات إضافية) */}
            <div className="grid gap-4 pt-2 border-t border-border/40 sm:grid-cols-2">
              {(lookups.data?.warehouses?.length ?? 0) > 1 ? (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                    {ar ? "المستودع (اختياري)" : "Warehouse (Optional)"}
                  </label>
                  <select
                    value={header.warehouse_id}
                    onChange={(e) => setHeaderField("warehouse_id", e.target.value)}
                    className={selectClass}
                  >
                    <option value="">{ar ? "بدون تحديد مستودع" : "No warehouse"}</option>
                    {(lookups.data?.warehouses ?? []).map((w) => (
                      <option key={w.id} value={w.id}>
                        {ar ? w.name_ar || w.name : w.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                  {ar ? "ملاحظة أو رقم إيصال المرفق" : "Receipt / Note (Optional)"}
                </label>
                <FieldInput
                  value={header.note}
                  onValueChange={(val) => setHeaderField("note", val)}
                  placeholder={ar ? "رقم الفاتورة الورقية أو الإيصال..." : "Receipt no..."}
                />
              </div>
            </div>
          </div>
        </div>

        {/* ── العمود الأيسر: مصدر الصرف والملخص والأزرار (5 أعمدة) ── */}
        <div className="space-y-4 lg:col-span-5">
          {/* بطاقة مصدر الدفع */}
          <div className="rounded-2xl border border-border/70 bg-card p-5 shadow-xs space-y-4">
            <div className="flex items-center gap-2 border-b border-border/50 pb-3">
              <Wallet className="size-4 text-emerald-500" />
              <h3 className="text-sm font-bold text-foreground">
                {ar ? "طريقة الخصم والوعاء المالي" : "Payment Method & Source"}
              </h3>
            </div>

            <div className="space-y-2">
              <DynamicPaymentSelector
                context="expenses"
                value={paymentMethod}
                onChange={setPaymentMethod}
                settlement={settlement}
                onSettlementChange={(s) => {
                  setSettlement(s);
                  // توحيد المصدر: نحدّث paymentMethod من الاختيار الفعلي كي لا يذهب
                  // «cash» القديم عند اختيار البنك. هذا هو أصل مشكلة «أحدد نقداً ثم يتغير».
                  if (s.paymentMethodId) setPaymentMethod(s.paymentMethodId);
                  if (s.chartAccountId) setAccountId(s.chartAccountId);
                }}
                includeCredit={false}
              />
            </div>
          </div>

          {/* بطاقة الملخص والأزرار */}
          <div className="rounded-2xl border border-border/70 bg-card p-5 shadow-xs space-y-4">
            <div className="flex items-center gap-2 border-b border-border/50 pb-3">
              <FileCheck2 className="size-4 text-primary" />
              <h3 className="text-sm font-bold text-foreground">
                {ar ? "ملخص العملية والتأكيد" : "Summary & Action"}
              </h3>
            </div>

            {/* إجمالي المبلغ البارز */}
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 text-center">
              <span className="block text-xs font-semibold text-muted-foreground">
                {ar ? "إجمالي المبلغ المطلوب صرفه" : "Total Amount to Disburse"}
              </span>
              <span className="mt-1 block font-mono text-3xl font-black tabular-nums text-primary">
                {toSystemDigits(money(enteredAmount))}
              </span>
            </div>

            {/* أسطر ملخص تفصيلية */}
            <div className="space-y-2 rounded-xl border border-border/50 bg-muted/20 p-3 text-xs">
              <div className="flex justify-between items-center text-muted-foreground">
                <span>{ar ? "التصنيف:" : "Category:"}</span>
                <span className="font-semibold text-foreground truncate max-w-[180px]">
                  {selectedCategoryName || "—"}
                </span>
              </div>
              <div className="flex justify-between items-center text-muted-foreground">
                <span>{ar ? "طريقة الصرف:" : "Payment:"}</span>
                <span className="font-semibold text-foreground">
                  {paymentMethodLabel(effectiveMethod, ar ? "ar" : "en")}
                </span>
              </div>
              <div className="flex justify-between items-center text-muted-foreground">
                <span>{ar ? "التاريخ:" : "Date:"}</span>
                <span className="font-semibold text-foreground font-mono">
                  {header.expense_date}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── شريط القرار الثابت أسفل الشاشة — زر أساسي واحد، مثل بقية شاشات النظام ── */}
      <div className="sticky bottom-0 z-20 -mx-4 mt-4 border-t border-border/60 bg-card/95 px-4 py-3 shadow-[0_-4px_16px_oklch(0_0_0/0.06)] backdrop-blur-xl sm:mx-0 sm:rounded-2xl sm:border">
        <div className="mx-auto flex max-w-6xl flex-col-reverse items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center justify-between gap-3 sm:justify-start">
            <span className="text-xs font-semibold text-muted-foreground">
              {ar ? "الإجمالي:" : "Total:"}
            </span>
            <span className="font-mono text-xl font-black tabular-nums text-primary">
              {toSystemDigits(money(enteredAmount))}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isBusy}
              onClick={() => handleSave("draft")}
            >
              <FileText className="me-1.5 size-3.5" />
              {ar ? "مسودة" : "Draft"}
            </Button>

            {canDirectApproveAndPost ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => handleSave("submit")}
                >
                  <Send className="me-1.5 size-3.5" />
                  {ar ? "إرسال للاعتماد" : "Submit"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => handleSave("direct")}
                  className="bg-emerald-600 font-bold text-white hover:bg-emerald-700"
                >
                  <CircleDollarSign className="me-1.5 size-3.5" />
                  {ar ? "اعتماد وصرف" : "Approve & disburse"}
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={isBusy}
                onClick={() => handleSave("submit")}
                className="font-bold"
              >
                <Send className="me-1.5 size-3.5" />
                {ar ? "إرسال للاعتماد" : "Submit for approval"}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
