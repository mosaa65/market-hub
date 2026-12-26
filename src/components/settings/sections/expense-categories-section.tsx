import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Check,
  CheckCircle2,
  EyeOff,
  Landmark,
  Pencil,
  Plus,
  ReceiptText,
  RotateCcw,
  Tags,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { VortexDrawerDialog, VortexMetricCard } from "@/components/vortex-ui";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsView } from "@/components/ui/records-view";
import { QuickFilterBar, type QuickFilterItem } from "@/components/ui/quick-filter-bar";
import { PrimaryAction } from "@/components/ui/primary-action";
import { StatusBadge } from "@/components/ui/status-badge";
import type { DataTableColumn } from "@/components/ui/data-table";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useExpenseLookups } from "@/hooks/use-expenses";
import {
  expenseCategoriesFn,
  expenseCategoryAccountsFn,
  saveExpenseCategoryFn,
} from "@/functions/expenses/expense-settings";
import {
  expenseCategoryScope,
  expenseDescriptionHint,
  expenseScopeLabel,
  type ExpenseCategoryScope,
} from "@/lib/expenses/category-catalog";
import { expenseKeys } from "@/lib/expenses/query-keys";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";

interface ExpenseCategory {
  id: string;
  name: string;
  name_ar: string | null;
  notes: string | null;
  is_active: boolean;
  account_id: string | null;
  account_code?: string | null;
  account_name_ar?: string | null;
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

interface Row extends ExpenseCategory {
  scope: ExpenseCategoryScope;
  usage: number;
  account?: ExpenseAccount;
  label: string;
}

type QuickFilter = "common" | "hidden" | "unmapped" | "archived" | "all";

const emptyForm = (): FormState => ({
  id: null,
  name: "",
  name_ar: "",
  notes: "",
  account_id: "",
});

/**
 * دليل بنود المصروفات — على نسق شاشة «التصنيفات والمجموعات»: مؤشرات إجمالية،
 * تصفية سريعة، وعرض جدول/بطاقات/قائمة.
 *
 * بنود الإنتاج والمطحنة والرواتب **مخفية من العرض الافتراضي فقط**: لا تُحذف ولا
 * يتغير حسابها، وتبقى تعمل في شاشاتها. تظهر تحت تصفية «مخفية».
 */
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

  const lookups = useExpenseLookups(canEdit);
  const [quick, setQuick] = useState<QuickFilter>("common");
  const [viewMode, setViewMode] = usePersistedViewMode("expense-categories", "table");
  const tr = (arText: string, enText: string) => (isAr ? arText : enText);

  const allRows = useMemo<Row[]>(() => {
    const usage = new Map(
      (lookups.data?.categories ?? []).map((c) => [c.id, Number(c.usage_count ?? 0)]),
    );
    return (categories.data ?? []).map((c) => {
      const account = accounts.data?.find((a) => a.id === c.account_id);
      return {
        ...c,
        account_code: c.account_code ?? account?.code ?? null,
        scope: expenseCategoryScope({ ...c, account_code: c.account_code ?? account?.code }),
        usage: usage.get(c.id) ?? 0,
        account,
        label: (isAr ? c.name_ar || c.name : c.name || c.name_ar) ?? "",
      };
    });
  }, [categories.data, accounts.data, lookups.data?.categories, isAr]);

