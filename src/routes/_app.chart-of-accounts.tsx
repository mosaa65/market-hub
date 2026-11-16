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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
  Landmark,
  SearchCheck,
  ArrowUpDown,
} from "lucide-react";
import { VortexSearchInput } from "@/components/vortex-ui/inputs/vortex-search-input";
import { fuzzyMatch } from "@/lib/fuzzy-search";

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

interface AccountNode {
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

function ChartOfAccountsPage() {
  const { dir } = useI18n();
  const isRtl = dir === "rtl";
  const [accounts, setAccounts] = useState<AccountNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [postableFilter, setPostableFilter] = useState<string>("ALL");
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});

  const fetchAccounts = useCallback(async () => {
    setLoading(true);
    try {
      // شجرة الدليل عبر الباك اند (get_chart_of_accounts_tree المنقولة — المرحلة 12).
      const data = await chartOfAccountsFn();
      const mapped = (data || []).map((a: any) => ({
        id: a.id,
        code: a.code,
        name_ar: a.name_ar,
        account_type: a.account_type,
        parent_id: a.parent_id,
        parent_code: a.parent_code,
        level: Number(a.level) || 1,
        is_postable: Boolean(a.is_postable),
        is_system: Boolean(a.is_system),
        is_active: Boolean(a.is_active),
        notes: a.notes,
        total_debit: Number(a.total_debit) || 0,
        total_credit: Number(a.total_credit) || 0,
        current_balance: Number(a.current_balance) || 0,
        children_count: Number(a.children_count) || 0,
      }));
      setAccounts(mapped);
    } catch {
      // keep empty
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAccounts();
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

  // Search is tolerant (Arabic letter variants, diacritics, and small typos).
  // Matching descendants keep their ancestors visible so the tree context is never lost.
  const filteredAccounts = useMemo(() => {
    const query = searchQuery.trim();
    const matches = accounts.filter((account) => {
      if (typeFilter !== "ALL" && account.account_type !== typeFilter) return false;
      if (postableFilter === "POSTABLE" && !account.is_postable) return false;
      if (postableFilter === "PARENT" && account.is_postable) return false;
      if (!query) return true;
      return fuzzyMatch([account.code, account.name_ar, account.notes ?? ""].join(" "), query);
    });

    const visibleIds = new Set(matches.map((account) => account.id));
    if (query) {
      const byId = new Map(accounts.map((account) => [account.id, account]));
      for (const account of matches) {
        let parentId = account.parent_id;
        let guard = 0;
        while (parentId && guard++ < 12) {
          const parent = byId.get(parentId);
          if (!parent) break;
          visibleIds.add(parent.id);
          parentId = parent.parent_id;
        }
      }
    }

    const byCode = new Map(accounts.map((account) => [account.code, account]));
    return accounts.filter((account) => {
      if (!visibleIds.has(account.id)) return false;
      if (query) return true;
      let parentCode = account.parent_code;
      let guard = 0;
      while (parentCode && guard++ < 12) {
        if (collapsedNodes[parentCode]) return false;
        parentCode = byCode.get(parentCode)?.parent_code ?? null;
      }
      return true;
    });
  }, [accounts, typeFilter, postableFilter, searchQuery, collapsedNodes]);

  // Statistics
  const totalCount = accounts.length;
  const parentCount = accounts.filter((a) => !a.is_postable).length;
  const postableCount = accounts.filter((a) => a.is_postable).length;
  const systemCount = accounts.filter((a) => a.is_system).length;

  const getTypeBadge = (type: string) => {
    switch (type) {
      case "ASSET":
        return (
          <Badge variant="outline" className="border-blue-500 text-blue-600 bg-blue-50/50">
            أصول
          </Badge>
        );
      case "LIABILITY":
        return (
          <Badge variant="outline" className="border-amber-500 text-amber-700 bg-amber-50/50">
            خصوم والتزامات
          </Badge>
        );
      case "EQUITY":
        return (
          <Badge variant="outline" className="border-purple-500 text-purple-700 bg-purple-50/50">
            حقوق ملكية
          </Badge>
        );
      case "REVENUE":
        return (
          <Badge variant="outline" className="border-emerald-500 text-emerald-700 bg-emerald-50/50">
            إيرادات
          </Badge>
        );
      case "EXPENSE":
        return (
          <Badge variant="outline" className="border-rose-500 text-rose-700 bg-rose-50/50">
            مصروفات
          </Badge>
        );
      default:
        return <Badge variant="outline">{type}</Badge>;
    }
  };

  const activeFilters = Number(typeFilter !== "ALL") + Number(postableFilter !== "ALL");
  const clearFilters = () => {
    setSearchQuery("");
    setTypeFilter("ALL");
    setPostableFilter("ALL");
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
            <Button
              variant="outline"
              size="sm"
              onClick={fetchAccounts}
              disabled={loading}
              className="min-h-10 flex-1 gap-2 rounded-xl sm:flex-none"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              تحديث
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={expandAll}
              className="min-h-10 flex-1 gap-2 rounded-xl sm:flex-none"
            >
              <Layers className="h-4 w-4" />
              توسيع الكل
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={collapseAll}
              className="min-h-10 flex-1 gap-2 rounded-xl sm:flex-none"
            >
              <FolderTree className="h-4 w-4" />
              طي الشجرة
            </Button>
          </div>
        }
      />

      {/* Summary strip: keeps the key account counts without adding noisy descriptions. */}
      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="ملخص دليل الحسابات">
        {[
          {
            label: "إجمالي الحسابات",
            value: totalCount,
            icon: FolderTree,
            tone: "text-primary bg-primary/10",
            detail: "حساب في الدليل",
          },
          {
            label: "حسابات تجميعية",
            value: parentCount,
            icon: Layers,
            tone: "text-amber-600 bg-amber-500/10",
            detail: "للتنظيم والتجميع",
          },
          {
            label: "قابلة للترحيل",
            value: postableCount,
            icon: BookOpen,
            tone: "text-emerald-600 bg-emerald-500/10",
            detail: "للقيد المباشر",
          },
          {
            label: "حسابات محمية",
            value: systemCount,
            icon: Lock,
            tone: "text-blue-600 bg-blue-500/10",
            detail: "يديرها النظام",
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <Card
              key={item.label}
              className="overflow-hidden rounded-2xl border-border/70 shadow-sm transition-shadow hover:shadow-md"
            >
              <CardContent className="flex min-h-[88px] items-center justify-between gap-3 p-3.5 sm:p-4">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-muted-foreground">
                    {item.label}
                  </p>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-2xl font-black tabular-nums tracking-tight">
                      {item.value}
                    </span>
                    <span className="hidden text-[11px] text-muted-foreground sm:inline">
                      {item.detail}
                    </span>
                  </div>
                </div>
                <span
                  className={`grid size-10 shrink-0 place-items-center rounded-xl ${item.tone}`}
                >
                  <Icon className="size-5" />
                </span>
              </CardContent>
            </Card>
          );
        })}
      </section>

      {/* Unified search and compact filters */}
      <Card className="overflow-hidden rounded-2xl border-border/70 shadow-sm">
        <CardContent className="space-y-3 p-3.5 sm:p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="min-w-0 flex-1">
              <VortexSearchInput
                value={searchQuery}
                onValueChange={setSearchQuery}
                placeholder="ابحث برقم الحساب أو اسمه أو ملاحظاته… حتى مع أخطاء بسيطة"
                resultCount={filteredAccounts.length}
                enableSlashShortcut
                className="h-11 rounded-xl border-border/80 bg-background text-sm shadow-xs"
                aria-label="البحث في دليل الحسابات"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex min-w-[150px] flex-1 items-center gap-2 rounded-xl border border-border/70 bg-background px-3 sm:flex-none">
                <Landmark className="size-4 shrink-0 text-muted-foreground" />
                <Select value={typeFilter} onValueChange={setTypeFilter}>
                  <SelectTrigger className="h-10 w-full border-0 bg-transparent px-0 text-xs shadow-none focus:ring-0 sm:w-[150px]">
                    <SelectValue placeholder="نوع الحساب" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">كل الأنواع</SelectItem>
                    <SelectItem value="ASSET">الأصول</SelectItem>
                    <SelectItem value="LIABILITY">الخصوم والالتزامات</SelectItem>
                    <SelectItem value="EQUITY">حقوق الملكية</SelectItem>
                    <SelectItem value="REVENUE">الإيرادات</SelectItem>
                    <SelectItem value="EXPENSE">المصروفات</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex min-w-[155px] flex-1 items-center gap-2 rounded-xl border border-border/70 bg-background px-3 sm:flex-none">
                <ArrowUpDown className="size-4 shrink-0 text-muted-foreground" />
                <Select value={postableFilter} onValueChange={setPostableFilter}>
                  <SelectTrigger className="h-10 w-full border-0 bg-transparent px-0 text-xs shadow-none focus:ring-0 sm:w-[165px]">
                    <SelectValue placeholder="قابلية الترحيل" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">جميع الحسابات</SelectItem>
                    <SelectItem value="POSTABLE">قابلة للترحيل</SelectItem>
                    <SelectItem value="PARENT">حسابات تجميعية</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <SearchCheck className="size-3.5 text-primary" /> البحث يقبل اختلافات الكتابة
                العربية البسيطة
              </span>
              <span className="hidden text-border sm:inline">•</span>
              <span>{filteredAccounts.length} نتيجة ظاهرة</span>
              {activeFilters > 0 && (
                <Badge variant="secondary" className="rounded-full">
                  {activeFilters} مرشح نشط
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
                <X className="size-3.5" /> مسح البحث والمرشحات
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Responsive account tree */}
      <Card className="overflow-hidden rounded-2xl border-border/70 shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-border/60 bg-muted/20 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <FolderTree className="size-5" />
            </span>
            <div className="min-w-0">
              <CardTitle className="truncate text-sm font-bold sm:text-base">
                شجرة دليل الحسابات
              </CardTitle>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                الرمز، التصنيف، حالة الترحيل، والأرصدة المحاسبية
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
          <div className="w-full overflow-x-auto">
            <Table className="min-w-[950px]">
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="min-w-[300px] px-4">الحساب</TableHead>
                  <TableHead className="min-w-[125px]">التصنيف</TableHead>
                  <TableHead className="w-[88px]">المستوى</TableHead>
                  <TableHead className="min-w-[130px]">الترحيل</TableHead>
                  <TableHead className="min-w-[130px] text-end">إجمالي المدين</TableHead>
                  <TableHead className="min-w-[130px] text-end">إجمالي الدائن</TableHead>
                  <TableHead className="min-w-[140px] text-end">الرصيد</TableHead>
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
                        <p className="text-xs">جرّب جزءاً من الاسم أو الرمز، أو خفف المرشحات.</p>
                        <Button
                          variant="outline"
                          size="sm"
                          className="mt-1 rounded-lg"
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
                    const indentPadding = Math.min((a.level - 1) * 18, 108);
                    return (
                      <TableRow
                        key={a.id}
                        className={`group border-b border-border/50 transition-colors hover:bg-primary/[0.035] ${!a.is_postable ? "bg-muted/15" : ""}`}
                      >
                        <TableCell className="px-4 py-2.5">
                          <div
                            className="flex min-w-0 items-center gap-2"
                            style={{ paddingRight: `${indentPadding}px` }}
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
                                ·
                              </span>
                            )}
                            <span className="shrink-0 rounded-md border border-primary/10 bg-primary/[0.06] px-2 py-1 font-mono text-[11px] font-bold tabular-nums text-primary">
                              {a.code}
                            </span>
                            <div className="min-w-0 flex-1">
                              <span
                                className={`block truncate text-xs ${a.is_postable ? "font-medium" : "font-bold"}`}
                                title={a.name_ar}
                              >
                                {a.name_ar}
                              </span>
                              {a.parent_code && (
                                <span className="block truncate font-mono text-[10px] text-muted-foreground/75">
                                  تابع لـ {a.parent_code}
                                </span>
                              )}
                            </div>
                            {a.children_count > 0 && (
                              <Badge
                                variant="secondary"
                                className="shrink-0 rounded-full px-2 py-0.5 text-[10px]"
                              >
                                {a.children_count} فرعي
                              </Badge>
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
                        <TableCell>
                          <Badge variant="outline" className="rounded-md text-[10px] tabular-nums">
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
                          {a.is_postable && (
                            <Link
                              to="/general-ledger"
                              search={{ accountCode: a.code } as any}
                              className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                              title="عرض حركة الحساب في الأستاذ العام"
                              aria-label={`فتح الأستاذ العام للحساب ${a.code}`}
                            >
                              <FileText className="size-4" />
                            </Link>
                          )}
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
            <span>اضغط على رمز التوسيع لاستعراض الحسابات التابعة</span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
