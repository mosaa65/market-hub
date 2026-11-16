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
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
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
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  Coins,
  FileCheck2,
  FileText,
  Landmark,
  Layers,
  Search,
  Send,
  Tag,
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
      .filter((category) => !initialCostCenterId || category.production_cost_eligible)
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
            <Link to="/expenses">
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

            {/* حقل المبلغ المالي القياسي */}
            <div>
              <label className="mb-1.5 flex items-center justify-between text-xs font-bold text-foreground">
                <span>{ar ? "مبلغ المصروف المطلوب صرفه *" : "Expense Amount *"}</span>
                {validation.errors.amount && (
                  <span className="text-[11px] font-semibold text-destructive">
                    {validation.errors.amount}
                  </span>
                )}
              </label>
              <div className="relative flex items-center">
                <input
                  ref={amountInputRef}
                  type="number"
                  step="any"
                  min="0"
                  value={primaryLine.unit_price}
                  onChange={(e) => updateAmount(e.target.value)}
                  placeholder="0.00"
                  className="h-12 w-full rounded-xl border border-input bg-background pe-12 ps-4 font-mono text-xl font-bold tabular-nums text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                  dir="ltr"
                />
                <span className="pointer-events-none absolute end-3 select-none text-xs font-bold text-muted-foreground">
                  {ar ? "ريال" : "YER"}
                </span>
              </div>
            </div>

            {/* تصنيف وبند المصروف من دليل الحسابات */}
            <CategoryPicker
              categories={availableCategories}
              value={primaryLine.category_id}
              onSelect={updateCategory}
              disabled={lookups.isLoading || Boolean(lookups.error)}
              loading={lookups.isLoading}
              error={Boolean(lookups.error)}
              onRetry={lookups.refetch}
              errorText={validation.errors.category}
              selectedName={selectedCategoryName}
              accountLabel={selectedAccountLabel}
            />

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
                  {selectedCostCenter ? (ar ? selectedCostCenter.name_ar || selectedCostCenter.name : selectedCostCenter.name) : (ar ? "عام" : "General")}
                </span>
              </div>
              <div className="flex justify-between items-center text-muted-foreground">
                <span>{ar ? "طريقة الصرف:" : "Payment:"}</span>
                <span className="font-semibold text-foreground">
                  {settlement.paymentMethodId === "cash"
                    ? ar ? "نقداً" : "Cash"
                    : settlement.paymentMethodId === "bank"
                      ? ar ? "تحويل بنكي" : "Bank Transfer"
                      : settlement.paymentMethodId}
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

/**
 * CategoryPicker — قائمة اختيار بند المصروف بأسلوب قائمة مرتبة وبها بحث وأيقونات:
 * تعرض حساب الدفتر المرتبط به مباشرة (مثل 5316 · مواد تعبئة وتغليف).
 */
function CategoryPicker({
  categories,
  value,
  onSelect,
  disabled,
  loading,
  error,
  onRetry,
  errorText,
  selectedName,
  accountLabel,
}: {
  categories: ExpenseLookupCategory[];
  value: string;
  onSelect: (id: string) => void;
  disabled?: boolean;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  errorText?: string;
  selectedName?: string;
  accountLabel?: string | null;
}) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return categories;
    return categories.filter((cat) => {
      const name = (ar ? cat.name_ar || cat.name : cat.name || "").toLocaleLowerCase();
      const code = (cat.account_code ?? "").toLocaleLowerCase();
      return name.includes(q) || code.includes(q);
    });
  }, [categories, query, ar]);

  return (
    <div>
      <label className="mb-1.5 block text-xs font-bold text-foreground">
        {ar ? "بند / تصنيف المصروف *" : "Expense Category / Item *"}
      </label>

      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className={cn(selectClass, "flex items-center justify-between text-start")}
      >
        <span className={cn("truncate", !value && "font-normal text-muted-foreground")}>
          {loading
            ? ar
              ? "جارٍ تحميل البنود…"
              : "Loading items…"
            : error
              ? ar
                ? "تعذر تحميل التصنيفات"
                : "Categories unavailable"
              : value
                ? selectedName
                : ar
                  ? "اختر بند المصروف…"
                  : "Choose an expense item…"}
        </span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </button>

      {open && !disabled && (
        <div className="mt-2 rounded-2xl border border-border/70 bg-card/95 shadow-md">
          <div className="flex items-center gap-2 border-b border-border/50 px-3 py-2">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={ar ? "ابحث باسم البند أو رمز الحساب (مثال: تعبئة، 5316)…" : "Search item or account code…"}
              className="h-8 w-full bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
            />
            {value ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  onSelect("");
                  setQuery("");
                }}
                className="h-7 shrink-0 rounded-lg px-2 text-[11px]"
              >
                {ar ? "مسح" : "Clear"}
              </Button>
            ) : null}
          </div>
          <div className="max-h-64 overflow-y-auto p-1.5">
            {error ? (
              <div className="flex items-center justify-between gap-2 px-3 py-3 text-xs text-destructive">
                <span>{ar ? "تعذر تحميل البنود." : "Could not load items."}</span>
                {onRetry ? (
                  <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                    {ar ? "إعادة المحاولة" : "Retry"}
                  </Button>
                ) : null}
              </div>
            ) : loading ? (
              <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                {ar ? "جارٍ التحميل…" : "Loading…"}
              </p>
            ) : filtered.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                {ar ? "لا توجد بنود مطابقة." : "No matching items."}
              </p>
            ) : (
              filtered.map((cat) => {
                const name = ar ? cat.name_ar || cat.name : cat.name;
                const active = cat.id === value;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      onSelect(cat.id);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-start transition",
                      active ? "bg-primary/10 ring-1 ring-primary/25" : "hover:bg-muted/60",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          "grid size-8 shrink-0 place-items-center rounded-lg",
                          active
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        <Tag className="size-3.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-bold text-foreground">
                          {name}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {cat.account_code
                            ? `${cat.account_code}${cat.account_name_ar ? ` · ${cat.account_name_ar}` : ""}`
                            : ar
                              ? "غير مربوط بحساب — يلزم ربطه من الإعدادات"
                              : "No account mapped — link it in setup"}
                        </span>
                      </span>
                    </span>
                    {active ? <CheckCircle2 className="size-4 shrink-0 text-primary" /> : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {errorText ? (
        <span className="mt-1 block text-[11px] font-semibold text-destructive">{errorText}</span>
      ) : null}
      {value && accountLabel ? (
        <span className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <Landmark className="size-3 text-primary" />
          {ar ? `الحساب المحاسبي المرتبط: ${accountLabel}` : `Linked account: ${accountLabel}`}
        </span>
      ) : null}
      {value && !accountLabel ? (
        <span className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400">
          {ar ? "⚠️ هذا البند غير مربوط بحساب مصروف نشط" : "No expense account is mapped"}
        </span>
      ) : null}
    </div>
  );
}
