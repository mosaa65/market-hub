import { ModuleGuard } from "@/lib/modules";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { chartOfAccountsFn } from "@/functions/reports/accounting-reads";
import { money } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  FolderTree,
  ChevronDown,
  ChevronRight,
  Search,
  ShieldAlert,
  CheckCircle2,
  Lock,
  Layers,
  BookOpen,
  RefreshCw,
  FileText,
  X,
  SearchCheck,
  Building2,
  Wallet,
  Scale,
  TrendingUp,
  TrendingDown,
  Filter,
} from "lucide-react";
import { VortexSearchInput } from "@/components/vortex-ui/inputs/vortex-search-input";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import { cn } from "@/lib/utils";
import { ChartAccountFormDialog } from "@/components/accounting/chart-account-form-dialog";
import { useCanManageTreasury } from "@/hooks/use-can-manage-treasury";
import { PrimaryAction } from "@/components/ui/primary-action";
import { Plus } from "lucide-react";

export const Route = createFileRoute("/_app/chart-of-accounts")({
  head: () => ({
    meta: [{ title: "شجرة دليل الحسابات — Vortex ERP" }],
  }),
  component: () => (
    <ModuleGuard moduleId="advanced_accounting">
      <ChartOfAccountsPage />
    </ModuleGuard>
  ),
});

export interface AccountNode {
  id: string;
  code: string;
  name_ar: string;
  account_type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
  parent_id: string | null;
  parent_code: string | null;
  level: number;
  is_postable: boolean;
  is_system: boolean;
  is_active: boolean;
  notes: string | null;
  total_debit: number;
  total_credit: number;
  current_balance: number;
  children_count: number;
}

type AccountTypeFilter = "ALL" | "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
type AccountScopeFilter = "ALL" | "POSTABLE" | "PARENT" | "ACTIVE_BALANCE" | "SYSTEM";

/** Derives correct structural hierarchy and parent code when database links are partial */
function inferAccountHierarchy(
  code: string,
  rawParentCode: string | null,
  rawLevel: number,
): { parentCode: string | null; level: number } {
  const clean = code.trim();
  if (["1000", "2000", "3000", "4000", "5000"].includes(clean)) {
    return { parentCode: null, level: 1 };
  }
  if (clean.length === 4 && clean.endsWith("00")) {
    const rootCode = `${clean[0]}000`;
    return { parentCode: rawParentCode ?? rootCode, level: 2 };
  }
  if (clean.length === 4) {
    const groupCode = `${clean.slice(0, 2)}00`;
    return { parentCode: rawParentCode ?? groupCode, level: 3 };
  }
  if (clean.length > 4) {
    const parentCode = rawParentCode ?? clean.slice(0, 4);
    return { parentCode, level: Math.max(rawLevel, 4) };
  }
  return { parentCode: rawParentCode, level: rawLevel || 1 };
}

