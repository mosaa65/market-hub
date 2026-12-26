import { useState, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { MillingField, MillingInput } from "@/components/milling/milling-ui";
import { AmountInput } from "@/components/commerce/amount-input";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { useExpenseLookups, useExpenseMutations } from "@/hooks/use-expenses";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { expenseKeys, parseAmount, roundMoney, today } from "@/lib/expenses/query-keys";
import { Factory, Sparkles, Tag, Search, CheckCircle2, ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface QuickProductionExpenseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  warehouseId?: string;
  defaultDate?: string;
  onExpenseAdded?: (expenseEntryId?: string, amount?: number) => void | Promise<void>;
}

export function QuickProductionExpenseDialog({
  open,
  onOpenChange,
  warehouseId,
  defaultDate,
  onExpenseAdded,
}: QuickProductionExpenseDialogProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const { hasRole, isPlatformSuperadmin } = useAuth();
  const canDirectApproveAndPost = hasRole("owner") || hasRole("manager") || isPlatformSuperadmin;
  const queryClient = useQueryClient();
  const lookups = useExpenseLookups();
  const mutations = useExpenseMutations();
  const { currencySymbol } = useCompanyCurrency();

  const [amountStr, setAmountStr] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [description, setDescription] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [submitting, setSubmitting] = useState(false);
  const [catSearch, setCatSearch] = useState("");
  const [catOpen, setCatOpen] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);

  // حسابات التصنيع فقط، مع إزالة التكرار وإعطاء الأولوية للحساب الرسمي
  const eligibleCategories = useMemo(() => {
    const raw = (lookups.data?.categories ?? [])
      .filter(
        (c) =>
          c.is_active &&
          c.account_costing_scope === "MANUFACTURING" &&
          ["5251", "5252", "5253"].includes(c.account_code ?? "") &&
          c.account_id,
      )
      .sort((a, b) => (b.usage_count || 0) - (a.usage_count || 0));

    const seen = new Set<string>();
    const result: typeof raw = [];

    for (const cat of raw) {
      const code = (cat.account_code || "").trim();
      const accId = (cat.account_id || "").trim();
      const label = (ar ? cat.name_ar || cat.name : cat.name || "").trim().toLowerCase();
      // منع التكرار بناءً على رمز الحساب المحاسبي أو المعرف
      const key = code ? `code_${code}` : accId ? `acc_${accId}` : label || cat.id;

      if (!seen.has(key) || cat.id === categoryId) {
        seen.add(key);
        result.push(cat);
      }
    }
    return result;
  }, [lookups.data?.categories, ar, categoryId]);

  const selectedCategory = useMemo(() => {
    return eligibleCategories.find((c) => c.id === categoryId);
  }, [eligibleCategories, categoryId]);

  // إرجاع الاسم الرسمي للحساب المالي (مثل 5316 · مواد تعبئة وتغليف)
  const getCategoryDisplayName = (cat: (typeof eligibleCategories)[number]) => {
    const code = cat.account_code?.trim();
    const officialName =
      cat.account_name_ar?.trim() ||
      cat.account_name?.trim() ||
      (ar ? cat.name_ar || cat.name : cat.name);
    return code ? `${code} · ${officialName}` : officialName;
  };

  const filteredCategories = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    if (!q) return eligibleCategories;
    return eligibleCategories.filter((cat) => {
      const name = (ar ? cat.name_ar || cat.name : cat.name || "").toLowerCase();
      const code = (cat.account_code || "").toLowerCase();
      const accName = (cat.account_name_ar || cat.account_name || "").toLowerCase();
      return name.includes(q) || code.includes(q) || accName.includes(q);
    });
  }, [eligibleCategories, catSearch, ar]);

  const handleSelectCategory = (cat: (typeof eligibleCategories)[number]) => {
    setCategoryId(cat.id);
    setCatOpen(false);
    setCatSearch("");
    const officialTitle = getCategoryDisplayName(cat);

    // إذا كان الوصف فارغاً أو يطابق اسماً قديماً يتم تعبئته بالاسم الرسمي مباشرة
    if (
      !description.trim() ||
      eligibleCategories.some(
        (c) =>
          getCategoryDisplayName(c) === description.trim() ||
          (c.name_ar && c.name_ar === description.trim()) ||
          c.name === description.trim(),
      )
    ) {
      setDescription(officialTitle);
    }
  };

  const parsedAmount = parseAmount(amountStr);
  const isValid =
    parsedAmount.ok && parsedAmount.value > 0 && Boolean(categoryId) && Boolean(description.trim());

  const resetForm = () => {
    setAmountStr("");
    setCategoryId("");
    setDescription("");
    setPaymentMethod("cash");
    setSettlement({ method: "cash", paymentMethodId: "cash" });
    setCatSearch("");
    setCatOpen(false);
  };

  const handleSaveAndAllocate = async () => {
    if (!isValid) {
      toast.error(ar ? "يرجى ملء جميع الحقول المطلوبة" : "Please fill in all required fields");
      return;
    }

    setSubmitting(true);
    try {
      const lineAmount = roundMoney(parsedAmount.value);
      const reqKey = globalThis.crypto?.randomUUID?.() ?? `prod-exp-${Date.now()}`;

      const effectiveDate = defaultDate || today();
      // 1. إنشاء تكلفة قابلة للإسناد المباشر إلى التشغيلة
      const expenseInput = {
        expense_date: effectiveDate,
        entry_type: "DIRECT",
        payee_type: "NONE",
        warehouse_id: warehouseId || null,
        cost_center_id: null,
        description: description.trim(),
        submit: true,
        tax_mode: "NONE",
        tax_recoverable: false,
        costing_scope: "MANUFACTURING",
        idempotency_key: reqKey,
        silent: true,
        lines: [
          {
            category_id: categoryId,
            description: description.trim(),
            quantity: 1,
            unit_price: lineAmount,
            tax_rate: 0,
            cost_center_id: null,
          },
        ],
      };

      if (!canDirectApproveAndPost) {
        const created = await mutations.create.mutateAsync(expenseInput as never);
        if (!created?.id) throw new Error(ar ? "تعذر إنشاء المصروف" : "Failed to create expense");
        await queryClient.invalidateQueries({ queryKey: expenseKeys.all });
        toast.info(
          ar
            ? "تم تسجيل المصروف وإرساله للاعتماد؛ سيظهر في مصادر الإنتاج بمجرد اعتماده وترحيله."
            : "Expense recorded and submitted for approval; it will appear once approved and posted.",
        );
        resetForm();
        onOpenChange(false);
        return;
      }

      // 2. إنشاء واعتماد وترحيل وسداد فوري في طلب واحد ذري: لا يبقى مصروف
      //    «معتمد» بلا ترحيل إذا فشلت خطوة.
      const created = await mutations.createDirect.mutateAsync({
        ...(expenseInput as never as Parameters<typeof mutations.create.mutateAsync>[0]),
        approval_reason: ar
          ? "مصروف تشغيلي مباشر مرتبط بأمر إنتاج"
          : "Direct production operational expense",
        payment: {
          paymentMethod: settlement.paymentMethodId || paymentMethod || "cash",
          paymentMethodId: settlement.paymentMethodId || paymentMethod || "cash",
          cashboxId: settlement.cashboxId || null,
          bankAccountId: settlement.bankAccountId || null,
          paymentDate: effectiveDate,
        },
      });
      if (!created?.id) throw new Error(ar ? "تعذر إنشاء المصروف" : "Failed to create expense");

      // 3. تحديث الكاش وإتاحة المصدر في شاشة الإنتاج (القائمة الخفيفة فقط).
      await queryClient.invalidateQueries({ queryKey: ["company-production-expense-sources"] });
      await queryClient.invalidateQueries({ queryKey: expenseKeys.all });

      await onExpenseAdded?.(created.id, lineAmount);

      toast.success(
        ar
          ? "تم تسجيل وصرف المصروف وإضافته للتشغيلة بنجاح"
          : "Expense recorded and added to the production run",
      );

      resetForm();
      onOpenChange(false);
    } catch (err: any) {
      toast.error(
        mutations.describeError(err) || (ar ? "تعذر تسجيل المصروف" : "Failed to record expense"),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg rounded-2xl p-6">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary">
              <Factory className="size-5" />
            </span>
            <div>
              <DialogTitle className="text-base font-bold">
                {ar ? "إضافة مصروف للتشغيلة" : "Add Production Expense"}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                {ar
                  ? "تسجيل وصرف تكلفة مباشرة للتشغيلة دون مغادرة الصفحة. المصروفات العامة لا تُضاف هنا."
                  : "Quick expense disbursement allocated directly to this production run."}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* المبلغ */}
          <div className="space-y-1.5">
            <label
              htmlFor="quick-prod-expense-amount"
              className="text-xs font-bold text-foreground"
            >
              {ar ? "مبلغ المصروف *" : "Expense Amount *"}
            </label>
            <div className="relative flex items-center">
              <AmountInput
                ref={amountRef}
                id="quick-prod-expense-amount"
                label={ar ? "مبلغ المصروف" : "Expense Amount"}
                value={amountStr}
                onValueChange={setAmountStr}
                placeholder="0.00"
                dir="ltr"
                className="h-11 w-full rounded-xl border border-input bg-background pe-12 ps-3 text-lg font-bold text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              />
              <span className="pointer-events-none absolute end-3 select-none text-xs font-bold text-muted-foreground">
                {currencySymbol || (ar ? "ر.ي" : "YER")}
              </span>
            </div>
          </div>

          {/* البند وقائمة الاختيار الحديثة مع البحث والأيقونات والحساب الرسمي */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {ar ? "بند وحساب المصروف الإنتاجي *" : "Production Expense Account *"}
            </label>

            <button
              type="button"
              disabled={lookups.isLoading}
              onClick={() => setCatOpen((prev) => !prev)}
              className={cn(
                "flex h-11 w-full items-center justify-between rounded-xl border border-input bg-background px-3 text-start text-sm font-semibold transition hover:border-primary/50 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20",
                !categoryId && "text-muted-foreground font-normal",
              )}
            >
              <span className="flex items-center gap-2.5 truncate">
                <span
                  className={cn(
                    "grid size-7 shrink-0 place-items-center rounded-lg",
                    selectedCategory
                      ? "bg-primary/10 text-primary"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  <Tag className="size-3.5" />
                </span>
                <span className="truncate">
                  {selectedCategory
                    ? getCategoryDisplayName(selectedCategory)
                    : ar
                      ? "اختر بند وحساب المصروف…"
                      : "Choose expense account…"}
                </span>
              </span>
              <ChevronDown
                className={cn(
                  "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
                  catOpen && "rotate-180",
                )}
              />
            </button>

            {/* القائمة المنبثقة للبحث والاختيار المرتب */}
            {catOpen && (
              <div className="rounded-xl border border-border/80 bg-popover p-2 shadow-lg space-y-2 animate-in fade-in-50 zoom-in-95">
                <div className="flex items-center gap-2 rounded-lg border border-input bg-background px-2.5 py-1.5">
                  <Search className="size-4 shrink-0 text-muted-foreground" />
                  <input
                    autoFocus
                    type="text"
                    value={catSearch}
                    onChange={(e) => setCatSearch(e.target.value)}
                    placeholder={
                      ar
                        ? "ابحث برمز الحساب (مثلاً: 5316) أو الاسم…"
                        : "Search by account code or name…"
                    }
                    className="h-7 w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
                  />
                  {catSearch && (
                    <button
                      type="button"
                      onClick={() => setCatSearch("")}
                      className="text-muted-foreground hover:text-foreground p-0.5"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>

                <div className="max-h-52 overflow-y-auto space-y-1">
                  {filteredCategories.length === 0 ? (
                    <div className="py-4 text-center text-xs text-muted-foreground">
                      {ar ? "لا توجد بنود مطابقة للبحث" : "No matching expense accounts"}
                    </div>
                  ) : (
                    filteredCategories.map((cat) => {
                      const active = cat.id === categoryId;
                      const displayName = getCategoryDisplayName(cat);
                      const hasDiffInternalName =
                        cat.name_ar &&
                        cat.account_name_ar &&
                        cat.name_ar.trim() !== cat.account_name_ar.trim();

                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => handleSelectCategory(cat)}
                          className={cn(
                            "flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-start transition",
                            active
                              ? "bg-primary/10 text-primary font-bold ring-1 ring-primary/30"
                              : "hover:bg-muted text-foreground",
                          )}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={cn(
                                "grid size-7 shrink-0 place-items-center rounded-lg",
                                active
                                  ? "bg-primary text-primary-foreground"
                                  : "bg-muted text-muted-foreground",
                              )}
                            >
                              <Tag className="size-3.5" />
                            </span>
                            <div className="min-w-0">
                              <span className="block truncate text-xs font-bold leading-snug">
                                {displayName}
                              </span>
                              {hasDiffInternalName && (
                                <span className="block truncate text-[10px] text-muted-foreground">
                                  {ar ? `مرتبط بـ: ${cat.name_ar}` : `Linked: ${cat.name}`}
                                </span>
                              )}
                            </div>
                          </div>
                          {active && <CheckCircle2 className="size-4 shrink-0 text-primary" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {eligibleCategories.length === 0 && !lookups.isLoading && (
              <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                {ar
                  ? "لا توجد حسابات تكلفة مباشرة جاهزة. تأكد من تطبيق تحديث دليل الحسابات ووجود حسابات الإنتاج المباشرة."
                  : "No direct production cost accounts are ready. Apply the chart update and confirm the production cost accounts are available."}
              </p>
            )}
          </div>

          {/* البيان */}
          <MillingField label={ar ? "البيان / الوصف *" : "Description / Memo *"}>
            <MillingInput
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                ar
                  ? "مثال: أجرة عامل خاص بالتشغيلة، وقود مقاس لها..."
                  : "e.g. Dedicated labor, measured fuel..."
              }
            />
          </MillingField>

          {/* مصدر الدفع */}
          <div className="space-y-1.5 pt-1">
            <label className="block text-xs font-bold text-muted-foreground">
              {ar ? "طريقة الصرف والخصم:" : "Payment Source:"}
            </label>
            <DynamicPaymentSelector
              context="expenses"
              value={paymentMethod}
              onChange={setPaymentMethod}
              settlement={settlement}
              onSettlementChange={setSettlement}
              includeCredit={false}
            />
          </div>
        </div>

        <DialogFooter className="flex flex-row items-center justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            {ar ? "إلغاء" : "Cancel"}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleSaveAndAllocate}
            loading={submitting}
            disabled={!isValid || submitting}
            className="rounded-xl font-bold shadow-sm"
          >
            <Sparkles className="size-3.5 me-1.5" />
            {ar ? "صرف وإضافة للتشغيلة" : "Save & Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
