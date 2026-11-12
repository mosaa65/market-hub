import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FieldInput } from "@/components/ui/input";
import { AmountInput } from "@/components/ui/amount-input";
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
  ExpensePayeeType,
} from "@/lib/expenses/types";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Clock,
  Coins,
  Landmark,
  Search,
  Sparkles,
  Tag,
  Wallet,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";

type ExpenseOperationMode = "CASH_PAYMENT" | "ACCRUAL_INVOICE";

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

function toNumberOrNull(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

const selectClass =
  "h-11 w-full min-w-0 rounded-xl border border-input bg-surface px-3 text-sm font-semibold text-foreground transition focus:border-primary/60 focus:outline-none focus:ring-4 focus:ring-primary/10";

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

  const [opMode, setOpMode] = useState<ExpenseOperationMode>("CASH_PAYMENT");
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
  const [showAdvanced, setShowAdvanced] = useState(Boolean(initialCostCenterId));
  const amountInputRef = useRef<HTMLInputElement>(null);
  const idempotencyKeyRef = useRef(createRequestKey());

  const [ownerDraftOverride, setOwnerDraftOverride] = useState(false);
  const [ownerDraftReason, setOwnerDraftReason] = useState("");

  useEffect(() => {
    const handle = setTimeout(() => amountInputRef.current?.focus(), 100);
    return () => clearTimeout(handle);
  }, []);

  const storeEmployees = useMemo(() => {
    return lookups.data?.employees ?? [];
  }, [lookups.data?.employees]);

  const primaryLine = lines[0] ?? blankLine();
  const enteredAmount = lineGross(primaryLine) ?? 0;
  const enteredTaxRate = parseAmount(primaryLine.tax_rate || "0");
  const numAmount =
    header.tax_mode === "EXCLUSIVE" && enteredTaxRate.ok
      ? roundMoney(enteredAmount * (1 + enteredTaxRate.value / 100))
      : enteredAmount;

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

  const selectedSupplier = useMemo(() => {
    return lookups.data?.suppliers?.find((s) => s.id === header.supplier_id);
  }, [lookups.data?.suppliers, header.supplier_id]);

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

    if (numAmount <= 0) {
      errors.amount = ar ? "يرجى إدخال مبلغ المصروف" : "Please enter the expense amount";
    }
    if (!enteredTaxRate.ok || enteredTaxRate.value > 100) {
      errors.tax_rate = ar ? "أدخل نسبة ضريبة بين 0 و100" : "Enter a tax rate from 0 to 100";
    }
    if (header.tax_mode === "NONE" && enteredTaxRate.ok && enteredTaxRate.value > 0) {
      errors.tax_rate = ar
        ? "اختر معالجة ضريبية أو صفّر نسبة الضريبة"
        : "Choose a tax treatment or clear the tax rate";
    }

    if (!primaryLine.category_id) {
      errors.category = ar ? "يرجى اختيار بند/تصنيف المصروف" : "Please choose expense category";
    }

    if (!header.description?.trim()) {
      errors.description = ar ? "يرجى كتابة بيان أو وصف المصروف" : "Please enter a description";
    }

    if (opMode === "ACCRUAL_INVOICE") {
      if (!header.supplier_id) {
        errors.supplier_id = ar
          ? "المورد الدائن مطلوب في المصروف الآجل"
          : "Creditor supplier is required";
      }
      if (!header.due_date) {
        errors.due_date = ar ? "تاريخ الاستحقاق مطلوب للمصروف الآجل" : "Due date is required";
      } else if (header.due_date < header.expense_date) {
        errors.due_date = ar
          ? "تاريخ الاستحقاق لا يسبق تاريخ الفاتورة"
          : "Due date cannot precede expense date";
      }
    } else {
      if (header.payee_type === "EMPLOYEE" && !header.employee_id) {
        errors.employee_id = ar ? "اختر الموظف المستلم" : "Choose the employee";
      }
      if (header.payee_type === "SUPPLIER" && !header.supplier_id) {
        errors.supplier_id = ar ? "اختر المورد" : "Choose the supplier";
      }
    }

    return { errors, valid: Object.keys(errors).length === 0 };
  }, [
    header,
    numAmount,
    primaryLine.category_id,
    enteredTaxRate.ok,
    enteredTaxRate.ok ? enteredTaxRate.value : null,
    opMode,
    ar,
  ]);

  const buildLinePayload = (): ExpenseLineInput[] => {
    return lines
      .map((line) => {
        const qty = parseAmount(line.quantity || "1");
        const price = parseAmount(line.unit_price || "0");
        const rate = parseAmount(line.tax_rate || "0");
        if (!qty.ok || !price.ok) return null;
        if (roundMoney(qty.value * price.value) <= 0) return null;

        return {
          description: line.description || header.description || null,
          category_id: line.category_id || primaryLine.category_id || null,
          quantity: qty.value,
          unit_price: price.value,
          tax_rate: rate.ok ? rate.value : 0,
          cost_center_id: line.cost_center_id || header.cost_center_id || null,
          project_id: line.project_id || header.project_id || null,
          note: line.note || header.note || null,
        } as ExpenseLineInput;
      })
      .filter(Boolean) as ExpenseLineInput[];
  };

  async function save(submit: boolean) {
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

    const isCashPayment = opMode === "CASH_PAYMENT";
    const canPostNow =
      hasRole("owner") || hasRole("manager") || hasRole("accountant") || isPlatformSuperadmin;
    const directDraftPost =
      isCashPayment && submit && canPostNow && canDirectApproveAndPost && ownerDraftOverride;
    const submitForApproval = submit && !directDraftPost;
    const effectiveReason =
      ownerDraftReason.trim() ||
      (ar
        ? "اعتماد وترحيل مباشر بتفويض الإدارة"
        : "Direct approval and posting by authorized management");

    if (isCashPayment && submit) {
      const unmappedCategory = payloadLines.some((line) => {
        const category = lookups.data?.categories.find((item) => item.id === line.category_id);
        return !category?.account_id;
      });
      if (unmappedCategory) {
        toast.error(
          ar
            ? "اربط كل تصنيفات المصروف بحساب مصروف نشط قبل الترحيل. يمكنك حفظها كمسودة الآن."
            : "Map each expense category to an active expense account before posting. You can save a draft meanwhile.",
        );
        return;
      }
    }

    const payload = {
      lines: payloadLines,
      expense_date: header.expense_date,
      due_date: isCashPayment ? null : header.due_date || null,
      supplier_invoice_number:
        header.payee_type === "SUPPLIER" || !isCashPayment
          ? header.supplier_invoice_number.trim() || null
          : null,
      entry_type: header.entry_type,
      payee_type: isCashPayment ? header.payee_type : ("SUPPLIER" as ExpensePayeeType),
      payee_name: isCashPayment ? header.payee_name || null : selectedSupplier?.name || null,
      supplier_id: isCashPayment
        ? header.payee_type === "SUPPLIER"
          ? header.supplier_id || null
          : null
        : header.supplier_id || null,
      employee_id:
        isCashPayment && header.payee_type === "EMPLOYEE" ? header.employee_id || null : null,
      warehouse_id: header.warehouse_id || null,
      cost_center_id: header.cost_center_id || null,
      project_id: header.project_id || null,
      description: header.description || null,
      note: header.note || null,
      tax_mode: header.tax_mode,
      tax_recoverable: header.tax_recoverable,
    };

    try {
      const created = await mutations.create.mutateAsync({
        ...payload,
        submit: submitForApproval,
        idempotency_key: idempotencyKeyRef.current,
      });

      if (directDraftPost && created?.id && created.status === "DRAFT") {
        const approved = await mutations.decide.mutateAsync({
          id: created.id,
          approve: true,
          version: created.version,
          reason: effectiveReason,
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
        created?.status === "SUBMITTED"
          ? ar
            ? "تم تسجيل المصروف وإرساله للاعتماد بنجاح"
            : "Expense submitted for approval"
          : isCashPayment
            ? ar
              ? "تم صرف وسداد المصروف بنجاح"
              : "Expense disbursed successfully"
            : ar
              ? "تم تسجيل فاتورة المصروف الآجل بنجاح"
              : "Expense bill recorded successfully",
      );

      void navigate({ to: "/expenses" as any });
    } catch (e: any) {
      toast.error(e?.message || (ar ? "تعذر حفظ المصروف" : "Failed to save expense"));
    }
  }

  const saving = mutations.isBusy;

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-16">
      <PageHeader
        title={ar ? "تسجيل مصروف جديد" : "Record New Expense"}
        subtitle={
          ar
            ? "سجل سند صرف فوري من الخزينة/البنك، أو أثبت فاتورة مصروف آجل كالتزام."
            : "Record cash disbursement or accrued supplier expense bill."
        }
        actions={
          <Link
            to="/expenses"
            search={{} as any}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ArrowRight className="size-4 rtl:rotate-180" />
            {ar ? "العودة للوحة المصروفات" : "Back to dashboard"}
          </Link>
        }
      />

      {/* ─── 1. اختيار نوع العملية (سند صرف فوري vs فاتورة آجلة) ─── */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setOpMode("CASH_PAYMENT")}
          className={cn(
            "relative flex items-start gap-3.5 rounded-2xl border-2 p-4 text-start transition-all",
            opMode === "CASH_PAYMENT"
              ? "border-primary bg-primary/[0.04] shadow-sm ring-1 ring-primary/20"
              : "border-border/70 bg-card/70 hover:border-border hover:bg-muted/30",
          )}
        >
          <span
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-xl",
              opMode === "CASH_PAYMENT"
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground",
            )}
          >
            <Wallet className="size-5" />
          </span>
          <div className="min-w-0">
            <span className="block text-sm font-bold text-foreground">
              {ar ? "سند صرف فوري (نقدي / بنكي)" : "Immediate Cash Disbursement"}
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
              {ar
                ? "صرف مباشر من الخزينة أو الحساب البنكي وإثبات خروج النقدية فوراً."
                : "Direct payment from cashbox or bank account."}
            </span>
          </div>
          {opMode === "CASH_PAYMENT" && (
            <CheckCircle2 className="absolute end-4 top-4 size-5 text-primary" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setOpMode("ACCRUAL_INVOICE")}
          className={cn(
            "relative flex items-start gap-3.5 rounded-2xl border-2 p-4 text-start transition-all",
            opMode === "ACCRUAL_INVOICE"
              ? "border-amber-500 bg-amber-500/[0.04] shadow-sm ring-1 ring-amber-500/20"
              : "border-border/70 bg-card/70 hover:border-border hover:bg-muted/30",
          )}
        >
          <span
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-xl",
              opMode === "ACCRUAL_INVOICE"
                ? "bg-amber-500 text-white"
                : "bg-muted text-muted-foreground",
            )}
          >
            <Clock className="size-5" />
          </span>
          <div className="min-w-0">
            <span className="block text-sm font-bold text-foreground">
              {ar ? "فاتورة مصروف آجل (استحقاق دائن)" : "Accrued Expense Bill"}
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
              {ar
                ? "إثبات التزام مستحق لمورد أو جهة، وسداده لاحقاً على دفعات."
                : "Record an accrued payable to be settled later."}
            </span>
          </div>
          {opMode === "ACCRUAL_INVOICE" && (
            <CheckCircle2 className="absolute end-4 top-4 size-5 text-amber-500" />
          )}
        </button>
      </div>

      {/* ─── 2. البطاقة الأساسية: تفاصيل المصروف والمبلغ ─── */}
      <div className="rounded-2xl border border-border/70 bg-card/80 p-5 shadow-xs space-y-4">
        <div className="flex items-center gap-2 border-b border-border/50 pb-3">
          <Coins className="size-4 text-amber-500" />
          <h3 className="text-sm font-bold text-foreground">
            {ar ? "1. تفاصيل المصروف والمبلغ" : "1. Expense Details & Amount"}
          </h3>
        </div>

        {/* حقل المبلغ البارز */}
        <div className="rounded-2xl border border-primary/25 bg-primary/5 p-4 space-y-1.5">
          <label className="text-xs font-bold text-foreground flex items-center justify-between">
            <span>
              {header.tax_mode === "EXCLUSIVE"
                ? ar
                  ? "المبلغ قبل الضريبة *"
                  : "Amount before tax *"
                : ar
                  ? "مبلغ المصروف المطلوب صرفه *"
                  : "Expense amount *"}
            </span>
            {validation.errors.amount && (
              <span className="text-[11px] text-destructive font-semibold">
                {validation.errors.amount}
              </span>
            )}
          </label>
          <div className="relative">
            <AmountInput
              ref={amountInputRef}
              min={0}
              value={toNumberOrNull(primaryLine.unit_price)}
              onValueChange={(value) => updateAmount(value == null ? "" : String(value))}
              placeholder="0.00"
              aria-label={ar ? "مبلغ المصروف المطلوب صرفه" : "Expense amount"}
              wordsClassName="text-xs"
              containerClassName="[&_input]:h-14 [&_input]:rounded-xl [&_input]:px-4 [&_input]:text-2xl [&_input]:font-black"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {/* تصنيف وبند المصروف — قائمة بحث أنيقة بدل القائمة المنسدلة */}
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
                ? "مثال: فاتورة كهرباء المطحنة، وقود ديزل للمولد، صيانة سير الآلات..."
                : "e.g. Electricity bill, fuel for generator..."
            }
          />
          {validation.errors.description && (
            <span className="mt-1 block text-[11px] font-semibold text-destructive">
              {validation.errors.description}
            </span>
          )}
        </div>
      </div>

      {/* ─── 3. مصدر الصرف أو المستفيد (حسب العملية) ─── */}
      {opMode === "CASH_PAYMENT" ? (
        <div className="rounded-2xl border border-border/70 bg-card/80 p-5 shadow-xs space-y-4">
          <div className="flex items-center gap-2 border-b border-border/50 pb-3">
            <Wallet className="size-4 text-emerald-500" />
            <h3 className="text-sm font-bold text-foreground">
              {ar ? "2. مصدر الصرف والمستلم" : "2. Payment Source & Recipient"}
            </h3>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-bold text-muted-foreground">
              {ar
                ? "وسيلة الخصم والوعاء المالي (خزينة / بنك / محفظة):"
                : "Payment Method & Financial Account:"}
            </label>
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

          {/* المستلم / الجهة المستفيدة */}
          <div className="space-y-2 pt-3 border-t border-border/50">
            <label className="block text-xs font-bold text-foreground">
              {ar ? "المستلم / الجهة المستفيدة (اختياري):" : "Payee (Optional):"}
            </label>
            <div className="flex flex-wrap gap-2">
              {(["NONE", "EMPLOYEE", "SUPPLIER", "OTHER"] as ExpensePayeeType[]).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setHeaderField("payee_type", type)}
                  className={cn(
                    "rounded-xl border px-3 py-1.5 text-xs font-semibold transition",
                    header.payee_type === type
                      ? "border-primary bg-primary text-primary-foreground shadow-xs"
                      : "border-border bg-surface text-muted-foreground hover:text-foreground",
                  )}
                >
                  {type === "NONE"
                    ? ar
                      ? "بدون تحديد"
                      : "Unspecified"
                    : type === "EMPLOYEE"
                      ? ar
                        ? "موظف / عامل"
                        : "Employee"
                      : type === "SUPPLIER"
                        ? ar
                          ? "مورد"
                          : "Supplier"
                        : ar
                          ? "جهة أخرى"
                          : "Other"}
                </button>
              ))}
            </div>

            {header.payee_type === "EMPLOYEE" && (
              <div className="pt-2">
                <select
                  value={header.employee_id}
                  onChange={(e) => setHeaderField("employee_id", e.target.value)}
                  className={selectClass}
                >
                  <option value="">{ar ? "اختر الموظف / العامل…" : "Select employee…"}</option>
                  {storeEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name}
                    </option>
                  ))}
                </select>
                {validation.errors.employee_id && (
                  <span className="mt-1 block text-[11px] text-destructive">
                    {validation.errors.employee_id}
                  </span>
                )}
              </div>
            )}

            {header.payee_type === "SUPPLIER" && (
              <div className="grid gap-3 pt-2 sm:grid-cols-2">
                <div>
                  <select
                    value={header.supplier_id}
                    onChange={(e) => setHeaderField("supplier_id", e.target.value)}
                    className={selectClass}
                  >
                    <option value="">{ar ? "اختر المورد…" : "Select supplier…"}</option>
                    {(lookups.data?.suppliers ?? []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  {validation.errors.supplier_id && (
                    <span className="mt-1 block text-[11px] text-destructive">
                      {validation.errors.supplier_id}
                    </span>
                  )}
                </div>
                <FieldInput
                  value={header.supplier_invoice_number}
                  onValueChange={(value) => setHeaderField("supplier_invoice_number", value)}
                  placeholder={
                    ar ? "رقم فاتورة المورد (اختياري)" : "Supplier invoice number (optional)"
                  }
                />
              </div>
            )}

            {header.payee_type === "OTHER" && (
              <div className="pt-2">
                <FieldInput
                  value={header.payee_name}
                  onValueChange={(val) => setHeaderField("payee_name", val)}
                  placeholder={ar ? "اسم الجهة المستلمة..." : "Recipient name..."}
                />
              </div>
            )}
          </div>

          {canDirectApproveAndPost && (
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-3.5 space-y-2">
              <label className="flex items-start gap-2.5 text-xs font-semibold text-foreground cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={ownerDraftOverride}
                  onChange={(event) => setOwnerDraftOverride(event.target.checked)}
                  className="mt-0.5 size-4 rounded border-border text-primary"
                />
                <div>
                  <span className="font-bold">
                    {ar
                      ? "اعتماد وترحيل مباشر بصلاحية الإدارة"
                      : "Direct approval and posting by management"}
                  </span>
                  <p className="mt-0.5 text-[11px] font-normal text-muted-foreground">
                    {ar
                      ? "يتم ترحيل القيد وخصم الرصيد فوراً مع توثيق ذلك في سجل التدقيق."
                      : "Posts journal and deducts balance immediately with audit trail."}
                  </p>
                </div>
              </label>
              {ownerDraftOverride && (
                <input
                  type="text"
                  value={ownerDraftReason}
                  onChange={(event) => setOwnerDraftReason(event.target.value)}
                  placeholder={
                    ar ? "سبب أو ملاحظة الاعتماد المباشر (اختياري)" : "Approval note (optional)"
                  }
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
                />
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-border/70 bg-card/80 p-5 shadow-xs space-y-4">
          <div className="flex items-center gap-2 border-b border-border/50 pb-3">
            <Clock className="size-4 text-amber-500" />
            <h3 className="text-sm font-bold text-foreground">
              {ar ? "2. بيانات الالتزام الآجل والمورد الدائن" : "2. Creditor & Due Terms"}
            </h3>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-foreground">
                {ar ? "المورد / الدائن المستحق له المبلغ *" : "Creditor Supplier *"}
              </label>
              <select
                value={header.supplier_id}
                onChange={(e) => setHeaderField("supplier_id", e.target.value)}
                className={selectClass}
              >
                <option value="">{ar ? "اختر المورد الدائن…" : "Select creditor…"}</option>
                {(lookups.data?.suppliers ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {validation.errors.supplier_id && (
                <span className="mt-1 block text-[11px] font-semibold text-destructive">
                  {validation.errors.supplier_id}
                </span>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-foreground">
                {ar ? "تاريخ الاستحقاق (تاريخ السداد المتوقع) *" : "Due Date *"}
              </label>
              <FieldInput
                type="date"
                value={header.due_date}
                onValueChange={(val) => setHeaderField("due_date", val)}
              />
              {validation.errors.due_date && (
                <span className="mt-1 block text-[11px] font-semibold text-destructive">
                  {validation.errors.due_date}
                </span>
              )}
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-bold text-foreground">
                {ar ? "رقم فاتورة المورد" : "Supplier invoice number"}
              </label>
              <FieldInput
                value={header.supplier_invoice_number}
                onValueChange={(value) => setHeaderField("supplier_invoice_number", value)}
                placeholder={
                  ar ? "أدخل رقم الفاتورة كما هو مطبوع" : "Enter the printed invoice number"
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* ─── 4. خيارات محاسبية إضافية اختيارية ─── */}
      <div className="rounded-2xl border border-border/70 bg-card/60 p-4">
        <button
          type="button"
          onClick={() => setShowAdvanced((prev) => !prev)}
          className="flex w-full items-center justify-between text-xs font-bold text-muted-foreground hover:text-foreground transition"
        >
          <span className="flex items-center gap-2">
            <Landmark className="size-4 text-primary" />
            {ar
              ? "خيارات محاسبية إضافية (مركز التكلفة، المستودع، الضريبة، الملاحظات)"
              : "Additional Accounting Dimensions"}
          </span>
          <ChevronDown
            className={cn("size-4 transition-transform", showAdvanced && "rotate-180")}
          />
        </button>

        {showAdvanced && (
          <div className="mt-4 grid gap-4 border-t border-border/50 pt-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                {ar ? "مركز التكلفة" : "Cost Center"}
              </label>
              <select
                value={header.cost_center_id}
                onChange={(e) => setHeaderField("cost_center_id", e.target.value)}
                className={selectClass}
              >
                <option value="">{ar ? "بدون مركز تكلفة (عام)" : "None (General)"}</option>
                {(lookups.data?.cost_centers ?? []).map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {ar ? cc.name_ar || cc.name : cc.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                {ar ? "المستودع / الفرع" : "Warehouse / Branch"}
              </label>
              <select
                value={header.warehouse_id}
                onChange={(e) => setHeaderField("warehouse_id", e.target.value)}
                className={selectClass}
              >
                <option value="">{ar ? "اختر المستودع…" : "Select warehouse…"}</option>
                {(lookups.data?.warehouses ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {ar ? w.name_ar || w.name : w.name}
                  </option>
                ))}
              </select>
            </div>

            {/* معالجة الضريبة */}
            <div className="sm:col-span-2 grid gap-3 sm:grid-cols-3 rounded-xl border border-border/50 bg-surface/50 p-3">
              <div>
                <label className="mb-1 block text-[11px] font-bold text-foreground">
                  {ar ? "معالجة الضريبة" : "Tax treatment"}
                </label>
                <select
                  value={header.tax_mode}
                  onChange={(event) => {
                    const mode = event.target.value as ExpenseFormHeader["tax_mode"];
                    setHeaderField("tax_mode", mode);
                    if (mode === "NONE") {
                      setHeaderField("tax_recoverable", false);
                      setLines((current) =>
                        current.map((line, idx) => (idx === 0 ? { ...line, tax_rate: "0" } : line)),
                      );
                    }
                  }}
                  className={selectClass}
                >
                  <option value="NONE">{ar ? "بدون ضريبة" : "No tax"}</option>
                  <option value="INCLUSIVE">{ar ? "السعر شامل الضريبة" : "Tax inclusive"}</option>
                  <option value="EXCLUSIVE">
                    {ar ? "تضاف الضريبة للسعر" : "Add tax to amount"}
                  </option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-bold text-foreground">
                  {ar ? "نسبة الضريبة %" : "Tax rate %"}
                </label>
                <FieldInput
                  type="decimal"
                  value={primaryLine.tax_rate}
                  onValueChange={(val) => {
                    setLines((current) =>
                      current.map((line, idx) => (idx === 0 ? { ...line, tax_rate: val } : line)),
                    );
                  }}
                  disabled={header.tax_mode === "NONE"}
                  placeholder="0"
                />
              </div>

              <label className="flex items-start gap-2 self-end rounded-lg border border-border/60 p-2.5 text-xs">
                <input
                  type="checkbox"
                  checked={header.tax_recoverable}
                  onChange={(event) => setHeaderField("tax_recoverable", event.target.checked)}
                  disabled={header.tax_mode === "NONE"}
                  className="mt-0.5 size-4 accent-primary"
                />
                <span>
                  <span className="block font-semibold text-foreground">
                    {ar ? "ضريبة مدخلات مستردة" : "Recoverable input tax"}
                  </span>
                </span>
              </label>
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                {ar ? "ملاحظات داخلية" : "Internal Notes"}
              </label>
              <textarea
                value={header.note}
                onChange={(e) => setHeaderField("note", e.target.value)}
                rows={2}
                className="w-full rounded-xl border border-input bg-surface px-3 py-2 text-xs text-foreground outline-none transition focus:border-primary/60"
                placeholder={ar ? "ملاحظات إضافية للتوثيق الداخلي..." : "Internal notes..."}
              />
            </div>
          </div>
        )}
      </div>

      {/* ─── 5. شريط الإجراءات السفلي الثابت ─── */}
      <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border/80 bg-card/95 p-4 shadow-lg backdrop-blur-md">
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground">{ar ? "إجمالي المبلغ:" : "Total:"}</span>
          <span className="font-mono text-2xl font-black text-primary">{money(numAmount)}</span>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/expenses"
            search={{} as any}
            className="inline-flex min-h-10 items-center rounded-xl px-4 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {ar ? "إلغاء" : "Cancel"}
          </Link>

          <Button
            type="button"
            variant="outline"
            onClick={() => void save(false)}
            loading={saving}
            className="rounded-xl font-bold"
          >
            {ar ? "حفظ كمسودة" : "Save as Draft"}
          </Button>

          <Button
            type="button"
            onClick={() => void save(true)}
            loading={saving}
            disabled={!validation.valid || lookups.isLoading}
            className="rounded-xl px-6 font-bold shadow-md shadow-primary/20"
          >
            <Sparkles className="size-4 me-1.5" />
            {opMode === "CASH_PAYMENT"
              ? ownerDraftOverride && canDirectApproveAndPost
                ? ar
                  ? "اعتماد وصرف مباشر"
                  : "Approve & Disburse"
                : ar
                  ? "تسجيل وصرف السند"
                  : "Record & Disburse"
              : ar
                ? "تسجيل فاتورة المصروف"
                : "Record Expense Bill"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * CategoryPicker — قائمة اختيار بند المصروف بأسلوب قائمة العملاء:
 * بطاقة مختارة أنيقة تفتح لوحة بحث، وكل بند يعرض حساب الدفتر المرتبط به
 * (مقفل للقراءة — الربط يتم من إعدادات المصروفات فقط).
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
              placeholder={ar ? "ابحث باسم البند أو رمز الحساب…" : "Search by name or account…"}
              className="h-8 w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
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
          {ar ? `سيُرحّل محاسبياً إلى حساب: ${accountLabel}` : `Posts to ${accountLabel}`}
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