  const stats = useMemo(() => {
    const common = allRows.filter((r) => r.scope === "common" && r.is_active);
    const hidden = allRows.filter((r) => r.scope !== "common");
    const mapped = common.filter((r) => r.account_id).length;
    const usage = common.reduce((sum, r) => sum + r.usage, 0);
    const top = [...common].sort((a, b) => b.usage - a.usage)[0];
    return {
      common: common.length,
      mapped,
      unmapped: common.length - mapped,
      mappedPct: common.length ? Math.round((mapped / common.length) * 100) : 0,
      usage,
      top: top && top.usage > 0 ? top : null,
      hidden: hidden.length,
      production: hidden.filter((r) => r.scope === "production").length,
      milling: hidden.filter((r) => r.scope === "milling").length,
      payroll: hidden.filter((r) => r.scope === "payroll").length,
      archived: allRows.filter((r) => r.scope === "common" && !r.is_active).length,
    };
  }, [allRows]);

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRows
      .filter((r) => {
        switch (quick) {
          case "common":
            return r.scope === "common" && r.is_active;
          case "hidden":
            return r.scope !== "common";
          case "unmapped":
            return r.scope === "common" && r.is_active && !r.account_id;
          case "archived":
            return r.scope === "common" && !r.is_active;
          default:
            return true;
        }
      })
      .filter(
        (r) =>
          !q ||
          r.label.toLowerCase().includes(q) ||
          (r.account_code ?? "").toLowerCase().includes(q),
      );
  }, [allRows, quick, searchQuery]);

  const quickItems: QuickFilterItem[] = [
    { id: "common", label: tr("البنود الظاهرة", "Shown"), count: stats.common, tone: "primary" },
    ...(stats.unmapped > 0
      ? [
          {
            id: "unmapped",
            label: tr("تحتاج ربطًا", "Need mapping"),
            count: stats.unmapped,
            tone: "warning" as const,
          },
        ]
      : []),
    { id: "archived", label: tr("مؤرشفة", "Archived"), count: stats.archived, tone: "danger" },
    {
      id: "hidden",
      label: tr("مخفية (إنتاج/مطحنة/رواتب)", "Hidden (production/milling/payroll)"),
      count: stats.hidden,
      tone: "info",
    },
    { id: "all", label: tr("الكل", "All"), count: allRows.length },
  ];

  const editable = (r: Row) => canEdit && r.scope === "common";

  const accountChip = (r: Row) =>
    r.account ? (
      <span className="inline-flex max-w-full items-center gap-1.5 truncate rounded-lg border border-primary/20 bg-primary/5 px-2 py-0.5 font-mono text-[11px] font-semibold text-primary">
        <Landmark className="size-3 shrink-0" />
        <span className="truncate">
          {r.account.code} · {r.account.name_ar || r.account.code}
        </span>
      </span>
    ) : r.account_code ? (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-muted/40 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
        <Landmark className="size-3" />
        {r.account_code}
        {r.account_name_ar ? ` · ${r.account_name_ar}` : ""}
      </span>
    ) : (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (editable(r)) openEditDialog(r);
        }}
        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 transition hover:bg-amber-500/20 dark:text-amber-300"
      >
        <Landmark className="size-3" />
        {tr("غير مربوط — اربط الآن", "Unmapped — link now")}
      </button>
    );

  const statusChip = (r: Row) =>
    r.scope !== "common" ? (
      <StatusBadge tone="info" icon={<EyeOff className="size-3" />}>
        {expenseScopeLabel(r.scope, isAr)}
      </StatusBadge>
    ) : r.is_active ? (
      <StatusBadge tone="success" icon={<CheckCircle2 className="size-3" />}>
        {tr("ظاهر", "Shown")}
      </StatusBadge>
    ) : (
      <StatusBadge tone="neutral">{tr("مؤرشف", "Archived")}</StatusBadge>
    );

  const usageText = (r: Row) =>
    r.usage > 0
      ? `${toSystemDigits(r.usage)} ${tr("حركة", "uses")}`
      : tr("لم يُستخدم بعد", "Not used yet");

  const actionsFor = (r: Row) =>
    editable(r) ? (
      <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => openEditDialog(r)}
          className="h-8 rounded-lg px-2 text-xs"
        >
          <Pencil className="me-1 size-3.5" />
          {tr("تعديل", "Edit")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setActive.mutate(r)}
          disabled={setActive.isPending}
          className="h-8 rounded-lg px-2 text-xs text-muted-foreground"
          title={r.is_active ? tr("أرشفة", "Archive") : tr("إعادة تفعيل", "Activate")}
        >
          {r.is_active ? <Archive className="size-3.5" /> : <RotateCcw className="size-3.5" />}
        </Button>
      </div>
    ) : null;

  const columns: DataTableColumn<Row>[] = [
    {
      key: "name",
      header: tr("بند المصروف", "Expense item"),
      cell: (r) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-bold text-foreground">{r.label}</span>
          <span className="mt-0.5 truncate text-[10px] text-muted-foreground">
            {r.notes || expenseDescriptionHint(r, isAr)}
          </span>
        </div>
      ),
    },
    { key: "account", header: tr("الحساب المحاسبي", "Ledger account"), cell: accountChip },
    {
      key: "usage",
      header: tr("الاستخدام", "Usage"),
      align: "center",
      width: "w-[120px]",
      cell: (r) => <span className="text-xs text-muted-foreground">{usageText(r)}</span>,
    },
    {
      key: "status",
      header: tr("الحالة", "Status"),
      align: "center",
      width: "w-[160px]",
      cell: statusChip,
    },
    ...(canEdit
      ? [
          {
            key: "actions",
            header: "",
            align: "end" as const,
            width: "w-[130px]",
            cell: actionsFor,
          },
        ]
      : []),
  ];

  const loading = categories.isLoading || accounts.isLoading;
  const error = categories.error || accounts.error;

  return (
    <div className="space-y-4">
      {/* المؤشرات */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        <VortexMetricCard
          title={tr("البنود الظاهرة", "Shown items")}
          value={stats.common}
          type="count"
          currency={false}
          icon={<Tags className="size-5" />}
          iconClassName="bg-primary/10 text-primary border border-primary/20"
          badge={tr("في شاشة المصروف", "In expense form")}
          subtitle={tr("البنود الرائجة للمصروفات اليومية", "Common day-to-day items")}
          onClick={() => setQuick("common")}
          highlight={quick === "common"}
          className="cursor-pointer"
        />
        <VortexMetricCard
          title={tr("مربوطة بحساب", "Mapped to account")}
          value={stats.mapped}
          type="count"
          currency={false}
          icon={<Landmark className="size-5" />}
          iconClassName="bg-emerald-500/10 text-emerald-600 border border-emerald-500/20"
          badge={`${toSystemDigits(stats.mappedPct)}%`}
          subtitle={
            stats.unmapped > 0
              ? tr(
                  `${toSystemDigits(stats.unmapped)} بند يحتاج ربطًا قبل الترحيل`,
                  `${stats.unmapped} item(s) need an account`,
                )
              : tr("كل البنود تُرحّل لحسابها", "Every item posts to its account")
          }
          onClick={stats.unmapped > 0 ? () => setQuick("unmapped") : undefined}
          highlight={quick === "unmapped"}
          className={stats.unmapped > 0 ? "cursor-pointer" : undefined}
        />
        <VortexMetricCard
          title={tr("حركات المصروف", "Expense lines")}
          value={stats.usage}
          type="count"
          currency={false}
          icon={<ReceiptText className="size-5" />}
          iconClassName="bg-sky-500/10 text-sky-600 border border-sky-500/20"
          badge={tr("على البنود الظاهرة", "On shown items")}
          subtitle={
            stats.top
              ? tr(`الأكثر استخدامًا: ${stats.top.label}`, `Most used: ${stats.top.label}`)
              : tr("لا حركات بعد", "No usage yet")
          }
        />
        <VortexMetricCard
          title={tr("بنود مخفية", "Hidden items")}
          value={stats.hidden}
          type="count"
          currency={false}
          icon={<EyeOff className="size-5" />}
          iconClassName="bg-amber-500/10 text-amber-600 border border-amber-500/20"
          badge={tr("لا تُحذف", "Not deleted")}
          subtitle={tr(
            `إنتاج ${toSystemDigits(stats.production)} · مطحنة ${toSystemDigits(stats.milling)} · رواتب ${toSystemDigits(stats.payroll)}`,
            `Production ${stats.production} · Milling ${stats.milling} · Payroll ${stats.payroll}`,
          )}
          onClick={() => setQuick("hidden")}
          highlight={quick === "hidden"}
          className="cursor-pointer"
        />
      </div>

      {quick === "hidden" ? (
        <div className="flex items-start gap-3 rounded-2xl border border-dashed border-sky-500/40 bg-sky-500/[0.06] px-3.5 py-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sky-500/15 text-sky-600">
            <EyeOff className="size-4" />
          </span>
          <p className="text-[11px] leading-5 text-muted-foreground">
            {tr(
              "هذه البنود مخفية من شاشة المصروف فقط ولم تُحذف. بنود الإنتاج تُسجَّل من أوامر الإنتاج، وبنود الطحن من المطحنة، والرواتب تُصرف من الموارد البشرية. المصروفات القديمة عليها تبقى كما هي.",
              "These items are only hidden from the expense form, not deleted. Production costs are recorded from production orders, milling costs from the mill, and salaries from HR. Past expenses on them stay as they are.",
            )}
          </p>
        </div>
      ) : null}

      <RecordsView<Row>
        toolbar={
          <div className="space-y-2.5">
            <RecordsToolbar
              sticky={false}
              searchValue={searchQuery}
              onSearchChange={setSearchQuery}
              searchPlaceholder={tr(
                "ابحث باسم البند أو رمز الحساب",
                "Search by item name or account code",
              )}
              resultCount={rows.length}
              hideFilter
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              end={
                canEdit ? (
                  <PrimaryAction
                    label={tr("بند مصروف جديد", "New expense item")}
                    icon={<Plus className="size-4" />}
                    onClick={openCreateDialog}
                  />
                ) : undefined
              }
            />
            <QuickFilterBar
              ariaLabel={tr("تصفية سريعة", "Quick filter")}
              value={quick}
              onChange={(id) => setQuick(id as QuickFilter)}
              items={quickItems}
            />
          </div>
        }
        rows={rows}
        getRowId={(r) => r.id}
        viewMode={viewMode}
        loading={loading}
        error={error}
        onRetry={() => {
          void categories.refetch();
          void accounts.refetch();
        }}
        columns={columns}
        minWidth={760}
        onRowClick={(r) => (editable(r) ? openEditDialog(r) : undefined)}
        renderCard={(r) => (
          <div
            className={cn(
              "flex h-full flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-xs transition hover:border-primary/30",
              r.is_active && r.scope === "common"
                ? "border-border/70"
                : "border-dashed border-border/70",
            )}
          >
            <div className="flex items-start gap-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                <Tags className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-foreground">{r.label}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {r.notes || expenseDescriptionHint(r, isAr)}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {accountChip(r)}
              {statusChip(r)}
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-border/50 pt-2">
              <span className="text-[11px] text-muted-foreground">{usageText(r)}</span>
              {actionsFor(r)}
            </div>
          </div>
        )}
        renderListRow={(r) => (
          <div className="flex items-center gap-3 px-3 py-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
              <Tags className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-foreground">{r.label}</p>
              <p className="truncate text-[11px] text-muted-foreground">{usageText(r)}</p>
            </div>
            <div className="hidden min-w-0 items-center gap-1.5 sm:flex">
              {accountChip(r)}
              {statusChip(r)}
            </div>
            {actionsFor(r)}
          </div>
        )}
        empty={{
          icon: <Tags className="size-8" />,
          title: searchQuery
            ? tr("لا توجد نتائج مطابقة", "No matching items")
            : tr("لا توجد بنود هنا", "No items here"),
          description: searchQuery
            ? tr("غيّر البحث أو التصفية.", "Change the search or filter.")
            : tr(
                "أضف بندًا مثل «ضيافة» أو «اتصالات وإنترنت» واربطه بحسابه.",
                "Add an item such as “Hospitality” and link it to its account.",
              ),
        }}
      />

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
    </div>
  );
}
