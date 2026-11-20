import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Landmark,
  Lock,
  Pencil,
  Plus,
  Search,
  Tags,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  expenseCategoriesFn,
  expenseCategoryAccountsFn,
  saveExpenseCategoryFn,
  setExpenseCategoryAccountFn,
  setProductionExpenseEligibilityFn,
} from "@/functions/expenses/expense-settings";
import { expenseKeys } from "@/lib/expenses/query-keys";
import { cn } from "@/lib/utils";

interface ExpenseCategory {
  id: string;
  name: string;
  name_ar: string | null;
  notes: string | null;
  is_active: boolean;
  production_cost_eligible: boolean;
  account_id: string | null;
}

interface ExpenseAccount {
  id: string;
  code: string;
  name_ar: string | null;
}

interface FormState {
  id: string | null;
  name: string;
  name_ar: string;
  notes: string;
  account_id: string;
}

const emptyForm = (): FormState => ({
  id: null,
  name: "",
  name_ar: "",
  notes: "",
  account_id: "",
});

export function ExpenseCategoriesSection({
  canEdit = false,
  lang = "ar",
}: {
  canEdit?: boolean;
  lang?: string;
}) {
  const isAr = lang === "ar";
  const client = useQueryClient();
  const [form, setForm] = useState<FormState>(emptyForm);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const categories = useQuery({
    queryKey: ["expense-category-management"],
    enabled: canEdit,
    queryFn: async () => (await expenseCategoriesFn()) as unknown as ExpenseCategory[],
  });

  const accounts = useQuery({
    queryKey: ["expense-category-accounts"],
    enabled: canEdit,
    queryFn: async () => (await expenseCategoryAccountsFn()) as unknown as ExpenseAccount[],
  });

  const save = useMutation({
    mutationFn: async (input: FormState) => {
      const saved = await saveExpenseCategoryFn({
        data: {
          id: input.id,
          name: input.name.trim(),
          nameAr: input.name_ar.trim(),
          sortOrder: null,
          notes: input.notes.trim(),
          isActive: true,
        },
      });
      const categoryId = input.id ?? saved?.id;
      if (!categoryId) throw new Error("لم يتم إرجاع معرّف تصنيف المصروف");

      await setExpenseCategoryAccountFn({
        data: { categoryId, accountId: input.account_id || null },
      });
      return categoryId as string;
    },
    onSuccess: async () => {
      toast.success(isAr ? "تم حفظ بند المصروف بنجاح" : "Expense category saved");
      setForm(emptyForm());
      setDialogOpen(false);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["expense-category-management"] }),
        client.invalidateQueries({ queryKey: ["company-production"] }),
        client.invalidateQueries({ queryKey: expenseKeys.lookups() }),
      ]);
    },
    onError: (error: any) => {
      toast.error(error?.message || (isAr ? "تعذر حفظ بند المصروف" : "Could not save category"));
    },
  });

  const eligibility = useMutation({
    mutationFn: async (input: { id: string; eligible: boolean }) => {
      await setProductionExpenseEligibilityFn({
        data: { categoryId: input.id, eligible: input.eligible },
      });
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["expense-category-management"] }),
        client.invalidateQueries({ queryKey: ["company-production"] }),
        client.invalidateQueries({ queryKey: expenseKeys.lookups() }),
      ]);
    },
    onError: (error: any) => {
      toast.error(
        error?.message || (isAr ? "تعذر تحديث أهلية البند" : "Could not update eligibility"),
      );
    },
  });

  /**
   * ربط قيد المادة/التحويلية بالدليل الحسابي لا يكفي لتغطية تكلفة مشتركة مثل
   * «رواتب وأجور» أو «إيجارات»: البند المشترك يجب أن يبقى جزئياً ويحمّل على التشغيلة
   * ما يخصها فقط. لذلك نختم البند بين ثلاثة حالات بدل مفتاح ثنائي يدفع المستخدم
   * إلى تأهيل البند العام كاملاً (فترسمل كل رواتب الإدارة والبيع).
   */
  const eligibilityMode = (cat: ExpenseCategory) =>
    cat.production_cost_eligible ? "partial" : "none";
  const applyEligibilityMode = (cat: ExpenseCategory, mode: string) => {
    eligibility.mutate({ id: cat.id, eligible: mode === "partial" });
  };

  const setActive = useMutation({
    mutationFn: async (category: ExpenseCategory) => {
      await saveExpenseCategoryFn({
        data: {
          id: category.id,
          name: category.name,
          nameAr: category.name_ar,
          sortOrder: null,
          notes: category.notes,
          isActive: !category.is_active,
        },
      });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["expense-category-management"] });
      void client.invalidateQueries({ queryKey: expenseKeys.lookups() });
    },
    onError: (error: any) => {
      toast.error(
        error?.message || (isAr ? "تعذر تحديث حالة البند" : "Could not update category status"),
      );
    },
  });

  const openCreateDialog = () => {
    // اختيار أول حساب مصروف افتراضي تلقائياً إن وُجد لتفادي البنود اليتيمة
    const defaultAcc = accounts.data?.[0]?.id ?? "";
    setForm({ ...emptyForm(), account_id: defaultAcc });
    setDialogOpen(true);
  };

  const openEditDialog = (category: ExpenseCategory) => {
    setForm({
      id: category.id,
      name: category.name,
      name_ar: category.name_ar ?? "",
      notes: category.notes ?? "",
      account_id: category.account_id ?? "",
    });
    setDialogOpen(true);
  };

  const filteredCategories = useMemo(() => {
    const list = categories.data ?? [];
    if (!searchQuery.trim()) return list;
    const q = searchQuery.trim().toLowerCase();
    return list.filter((c) => {
      const name = (c.name_ar || c.name || "").toLowerCase();
      const code = accounts.data?.find((a) => a.id === c.account_id)?.code?.toLowerCase() ?? "";
      return name.includes(q) || code.includes(q);
    });
  }, [categories.data, accounts.data, searchQuery]);

  return (
    <Card className="border-border/70 bg-card/80">
      <CardHeader>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Tags className="size-5 text-primary" />
              {isAr ? "دليل بنود وتصنيفات المصروفات" : "Expense Categories & Items"}
            </CardTitle>
            <CardDescription className="mt-1">
              {isAr
                ? "اربط كل بند بمصروف 5xxx في دليل الحسابات. «محصور بالتشغيلة» يعني أن البند يمكن تحميل جزء منه على تشغيلة — لا تُؤهل الرواتب والإيجار العامة كاملة، بل أنشئ لها بنداً جزئياً."
                : "Map each item to a 5xxx expense account. “Allocated to runs” lets only the portion assigned to a run be capitalised into output inventory."}
            </CardDescription>
          </div>

          {canEdit && (
            <Button onClick={openCreateDialog} className="rounded-xl font-bold shadow-sm">
              <Plus className="size-4 me-1.5" />
              {isAr ? "إضافة بند مصروف جديد" : "Add Expense Item"}
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* شريط البحث والتصفية */}
        <div className="flex items-center gap-2 rounded-xl border border-border/60 bg-surface/50 px-3 py-1.5">
          <Search className="size-4 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isAr
                ? "بحث في بنود المصروفات أو رمز الحساب…"
                : "Search expense items or account codes…"
            }
            className="w-full bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>

        {/* الجدول الاحترافي على نسق واجهة العملاء */}
        {categories.isLoading ? (
          <p className="py-8 text-center text-xs text-muted-foreground">
            {isAr ? "جارٍ تحميل البنود…" : "Loading items…"}
          </p>
        ) : categories.error ? (
          <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-xs text-destructive">
            {isAr ? "تعذر تحميل دليل بنود المصروفات." : "Could not load expense items."}
          </div>
        ) : filteredCategories.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border/80 p-8 text-center text-xs text-muted-foreground">
            {isAr ? "لا توجد بنود مصروفات تطابق البحث." : "No expense items found."}
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border/70 bg-card">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border/60 bg-muted/40 text-[11px] font-semibold text-muted-foreground">
                    <th className="px-4 py-3 text-start">{isAr ? "بند المصروف" : "Item Name"}</th>
                    <th className="px-4 py-3 text-start">
                      {isAr ? "الحساب المحاسبي التابع له" : "Ledger Account"}
                    </th>
                    <th className="px-4 py-3 text-center">
                      {isAr ? "تكلفة التشغيلة (التحويل)" : "Production cost"}
                    </th>
                    <th className="px-4 py-3 text-center">{isAr ? "الحالة" : "Status"}</th>
                    {canEdit && (
                      <th className="px-4 py-3 text-end">{isAr ? "الإجراءات" : "Actions"}</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {filteredCategories.map((cat) => {
                    const matchedAcc = accounts.data?.find((a) => a.id === cat.account_id);
                    return (
                      <tr key={cat.id} className="transition-colors hover:bg-muted/20">
                        {/* الاسم والبيان */}
                        <td className="px-4 py-3">
                          <span className="block font-bold text-foreground">
                            {isAr ? cat.name_ar || cat.name : cat.name}
                          </span>
                          {cat.notes && (
                            <span className="mt-0.5 block text-[10px] text-muted-foreground">
                              {cat.notes}
                            </span>
                          )}
                        </td>

                        {/* الحساب المحاسبي */}
                        <td className="px-4 py-3">
                          {matchedAcc ? (
                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-primary/20 bg-primary/5 px-2.5 py-1 text-[11px] font-mono font-semibold text-primary">
                              <Landmark className="size-3" />
                              {matchedAcc.code} · {matchedAcc.name_ar || matchedAcc.code}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                              <AlertTriangle className="size-3" />
                              {isAr ? "غير مربوط بحساب" : "Unmapped"}
                            </span>
                          )}
                        </td>

                        {/* ربط البند بدليل الحسابات وأثره على تكلفة التشغيلة */}
                        <td className="px-4 py-3 text-center">
                          {canEdit && cat.is_active ? (
                            <Select
                              value={eligibilityMode(cat)}
                              onValueChange={(mode) => applyEligibilityMode(cat, mode)}
                              disabled={eligibility.isPending || !cat.account_id}
                            >
                              <SelectTrigger
                                className="mx-auto h-8 w-[150px] rounded-lg text-[11px] font-semibold"
                                aria-label={
                                  isAr ? "ربط البند بتكلفة التشغيلة" : "Production cost link"
                                }
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="none">
                                  {isAr ? "مصروف فترة — لا يُرسمل" : "Period expense"}
                                </SelectItem>
                                <SelectItem value="partial">
                                  {isAr ? "محصور بالتشغيلة (جزئي)" : "Allocated to runs"}
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">
                              {cat.production_cost_eligible ? "✓" : "—"}
                            </span>
                          )}
                        </td>

                        {/* الحالة */}
                        <td className="px-4 py-3 text-center">
                          {cat.is_active ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="size-2.5" />
                              {isAr ? "نشط" : "Active"}
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                              {isAr ? "مؤرشف" : "Archived"}
                            </span>
                          )}
                        </td>

                        {/* إجراءات */}
                        {canEdit && (
                          <td className="px-4 py-3 text-end">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => openEditDialog(cat)}
                                className="h-8 rounded-lg px-2 text-xs"
                              >
                                <Pencil className="size-3.5 me-1" />
                                {isAr ? "تعديل" : "Edit"}
                              </Button>

                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setActive.mutate(cat)}
                                disabled={setActive.isPending}
                                className="h-8 rounded-lg px-2 text-xs"
                              >
                                {cat.is_active
                                  ? isAr
                                    ? "أرشفة"
                                    : "Archive"
                                  : isAr
                                    ? "إعادة تفعيل"
                                    : "Activate"}
                              </Button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Modal لإضافة وتعديل بند المصروف */}
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="max-w-md rounded-2xl p-6">
            <DialogHeader>
              <DialogTitle className="text-base font-bold">
                {form.id
                  ? isAr
                    ? "تعديل بند المصروف"
                    : "Edit Expense Item"
                  : isAr
                    ? "إضافة بند مصروف جديد"
                    : "Add New Expense Item"}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                {isAr
                  ? "حدد اسم البند والحساب المحاسبي الذي ترحل إليه القيود تلقائياً."
                  : "Specify item name and the corresponding chart of accounts mapping."}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3.5 py-2">
              <div className="space-y-1">
                <Label htmlFor="cat-name-ar" className="text-xs font-bold">
                  {isAr ? "اسم البند بالعربية *" : "Arabic Name *"}
                </Label>
                <Input
                  id="cat-name-ar"
                  value={form.name_ar}
                  onChange={(e) => setForm({ ...form, name_ar: e.target.value })}
                  placeholder={isAr ? "مثال: كهرباء ومياه المطحنة" : "e.g. Electricity & Water"}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="cat-name-en" className="text-xs font-bold">
                  {isAr ? "الاسم اللاتيني / الرمز *" : "Name / Identifier *"}
                </Label>
                <Input
                  id="cat-name-en"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder={isAr ? "اسم بالإنجليزية أو مختصر" : "English name"}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="cat-account" className="text-xs font-bold">
                  {isAr ? "الحساب المحاسبي في الدليل (فئة 5xxx) *" : "Chart Account (5xxx) *"}
                </Label>
                {/* الربط مقفل: البند المربوط حسابه يبقى ثابتاً حتى لا تُفسد القيود المرحلة */}
                {Boolean(form.id) && form.account_id ? (
                  <div className="rounded-xl border border-primary/20 bg-primary/5 px-3 py-2.5">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-primary">
                      <Lock className="size-3.5" />
                      {(() => {
                        const acc = accounts.data?.find((a) => a.id === form.account_id);
                        return acc ? `${acc.code} · ${acc.name_ar || acc.code}` : "—";
                      })()}
                    </span>
                    <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                      {isAr
                        ? "هذا البند مربوط تلقائياً بحساب مصروف من دليل الحسابات، والحساب مقفل لحماية القيود المرحلة من أخطاء التغيير. لأي تعديل محاسبي راجع المالك."
                        : "This item is auto-mapped to a locked expense account to protect posted journals."}
                    </p>
                  </div>
                ) : (
                  <>
                    <select
                      id="cat-account"
                      value={form.account_id}
                      onChange={(e) => setForm({ ...form, account_id: e.target.value })}
                      className="h-10 w-full rounded-xl border border-input bg-surface px-3 text-xs font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
                    >
                      <option value="">{isAr ? "اختر الحساب المحاسبي…" : "Choose account…"}</option>
                      {(accounts.data ?? []).map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} · {acc.name_ar || acc.code}
                        </option>
                      ))}
                    </select>
                    <p className="text-[10px] text-muted-foreground">
                      {isAr
                        ? "يُربط البند بحساب مصروف نشط إلزامياً؛ بعد الحفظ يصبح الربط تلقائياً ومقفلاً لضمان دقة القيود."
                        : "Mapping is required and locks automatically after saving."}
                    </p>
                  </>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="cat-notes" className="text-xs font-bold">
                  {isAr ? "ملاحظة الاستخدام" : "Usage Notes"}
                </Label>
                <Input
                  id="cat-notes"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder={isAr ? "ملاحظات إضافية اختيارية" : "Optional notes"}
                />
              </div>
            </div>

            <DialogFooter className="flex flex-row items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDialogOpen(false)}
                disabled={save.isPending}
              >
                {isAr ? "إلغاء" : "Cancel"}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={save.isPending || (!form.name.trim() && !form.name_ar.trim())}
                loading={save.isPending}
                onClick={() => save.mutate(form)}
                className="rounded-xl font-bold"
              >
                <Check className="size-3.5 me-1" />
                {isAr ? "حفظ البند" : "Save Item"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
