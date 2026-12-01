import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, Landmark, Pencil, Plus, Search, Tags, X } from "lucide-react";
import { toast } from "sonner";
import { DataTable } from "@/components/ui/data-table";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import {
  expenseCategoriesFn,
  expenseCategoryAccountsFn,
  saveExpenseCategoryFn,
} from "@/functions/expenses/expense-settings";
import { expenseKeys } from "@/lib/expenses/query-keys";
import { cn } from "@/lib/utils";

interface ExpenseCategory {
  id: string;
  name: string;
  name_ar: string | null;
  notes: string | null;
  is_active: boolean;
  account_id: string | null;
  account_costing_scope: string | null;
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
          name: input.name.trim() || input.name_ar.trim(),
          nameAr: input.name_ar.trim() || input.name.trim(),
          accountId: input.account_id || null,
          sortOrder: null,
          notes: input.notes.trim(),
          isActive: true,
        },
      });
      if (!saved?.id) throw new Error("لم يتم إرجاع معرّف تصنيف المصروف");
      return saved.id as string;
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
    setForm(emptyForm());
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
    // إصلاح: كانت تُسقط البنود غير المرتبطة بحساب فيختفي بند ناقص الإعداد
    // بدل أن يرى المستخدم أنه يحتاج ربطًا. الآن نعرضها ونضع عليها علامة.
    const list = categories.data ?? [];
    if (!searchQuery.trim()) return list;
    const q = searchQuery.trim().toLowerCase();
    return list.filter((c) => {
      const name = (c.name_ar || c.name || "").toLowerCase();
      const code = accounts.data?.find((a) => a.id === c.account_id)?.code?.toLowerCase() ?? "";
      return name.includes(q) || code.includes(q);
    });
  }, [categories.data, accounts.data, searchQuery]);

  const unmappedCount = useMemo(
    () => (categories.data ?? []).filter((c) => !c.account_id).length,
    [categories.data],
  );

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
                ? "كل بند يرحّل إلى حسابه المرتبط. يجوز ربط أكثر من وصف بالحساب نفسه للتقارير التفصيلية؛ القيد يظل على الحساب الواحد. حسابات الإنتاج تُدار من شاشة الإنتاج، والحسابات ذات الواجهات الخاصة لا تُستخدم كمصروف يدوي."
                : "Each item posts to its linked account. Multiple labels may share one account for detailed reports; the journal still posts to that account. Production and dedicated-workflow accounts stay out of manual expense setup."}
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
        {unmappedCount > 0 ? (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 text-xs text-amber-700 dark:text-amber-300">
            <span className="mt-0.5 size-1.5 shrink-0 rounded-full bg-amber-500" />
            <p className="leading-relaxed">
              {isAr
                ? `${unmappedCount} بند غير مربوط بحساب مصروف نشط — لن يُرحّل حتى يُربط. اضغط «اربط الآن» على البند.`
                : `${unmappedCount} item(s) have no active expense account — they cannot post until mapped. Use “Link now”.`}
            </p>
          </div>
        ) : null}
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
          <span className="shrink-0 rounded-md bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            {filteredCategories.length}
          </span>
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
        {categories.isLoading || accounts.isLoading ? (
          <p className="py-8 text-center text-xs text-muted-foreground">
            {isAr ? "جارٍ تحميل البنود…" : "Loading items…"}
          </p>
        ) : categories.error || accounts.error ? (
          <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-xs text-destructive">
            {isAr ? "تعذر تحميل دليل بنود المصروفات." : "Could not load expense items."}
          </div>
        ) : filteredCategories.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border/80 p-8 text-center text-xs text-muted-foreground">
            {isAr ? "لا توجد بنود مصروفات تطابق البحث." : "No expense items found."}
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border/70 bg-card">
            <DataTable<ExpenseCategory>
              rows={filteredCategories}
              rowKey={(cat) => cat.id}
              stickyHeader={false}
              pageSize={0}
              columns={[
                {
                  key: "name",
                  header: isAr ? "بند المصروف" : "Item Name",
                  cell: (cat) => (
                    <div className="flex flex-col">
                      <span className="font-bold text-foreground">
                        {isAr ? cat.name_ar || cat.name : cat.name}
                      </span>
                      {cat.notes && (
                        <span className="mt-0.5 text-[10px] text-muted-foreground">
                          {cat.notes}
                        </span>
                      )}
                    </div>
                  ),
                },
                {
                  key: "account",
                  header: isAr ? "الحساب المحاسبي" : "Ledger Account",
                  cell: (cat) => {
                    const matchedAcc = accounts.data?.find((a) => a.id === cat.account_id);
                    if (!matchedAcc) {
                      return (
                        <button
                          type="button"
                          onClick={() => openEditDialog(cat)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-700 transition hover:bg-amber-500/20 dark:text-amber-300"
                        >
                          <Landmark className="size-3" />
                          {isAr ? "غير مربوط — اربط الآن" : "Unmapped — link now"}
                        </button>
                      );
                    }
                    return (
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-primary/20 bg-primary/5 px-2.5 py-1 font-mono text-[11px] font-semibold text-primary">
                        <Landmark className="size-3" />
                        {matchedAcc.code} · {matchedAcc.name_ar || matchedAcc.code}
                        {cat.account_costing_scope === "MANUFACTURING" && (
                          <span className="ms-1 rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[9px] text-emerald-700 dark:text-emerald-300">
                            {isAr ? "تصنيع" : "Manufacturing"}
                          </span>
                        )}
                        {cat.account_costing_scope === "MILLING_SERVICE" && (
                          <span className="ms-1 rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[9px] text-sky-700 dark:text-sky-300">
                            {isAr ? "خدمة طحن" : "Milling service"}
                          </span>
                        )}
                      </span>
                    );
                  },
                },
                {
                  key: "status",
                  header: isAr ? "الحالة" : "Status",
                  align: "center",
                  width: "w-[110px]",
                  cell: (cat) =>
                    cat.is_active ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="size-2.5" />
                        {isAr ? "نشط" : "Active"}
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                        {isAr ? "مؤرشف" : "Archived"}
                      </span>
                    ),
                },
                ...(canEdit
                  ? [
                      {
                        key: "actions",
                        header: isAr ? "الإجراءات" : "Actions",
                        align: "end" as const,
                        width: "w-[180px]",
                        cell: (cat: ExpenseCategory) => (
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openEditDialog(cat)}
                              className="h-8 rounded-lg px-2 text-xs"
                            >
                              <Pencil className="me-1 size-3.5" />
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
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        )}

        {/* حوار إضافة/تعديل بند المصروف — الحاوية الموحّدة VortexDrawerDialog */}
        <VortexDrawerDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          size="md"
          icon={<Tags className="size-5" />}
          eyebrow={isAr ? "بند مصروف" : "Expense item"}
          title={
            form.id
              ? isAr
                ? "تعديل بند المصروف"
                : "Edit expense item"
              : isAr
                ? "بند مصروف جديد"
                : "New expense item"
          }
          subtitle={
            isAr
              ? "حدد الاسم والحساب المحاسبي الذي تُرحّل إليه القيود تلقائيًا."
              : "Choose the name and the ledger account its journals post to."
          }
          footer={
            <div className="flex w-full items-center justify-end gap-2">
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
                disabled={
                  save.isPending || (!form.name.trim() && !form.name_ar.trim()) || !form.account_id
                }
                loading={save.isPending}
                onClick={() => save.mutate(form)}
                className="rounded-xl font-bold"
              >
                <Check className="me-1 size-3.5" />
                {isAr ? "حفظ البند" : "Save item"}
              </Button>
            </div>
          }
        >
          <div className="space-y-3.5">
            <div className="space-y-1">
              <Label htmlFor="cat-name-ar" className="text-xs font-bold">
                {isAr ? "اسم البند بالعربية *" : "Arabic name *"}
              </Label>
              <Input
                id="cat-name-ar"
                value={form.name_ar}
                onChange={(e) => setForm({ ...form, name_ar: e.target.value })}
                placeholder={isAr ? "مثال: فاتورة كهرباء ومياه" : "e.g. Electricity and water bill"}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="cat-name-en" className="text-xs font-bold">
                {isAr ? "اسم إضافي (اختياري)" : "Secondary name (optional)"}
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
                {isAr ? "الحساب المحاسبي في الدليل (فئة 5xxx) *" : "Chart account (5xxx) *"}
              </Label>
              {/* إصلاح: كان الربط مقفلاً مطلقًا فلا يمكن تصحيح خطأ اختيار. */}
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
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                {isAr
                  ? "يُربط البند بحساب مصروف نشط إلزاميًا. تغيير الحساب لا يُعيد ترحيل القيود السابقة (تبقى على الحساب القديم)، لكن المصروفات الجديدة تُرحّل على الحساب الجديد."
                  : "An active expense account is required. Changing it does not re-post past journals (they stay on the old account); new expenses post to the new one."}
              </p>
            </div>

            <div className="space-y-1">
              <Label htmlFor="cat-notes" className="text-xs font-bold">
                {isAr ? "ملاحظة الاستخدام" : "Usage notes"}
              </Label>
              <Input
                id="cat-notes"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder={isAr ? "ملاحظات إضافية اختيارية" : "Optional notes"}
              />
            </div>
          </div>
        </VortexDrawerDialog>
      </CardContent>
    </Card>
  );
}
