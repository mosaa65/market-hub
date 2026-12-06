/**
 * Expense form — واجهة تسجيل وتوثيق المصروفات التشغيلية المعتمدة.
 *
 * الفصل المحاسبي الصارم بين العمليتين:
 * 1. [سند صرف نقدي / بنكي (سداد فوري مباشر)]:
 *    - القيد: مدين حـ/ المصروف (5xxx) | دائن حـ/ الصندوق (1101) أو البنك (1111)
 *    - حقوله: المبلغ، التصنيف، الصندوق/البنك، التاريخ، البيان.
 * 2. [فاتورة مصروف آجل (إثبات استحقاق دائن)]:
 *    - القيد: مدين حـ/ المصروف (5xxx) | دائن حـ/ ذمم الموردين (2111) أو مصروفات مستحقة (2221)
 *    - حقوله: المبلغ، التصنيف، المورد الدائن، تاريخ الاستحقاق، البيان.
 *
 * حماية النظام:
 * - استبعاد تام لأي حسابات سوبر أدمن أو مسؤولي المنصة من كشف الموظفين والمستفيدين.
 * - عزل المصروفات المقدمة والأصول الثابتة إلى شاشاتها المالية المستقلة.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FieldInput } from "@/components/ui/input";
import { AmountInput } from "@/components/ui/amount-input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { useExpenseMutations, type ExpenseLineInput } from "@/hooks/use-expenses";
import { parseAmount, roundMoney, today } from "@/lib/expenses/query-keys";
import type {
  ExpenseDetail,
  ExpenseFormHeader,
  ExpenseLineDraft,
  ExpenseLookups,
  ExpensePayeeType,
} from "@/lib/expenses/types";
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock,
  Coins,
  CreditCard,
  FileText,
  Info,
  Landmark,
  Receipt,
  Sparkles,
  Tag,
  User,
  Users,
  Wallet,
} from "lucide-react";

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

export function ExpenseFormDialog({
  open,
  onOpenChange,
  initialCategoryId,
  lookups,
  lookupsError,
  isLoadingLookups = false,
  onRetryLookups,
  editing,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialCategoryId?: string;
  lookups: ExpenseLookups | undefined;
  lookupsError?: Error | null;
  isLoadingLookups?: boolean;
  onRetryLookups?: () => void;
  editing?: ExpenseDetail | null;
  onSaved?: (entryId: string) => void;
}) {
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const { hasRole, isPlatformSuperadmin } = useAuth();
  const mutations = useExpenseMutations();
  const canDirectApproveAndPost = hasRole("owner") || hasRole("manager") || isPlatformSuperadmin;

  // وضع العملية: جديد = سند صرف دائماً (المصروف الآجل فورم منفصل). تعديل = حسب المستند.
  const [opMode, setOpMode] = useState<ExpenseOperationMode>("CASH_PAYMENT");

  const [header, setHeader] = useState<ExpenseFormHeader>(blankHeader);
  const [lines, setLines] = useState<ExpenseLineDraft[]>([blankLine()]);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [accountId, setAccountId] = useState("");
  const [accountLabel, setAccountLabel] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [dirty, setDirty] = useState(false);
  const amountInputRef = useRef<HTMLInputElement>(null);
  const idempotencyKeyRef = useRef("");
  /*
   * توقيع المالك للسند النقدي: ترحيل مسودة لا يمر عبر الاعتماد إلا بتوقيع مكتوب
   * صريح (allow_draft_post + draft_post_reason). لا نملأ التوقيع تلقائياً: التدفق
   * الافتراضي للمالك هو إرسال للاعتماد، ثم اعتماد، ثم ترحيل وسداد.
   */
  const [ownerDraftOverride, setOwnerDraftOverride] = useState(false);
  const [ownerDraftReason, setOwnerDraftReason] = useState("");

  /*
   * قائمة الموظفين تأتي من RPC المستأجر نفسه (expense_lookups) فلا تحمل
   * حسابات المنصة إطلاقاً. كانت هنا فلترة بالاسم (تحتوي "admin"/"سوبر")
   * تحجب موظفين حقيقيين بالخطأ — أزيلت: الاعتماد على نطاق المستأجر فقط.
   */
  const storeEmployees = useMemo(() => {
    return lookups?.employees ?? [];
  }, [lookups?.employees]);

  /* -- تهيئة النموذج عند الفتح ---------------------------------- */
  useEffect(() => {
    if (!open) return;

    if (editing) {
      const entry = editing.entry;
      setHeader({
        expense_date: entry.expense_date,
        due_date: entry.due_date ?? "",
        supplier_invoice_number: entry.supplier_invoice_number ?? "",
        entry_type: entry.entry_type,
        payee_type: entry.payee_type,
        payee_name: entry.payee_name ?? "",
        supplier_id: entry.supplier_id ?? "",
        employee_id: entry.employee_id ?? "",
        warehouse_id: entry.warehouse_id ?? "",
        cost_center_id: entry.cost_center_id ?? "",
        project_id: entry.project_id ?? "",
        description: entry.description ?? "",
        note: entry.note ?? "",
        tax_mode: entry.tax_mode,
        tax_recoverable: entry.tax_recoverable,
      });

      if (editing.lines.length > 0) {
        setLines(
          editing.lines.map((l) =>
            blankLine({
              description: l.description ?? "",
              category_id: l.category_id ?? "",
              quantity: String(l.quantity || 1),
              unit_price: String(l.unit_price || 0),
              tax_rate: String(l.tax_rate || 0),
              cost_center_id: l.cost_center_id ?? "",
              project_id: l.project_id ?? "",
              note: l.note ?? "",
            }),
          ),
        );
      } else {
        setLines([blankLine()]);
      }

      // اشتقاق النمط من المستند نفسه: الآجل له تاريخ استحقاق إلزامي.
      setOpMode(entry.due_date ? "ACCRUAL_INVOICE" : "CASH_PAYMENT");
      setShowAdvanced(Boolean(entry.warehouse_id || entry.project_id));
    } else {
      setHeader(blankHeader());
      idempotencyKeyRef.current = createRequestKey();
      setLines([blankLine({ category_id: initialCategoryId ?? "" })]);
      setOpMode("CASH_PAYMENT");
      setPaymentMethod("cash");
      setSettlement({ method: "cash", paymentMethodId: "cash" });
      setAccountId("");
      setAccountLabel("");
      setShowAdvanced(false);
      // يبقى الاعتماد والترحيل المباشر اختياراً صريحاً ولا يُفعّل تلقائياً.
    }

    setDirty(false);
    const handle = setTimeout(() => amountInputRef.current?.focus(), 80);
    return () => clearTimeout(handle);
  }, [open, editing, initialCategoryId]);

  const primaryLine = lines[0] ?? blankLine();
  const enteredAmount = lineGross(primaryLine) ?? 0;
  const enteredTaxRate = parseAmount(primaryLine.tax_rate || "0");
  const numAmount =
    header.tax_mode === "EXCLUSIVE" && enteredTaxRate.ok
      ? roundMoney(enteredAmount * (1 + enteredTaxRate.value / 100))
      : enteredAmount;

  const availableCategories = useMemo(() => {
    const existingCategoryIds = new Set(
      (editing?.lines ?? []).map((line) => line.category_id).filter(Boolean),
    );
    const categories = (lookups?.categories ?? [])
      .filter(
        (category) =>
          category.account_costing_scope == null ||
          category.account_costing_scope === "GENERAL" ||
          category.account_costing_scope === "MILLING_SERVICE" ||
          existingCategoryIds.has(category.id),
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
  }, [lookups?.categories, ar, primaryLine.category_id, editing?.lines]);

  const selectedCategory = useMemo(() => {
    return lookups?.categories?.find((c) => c.id === primaryLine.category_id);
  }, [lookups?.categories, primaryLine.category_id]);

  const selectedCategoryName = selectedCategory
    ? ar
      ? selectedCategory.name_ar || selectedCategory.name
      : selectedCategory.name
    : "";
  const selectedAccountLabel = selectedCategory?.account_code
    ? `${selectedCategory.account_code}${selectedCategory.account_name_ar ? ` · ${selectedCategory.account_name_ar}` : ""}`
    : null;

  const selectedSupplier = useMemo(() => {
    return lookups?.suppliers?.find((s) => s.id === header.supplier_id);
  }, [lookups?.suppliers, header.supplier_id]);

  const setHeaderField = useCallback(
    <K extends keyof ExpenseFormHeader>(key: K, value: ExpenseFormHeader[K]) => {
      setDirty(true);
      setHeader((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const updateAmount = (val: string) => {
    setDirty(true);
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
    setDirty(true);
    setLines((prev) => [
      {
        ...prev[0],
        category_id: catId,
      },
      ...prev.slice(1),
    ]);

    if (!header.description.trim()) {
      const cat = lookups?.categories?.find((c) => c.id === catId);
      if (cat) {
        const catName = ar ? cat.name_ar || cat.name : cat.name;
        setHeader((h) => ({ ...h, description: catName }));
      }
    }
  };

  const updateDescription = (desc: string) => {
    setDirty(true);
    setHeaderField("description", desc);
    setLines((prev) => [
      {
        ...prev[0],
        description: desc,
      },
      ...prev.slice(1),
    ]);
  };

  /* -- التحقق المحاسبي المنفصل حسب نوع العملية ------------------------ */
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
      errors.category = ar ? "يرجى اختيار تصنيف المصروف" : "Please choose expense category";
    }

    if (!header.description?.trim()) {
      errors.description = ar ? "يرجى كتابة بيان أو وصف المصروف" : "Please enter a description";
    }

    if (opMode === "ACCRUAL_INVOICE") {
      // في الفاتورة الآجلة: المورد وتاريخ الاستحقاق إلزاميان محاسبياً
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
      // في الصرف النقدي الفوري
      if (header.payee_type === "EMPLOYEE" && !header.employee_id) {
        errors.employee_id = ar ? "اختر الموظف المستلم" : "Choose the employee";
      }
      if (header.payee_type === "SUPPLIER" && !header.supplier_id) {
        errors.supplier_id = ar ? "اختر المورد" : "Choose the supplier";
      }
    }

    if (header.supplier_invoice_number.trim().length > 120) {
      errors.supplier_invoice_number = ar
        ? "رقم فاتورة المورد طويل جدًا (الحد 120 حرفًا)"
        : "Supplier invoice number is too long (120 characters maximum)";
    } else if (
      header.supplier_invoice_number.trim() &&
      (!header.supplier_id || (opMode === "CASH_PAYMENT" && header.payee_type !== "SUPPLIER"))
    ) {
      errors.supplier_invoice_number = ar
        ? "رقم فاتورة المورد يتطلب اختيار المورد"
        : "Select the supplier before entering its invoice number";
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

  /* -- الترحيل والتسجيل ---------------------------------------------- */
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
    const canApproveNow = hasRole("owner") || hasRole("manager") || isPlatformSuperadmin;
    const canPostNow =
      hasRole("owner") || hasRole("manager") || hasRole("accountant") || isPlatformSuperadmin;
    const directDraftPost =
      isCashPayment &&
      submit &&
      !editing &&
      canPostNow &&
      canDirectApproveAndPost &&
      ownerDraftOverride;
    const submitForApproval = submit;
    const effectiveReason =
      ownerDraftReason.trim() ||
      (ar
        ? "اعتماد وترحيل مباشر بتفويض الإدارة"
        : "Direct approval and posting by authorized management");

    if (isCashPayment && submit) {
      const unmappedCategory = payloadLines.some((line) => {
        const category = lookups?.categories.find((item) => item.id === line.category_id);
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
      if (editing) {
        await mutations.update.mutateAsync({
          id: editing.entry.id,
          version: editing.entry.version,
          lines: payload.lines,
          header: payload,
        });
        toast.success(ar ? "تم تحديث المصروف بنجاح" : "Expense updated successfully");
        onSaved?.(editing.entry.id);
      } else {
        const created = await mutations.create.mutateAsync({
          ...payload,
          submit: submitForApproval,
          silent: directDraftPost,
          idempotency_key: idempotencyKeyRef.current,
        });

        // التدفق المعتاد: إرسال للاعتماد ثم الترحيل. المدير أو المالك المخول
        // يستطيع اختيار الاعتماد والترحيل المباشر مع توثيق ذلك في سجل التدقيق.
        if (directDraftPost && created?.id) {
          if (created.status !== "SUBMITTED") {
            throw new Error(
              ar
                ? "تعذر إرسال المصروف للاعتماد قبل الترحيل المباشر"
                : "Expense was not submitted for approval before direct posting",
            );
          }
          const approved = await mutations.decide.mutateAsync({
            id: created.id,
            approve: true,
            version: created.version,
            reason: effectiveReason,
            silent: true,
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
            silent: true,
          });
        } else if (isCashPayment && submit && canApproveNow && !directDraftPost) {
          toast.info(
            ar
              ? "تم إرسال السند للاعتماد. رحّله وسدّده من شاشة الاعتماد."
              : "Voucher sent for approval. Post and settle it from the approvals screen.",
          );
        }

        toast.success(
          created?.status === "SUBMITTED"
            ? ar
              ? "تم تسجيل المصروف وإرساله للاعتماد؛ سيُصرف بعد الموافقة"
              : "Expense submitted for approval; it will be paid after approval"
            : ar
              ? isCashPayment
                ? "تم صرف وسداد المصروف بنجاح"
                : "تم تسجيل المصروف بنجاح"
              : "Expense recorded successfully",
        );
        onSaved?.(created?.id ?? "");
        idempotencyKeyRef.current = "";
        setOwnerDraftOverride(false);
        setOwnerDraftReason("");
      }

      setDirty(false);
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e?.message || (ar ? "تعذر حفظ المصروف" : "Failed to save expense"));
    }
  }

  const saving = mutations.isBusy;
  const isEditing = Boolean(editing);

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      dismissible={!dirty || !saving}
      icon={<Receipt className="size-5 text-primary" />}
      eyebrow={
        isEditing ? (ar ? "تعديل المصروف" : "Edit Expense") : ar ? "سند صرف" : "Payment Voucher"
      }
      title={isEditing ? editing?.entry.reference : ar ? "إضافة مصروف جديد" : "New Expense"}
      subtitle={
        ar
          ? "صرف مباشر من الصندوق أو البنك مع توليد القيد الآلي"
          : "Direct disbursement from cashbox or bank"
      }
      footer={
        <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <div className="flex items-center justify-between sm:justify-start gap-2">
            <span className="text-xs text-muted-foreground">{ar ? "الإجمالي:" : "Total:"}</span>
            <span className="font-mono text-lg sm:text-xl font-black text-primary">
              {money(numAmount)}
            </span>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={saving}
              className="rounded-xl px-2.5 text-xs"
            >
              {t("common.cancel")}
            </Button>
            {!isEditing && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void save(false)}
                loading={saving}
                className="rounded-xl text-xs"
              >
                {ar ? "مسودة" : "Draft"}
              </Button>
            )}
            <Button
              type="button"
              onClick={() => void save(true)}
              loading={saving}
              disabled={
                !validation.valid ||
                isLoadingLookups ||
                Boolean(lookupsError) ||
                !(lookups?.categories?.length ?? 0)
              }
              className="flex-1 sm:flex-none rounded-xl px-4 sm:px-5 font-bold shadow-md shadow-primary/20"
            >
              <Sparkles className="size-4 me-1.5" />
              {isEditing
                ? ar
                  ? "حفظ التعديلات"
                  : "Save Changes"
                : opMode === "CASH_PAYMENT"
                  ? ownerDraftOverride && canDirectApproveAndPost
                    ? ar
                      ? "اعتماد وصرف مباشر"
                      : "Approve & Post Now"
                    : ar
                      ? "تسجيل السند وصرف المبلغ"
                      : "Record & Disburse"
                  : ar
                    ? "إثبات استحقاق المصروف"
                    : "Record Accrual Bill"}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* ─── فورم «سند صرف» منفصل: بلا تبويبات — المصروف الآجل فورم مستقل ─── */}

        {/* ─── بطاقة المعاينة الفخمة العلوية (Live Preview Card) ─── */}
        <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-gradient-to-br from-card via-card/90 to-primary/5 p-3 sm:p-5 shadow-xs transition-all">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                {selectedCategoryName ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">
                    <Tag className="size-3" />
                    {selectedCategoryName}
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                    {ar ? "حدد التصنيف…" : "Choose category…"}
                  </span>
                )}

                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold",
                    opMode === "CASH_PAYMENT"
                      ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "bg-amber-500/10 text-amber-600 dark:text-amber-400",
                  )}
                >
                  {opMode === "CASH_PAYMENT" ? (
                    <>
                      <CheckCircle2 className="size-3" />
                      {ar ? "سداد فوري (خصم من الصندوق/البنك)" : "Paid Now"}
                    </>
                  ) : (
                    <>
                      <Clock className="size-3" />
                      {ar ? "آجل (التزام على المنشأة)" : "Accrued / Due"}
                    </>
                  )}
                </span>

                {header.expense_date && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-muted/80 px-2 py-0.5 text-[11px] font-mono text-muted-foreground">
                    <CalendarDays className="size-3" />
                    {header.expense_date}
                  </span>
                )}
              </div>

              <h4 className="text-base font-bold text-foreground truncate">
                {header.description.trim() || (ar ? "بيان المصروف الجديد…" : "New expense memo…")}
              </h4>
            </div>

            <div className="text-start sm:text-end shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-border/40">
              <span className="block text-[11px] font-medium text-muted-foreground">
                {ar ? "قيمة المصروف" : "Expense Amount"}
              </span>
              <span className="font-mono text-2xl font-black text-primary">{money(numAmount)}</span>
            </div>
          </div>
        </div>

        {/* ─── البطاقة 1: المبلغ والبيان والتصنيف ─── */}
        <div className="rounded-2xl border border-border/70 bg-surface/50 p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-border/50 pb-3">
            <Coins className="size-4 text-amber-500" />
            <h3 className="text-sm font-bold text-foreground">
              {ar ? "1. تفاصيل المصروف والمبلغ" : "1. Amount & Details"}
            </h3>
          </div>

          {/* حقل المبلغ البارز */}
          {/* تنبيه واضح عند تعديل مصروف يحتوي على عدة بنود تفصيلية */}
          {editing && editing.lines.length > 1 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-600 dark:text-amber-400 flex items-start gap-2.5">
              <Info className="size-4 shrink-0 mt-0.5" />
              <div className="space-y-1 flex-1">
                <p className="font-bold">
                  {ar
                    ? `تنبيه: يحتوي هذا المصروف على (${editing.lines.length}) بنود تفصيلية`
                    : `Note: This expense contains (${editing.lines.length}) item lines`}
                </p>
                <p className="text-[11px] leading-relaxed opacity-90">
                  {ar
                    ? "النمط السريع هنا يقوم بتعديل إجمالي المصروف والتصنيف الأساسي. يتم الحفاظ على البنود الأخرى متناسقة مع الإجمالي المعدل."
                    : "The quick entry mode updates total amount and primary category while preserving line integrity."}
                </p>
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-primary/25 bg-primary/5 p-4 space-y-1.5">
            <label className="text-xs font-bold text-foreground flex items-center justify-between">
              <span>
                {header.tax_mode === "EXCLUSIVE"
                  ? ar
                    ? "المبلغ قبل الضريبة *"
                    : "Amount before tax *"
                  : ar
                    ? "إجمالي مبلغ الفاتورة *"
                    : "Invoice total *"}
              </span>
              {validation.errors.amount && (
                <span className="text-[11px] text-destructive font-semibold">
                  {validation.errors.amount}
                </span>
              )}
            </label>
            <div className="relative">
              {/* المبلغ المُوحّد: فاصلة آلاف + تفقيط تحت الرقم — لا spinner ولا عجلة ماوس. */}
              <AmountInput
                ref={amountInputRef}
                min={0}
                value={toNumberOrNull(primaryLine.unit_price)}
                onValueChange={(value) => updateAmount(value == null ? "" : String(value))}
                placeholder="0.00"
                aria-label={ar ? "مبلغ المصروف المطلوب صرفه" : "Expense amount"}
                wordsClassName="text-xs"
                containerClassName="[&_input]:h-12 sm:[&_input]:h-14 [&_input]:rounded-xl [&_input]:px-3 sm:[&_input]:px-4 [&_input]:text-xl sm:[&_input]:text-2xl [&_input]:font-black"
              />
              <span className="absolute end-4 top-1/2 -translate-y-1/2 text-sm font-bold text-muted-foreground">
                {ar ? "ريال" : "YER"}
              </span>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {/* تصنيف المصروف */}
            <div>
              <label className="mb-1.5 block text-xs font-bold text-foreground">
                {ar ? "تصنيف المصروف *" : "Expense Category *"}
              </label>
              <select
                value={primaryLine.category_id}
                onChange={(e) => updateCategory(e.target.value)}
                disabled={isLoadingLookups || Boolean(lookupsError)}
                className={selectClass}
              >
                <option value="">
                  {isLoadingLookups
                    ? ar
                      ? "جارٍ تحميل التصنيفات…"
                      : "Loading categories…"
                    : lookupsError
                      ? ar
                        ? "تعذر تحميل التصنيفات"
                        : "Categories unavailable"
                      : ar
                        ? "اختر تصنيف المصروف…"
                        : "Choose an expense category…"}
                </option>
                {availableCategories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.account_code ? `[${cat.account_code}] ` : ""}
                    {ar ? cat.name_ar || cat.name : cat.name}
                  </option>
                ))}
              </select>
              {lookupsError ? (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                  <span>
                    {ar
                      ? "تعذر تحميل بيانات المصروفات والتصنيفات."
                      : "Expense categories could not be loaded."}
                  </span>
                  {onRetryLookups ? (
                    <Button type="button" variant="outline" size="sm" onClick={onRetryLookups}>
                      {ar ? "إعادة المحاولة" : "Retry"}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {!isLoadingLookups && !lookupsError && (lookups?.categories?.length ?? 0) === 0 ? (
                <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
                  {ar
                    ? "لا توجد تصنيفات نشطة. يلزم تهيئة التصنيفات وربطها بدليل الحسابات قبل التسجيل."
                    : "No active expense categories. Configure categories and map them to the chart of accounts before recording expenses."}
                </p>
              ) : null}
              {validation.errors.category && (
                <span className="mt-1 block text-[11px] font-semibold text-destructive">
                  {validation.errors.category}
                </span>
              )}
              {selectedCategory && (
                <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-surface-2/70 border border-border/50 px-2 py-0.5 text-[10px] text-muted-foreground">
                  <Landmark className="size-2.5" />
                  {selectedAccountLabel
                    ? ar
                      ? `سيُرحّل إلى ${selectedAccountLabel}`
                      : `Posts to ${selectedAccountLabel}`
                    : ar
                      ? "هذا التصنيف غير مربوط بحساب مصروف. يلزم ربطه من إعدادات المصروفات قبل الترحيل."
                      : "No expense account is mapped. Link one in Expense Setup before posting."}
                </span>
              )}
              <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
                {ar
                  ? "تكلفة الإنتاج المرتبطة بتشغيلة محددة تُسجل من شاشة الإنتاج (5251–5253). تكاليف خدمة الطحن المباشرة تستخدم 5351–5354، والمصروفات المشتركة تبقى عامة."
                  : "Batch-specific production costs belong in Production (5251–5253). Direct milling-service costs use 5351–5354; shared costs remain general."}
              </p>
            </div>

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

          <div className="grid gap-4 rounded-xl border border-border/60 bg-surface/40 p-3 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-foreground">
                {ar ? "معالجة الضريبة" : "Tax treatment"}
              </label>
              <select
                value={header.tax_mode}
                onChange={(event) =>
                  (() => {
                    const mode = event.target.value as ExpenseFormHeader["tax_mode"];
                    setHeaderField("tax_mode", mode);
                    if (mode === "NONE") {
                      setHeaderField("tax_recoverable", false);
                      setLines((current) =>
                        current.map((line, index) =>
                          index === 0 ? { ...line, tax_rate: "0" } : line,
                        ),
                      );
                    }
                  })()
                }
                className={selectClass}
              >
                <option value="NONE">{ar ? "بدون ضريبة" : "No tax"}</option>
                <option value="INCLUSIVE">{ar ? "السعر شامل الضريبة" : "Tax inclusive"}</option>
                <option value="EXCLUSIVE">{ar ? "تضاف الضريبة للسعر" : "Add tax to amount"}</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-foreground">
                {ar ? "نسبة الضريبة %" : "Tax rate %"}
              </label>
              <FieldInput
                type="decimal"
                value={primaryLine.tax_rate}
                onValueChange={(value) => {
                  setDirty(true);
                  setLines((current) =>
                    current.map((line, index) =>
                      index === 0 ? { ...line, tax_rate: value } : line,
                    ),
                  );
                }}
                placeholder="0"
                disabled={header.tax_mode === "NONE"}
              />
              {validation.errors.tax_rate ? (
                <span className="mt-1 block text-[11px] font-semibold text-destructive">
                  {validation.errors.tax_rate}
                </span>
              ) : null}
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
                  {ar ? "ضريبة مدخلات قابلة للاسترداد" : "Recoverable input tax"}
                </span>
                <span className="mt-0.5 block text-[10px] leading-relaxed text-muted-foreground">
                  {ar
                    ? "عند عدم التأشير، تدخل الضريبة ضمن تكلفة المصروف. لا تحددها إلا إذا كانت قابلة للاسترداد نظاميًا."
                    : "If unchecked, tax remains part of expense cost. Select only when legally recoverable."}
                </span>
              </span>
            </label>
          </div>

          {/* البيان والوصف */}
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

        {/* ─── البطاقة 2: مصدر الصرف والمستلم (فورم سند الصرف) ─── */}
        {!(isEditing && opMode === "ACCRUAL_INVOICE") ? (
          /* سند الصرف النقدي الفوري */
          <div className="rounded-2xl border border-border/70 bg-surface/50 p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-border/50 pb-3">
              <Wallet className="size-4 text-emerald-500" />
              <h3 className="text-sm font-bold text-foreground">
                {ar ? "2. مصدر الصرف والمستلم" : "2. Payment Source & Recipient"}
              </h3>
            </div>

            {/* اختيار طريقة الدفع والخزينة / المحفظة / الحساب البنكي عبر DynamicPaymentSelector الموحد */}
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

            {/* المستلم / الجهة المستفيدة (بدون أي سوبر أدمن) */}
            <div className="space-y-2 pt-2 border-t border-border/50">
              <label className="block text-xs font-bold text-foreground">
                {ar ? "المستلم / الجهة المستفيدة (اختياري):" : "Payee (Optional):"}
              </label>

              <div className="flex flex-wrap gap-1.5">
                {(["NONE", "EMPLOYEE", "SUPPLIER", "OTHER"] as ExpensePayeeType[]).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setHeaderField("payee_type", type)}
                    className={cn(
                      "rounded-xl border px-3 py-1.5 text-xs font-semibold transition",
                      header.payee_type === type
                        ? "border-primary bg-primary text-primary-foreground"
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
                <div className="pt-1">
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
                <div className="pt-1">
                  <select
                    value={header.supplier_id}
                    onChange={(e) => setHeaderField("supplier_id", e.target.value)}
                    className={selectClass}
                  >
                    <option value="">{ar ? "اختر المورد…" : "Select supplier…"}</option>
                    {(lookups?.suppliers ?? []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <div className="mt-3">
                    <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                      {ar ? "رقم فاتورة المورد (اختياري)" : "Supplier invoice number (optional)"}
                    </label>
                    <FieldInput
                      value={header.supplier_invoice_number}
                      onValueChange={(value) => setHeaderField("supplier_invoice_number", value)}
                      placeholder={
                        ar ? "كما يظهر في فاتورة المورد" : "As printed on the supplier invoice"
                      }
                    />
                    {validation.errors.supplier_invoice_number ? (
                      <span className="mt-1 block text-[11px] font-semibold text-destructive">
                        {validation.errors.supplier_invoice_number}
                      </span>
                    ) : null}
                  </div>
                </div>
              )}

              {header.payee_type === "OTHER" && (
                <div className="pt-1">
                  <FieldInput
                    value={header.payee_name}
                    onValueChange={(val) => setHeaderField("payee_name", val)}
                    placeholder={ar ? "اسم الجهة المستلمة..." : "Recipient name..."}
                  />
                </div>
              )}
            </div>
          </div>
        ) : (
          /* فاتورة المصروف الآجل (استحقاق) */
          <div className="rounded-2xl border border-border/70 bg-surface/50 p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-border/50 pb-3">
              <Clock className="size-4 text-amber-500" />
              <h3 className="text-sm font-bold text-foreground">
                {ar ? "2. بيانات الالتزام الآجل والمورد الدائن" : "2. Creditor & Due Terms"}
              </h3>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {/* المورد الدائن */}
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
                  {(lookups?.suppliers ?? []).map((s) => (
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
                {validation.errors.supplier_invoice_number ? (
                  <span className="mt-1 block text-[11px] font-semibold text-destructive">
                    {validation.errors.supplier_invoice_number}
                  </span>
                ) : null}
              </div>

              {/* تاريخ الاستحقاق */}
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
            </div>

            <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
              <p>
                {ar
                  ? "سيُثبت المصروف كالتزام على المنشأة وفق حساب المورد المربوط في إعدادات المصروفات، ثم تتم تسويته عند الدفع."
                  : "Recorded as an accrued liability under accounts payable until settled through supplier payments."}
              </p>
            </div>
          </div>
        )}

        {/*
          يمكن للمخول اعتماد سند الصرف وترحيله مباشرة مع حفظ سبب العملية في سجل التدقيق.
        */}
        {opMode === "CASH_PAYMENT" && canDirectApproveAndPost && !isEditing ? (
          <div className="rounded-2xl border border-primary/25 bg-primary/5 p-3.5 sm:p-4 space-y-2.5">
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
                    ? "اعتماد وترحيل مباشر للمستخدم المخول"
                    : "Direct approval and posting for authorized users"}
                </span>
                <p className="mt-0.5 text-[11px] font-normal leading-4 text-muted-foreground">
                  {ar ? "يسجل الإجراء في سجل التدقيق." : "The action is recorded in the audit log."}
                </p>
              </div>
            </label>
            {ownerDraftOverride && (
              <input
                type="text"
                value={ownerDraftReason}
                onChange={(event) => setOwnerDraftReason(event.target.value)}
                placeholder={ar ? "ملاحظة الاعتماد (اختيارية)" : "Approval note (optional)"}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            )}
          </div>
        ) : null}

        {/* ─── خيارات محاسبية اختيارية ─── */}
        <div className="rounded-2xl border border-border/70 bg-surface/30 p-3">
          <button
            type="button"
            onClick={() => setShowAdvanced((prev) => !prev)}
            className="flex w-full items-center justify-between text-xs font-bold text-muted-foreground hover:text-foreground transition"
          >
            <span className="flex items-center gap-2">
              <Landmark className="size-3.5 text-muted-foreground" />
              {ar ? "خيارات إضافية" : "Additional Dimensions"}
            </span>
            <ChevronDown
              className={cn("size-4 transition-transform", showAdvanced && "rotate-180")}
            />
          </button>

          {showAdvanced && (
            <div className="mt-3 grid gap-3 border-t border-border/50 pt-3 sm:grid-cols-1">
              {(lookups?.warehouses?.length ?? 0) > 1 || Boolean(header.warehouse_id) ? (
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                    {ar ? "المستودع" : "Warehouse"}
                  </label>
                  <select
                    value={header.warehouse_id}
                    onChange={(e) => setHeaderField("warehouse_id", e.target.value)}
                    className={cn(selectClass, "h-9 text-xs")}
                  >
                    <option value="">{ar ? "اختر المستودع…" : "Select warehouse…"}</option>
                    {(lookups?.warehouses ?? []).map((w) => (
                      <option key={w.id} value={w.id}>
                        {ar ? w.name_ar || w.name : w.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                  {ar ? "ملاحظات داخلية (اختياري)" : "Internal Notes"}
                </label>
                <textarea
                  value={header.note}
                  onChange={(e) => setHeaderField("note", e.target.value)}
                  rows={2}
                  className="w-full rounded-xl border border-input bg-surface px-3 py-2 text-xs text-foreground outline-none transition focus:border-primary/60"
                  placeholder={ar ? "ملاحظة إضافية للتوثيق الداخلي..." : "Internal notes..."}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </VortexDrawerDialog>
  );
}

const selectClass =
  "h-11 w-full min-w-0 rounded-xl border border-input bg-surface px-3 text-sm font-semibold text-foreground transition focus:border-primary/60 focus:outline-none focus:ring-4 focus:ring-primary/10";

/**
 * نصوص النموذج محفوظة كسلاسل (كما تأتي من المسودة)، والمكوّن الموحّد
 * `AmountInput` يعمل بقيمة `number | null`. الدالة هي جسر التحويل:
 * النص الفارغ أو غير الرقمي يصبح null بدل NaN.
 */
function toNumberOrNull(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

export type { ExpenseDetail };
