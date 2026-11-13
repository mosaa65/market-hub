import { useState, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { AmountInput } from "@/components/ui/amount-input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { MillingField, MillingInput, MillingSelect } from "@/components/milling/milling-ui";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { useExpenseLookups, useExpenseMutations } from "@/hooks/use-expenses";
import { expenseKeys, parseAmount, roundMoney, today } from "@/lib/expenses/query-keys";
import { Coins, Factory, Sparkles } from "lucide-react";

interface QuickProductionExpenseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  costCenterId: string;
  costCenterName?: string;
  warehouseId?: string;
  onExpenseAdded?: (expenseLineId?: string, amount?: number) => void;
}

export function QuickProductionExpenseDialog({
  open,
  onOpenChange,
  costCenterId,
  costCenterName,
  warehouseId,
  onExpenseAdded,
}: QuickProductionExpenseDialogProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const { hasRole, isPlatformSuperadmin } = useAuth();
  const queryClient = useQueryClient();
  const lookups = useExpenseLookups();
  const mutations = useExpenseMutations();

  const [amountStr, setAmountStr] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [description, setDescription] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [submitting, setSubmitting] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);

  // تصنيفات مؤهلة للإنتاج ومركز التكلفة
  const eligibleCategories = useMemo(() => {
    return (lookups.data?.categories ?? []).filter(
      (c) => c.is_active && c.production_cost_eligible && c.account_id,
    );
  }, [lookups.data?.categories]);

  const parsedAmount = parseAmount(amountStr);
  const isValid =
    parsedAmount.ok && parsedAmount.value > 0 && Boolean(categoryId) && Boolean(description.trim());

  const resetForm = () => {
    setAmountStr("");
    setCategoryId("");
    setDescription("");
    setPaymentMethod("cash");
    setSettlement({ method: "cash", paymentMethodId: "cash" });
  };

  const handleSaveAndAllocate = async () => {
    if (!isValid || !costCenterId) {
      toast.error(ar ? "يرجى ملء جميع الحقول المطلوبة" : "Please fill in all required fields");
      return;
    }

    setSubmitting(true);
    try {
      const lineAmount = roundMoney(parsedAmount.value);
      const reqKey = globalThis.crypto?.randomUUID?.() ?? `prod-exp-${Date.now()}`;

      /*
       * الرسائل موحّدة: كل خطوات العملية تعمل بوضع صامت (silent) في الـ hooks
       * ورسالة واحدة فقط تظهر هنا في النهاية — نجاح واحد أو فشل واحد.
       */
      // 1. إنشاء المصروف مسنداً لمركز التكلفة مباشرة
      const created = await mutations.create.mutateAsync({
        expense_date: today(),
        entry_type: "DIRECT",
        payee_type: "NONE",
        warehouse_id: warehouseId || null,
        cost_center_id: costCenterId,
        description: description.trim(),
        submit: false,
        tax_mode: "NONE",
        tax_recoverable: false,
        idempotency_key: reqKey,
        silent: true,
        lines: [
          {
            category_id: categoryId,
            description: description.trim(),
            quantity: 1,
            unit_price: lineAmount,
            tax_rate: 0,
            cost_center_id: costCenterId,
          },
        ],
      });

      if (!created?.id) throw new Error("تعذر إنشاء المصروف");

      // 2. اعتماد وترحيل وسداد فوري للمصروف التشغيلي
      const approved = await mutations.decide.mutateAsync({
        id: created.id,
        approve: true,
        version: created.version,
        reason: ar
          ? "مصروف تشغيلي مباشر مرتبط بأمر إنتاج"
          : "Direct production operational expense",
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
        accountId: settlement.chartAccountId || null,
        paymentDate: today(),
        silent: true,
      });

      // 3. تحديث الكاش وإتاحة المصدر في شاشة الإنتاج
      await queryClient.invalidateQueries({ queryKey: ["company-production"] });
      await queryClient.invalidateQueries({ queryKey: expenseKeys.all });

      toast.success(
        ar
          ? "تم تسجيل وصرف المصروف وإضافته لمركز التكلفة بنجاح"
          : "Expense recorded and assigned to production center successfully",
      );

      resetForm();
      onOpenChange(false);
      onExpenseAdded?.(undefined, lineAmount);
    } catch (err: any) {
      toast.error(err?.message || (ar ? "تعذر تسجيل المصروف" : "Failed to record expense"));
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
                  ? `تسجيل وصرف مباشر على مركز «${costCenterName || "الإنتاج"}» دون مغادرة الصفحة.`
                  : "Quick expense disbursement allocated directly to this production run."}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* المبلغ */}
          <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 space-y-1">
            <label className="text-xs font-bold text-foreground">
              {ar ? "مبلغ المصروف *" : "Expense Amount *"}
            </label>
            <AmountInput
              ref={amountRef}
              min={0}
              value={parsedAmount.ok ? parsedAmount.value : null}
              onValueChange={(val) => setAmountStr(val == null ? "" : String(val))}
              placeholder="0.00"
              wordsClassName="text-xs"
              containerClassName="[&_input]:h-11 [&_input]:rounded-lg [&_input]:text-lg [&_input]:font-bold"
            />
          </div>

          {/* البند — بنفس أسلوب قوائم المطحنة المنسدلة */}
          <MillingField label={ar ? "بند المصروف الإنتاجي *" : "Production Expense Category *"}>
            <MillingSelect
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                const found = eligibleCategories.find((c) => c.id === e.target.value);
                if (found && !description) {
                  setDescription(ar ? found.name_ar || found.name : found.name);
                }
              }}
            >
              <option value="">{ar ? "اختر بند المصروف…" : "Select expense category…"}</option>
              {eligibleCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {ar ? cat.name_ar || cat.name : cat.name}
                </option>
              ))}
            </MillingSelect>
            {eligibleCategories.length === 0 && !lookups.isLoading && (
              <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                {ar
                  ? "لا توجد بنود مصروفات مؤهلة للإنتاج حالياً. فعّل «مؤهل للإنتاج» في إعدادات المصروفات."
                  : "No production-eligible categories. Enable eligibility in expense setup."}
              </p>
            )}
          </MillingField>

          {/* البيان */}
          <MillingField label={ar ? "البيان / الوصف *" : "Description / Memo *"}>
            <MillingInput
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={ar ? "مثال: أجور عمالة التشغيل، وقود طحن..." : "e.g. Labor, fuel..."}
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
