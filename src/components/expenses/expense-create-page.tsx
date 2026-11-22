/**
 * Expense Create Page — Standardized 2-Column Responsive Layout.
 *
 * Designed like the POS and Custody interfaces:
 * - Right column: Core expense details (Simple financial amount, category picker, cost center, memo, date).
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
  Send,
  Tags,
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

export function ExpenseCreatePage({
  initialCostCenterId,
  initialCategoryId,
}: {
  initialCostCenterId?: string;
  initialCategoryId?: string;
}) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const navigate = useNavigate();
  const { hasRole, isPlatformSuperadmin } = useAuth();
  const mutations = useExpenseMutations();
  const lookups = useExpenseLookups();
  const { currencySymbol } = useCompanyCurrency();
  const canDirectApproveAndPost = hasRole("owner") || hasRole("manager") || isPlatformSuperadmin;

  const [header, setHeader] = useState<ExpenseFormHeader>(() => ({
    ...blankHeader(),
    cost_center_id: initialCostCenterId ?? "",
  }));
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
  const amountInputRef = useRef<HTMLInputElement>(null);
  const idempotencyKeyRef = useRef(createRequestKey());

  useEffect(() => {
    const handle = setTimeout(() => amountInputRef.current?.focus(), 100);
    return () => clearTimeout(handle);
  }, []);

  const primaryLine = lines[0] ?? blankLine();
  const enteredAmount = lineGross(primaryLine) ?? 0;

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
  }, [lookups.data?.categories, initialCostCenterId, ar, primaryLine.category_id]);

  const selectedCategory = useMemo(() => {
    return lookups.data?.categories?.find((c) => c.id === primaryLine.category_id);
  }, [lookups.data?.categories, primaryLine.category_id]);

  const selectedCategoryName = selectedCategory
    ? ar
      ? selectedCategory.name_ar || selectedCategory.name
      : selectedCategory.name
    : "";
  const selectedAccountLabel = selectedCategory?.account_code
    ? `${selectedCategory.account_code}${selectedCategory.account_name_ar ? ` · ${selectedCategory.account_name_ar}` : ""}`
    : null;

  const selectedCostCenter = useMemo(() => {
    return lookups.data?.cost_centers?.find((cc) => cc.id === header.cost_center_id);
  }, [lookups.data?.cost_centers, header.cost_center_id]);

  const setHeaderField = useCallback(
    <K extends keyof ExpenseFormHeader>(key: K, value: ExpenseFormHeader[K]) => {
      setHeader((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const updateAmount = (val: string) => {
    setLines((prev) => [
      {
        ...prev[0],
        unit_price: val,
        quantity: "1",
      },
      ...prev.slice(1),
    ]);
  };

  const updateCategory = (catId: string) => {
    setLines((prev) => [
      {
        ...prev[0],
        category_id: catId,
      },
      ...prev.slice(1),
    ]);

    if (!header.description.trim()) {
      const cat = lookups.data?.categories?.find((c) => c.id === catId);
      if (cat) {
        const catName = ar ? cat.name_ar || cat.name : cat.name;
        setHeader((h) => ({ ...h, description: catName }));
      }
    }
  };

  const updateDescription = (desc: string) => {
    setHeaderField("description", desc);
    setLines((prev) => [
      {
        ...prev[0],
        description: desc,
      },
      ...prev.slice(1),
    ]);
  };

  const validation = useMemo(() => {
    const errors: Record<string, string> = {};

    if (!header.expense_date) {
      errors.expense_date = ar ? "تاريخ المصروف مطلوب" : "Expense date is required";
    }

    if (enteredAmount <= 0) {
      errors.amount = ar ? "يرجى إدخال مبلغ المصروف" : "Please enter the expense amount";
    }

    if (!primaryLine.category_id) {
      errors.category = ar ? "يرجى اختيار تصنيف المصروف" : "Select an expense category";
    }

    if (!header.description.trim()) {
      errors.description = ar ? "يرجى كتابة بيان مختصر للمصروف" : "A brief description is required";
    }

    return {
      valid: Object.keys(errors).length === 0,
      errors,
    };
  }, [header.expense_date, header.description, enteredAmount, primaryLine.category_id, ar]);

  const buildLinePayload = (): ExpenseLineInput[] => {
    return lines
      .map((line) => {
        const qty = parseAmount(line.quantity || "1");
        const price = parseAmount(line.unit_price || "0");
        if (!qty.ok || !price.ok) return null;
        if (roundMoney(qty.value * price.value) <= 0) return null;

        return {
          description: line.description || header.description || null,
          category_id: line.category_id || primaryLine.category_id || null,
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
          paymentMethod: settlement.paymentMethodId || paymentMethod || "cash",
          paymentMethodId: settlement.paymentMethodId || paymentMethod || "cash",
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
    <div className="mx-auto max-w-6xl space-y-5 pb-16">
      <PageHeader
        title={ar ? "تسجيل مصروف جديد" : "Record New Expense"}
        subtitle={
          ar
            ? "تسجيل سند صرف نقدي أو بنكي لمصروفات التشغيل والخدمات."
            : "Record operational expenses and cash disbursements."
        }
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
              {ar ? "العودة للسجل" : "Back to register"}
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

            {/* تصنيف المصروف ومبلغ المصروف في نفس الصف بتصميم نقطة البيع */}
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 flex items-center justify-between gap-2 text-xs font-bold text-foreground">
                  <span className="flex items-center gap-1.5">
                    <Tags className="size-3.5 text-primary/80" />
                    {ar ? "بند / تصنيف المصروف *" : "Expense Category *"}
                  </span>
                  {validation.errors.category ? (
                    <span className="text-[11px] font-semibold text-destructive">
                      {validation.errors.category}
                    </span>
                  ) : null}
                </label>
                <ExpenseCategoryPicker
                  categories={availableCategories}
                  value={primaryLine.category_id}
                  onChange={updateCategory}
                  lang={lang}
                  label={ar ? "بند / تصنيف المصروف" : "Expense Category"}
                  emptyLabel={ar ? "اختر تصنيف المصروف..." : "Select expense category..."}
                  loading={lookups.isLoading}
                  error={Boolean(lookups.error)}
                  onRetry={() => {
                    void lookups.refetch();
                  }}
                  invalid={Boolean(validation.errors.category)}
                />
                {primaryLine.category_id && selectedAccountLabel ? (
                  <span className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Landmark className="size-3 shrink-0 text-primary" />
                    <span className="truncate">
                      {ar
                        ? `الحساب المحاسبي: ${selectedAccountLabel}`
                        : `Linked account: ${selectedAccountLabel}`}
                    </span>
                  </span>
                ) : null}
                {primaryLine.category_id && !selectedAccountLabel ? (
                  <span className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400">
                    {ar
                      ? "هذا البند غير مربوط بحساب مصروف نشط"
                      : "No active expense account mapped"}
                  </span>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor="expense-amount"
                  className="mb-1.5 flex items-center justify-between gap-2 text-xs font-bold text-foreground"
                >
                  <span className="flex items-center gap-1.5 text-primary">
                    <Wallet className="size-3.5" />
                    {ar
                      ? `مبلغ المصروف (${currencySymbol}) *`
                      : `Expense Amount (${currencySymbol}) *`}
                  </span>
                  {validation.errors.amount ? (
                    <span className="text-[11px] font-semibold text-destructive">
                      {validation.errors.amount}
                    </span>
                  ) : null}
                </label>
                <AmountInput
                  ref={amountInputRef}
                  id="expense-amount"
                  label={ar ? "مبلغ المصروف" : "Expense Amount"}
                  dir={ar ? "rtl" : "ltr"}
                  value={primaryLine.unit_price}
                  onValueChange={updateAmount}
                  invalid={Boolean(validation.errors.amount)}
                  data-form-nav
                  placeholder="0"
                  className={cn(
                    POS_FIELD_EMPHASIS_CLASS,
                    "h-10 w-full rounded-2xl px-3.5 text-sm font-bold",
                  )}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {/* مركز التكلفة */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-foreground">
                  {ar ? "مركز التكلفة" : "Cost Center"}
                </label>
                <select
                  value={header.cost_center_id}
                  onChange={(e) => setHeaderField("cost_center_id", e.target.value)}
                  className={selectClass}
                >
                  <option value="">{ar ? "بدون مركز تكلفة (عام)" : "General (No center)"}</option>
                  {(lookups.data?.cost_centers ?? []).map((cc) => (
                    <option key={cc.id} value={cc.id}>
                      {ar ? cc.name_ar || cc.name : cc.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* تاريخ المصروف */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-foreground">
                  {ar ? "تاريخ المصروف *" : "Expense Date *"}
                </label>
                <FieldInput
                  type="date"
                  value={header.expense_date}
                  onValueChange={(val) => setHeaderField("expense_date", val)}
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
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                  {ar ? "المستودع / الفرع (اختياري)" : "Warehouse (Optional)"}
                </label>
                <select
                  value={header.warehouse_id}
                  onChange={(e) => setHeaderField("warehouse_id", e.target.value)}
                  className={selectClass}
                >
                  <option value="">{ar ? "بدون تحديد مستودع" : "None"}</option>
                  {(lookups.data?.warehouses ?? []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {ar ? w.name_ar || w.name : w.name}
                    </option>
                  ))}
                </select>
              </div>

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
                <span>{ar ? "مركز التكلفة:" : "Cost Center:"}</span>
                <span className="font-semibold text-foreground">
                  {selectedCostCenter
                    ? ar
                      ? selectedCostCenter.name_ar || selectedCostCenter.name
                      : selectedCostCenter.name
                    : ar
                      ? "عام"
                      : "General"}
                </span>
              </div>
              <div className="flex justify-between items-center text-muted-foreground">
                <span>{ar ? "طريقة الصرف:" : "Payment:"}</span>
                <span className="font-semibold text-foreground">
                  {paymentMethodLabel(
                    settlement.paymentMethodId || settlement.method || "cash",
                    ar ? "ar" : "en",
                  )}
                </span>
              </div>
            </div>

            {/* أزرار الإجراءات */}
            <div className="space-y-2.5 pt-2">
              {canDirectApproveAndPost && (
                <Button
                  type="button"
                  size="lg"
                  disabled={isBusy}
                  onClick={() => handleSave("direct")}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold h-11"
                >
                  <CircleDollarSign className="me-2 size-4" />
                  {ar ? "اعتماد وصرف مباشر الآن" : "Direct Approve & Disburse"}
                </Button>
              )}

              <Button
                type="button"
                variant={canDirectApproveAndPost ? "outline" : "default"}
                size="lg"
                disabled={isBusy}
                onClick={() => handleSave("submit")}
                className="w-full font-bold h-11"
              >
                <Send className="me-2 size-4" />
                {ar ? "إرسال للاعتماد" : "Submit for Approval"}
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isBusy}
                onClick={() => handleSave("draft")}
                className="w-full text-xs text-muted-foreground hover:text-foreground"
              >
                <FileText className="me-1.5 size-3.5" />
                {ar ? "حفظ كمسودة للمراجعة لاحقاً" : "Save as Draft"}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