function ChartOfAccountsPage() {
  const { dir } = useI18n();
  const isRtl = dir === "rtl";
  const [accounts, setAccounts] = useState<AccountNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<AccountTypeFilter>("ALL");
  const [scopeFilter, setScopeFilter] = useState<AccountScopeFilter>("ALL");
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const canManageAccounts = useCanManageTreasury();
  const [accountFormOpen, setAccountFormOpen] = useState(false);
  const [accountFormParent, setAccountFormParent] = useState<string | null>(null);
  const openAccountForm = useCallback((parentId: string | null) => {
    setAccountFormParent(parentId);
    setAccountFormOpen(true);
  }, []);

  const fetchAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const data = await chartOfAccountsFn();
      const rawList = data || [];

      const mapped: AccountNode[] = rawList.map((a: any) => {
        let parentCode = a.parent_code ?? null;
        if (!parentCode && a.parent_id) {
          const parentObj = rawList.find((p: any) => p.id === a.parent_id);
          if (parentObj) parentCode = parentObj.code;
        }

        const inferred = inferAccountHierarchy(a.code, parentCode, Number(a.level) || 1);

        return {
          id: a.id,
          code: a.code,
          name_ar: a.name_ar ?? a.name ?? "",
          account_type: a.account_type,
          parent_id: a.parent_id,
          parent_code: inferred.parentCode,
          level: inferred.level,
          is_postable: Boolean(a.is_postable),
          is_system: Boolean(a.is_system),
          is_active: Boolean(a.is_active),
          notes: a.notes,
          total_debit: Number(a.total_debit) || 0,
          total_credit: Number(a.total_credit) || 0,
          current_balance: Number(a.current_balance) || 0,
          children_count: Number(a.children_count) || 0,
        };
      });

      // Recalculate children_count if needed
      const parentCounts = new Map<string, number>();
      mapped.forEach((acc) => {
        if (acc.parent_code) {
          parentCounts.set(acc.parent_code, (parentCounts.get(acc.parent_code) || 0) + 1);
        }
      });

      mapped.forEach((acc) => {
        const derivedCount = parentCounts.get(acc.code) || 0;
        if (derivedCount > 0 && acc.children_count === 0) {
          acc.children_count = derivedCount;
        }
      });

      setAccounts(mapped);
    } catch (err) {
      console.error("Failed to load chart of accounts tree:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAccounts();
  }, [fetchAccounts]);

  const toggleCollapse = (code: string) => {
    setCollapsedNodes((prev) => ({
      ...prev,
      [code]: !prev[code],
    }));
  };

  const expandAll = () => setCollapsedNodes({});
  const collapseAll = () => {
    const next: Record<string, boolean> = {};
    accounts.forEach((a) => {
      if (a.children_count > 0 || !a.is_postable) {
        next[a.code] = true;
      }
    });
    setCollapsedNodes(next);
  };

  // Maps for fast tree lookups
  const byCode = useMemo(() => new Map(accounts.map((a) => [a.code, a])), [accounts]);
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  // Counts by Type
  const countsByType = useMemo(() => {
    const res: Record<AccountTypeFilter, number> = {
      ALL: accounts.length,
      ASSET: 0,
      LIABILITY: 0,
      EQUITY: 0,
      REVENUE: 0,
      EXPENSE: 0,
    };
    for (const a of accounts) {
      if (res[a.account_type] !== undefined) {
        res[a.account_type]++;
      }
    }
    return res;
  }, [accounts]);

  // Counts by Scope
  const countsByScope = useMemo(() => {
    return {
      ALL: accounts.length,
      POSTABLE: accounts.filter((a) => a.is_postable).length,
      PARENT: accounts.filter((a) => !a.is_postable).length,
      ACTIVE_BALANCE: accounts.filter(
        (a) => a.current_balance !== 0 || a.total_debit > 0 || a.total_credit > 0,
      ).length,
      SYSTEM: accounts.filter((a) => a.is_system).length,
    };
  }, [accounts]);

  // Statistics for KPIs
  const totalCount = accounts.length;
  const parentCount = countsByScope.PARENT;
  const postableCount = countsByScope.POSTABLE;
  const systemCount = countsByScope.SYSTEM;

  // Filter and hierarchical collapse processing
  const filteredAccounts = useMemo(() => {
    const query = searchQuery.trim();

    // 1. Filter nodes by matching criteria
    const matches = accounts.filter((account) => {
      if (typeFilter !== "ALL" && account.account_type !== typeFilter) return false;

      if (scopeFilter === "POSTABLE" && !account.is_postable) return false;
      if (scopeFilter === "PARENT" && account.is_postable) return false;
      if (
        scopeFilter === "ACTIVE_BALANCE" &&
        account.current_balance === 0 &&
        account.total_debit === 0 &&
        account.total_credit === 0
      )
        return false;
      if (scopeFilter === "SYSTEM" && !account.is_system) return false;

      if (!query) return true;
      return fuzzyMatch([account.code, account.name_ar, account.notes ?? ""].join(" "), query);
    });

    // 2. Keep ancestors visible when searching
    const visibleIds = new Set(matches.map((account) => account.id));
    if (query) {
      for (const account of matches) {
        let parentId = account.parent_id;
        let parentCode = account.parent_code;
        let guard = 0;
        while ((parentId || parentCode) && guard++ < 15) {
          const parent = parentId ? byId.get(parentId) : parentCode ? byCode.get(parentCode) : null;
          if (!parent) break;
          visibleIds.add(parent.id);
          parentId = parent.parent_id;
          parentCode = parent.parent_code;
        }
      }
    }

    // 3. Apply collapse hiding (ancestral check)
    const afterCollapse = accounts.filter((account) => {
      if (!visibleIds.has(account.id)) return false;
      if (query) return true; // Keep visible when searching

      let currParentCode = account.parent_code;
      let currParentId = account.parent_id;
      let guard = 0;

      while ((currParentCode || currParentId) && guard++ < 15) {
        if (currParentCode && collapsedNodes[currParentCode]) return false;

        const parentNode = currParentId
          ? byId.get(currParentId)
          : currParentCode
            ? byCode.get(currParentCode)
            : null;
        if (!parentNode) {
          if (currParentCode && currParentCode.length === 4 && !currParentCode.endsWith("000")) {
            const rootCode = `${currParentCode[0]}000`;
            if (collapsedNodes[rootCode]) return false;
          }
          break;
        }

        if (collapsedNodes[parentNode.code]) return false;
        currParentCode = parentNode.parent_code;
        currParentId = parentNode.parent_id;
      }
      return true;
    });

    // 4. Stable depth-first hierarchical sorting
    // Group accounts by parent_code so children immediately follow their parents
    const childrenByParent = new Map<string | null, AccountNode[]>();
    for (const acc of afterCollapse) {
      const p = acc.parent_code;
      const list = childrenByParent.get(p) || [];
      list.push(acc);
      childrenByParent.set(p, list);
    }

    // Sort each sibling group by code
    for (const [, list] of childrenByParent) {
      list.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
    }

    const result: AccountNode[] = [];
    const visited = new Set<string>();

    function appendBranch(parentCode: string | null) {
      const children = childrenByParent.get(parentCode) || [];
      for (const child of children) {
        if (!visited.has(child.id)) {
          visited.add(child.id);
          result.push(child);
          appendBranch(child.code);
        }
      }
    }

    // Start with root accounts (null or 1000-5000 whose parents are not in childrenByParent)
    appendBranch(null);

    // Any accounts that were orphaned or not reachable through null
    for (const acc of afterCollapse) {
      if (!visited.has(acc.id)) {
        visited.add(acc.id);
        result.push(acc);
        appendBranch(acc.code);
      }
    }

    return result;
  }, [accounts, typeFilter, scopeFilter, searchQuery, collapsedNodes, byId, byCode]);

  const getTypeBadge = (type: string) => {
    switch (type) {
      case "ASSET":
        return (
          <Badge
            variant="outline"
            className="border-sky-500/40 text-sky-700 dark:text-sky-300 bg-sky-500/10 font-semibold"
          >
            أصول
          </Badge>
        );
      case "LIABILITY":
        return (
          <Badge
            variant="outline"
            className="border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/10 font-semibold"
          >
            خصوم والتزامات
          </Badge>
        );
      case "EQUITY":
        return (
          <Badge
            variant="outline"
            className="border-purple-500/40 text-purple-700 dark:text-purple-300 bg-purple-500/10 font-semibold"
          >
            حقوق ملكية
          </Badge>
        );
      case "REVENUE":
        return (
          <Badge
            variant="outline"
            className="border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 font-semibold"
          >
            إيرادات
          </Badge>
        );
      case "EXPENSE":
        return (
          <Badge
            variant="outline"
            className="border-rose-500/40 text-rose-700 dark:text-rose-300 bg-rose-500/10 font-semibold"
          >
            مصروفات
          </Badge>
        );
      default:
        return <Badge variant="outline">{type}</Badge>;
    }
  };

  const activeFilters = Number(typeFilter !== "ALL") + Number(scopeFilter !== "ALL");
  const clearFilters = () => {
    setSearchQuery("");
    setTypeFilter("ALL");
    setScopeFilter("ALL");
  };

  // Sidebar list configurations
  const typeFilterItems = [
    {
      key: "ALL",
      label: "كل التصنيفات",
      icon: Building2,
      count: countsByType.ALL,
      color: "text-primary",
    },
    {
      key: "ASSET",
      label: "الأصول (1000)",
      icon: Wallet,
      count: countsByType.ASSET,
      color: "text-sky-600 dark:text-sky-400",
    },
    {
      key: "LIABILITY",
      label: "الخصوم (2000)",
      icon: Scale,
      count: countsByType.LIABILITY,
      color: "text-amber-600 dark:text-amber-400",
    },
    {
      key: "EQUITY",
      label: "حقوق الملكية (3000)",
      icon: ShieldAlert,
      count: countsByType.EQUITY,
      color: "text-purple-600 dark:text-purple-400",
    },
    {
      key: "REVENUE",
      label: "الإيرادات (4000)",
      icon: TrendingUp,
      count: countsByType.REVENUE,
      color: "text-emerald-600 dark:text-emerald-400",
    },
    {
      key: "EXPENSE",
      label: "المصروفات (5000)",
      icon: TrendingDown,
      count: countsByType.EXPENSE,
      color: "text-rose-600 dark:text-rose-400",
    },
  ] as const;

  const scopeFilterItems = [
    { key: "ALL", label: "جميع الحسابات", icon: FolderTree, count: countsByScope.ALL },
    {
      key: "POSTABLE",
      label: "قابلة للترحيل (فرعية)",
      icon: BookOpen,
      count: countsByScope.POSTABLE,
    },
    { key: "PARENT", label: "حسابات رئيسية وتجميعية", icon: Layers, count: countsByScope.PARENT },
    {
      key: "ACTIVE_BALANCE",
      label: "حسابات ذات رصيد نشط",
      icon: CheckCircle2,
      count: countsByScope.ACTIVE_BALANCE,
    },
    { key: "SYSTEM", label: "حسابات النظام المحمية", icon: Lock, count: countsByScope.SYSTEM },
  ] as const;

  const typeTriggerLabel =
    typeFilterItems.find((item) => item.key === typeFilter)?.label ?? "التصنيف المحاسبي";
  const scopeTriggerLabel =
    scopeFilterItems.find((item) => item.key === scopeFilter)?.label ?? "طبيعة الحساب والترحيل";

  const renderDropdownItem = (
    item: (typeof typeFilterItems)[number] | (typeof scopeFilterItems)[number],
    active: boolean,
    onClick: () => void,
  ) => {
    const Icon = item.icon;
    return (
      <DropdownMenuItem
        key={item.key}
        onClick={onClick}
        className={cn(
          "flex items-center justify-between gap-6 py-1.5 text-xs",
          active && "bg-primary/10 text-primary font-bold",
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Icon className={cn("size-4 shrink-0", (item as any).color)} />
          <span className="truncate">{item.label}</span>
        </span>
        <Badge
          variant={active ? "default" : "secondary"}
          className={cn(
            "rounded-full px-2 py-0.5 text-[10px] tabular-nums shrink-0",
            active && "bg-primary text-primary-foreground",
          )}
        >
          {item.count}
        </Badge>
      </DropdownMenuItem>
    );
  };

  return (
    <div
      className="mx-auto w-full max-w-[1600px] space-y-5 p-3 sm:space-y-6 sm:p-5 lg:p-6"
      dir={isRtl ? "rtl" : "ltr"}
    >
      <PageHeader
        title="دليل الحسابات وشجرة الأستاذ العام"
        subtitle="استكشف الحسابات بسرعة، راجع طبيعتها وأرصدتها، وانتقل مباشرةً إلى تفاصيل الأستاذ."
        actions={
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            {canManageAccounts ? (
              <PrimaryAction
                label="حساب جديد"
                icon={<Plus />}
                onClick={() => openAccountForm(null)}
              />
            ) : null}
            <Button
              variant="outline"
              size="sm"
              onClick={fetchAccounts}
              disabled={loading}
              className="min-h-10 flex-1 gap-2 rounded-xl sm:flex-none"
            >
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
              تحديث
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={expandAll}
              className="min-h-10 flex-1 gap-2 rounded-xl sm:flex-none"
            >
              <Layers className="size-4" />
              توسيع الكل
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={collapseAll}
              className="min-h-10 flex-1 gap-2 rounded-xl sm:flex-none"
            >
              <FolderTree className="size-4" />
              طي الشجرة
            </Button>
          </div>
        }
      />

      {/* Unified Metric Cards */}
      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="ملخص دليل الحسابات">
        <VortexMetricCard
          title="إجمالي الحسابات"
          value={totalCount}
          icon={FolderTree}
          tone="primary"
          description="حساب مسجل بالدليل المحاسبي"
          loading={loading}
        />
        <VortexMetricCard
          title="حسابات تجميعية"
          value={parentCount}
          icon={Layers}
          tone="warning"
          description="للتنظيم وتجميع المراكز"
          loading={loading}
        />
        <VortexMetricCard
          title="قابلة للترحيل"
          value={postableCount}
          icon={BookOpen}
          tone="success"
          description="للقيود والحركات المباشرة"
          loading={loading}
        />
        <VortexMetricCard
          title="حسابات محمية"
          value={systemCount}
          icon={Lock}
          tone="info"
          description="حسابات نظام محكمة ومؤمنة"
          loading={loading}
        />
      </section>

      {/* Search Header Strip */}
      <Card className="overflow-hidden rounded-2xl border-border/70 shadow-2xs">
        <CardContent className="space-y-3 p-3.5 sm:p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="min-w-0 flex-1">
              <VortexSearchInput
                value={searchQuery}
                onValueChange={setSearchQuery}
                placeholder="ابحث برقم الحساب أو اسمه أو ملاحظاته… حتى مع أخطاء كتابية بسيطة (اضغط / للتركيز)"
                resultCount={filteredAccounts.length}
                enableSlashShortcut
                className="h-11 rounded-xl border-border/80 bg-background text-sm shadow-2xs"
                aria-label="البحث في دليل الحسابات"
              />
            </div>

            {/* Dropdown Filters: Types + Nature/Posting */}
            <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className={cn(
                      "min-h-10 h-11 gap-2 rounded-xl text-xs font-semibold",
                      typeFilter !== "ALL" &&
                        "border-primary/50 bg-primary/10 text-primary hover:bg-primary/15",
                    )}
                  >
                    <Building2 className="size-4 shrink-0" />
                    <span className="truncate">{typeTriggerLabel}</span>
                    <Filter className="size-3.5 shrink-0 text-muted-foreground" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64 rounded-xl">
                  <DropdownMenuLabel className="text-[11px] font-bold">
                    التصنيفات المحاسبية (الأنواع)
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {typeFilterItems.map((item) =>
                    renderDropdownItem(item, typeFilter === item.key, () =>
                      setTypeFilter(item.key as AccountTypeFilter),
                    ),
                  )}
                </DropdownMenuContent>
              </DropdownMenu>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className={cn(
                      "min-h-10 h-11 gap-2 rounded-xl text-xs font-semibold",
                      scopeFilter !== "ALL" &&
                        "border-primary/50 bg-primary/10 text-primary hover:bg-primary/15",
                    )}
                  >
                    <Filter className="size-4 shrink-0" />
                    <span className="truncate">{scopeTriggerLabel}</span>
                    <Filter className="size-3.5 shrink-0 text-muted-foreground" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64 rounded-xl">
                  <DropdownMenuLabel className="text-[11px] font-bold">
                    طبيعة الحساب والترحيل
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {scopeFilterItems.map((item) =>
                    renderDropdownItem(item, scopeFilter === item.key, () =>
                      setScopeFilter(item.key as AccountScopeFilter),
                    ),
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <SearchCheck className="size-3.5 text-primary" /> البحث الذكي يحتفظ بالسياق الهرمي
                للحسابات المطابقة
              </span>
              <span className="hidden text-border sm:inline">•</span>
              <span className="font-bold text-foreground">{filteredAccounts.length} حساب ظاهر</span>
              {activeFilters > 0 && (
                <Badge variant="secondary" className="rounded-full font-semibold">
                  {activeFilters} فلتر نشط
                </Badge>
              )}
            </div>
            {(searchQuery || activeFilters > 0) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={clearFilters}
                className="h-8 gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:text-destructive"
              >
                <X className="size-3.5" /> مسح البحث والفلاتر
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Account Tree Table View (Full Width) */}
      <div>
        <Card className="overflow-hidden rounded-2xl border-border/70 shadow-2xs">
          <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-border/60 bg-muted/20 px-4 py-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                <FolderTree className="size-4.5" />
              </span>
              <div className="min-w-0">
                <CardTitle className="truncate text-sm font-bold sm:text-base">
                  شجرة دليل الحسابات
                </CardTitle>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  انطواء هرمي تفاعلي، الرمز، التصنيف، وحالة الترحيل والأرصدة
                </p>
              </div>
            </div>
            <Badge
              variant="outline"
              className="shrink-0 rounded-full bg-background px-2.5 py-1 text-[11px] font-semibold tabular-nums"
            >
              {filteredAccounts.length} / {totalCount}
            </Badge>
          </CardHeader>
          <CardContent className="p-0">
            <div className="w-full overflow-x-auto touch-pan-x [-webkit-overflow-scrolling:touch] overscroll-x-contain">
              <Table className="min-w-[960px]">
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead className="min-w-[320px] px-4">الحساب والتسلسل الهرمي</TableHead>
                    <TableHead className="min-w-[125px]">التصنيف</TableHead>
                    <TableHead className="w-[75px] text-center">المستوى</TableHead>
                    <TableHead className="min-w-[120px]">الترحيل</TableHead>
                    <TableHead className="min-w-[125px] text-end">إجمالي المدين</TableHead>
                    <TableHead className="min-w-[125px] text-end">إجمالي الدائن</TableHead>
                    <TableHead className="min-w-[135px] text-end">الرصيد المحاسبي</TableHead>
                    <TableHead className="w-[75px] text-center">الأستاذ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TableRow>
                      <TableCell
                        colSpan={8}
                        className="h-36 text-center text-sm text-muted-foreground"
                      >
                        <RefreshCw className="mx-auto mb-2 size-5 animate-spin text-primary" />
                        جاري تحميل شجرة الحسابات…
                      </TableCell>
                    </TableRow>
                  ) : filteredAccounts.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="h-44 text-center">
                        <div className="mx-auto flex max-w-sm flex-col items-center gap-2 text-muted-foreground">
                          <span className="grid size-11 place-items-center rounded-full bg-muted">
                            <Search className="size-5" />
                          </span>
                          <p className="font-semibold text-foreground">لا توجد حسابات مطابقة</p>
                          <p className="text-xs">
                            جرّب جزءاً من الاسم أو الرمز، أو خفف الفلاتر المختارة.
                          </p>
                          <Button
                            variant="outline"
                            size="sm"
                            className="mt-1 rounded-xl"
                            onClick={clearFilters}
                          >
                            عرض جميع الحسابات
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredAccounts.map((a) => {
                      const isCollapsed = collapsedNodes[a.code];
                      const hasChildren = a.children_count > 0 || !a.is_postable;
                      const indentPx = Math.min((a.level - 1) * 22, 110);

                      return (
                        <TableRow
                          key={a.id}
                          className={cn(
                            "group border-b border-border/50 transition-colors hover:bg-primary/[0.035]",
                            !a.is_postable && "bg-muted/15 font-semibold",
                            a.level === 1 && "bg-muted/30 font-bold",
                          )}
                        >
                          <TableCell className="px-4 py-2.5">
                            <div
                              className="flex min-w-0 items-center gap-2"
                              style={{ paddingRight: `${indentPx}px` }}
                            >
                              {hasChildren ? (
                                <button
                                  type="button"
                                  onClick={() => toggleCollapse(a.code)}
                                  className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                                  aria-label={isCollapsed ? "توسيع الحساب" : "طي الحساب"}
                                >
                                  {isCollapsed ? (
                                    <ChevronRight className="size-4" />
                                  ) : (
                                    <ChevronDown className="size-4" />
                                  )}
                                </button>
                              ) : (
                                <span className="w-7 shrink-0 text-center text-muted-foreground/40">
                                  •
                                </span>
                              )}
                              <span
                                className={cn(
                                  "shrink-0 rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums",
                                  a.level === 1
                                    ? "border-primary/40 bg-primary/15 text-primary"
                                    : "border-border/70 bg-surface-2 text-foreground",
                                )}
                              >
                                {a.code}
                              </span>
                              <div className="min-w-0 flex-1">
                                <span
                                  className={cn(
                                    "block truncate text-xs",
                                    a.level === 1
                                      ? "text-sm font-extrabold text-foreground"
                                      : a.is_postable
                                        ? "font-medium text-foreground"
                                        : "font-bold text-foreground",
                                  )}
                                  title={a.name_ar}
                                >
                                  {a.name_ar}
                                </span>
                                {a.parent_code && a.level > 1 && (
                                  <span className="block truncate font-mono text-[10px] text-muted-foreground/75">
                                    تابع لـ {a.parent_code}
                                  </span>
                                )}
                              </div>
                              {a.children_count > 0 && (
                                <Badge
                                  variant="secondary"
                                  className="shrink-0 rounded-full px-2 py-0.5 text-[10px] tabular-nums font-semibold"
                                >
                                  {a.children_count} فرعي
                                </Badge>
                              )}
                              {canManageAccounts && !a.is_postable && a.is_active && (
                                <button
                                  type="button"
                                  onClick={() => openAccountForm(a.id)}
                                  title={`إضافة حساب فرعي تحت ${a.code}`}
                                  aria-label={`إضافة حساب فرعي تحت ${a.code}`}
                                  className="grid size-7 shrink-0 place-items-center rounded-lg border border-dashed border-primary/40 text-primary opacity-70 transition hover:bg-primary/10 hover:opacity-100 group-hover:opacity-100"
                                >
                                  <Plus className="size-3.5" />
                                </button>
                              )}
                              {a.is_system && (
                                <span
                                  title="حساب نظام محمي"
                                  className="grid size-6 shrink-0 place-items-center rounded-md bg-blue-500/10 text-blue-600"
                                >
                                  <Lock className="size-3" />
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>{getTypeBadge(a.account_type)}</TableCell>
                          <TableCell className="text-center">
                            <Badge
                              variant="outline"
                              className="rounded-md text-[10px] tabular-nums font-semibold"
                            >
                              {a.level}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            {a.is_postable ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="size-3.5" />
                                قابل للقيد
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                                <ShieldAlert className="size-3.5" />
                                تجميعي
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-end font-mono text-xs tabular-nums text-muted-foreground">
                            {a.total_debit > 0 ? money(a.total_debit) : "—"}
                          </TableCell>
                          <TableCell className="text-end font-mono text-xs tabular-nums text-muted-foreground">
                            {a.total_credit > 0 ? money(a.total_credit) : "—"}
                          </TableCell>
                          <TableCell className="text-end font-mono text-xs font-bold tabular-nums text-foreground">
                            {a.current_balance !== 0 ? money(a.current_balance) : "0.00"}
                          </TableCell>
                          <TableCell className="text-center">
                            <Link
                              to="/general-ledger"
                              search={{ accountCode: a.code } as any}
                              className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                              title={
                                a.is_postable
                                  ? "عرض حركة الحساب في الأستاذ العام"
                                  : "عرض حركة الحساب التجميعي وكافة فروعه في الأستاذ العام"
                              }
                              aria-label={`فتح الأستاذ العام للحساب ${a.code}`}
                            >
                              <FileText className="size-4" />
                            </Link>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-muted/15 px-4 py-3 text-[11px] text-muted-foreground sm:px-5">
              <span className="inline-flex items-center gap-1.5">
                <Lock className="size-3.5 text-blue-600" />
                حسابات النظام محمية من التعديل المباشر
              </span>
              <span>اضغط على رمز التوسيع لاستعراض الحسابات الفرعية التابعة</span>
            </div>
          </CardContent>
        </Card>
      </div>
      <ChartAccountFormDialog
        open={accountFormOpen}
        initialParentId={accountFormParent}
        onClose={() => setAccountFormOpen(false)}
        onSaved={() => void fetchAccounts()}
      />
    </div>
  );
}
