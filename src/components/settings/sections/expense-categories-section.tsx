import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Check,
  CheckCircle2,
  Cog,
  Factory,
  Landmark,
  Layers,
  Pencil,
  Plus,
  ReceiptText,
  RotateCcw,
  Tags,
  Trash2,
  Users,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { confirmAction } from "@/components/ui/confirm-host";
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
import { CategoryAvatar } from "@/components/expenses/expense-category-picker";
import { AccountPicker, type AccountOption } from "@/components/ledger/account-picker";
import { VoucherFormActions } from "@/components/vouchers/voucher-display";
import {
  deleteExpenseCategoryFn,
  expenseCategoriesFn,
  expenseCategoryAccountsFn,
  saveExpenseCategoryFn,
} from "@/functions/expenses/expense-settings";
import {
  expenseCategoryScope,
  expenseDescriptionHint,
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
  costing_scope?: string | null;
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

type ScopeFilter = "ALL" | ExpenseCategoryScope;
type StatusFilter = "active" | "unmapped" | "archived" | "all";

const emptyForm = (): FormState => ({
  id: null,
  name: "",
  name_ar: "",
  notes: "",
  account_id: "",
});

const SCOPE_META: Record<
  ExpenseCategoryScope,
  {
    labelAr: string;
    labelEn: string;
    hintAr: string;
    hintEn: string;
    tone: string;
    badgeTone: "primary" | "info" | "warning" | "neutral";
    icon: (cls: string) => ReactNode;
  }
> = {
  common: {
    labelAr: "المصروفات العامة",
    labelEn: "General expenses",
    hintAr: "تظهر في شاشة إنشاء المصروف",
    hintEn: "Shown in expense creation",
    tone: "bg-primary/10 text-primary",
    badgeTone: "primary",
    icon: (cls) => <ReceiptText className={cls} />,
  },
  payroll: {
    labelAr: "بنود الرواتب والأجور",
    labelEn: "Payroll & wages",
    hintAr: "تُدار وتُصرف من الموارد البشرية",
    hintEn: "Managed & paid from HR",
    tone: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
    badgeTone: "info",
    icon: (cls) => <Users className={cls} />,
  },
  production: {
    labelAr: "بنود الإنتاج",
    labelEn: "Production items",
    hintAr: "تُدار من شاشة أوامر الإنتاج",
    hintEn: "Managed in production orders",
    tone: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    badgeTone: "warning",
    icon: (cls) => <Factory className={cls} />,
  },
  milling: {
    labelAr: "بنود خدمة الطحن",
    labelEn: "Milling service",
    hintAr: "تُدار من شاشة المطحنة",
    hintEn: "Managed in milling screen",
    tone: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    badgeTone: "info",
    icon: (cls) => <Cog className={cls} />,
  },
};

const SCOPE_ORDER: ExpenseCategoryScope[] = ["common", "payroll", "production", "milling"];

function ScopeTile({
  active,
  onClick,
  icon,
  tone,
  label,
  detail,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  tone: string;
  label: string;
  detail: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex min-w-[175px] shrink-0 snap-start items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-start transition-all",
        active
          ? "border-primary bg-primary/[0.07] shadow-xs ring-1 ring-primary/25"
          : "border-border/70 bg-card hover:border-primary/40 hover:bg-muted/30",
      )}
    >
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", tone)}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-bold text-foreground">{label}</span>
        <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

/**
 * دليل بنود المصروفات — مصمم على نسق شاشة «وحدات القياس» والتصنيفات:
 * بطاقات مؤشرات، بطاقات تصنيف منفصلة (عامة، رواتب، إنتاج، خدمة الطحن)،
 * تصفية سريعة، وعرض جدول/بطاقات/قائمة مع التعديل والأرشفة والحذف.
 */
export function ExpenseCategoriesSection({
  canEdit = false,
  lang = "ar",
}: {
  canEdit?: boolean;
  lang?: string;
}) {
  const isAr = lang === "ar";
  const tr = (arText: string, enText: string) => (isAr ? arText : enText);
  const client = useQueryClient();
  const [form, setForm] = useState<FormState>(emptyForm);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [viewMode, setViewMode] = usePersistedViewMode("expense-categories", "table");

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

  const lookups = useExpenseLookups(canEdit);

  const invalidateAll = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["expense-category-management"] }),
      client.invalidateQueries({ queryKey: ["company-production"] }),
      client.invalidateQueries({ queryKey: expenseKeys.lookups() }),
    ]);
  };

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
      if (!saved?.id) throw new Error(tr("لم يتم إرجاع معرّف بند المصروف", "Missing category ID"));
      return saved.id as string;
    },
    onSuccess: async () => {
      toast.success(tr("تم حفظ بند المصروف بنجاح", "Expense item saved"));
      setForm(emptyForm());
      setDialogOpen(false);
      await invalidateAll();
    },
    onError: (error: any) => {
      toast.error(error?.message || tr("تعذر حفظ بند المصروف", "Could not save item"));
    },
  });

  const setActive = useMutation({
    mutationFn: async (category: ExpenseCategory) => {
      await saveExpenseCategoryFn({
        data: {
          id: category.id,
          name: category.name,
          nameAr: category.name_ar,
          accountId: category.account_id,
          sortOrder: null,
          notes: category.notes,
          isActive: !category.is_active,
        },
      });
    },
    onSuccess: async () => {
      toast.success(tr("تم تحديث حالة البند", "Item status updated"));
      await invalidateAll();
    },
    onError: (error: any) => {
      toast.error(error?.message || tr("تعذر تحديث حالة البند", "Could not update item status"));
    },
  });

  const remove = useMutation({
    mutationFn: async (category: ExpenseCategory) => {
      await deleteExpenseCategoryFn({ data: { id: category.id } });
    },
    onSuccess: async () => {
      toast.success(tr("تم حذف بند المصروف", "Expense item deleted"));
      await invalidateAll();
    },
    onError: (error: any) => {
      toast.error(
        error?.message ||
          tr(
            "تعذر حذف البند — قد يكون مرتبطًا بمصروفات سابقة؛ يمكنك أرشفته بدل الحذف.",
            "Could not delete item — it may be used in past expenses; archive it instead.",
          ),
      );
    },
  });

  const handleDelete = async (r: Row) => {
    const ok = await confirmAction({
      title: tr(`حذف بند «${r.label}»؟`, `Delete "${r.label}"?`),
      description: tr(
        "سيتم حذف البند نهائيًا إذا لم يكن مستخدمًا في أي مصروف. هل تريد المتابعة؟",
        "This item will be permanently deleted if unused. Continue?",
      ),
      confirmLabel: tr("حذف", "Delete"),
      cancelLabel: tr("إلغاء", "Cancel"),
      tone: "danger",
    });
    if (!ok) return;
    remove.mutate(r);
  };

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
    const active = allRows.filter((r) => r.is_active);
    const mapped = active.filter((r) => r.account_id).length;
    const unmapped = active.length - mapped;
    const archived = allRows.filter((r) => !r.is_active).length;
    const byScope = SCOPE_ORDER.map((scope) => {
      const list = allRows.filter((r) => r.scope === scope);
      return {
        scope,
        total: list.length,
        active: list.filter((r) => r.is_active).length,
      };
    });
    return {
      total: allRows.length,
      active: active.length,
      mapped,
      unmapped,
      mappedPct: active.length ? Math.round((mapped / active.length) * 100) : 0,
      archived,
      byScope,
    };
  }, [allRows]);

  const scopedRows = useMemo(
    () => (scopeFilter === "ALL" ? allRows : allRows.filter((r) => r.scope === scopeFilter)),
    [allRows, scopeFilter],
  );

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedRows
      .filter((r) => {
        switch (statusFilter) {
          case "active":
            return r.is_active;
          case "unmapped":
            return r.is_active && !r.account_id;
          case "archived":
            return !r.is_active;
          default:
            return true;
        }
      })
      .filter(
        (r) =>
          !q ||
          r.label.toLowerCase().includes(q) ||
          (r.account_code ?? "").toLowerCase().includes(q) ||
          (r.account_name_ar ?? "").toLowerCase().includes(q),
      );
  }, [scopedRows, statusFilter, searchQuery]);

  const quickItems: QuickFilterItem[] = [
    {
      id: "active",
      label: tr("المفعّلة", "Active"),
      count: scopedRows.filter((r) => r.is_active).length,
      tone: "primary",
    },
    ...(scopedRows.some((r) => r.is_active && !r.account_id)
      ? [
          {
            id: "unmapped",
            label: tr("تحتاج ربطًا", "Need mapping"),
            count: scopedRows.filter((r) => r.is_active && !r.account_id).length,
            tone: "warning" as const,
          },
        ]
      : []),
    {
      id: "archived",
      label: tr("مؤرشفة", "Archived"),
      count: scopedRows.filter((r) => !r.is_active).length,
      tone: "danger",
    },
    { id: "all", label: tr("الكل", "All"), count: scopedRows.length },
  ];

  // تصفية الحسابات في نافذة الإضافة حسب الفلتر النشط (إن وُجد) مع إبقاء خيار عرض الكل
  const dialogAccounts = useMemo(() => {
    const list = accounts.data ?? [];
    if (form.id || scopeFilter === "ALL" || scopeFilter === "common") return list;
    const filtered = list.filter(
      (acc) =>
        expenseCategoryScope({
          name_ar: acc.name_ar,
          account_code: acc.code,
          account_costing_scope: acc.costing_scope,
        }) === scopeFilter,
    );
    return filtered.length > 0 ? filtered : list;
  }, [accounts.data, form.id, scopeFilter]);

  const dialogAccountOptions = useMemo<AccountOption[]>(
    () =>
      dialogAccounts.map((acc) => ({
        id: acc.id,
        code: acc.code,
        name_ar: acc.name_ar || acc.code,
        is_postable: true,
      })),
    [dialogAccounts],
  );

  const selectedAccountCode = useMemo(
    () => (accounts.data ?? []).find((a) => a.id === form.account_id)?.code ?? "",
    [accounts.data, form.account_id],
  );

  const handleAccountCodeChange = (code: string) => {
    const matched = (accounts.data ?? []).find((a) => a.code === code);
    setForm((prev) => ({ ...prev, account_id: matched?.id ?? "" }));
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (save.isPending || (!form.name.trim() && !form.name_ar.trim()) || !form.account_id) return;
    save.mutate(form);
  };

  const previewLabel = (isAr ? form.name_ar || form.name : form.name || form.name_ar).trim();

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
          if (canEdit) openEditDialog(r);
        }}
        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 transition hover:bg-amber-500/20 dark:text-amber-300"
      >
        <Landmark className="size-3" />
        {tr("غير مربوط — اربط الآن", "Unmapped — link now")}
      </button>
    );

  const scopeChip = (r: Row) => {
    const meta = SCOPE_META[r.scope];
    return (
      <StatusBadge tone={meta.badgeTone} icon={meta.icon("size-3")}>
        {isAr ? meta.labelAr : meta.labelEn}
      </StatusBadge>
    );
  };

  const statusChip = (r: Row) =>
    r.is_active ? (
      <StatusBadge tone="success" icon={<CheckCircle2 className="size-3" />}>
        {tr("مفعّل", "Active")}
      </StatusBadge>
    ) : (
      <StatusBadge tone="neutral">{tr("مؤرشف", "Archived")}</StatusBadge>
    );

  const actionsFor = (r: Row) =>
    canEdit ? (
      <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => openEditDialog(r)}
          className="h-8 rounded-lg px-2 text-xs"
          title={tr("تعديل", "Edit")}
        >
          <Pencil className="size-3.5" />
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
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void handleDelete(r)}
          disabled={remove.isPending}
          className="h-8 rounded-lg px-2 text-xs text-rose-600 hover:bg-rose-500/10 hover:text-rose-600"
          title={tr("حذف", "Delete")}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
    ) : null;

  const columns: DataTableColumn<Row>[] = [
    {
      key: "name",
      header: tr("بند المصروف", "Expense item"),
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <CategoryAvatar name={r.label || "م"} category={r} className="size-9" />
          <div className="min-w-0 flex-1">
            <span className="block truncate font-bold text-foreground">{r.label}</span>
            <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
              {r.notes || expenseDescriptionHint(r, isAr)}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: "scope",
      header: tr("التصنيف", "Classification"),
      align: "center",
      width: "w-[170px]",
      cell: scopeChip,
    },
    { key: "account", header: tr("الحساب المحاسبي", "Ledger account"), cell: accountChip },
    {
      key: "status",
      header: tr("الحالة", "Status"),
      align: "center",
      width: "w-[115px]",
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
      {/* المؤشرات الإجمالية */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        <VortexMetricCard
          title={tr("إجمالي البنود", "Total items")}
          value={stats.total}
          type="count"
          currency={false}
          icon={<Tags className="size-5" />}
          iconClassName="bg-primary/10 text-primary border border-primary/20"
          badge={`${toSystemDigits(stats.active)} ${tr("مفعّل", "active")}`}
          subtitle={tr("كافة بنود المصروفات المصنّفة", "All classified expense items")}
          onClick={() => {
            setScopeFilter("ALL");
            setStatusFilter("active");
          }}
          highlight={scopeFilter === "ALL" && statusFilter === "active"}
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
              ? tr(`${toSystemDigits(stats.unmapped)} يحتاج ربطًا`, `${stats.unmapped} unmapped`)
              : tr("كل البنود تُرحّل لحسابها", "Every item posts to its account")
          }
          onClick={stats.unmapped > 0 ? () => setStatusFilter("unmapped") : undefined}
          highlight={statusFilter === "unmapped"}
          className={stats.unmapped > 0 ? "cursor-pointer" : undefined}
        />
        <VortexMetricCard
          title={tr("تصنيفات البنود", "Classifications")}
          value={stats.byScope.filter((s) => s.total > 0).length}
          type="count"
          currency={false}
          icon={<Layers className="size-5" />}
          iconClassName="bg-sky-500/10 text-sky-600 border border-sky-500/20"
          badge={tr("مفصولة", "Separated")}
          subtitle={tr("عامة · رواتب · إنتاج · طحن", "General · Payroll · Production · Milling")}
        />
        <VortexMetricCard
          title={tr("بنود مؤرشفة", "Archived items")}
          value={stats.archived}
          type="count"
          currency={false}
          icon={<Archive className="size-5" />}
          iconClassName="bg-muted text-muted-foreground border border-border"
          badge={tr("متوقفة", "Inactive")}
          subtitle={tr("يمكن إعادة تفعيلها أو حذفها", "Can be restored or deleted")}
          onClick={() => setStatusFilter("archived")}
          highlight={statusFilter === "archived"}
          className="cursor-pointer"
        />
      </div>

      {/* بطاقات تصنيف البنود — على نسق وحدات القياس */}
      <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 custom-scrollbar">
        <ScopeTile
          active={scopeFilter === "ALL"}
          onClick={() => setScopeFilter("ALL")}
          icon={<Layers className="size-4" />}
          tone="bg-primary/10 text-primary"
          label={tr("كل التصنيفات", "All classifications")}
          detail={`${toSystemDigits(stats.active)}/${toSystemDigits(stats.total)} ${tr("مفعّل", "active")}`}
        />
        {stats.byScope.map(({ scope, total, active }) => {
          const meta = SCOPE_META[scope];
          return (
            <ScopeTile
              key={scope}
              active={scopeFilter === scope}
              onClick={() => setScopeFilter(scopeFilter === scope ? "ALL" : scope)}
              icon={meta.icon("size-4")}
              tone={meta.tone}
              label={isAr ? meta.labelAr : meta.labelEn}
              detail={`${isAr ? meta.hintAr : meta.hintEn} · ${toSystemDigits(active)}/${toSystemDigits(total)}`}
            />
          );
        })}
      </div>

      {/* شريط سياقي للتصنيف المحدد */}
      {scopeFilter !== "ALL" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/20 bg-primary/[0.04] px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <span
              className={cn(
                "grid size-8 place-items-center rounded-xl",
                SCOPE_META[scopeFilter].tone,
              )}
            >
              {SCOPE_META[scopeFilter].icon("size-4")}
            </span>
            <div>
              <p className="text-xs font-bold text-foreground">
                {isAr ? SCOPE_META[scopeFilter].labelAr : SCOPE_META[scopeFilter].labelEn}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {isAr ? SCOPE_META[scopeFilter].hintAr : SCOPE_META[scopeFilter].hintEn}
              </p>
            </div>
          </div>
          {canEdit && (
            <Button
              size="sm"
              onClick={openCreateDialog}
              className="h-8 rounded-xl text-xs font-bold"
            >
              <Plus className="me-1 size-3.5" />
              {tr("إضافة بند هنا", "Add item here")}
            </Button>
          )}
        </div>
      )}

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
              ariaLabel={tr("تصفية الحالة", "Status filter")}
              value={statusFilter}
              onChange={(id) => setStatusFilter(id as StatusFilter)}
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
        minWidth={780}
        onRowClick={(r) => (canEdit ? openEditDialog(r) : undefined)}
        renderCard={(r) => (
          <div
            className={cn(
              "flex h-full flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-xs transition hover:border-primary/30",
              r.is_active ? "border-border/70" : "border-dashed border-border/70 opacity-80",
            )}
          >
            <div className="flex items-start gap-2.5">
              <CategoryAvatar name={r.label || "م"} category={r} className="size-10" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-foreground">{r.label}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {r.notes || expenseDescriptionHint(r, isAr)}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {scopeChip(r)}
              {accountChip(r)}
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-border/50 pt-2">
              {statusChip(r)}
              {actionsFor(r)}
            </div>
          </div>
        )}
        renderListRow={(r) => (
          <div className="flex items-center gap-3 px-3 py-2.5">
            <CategoryAvatar name={r.label || "م"} category={r} className="size-9" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-foreground">{r.label}</p>
              <p className="truncate text-[11px] text-muted-foreground">
                {r.notes || expenseDescriptionHint(r, isAr)}
              </p>
            </div>
            <div className="hidden min-w-0 items-center gap-1.5 sm:flex">
              {scopeChip(r)}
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

      {/* حوار إضافة/تعديل بند المصروف — بنفس أناقة وتوحيد سندات القبض والصرف */}
      <VortexDrawerDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        size="md"
        icon={<Tags className="size-5" />}
        eyebrow={isAr ? "دليل بنود المصروفات" : "Expense items guide"}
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
            ? "حدد اسم البند واربطه بالحساب المحاسبي في دليل الحسابات."
            : "Set the item name and link it to its chart account."
        }
      >
        <form
          data-form-nav-scope
          onSubmit={handleFormSubmit}
          dir={isAr ? "rtl" : "ltr"}
          className="space-y-4"
        >
          {/* معاينة حية لأيقونة ولون البند */}
          <div className="flex items-center gap-3 rounded-2xl border border-border/70 bg-muted/30 px-3.5 py-2.5">
            <CategoryAvatar
              name={previewLabel || (isAr ? "م" : "E")}
              category={{
                name: form.name,
                name_ar: form.name_ar,
                account_code: selectedAccountCode || null,
              }}
              className="size-10 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-foreground">
                {previewLabel || (isAr ? "اسم بند المصروف سيظهر هنا" : "Expense item name preview")}
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {selectedAccountCode
                  ? `${isAr ? "الحساب" : "Account"}: ${selectedAccountCode}`
                  : isAr
                    ? "اختر الحساب المحاسبي أدناه للربط"
                    : "Choose a ledger account below"}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cat-name-ar" className="text-xs font-bold text-foreground">
                {isAr ? "اسم البند بالعربية *" : "Arabic name *"}
              </Label>
              <Input
                id="cat-name-ar"
                data-form-nav
                value={form.name_ar}
                onChange={(e) => setForm({ ...form, name_ar: e.target.value })}
                placeholder={isAr ? "مثال: فاتورة كهرباء ومياه" : "e.g. Electricity and water"}
                className="h-10 rounded-xl border-border bg-card px-3 text-xs font-medium"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cat-name-en" className="text-xs font-bold text-foreground">
                {isAr ? "اسم إضافي (اختياري)" : "Secondary name (optional)"}
              </Label>
              <Input
                id="cat-name-en"
                data-form-nav
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={isAr ? "اسم بالإنجليزية أو مختصر" : "English or short name"}
                className="h-10 rounded-xl border-border bg-card px-3 text-xs font-medium"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="block text-xs font-bold text-foreground">
              {isAr ? "الحساب المحاسبي في الدليل (فئة 5xxx) *" : "Chart account (5xxx) *"}
            </Label>
            <AccountPicker
              accounts={dialogAccountOptions}
              value={selectedAccountCode}
              onChange={handleAccountCodeChange}
              lang={lang}
              sortScope="expense-category-form"
              className="w-full"
            />
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              {isAr
                ? "يُربط البند بحساب مصروف نشط إلزاميًا. تغيير الحساب لا يُعيد ترحيل القيود السابقة (تبقى على الحساب القديم)، لكن المصروفات الجديدة تُرحّل على الحساب الجديد."
                : "An active expense account is required. Changing it does not re-post past journals; new expenses post to the new account."}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cat-notes" className="text-xs font-bold text-foreground">
              {isAr ? "ملاحظات الاستخدام (اختياري)" : "Usage notes (optional)"}
            </Label>
            <input
              id="cat-notes"
              type="text"
              data-form-nav
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder={isAr ? "وصف مختصر يظهر كتلميح عند تسجيل المصروف…" : "Optional notes…"}
              className="h-10 w-full rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
            />
          </div>

          <VoucherFormActions
            onCancel={() => setDialogOpen(false)}
            cancelLabel={isAr ? "إلغاء" : "Cancel"}
            submitLabel={
              form.id ? (isAr ? "حفظ التعديلات" : "Save changes") : isAr ? "حفظ البند" : "Save item"
            }
            submittingLabel={isAr ? "جارٍ الحفظ…" : "Saving…"}
            isSubmitting={save.isPending}
            disabled={(!form.name.trim() && !form.name_ar.trim()) || !form.account_id}
            tone="in"
            submitIcon={<Check className="size-4 shrink-0" aria-hidden />}
          />
        </form>
      </VortexDrawerDialog>
    </div>
  );
}
