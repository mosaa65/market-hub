import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRight,
  ChevronRight,
  ClipboardCheck,
  FileClock,
  FilePlus2,
  Landmark,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { ExpenseDetailDrawer } from "@/components/expenses/expense-detail-drawer";
import { ExpenseRegister } from "@/components/expenses/expense-register";
import { ExpenseSummaryCards } from "@/components/expenses/expense-summary-cards";
import {
  useExpenseList,
  useExpenseLookups,
  useExpenseMutations,
  useExpenseRealtime,
  useExpenseSummary,
  useMillingServiceCostReport,
} from "@/hooks/use-expenses";
import {
  EMPTY_EXPENSE_FILTERS,
  startOfMonth,
  today,
  type ExpenseListFilters,
} from "@/lib/expenses/query-keys";
import type { ExpenseListRow, ExpenseReportGroupBy } from "@/lib/expenses/types";
import { useI18n } from "@/lib/i18n";
import { getCompanyCurrencySymbol, money } from "@/lib/format";
import { toSystemDigits, formatAmountNumber } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { useToastMessage } from "@/hooks/use-toast-message";

/* التنقل بين شاشات المصروفات من القائمة الجانبية فقط — أُزيل شريط التنقل الداخلي. */
const expensePaths = {
  approvals: "/expenses/approvals",
  archive: "/expenses/archive",
  setup: "/expenses/setup",
};

export function ExpenseDashboardPage({ create = false }: { create?: boolean }) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  /* «مصروف جديد» واجهة مستقلة (/expenses/new) — لا فورم منبثق يطمس لوحة التحكم. */
  useEffect(() => {
    if (create) void navigate({ to: "/expenses/new" as any, replace: true });
  }, [create, navigate]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const summary = useExpenseSummary(startOfMonth(), today(), null);
  /* بطاقات العمل تقود إلى صناديق بلا فترة افتراضية، فتُحسب أرقامها على كامل السجل. */
  const queueSummary = useExpenseSummary(null, null, null);
  const realtime = useExpenseRealtime();

  const refresh = useCallback(() => {
    void summary.refetch();
    void queueSummary.refetch();
    realtime.refresh();
  }, [summary, queueSummary, realtime]);
  useToastMessage(
    summary.error
      ? isAr
        ? "تعذر تحميل ملخص المصروفات."
        : "Could not load the expense summary."
      : null,
    "error",
    { action: { label: isAr ? "إعادة المحاولة" : "Retry", onClick: refresh } },
  );

  const queue = queueSummary.data;
  const queueLoading = queueSummary.isLoading;
  const count = (value: number | undefined) => toSystemDigits(String(value ?? 0));
  const outstandingCount = (queue?.unpaid_count ?? 0) + (queue?.partial_count ?? 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title={isAr ? "لوحة المصروفات" : "Expense dashboard"}
        subtitle={
          isAr
            ? "متابعة المصروفات والاعتمادات وحالات السداد."
            : "Track expenses, approvals, and settlement states."
        }
        actions={
          <Button asChild>
            <Link to={"/expenses/new" as any}>
              <FilePlus2 className="me-1.5 size-4" />
              {isAr ? "إنشاء مصروف جديد" : "Create New Expense"}
            </Link>
          </Button>
        }
      />

      <ExpenseSummaryCards summary={summary.data} loading={summary.isLoading} />

      <section
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
        aria-label={isAr ? "روابط سريعة" : "Quick links"}
      >
        <WorkspaceCard
          to={expensePaths.approvals}
          icon={ClipboardCheck}
          tone="amber"
          loading={queueLoading}
          title={isAr ? "طلبات بانتظار الاعتماد" : "Awaiting approval"}
          value={count(queue?.pending_count)}
          unit={isAr ? "طلب" : "requests"}
          meta={
            queue?.pending_total
              ? `${toSystemDigits(money(queue.pending_total))}`
              : isAr
                ? "لا طلبات معلّقة"
                : "Nothing pending"
          }
          hint={isAr ? "راجع الطلبات واتخذ القرار" : "Review and decide"}
          alert={(queue?.pending_count ?? 0) > 0}
        />
        <WorkspaceCard
          to={expensePaths.archive}
          icon={FileClock}
          tone="rose"
          loading={queueLoading}
          title={isAr ? "المبالغ غير المسددة" : "Unsettled expenses"}
          value={count(outstandingCount)}
          unit={isAr ? "مصروف" : "expenses"}
          meta={
            queue?.outstanding_total
              ? `${toSystemDigits(money(queue.outstanding_total))}${
                  queue.overdue_count
                    ? ` · ${count(queue.overdue_count)} ${isAr ? "متأخر" : "overdue"}`
                    : ""
                }`
              : isAr
                ? "لا مستحقات مفتوحة"
                : "No open payables"
          }
          hint={isAr ? "تابع الذمم والدفعات الجزئية" : "Payables and partial payments"}
          alert={(queue?.overdue_count ?? 0) > 0}
        />
        <WorkspaceCard
          to={expensePaths.setup}
          icon={Landmark}
          tone="primary"
          className="sm:col-span-2 xl:col-span-1"
          title={isAr ? "إعداد الحسابات والتصنيفات" : "Accounts & categories"}
          meta={isAr ? "اربط بنود المصروفات بدليل الحسابات" : "Map expense items to the ledger"}
          hint={isAr ? "التصنيفات · الحسابات · قواعد الاعتماد" : "Categories · accounts · rules"}
        />
      </section>

      <ExpenseDetailDrawer
        entryId={detailId}
        open={detailOpen}
        onOpenChange={(open) => {
          setDetailOpen(open);
          if (!open) setDetailId(null);
        }}
      />
    </div>
  );
}

export function ExpenseQueuePage({ mode }: { mode: "approvals" | "archive" }) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const [filters, setFilters] = useState<ExpenseListFilters>(() => ({
    ...EMPTY_EXPENSE_FILTERS,
    /* بلا فترة افتراضية: السجل يعرض كل المصروفات حتى يختار المستخدم فترة من الفلتر. */
    status: mode === "approvals" ? ["SUBMITTED"] : [],
  }));
  const [openEntryId, setOpenEntryId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [drawerAction, setDrawerAction] = useState<"pay" | "reject" | null>(null);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  /* لا فورم منبثق هنا: الإنشاء والتعديل من واجهتيهما المستقلتين (/expenses/new وتفاصيل المصروف). */
  const lookups = useExpenseLookups();
  const mutations = useExpenseMutations();
  const summary = useExpenseSummary(filters.dateFrom, filters.dateTo, filters.warehouseId);
  const list = useExpenseList(filters);
  const realtime = useExpenseRealtime();
  const refresh = useCallback(() => {
    void summary.refetch();
    void list.refetch();
    realtime.refresh();
  }, [summary, list, realtime]);

  const handleQuickApprove = useCallback(
    async (row: ExpenseListRow) => {
      if (busyRowId) return;
      setBusyRowId(row.id);
      try {
        await mutations.decide.mutateAsync({
          id: row.id,
          approve: true,
          version: row.version,
        });
      } catch {
        /* mutations hook handles error toast */
      } finally {
        setBusyRowId(null);
      }
    },
    [busyRowId, mutations.decide],
  );

  const pageTitle =
    mode === "approvals"
      ? isAr
        ? "اعتماد المصروفات"
        : "Expense approvals"
      : isAr
        ? "سجل المصروفات"
        : "Expense register";
  const pageSubtitle =
    mode === "approvals"
      ? isAr
        ? "راجع المصروفات المرسلة، وافق أو ارفض مع تسجيل السبب."
        : "Review submitted expenses and approve or reject with a reason."
      : isAr
        ? "ابحث في سجل وتاريخ المصروفات والتسويات."
        : "Search the register of expenses and settlements.";

  return (
    <div className="space-y-5">
      <ExpenseRegister
        title={pageTitle}
        subtitle={pageSubtitle}
        mode={mode}
        showSummary={mode === "archive"}
        totalCount={list.totalCount}
        rows={list.rows}
        summary={summary.data}
        summaryError={summary.error}
        lookups={lookups.data}
        filters={filters}
        onFiltersChange={setFilters}
        onRefresh={refresh}
        isLoading={list.isLoading}
        isFetching={list.isFetching}
        isFetchingNextPage={list.isFetchingNextPage}
        hasNextPage={Boolean(list.hasNextPage)}
        onLoadMore={() => void list.fetchNextPage()}
        error={list.error}
        onCreate={() => {
          void navigate({ to: "/expenses/new" as any });
        }}
        onOpen={(row: ExpenseListRow) => {
          setDrawerAction(null);
          setOpenEntryId(row.id);
          setDetailOpen(true);
        }}
        onEdit={(row: ExpenseListRow) => {
          setDrawerAction(null);
          setOpenEntryId(row.id);
          setDetailOpen(true);
        }}
        onPay={(row: ExpenseListRow) => {
          setDrawerAction("pay");
          setOpenEntryId(row.id);
          setDetailOpen(true);
        }}
        onApprove={(row: ExpenseListRow) => {
          void handleQuickApprove(row);
        }}
        onReject={(row: ExpenseListRow) => {
          setDrawerAction("reject");
          setOpenEntryId(row.id);
          setDetailOpen(true);
        }}
        actionBusyId={busyRowId}
      />
      <ExpenseDetailDrawer
        entryId={openEntryId}
        open={detailOpen}
        initialAction={drawerAction}
        onInitialActionHandled={() => setDrawerAction(null)}
        onOpenChange={(open) => {
          setDetailOpen(open);
          if (!open) {
            setDrawerAction(null);
            setOpenEntryId(null);
          }
        }}
      />
    </div>
  );
}

export function ExpenseServiceCostingPage() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const lookups = useExpenseLookups();
  const [dateFrom, setDateFrom] = useState(startOfMonth());
  const [dateTo, setDateTo] = useState(today());
  const report = useMillingServiceCostReport(
    dateFrom || null,
    dateTo || null,
    null,
    Boolean(lookups.data),
  );
  const number = (value: number | string | null | undefined) => {
    if (value == null || value === "") return "—";
    return formatAmountNumber(Number(value), { locale: isAr ? "ar" : "en-US" });
  };
  const money = (value: number | string | null | undefined) =>
    value == null || value === "" ? "—" : `${number(value)} ${getCompanyCurrencySymbol()}`;
  const row = report.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title={isAr ? "تكلفة خدمة الطحن" : "Milling service costing"}
        subtitle={
          isAr
            ? "قارن تقدير تكلفة صنف الخدمة بالمصروفات المرحلة وكميات الطحن الفعلية في الفترة."
            : "Compare the service-item estimate with posted expenses and processed milling quantities for the period."
        }
      />

      <section className="grid gap-3 rounded-2xl border border-border/70 bg-card/70 p-4 sm:grid-cols-2">
        <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">
          {isAr ? "من تاريخ" : "From"}
          <input
            type="date"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={(event) => setDateFrom(event.target.value)}
            className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm font-normal text-foreground"
          />
        </label>
        <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">
          {isAr ? "إلى تاريخ" : "To"}
          <input
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(event) => setDateTo(event.target.value)}
            className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm font-normal text-foreground"
          />
        </label>
      </section>

      {report.isLoading ? (
        <p className="rounded-xl border bg-card p-5 text-center text-sm text-muted-foreground">
          {isAr ? "جارٍ احتساب التقرير…" : "Calculating report…"}
        </p>
      ) : null}
      {report.error ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/25 bg-destructive/5 p-4 text-sm text-destructive"
        >
          <p>
            {isAr
              ? "تعذر حساب التكلفة. تحقق من ترحيل التقرير وربط مصروفات الطحن بالحسابات المخصصة لها."
              : "Could not calculate costs. Check the report migration and milling expense account mappings."}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => void report.refetch()}
          >
            {isAr ? "إعادة المحاولة" : "Retry"}
          </Button>
        </div>
      ) : null}

      {row ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <CostMetric
              label={isAr ? "المصروف الفعلي المحمّل للمركز" : "Posted cost allocated to center"}
              value={money(row.expense_amount)}
              hint={
                isAr
                  ? `${number(row.expense_document_count)} مستند مصروف`
                  : `${number(row.expense_document_count)} expense documents`
              }
            />
            <CostMetric
              label={isAr ? "كمية الطحن" : "Processed quantity"}
              value={`${number(row.processed_kg)} ${isAr ? "كجم" : "kg"}`}
              hint={`${number(row.processed_bags)} ${isAr ? "كيس" : "bags"}`}
            />
            <CostMetric
              label={isAr ? "التكلفة الفعلية المتوسطة / كجم" : "Average actual cost / kg"}
              value={money(row.actual_cost_per_kg)}
              hint={
                isAr
                  ? "مصروفات حسابات الطحن ÷ الوزن المطحون"
                  : "Milling account expenses ÷ processed weight"
              }
            />
            <CostMetric
              label={isAr ? "التكلفة الفعلية المتوسطة / كيس" : "Average actual cost / bag"}
              value={money(row.actual_cost_per_bag)}
              hint={
                isAr
                  ? "مصروفات حسابات الطحن ÷ الأكياس المطحونة"
                  : "Milling account expenses ÷ processed bags"
              }
            />
            <CostMetric
              label={isAr ? "التكلفة التقديرية المسجلة" : "Captured estimated cost"}
              value={money(row.estimated_service_cost)}
              hint={
                isAr
                  ? "لقطة تكلفة الخدمة وقت استلام الحبوب"
                  : "Service-item cost snapshot at intake"
              }
            />
            <CostMetric
              label={isAr ? "التقديري / كيس" : "Estimate / bag"}
              value={money(row.estimated_cost_per_bag)}
              hint={`${isAr ? "مغطى من" : "Estimate covers"} ${number(row.estimate_covered_bags)} ${isAr ? "كيس" : "bags"}`}
            />
            <CostMetric
              label={isAr ? "التقديري / كجم" : "Estimate / kg"}
              value={money(row.estimated_cost_per_kg)}
              hint={`${isAr ? "مغطى من" : "Estimate covers"} ${number(row.estimate_covered_kg)} ${isAr ? "كجم" : "kg"}`}
            />
            <CostMetric
              label={isAr ? "فرق الفعلي عن التقديري / كيس" : "Actual vs estimate / bag"}
              value={
                row.actual_cost_per_bag == null || row.estimated_cost_per_bag == null
                  ? "—"
                  : money(Number(row.actual_cost_per_bag) - Number(row.estimated_cost_per_bag))
              }
              hint={
                isAr
                  ? "موجب: الفعلي أعلى من التقدير"
                  : "Positive means actual cost exceeds estimate"
              }
            />
            <CostMetric
              label={isAr ? "فرق الفعلي عن التقديري / كجم" : "Actual vs estimate / kg"}
              value={
                row.actual_cost_per_kg == null || row.estimated_cost_per_kg == null
                  ? "—"
                  : money(Number(row.actual_cost_per_kg) - Number(row.estimated_cost_per_kg))
              }
              hint={
                isAr
                  ? "موجب: الفعلي أعلى من التقدير"
                  : "Positive means actual cost exceeds estimate"
              }
            />
            <CostMetric
              label={isAr ? "إيراد المستندات المكتملة" : "Completed service invoices"}
              value={money(row.completed_invoice_revenue)}
              hint={`${number(row.completed_document_count)} ${isAr ? "مستند مكتمل" : "completed documents"}`}
            />
            <CostMetric
              label={
                isAr
                  ? "مساهمة الخدمة بعد المصروفات الموزعة"
                  : "Service contribution after allocated costs"
              }
              value={money(row.service_contribution_after_allocated_cost)}
              hint={
                isAr
                  ? "إيراد المستندات المسلّمة ناقص مصروفات حسابات الطحن"
                  : "Delivered-ticket revenue less milling-account expenses"
              }
            />
          </div>
          <div className="rounded-2xl border border-border/70 bg-card/70 p-4 sm:p-5">
            <h2 className="font-semibold">
              {isAr ? "كيف تقرأ الأرقام؟" : "How to read this report"}
            </h2>
            <ul className="mt-2 list-disc space-y-1.5 ps-5 text-sm leading-6 text-muted-foreground">
              <li>
                {isAr
                  ? "التكلفة الفعلية = بنود المصروفات المرحلة على حسابات خدمة الطحن، مع استبعاد ضريبة المدخلات القابلة للاسترداد."
                  : "Actual cost sums posted expense lines mapped to milling-service accounts and excludes recoverable input tax."}
              </li>
              <li>
                {isAr
                  ? "المتوسط لكل كيس أو كيلوجرام هو توزيع للفترة، وليس تكلفة دقيقة لكل عميل أو مستند. يلزم تسجيل ساعات/استهلاك كل عملية إذا أردت تكلفة خاصة بكل عملية."
                  : "Per-bag and per-kg figures are period averages, not exact costs for each customer ticket. Per-ticket costing needs metered usage or labor captured for each job."}
              </li>
              <li>
                {isAr
                  ? "التقدير مرتبط بتاريخ الاستلام، والمصروف الفعلي بتاريخ المصروف، وكمية الطحن بتاريخ تسجيل الطحن؛ لذلك قارن الفترات المكتملة بعد تسجيل عملياتها ومصروفاتها."
                  : "Estimates follow intake dates, expenses follow expense dates, and processed quantities follow milling dates. Compare closed periods after their tickets and expenses are recorded."}
              </li>
              <li>
                {isAr
                  ? "سعر التكلفة في صنف الخدمة تقديري للتحليل والتسعير؛ لا ينشئ قيدًا ولا يحل محل المصروفات الفعلية."
                  : "The service item's cost price is an analytical estimate for pricing; it creates no journal and does not replace actual expenses."}
              </li>
              <li>
                {isAr
                  ? "المساهمة التشغيلية للفترة تطرح مصروفات حسابات الطحن من إيرادات فواتير الخدمة المكتملة فقط، ولا تشمل المصروفات العامة."
                  : "Period contribution subtracts milling-account costs from completed-service invoice revenue; general expenses are excluded."}
              </li>
            </ul>
            <Link
              to="/expenses/new"
              search={{} as any}
              className="mt-4 inline-flex items-center text-sm font-semibold text-primary hover:underline"
            >
              {isAr ? "إنشاء مصروف خدمة الطحن" : "Create a milling-service expense"}
              <ArrowUpRight className="ms-1 size-4" />
            </Link>
          </div>
        </>
      ) : null}
    </div>
  );
}

export function ExpenseGuidePage() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  return (
    <div className="space-y-5">
      <PageHeader
        title={isAr ? "دليل المصروفات" : "Expense guide"}
        subtitle={
          isAr
            ? "شرح عملي من تسجيل المستند إلى اعتماده وترحيله وسداده، مع مسار خاص لتكلفة أجور الطحن."
            : "A practical guide from entry through approval, posting and settlement, including milling-service costs."
        }
      />
      <GuideSection
        title={isAr ? "أولًا: جهّز الحسابات والتصنيفات" : "1. Set up accounts and categories"}
      >
        <p>
          {isAr
            ? "من إعدادات المصروفات، أضف البنود العامة أو الخاصة بخدمة الطحن واربطها بحساباتها. حسابات الإنتاج تُدار من شاشة الإنتاج، وحسابات المبيعات والأصول والتسويات تُرحّل من مساراتها الخاصة."
            : "Use Expense setup for general items and milling-service costs. Production, sales, fixed-asset, and inventory-settlement accounts use their own workflows."}
        </p>
        <Link
          to="/expenses/setup"
          search={{
            section: "categories",
            create: false,
            costCenterId: undefined,
            categoryId: undefined,
          }}
          className="inline-flex items-center font-semibold text-primary hover:underline"
        >
          {isAr ? "فتح إعدادات المصروفات" : "Open expense setup"}
          <ArrowUpRight className="ms-1 size-4" />
        </Link>
      </GuideSection>
      <GuideSection title={isAr ? "ثانيًا: سجّل مصروفًا فعليًا" : "2. Record an incurred expense"}>
        <ol className="list-decimal space-y-2 ps-5">
          <li>
            {isAr
              ? "افتح مصروف جديد، واختر نوع المستند والمستفيد والمورد أو الموظف عند انطباقه."
              : "Open New expense, then choose the document type and the supplier or employee when applicable."}
          </li>
          <li>
            {isAr
              ? "أدخل البنود والتصنيفات والمبالغ والضريبة. اختر قابلية استرداد الضريبة فقط إذا كانت منشأتك مخولة بذلك، وارفق الفاتورة الأصلية."
              : "Enter lines, categories, amounts and tax. Mark tax recoverable only when your entity is entitled to recover it, and attach the source invoice."}
          </li>
          <li>
            {isAr
              ? "اختر بند المصروف المرتبط بحسابه في دليل الحسابات. احفظ مسودة للمراجعة أو أرسلها للاعتماد."
              : "Choose the expense item mapped to its chart account. Save a draft or submit it for approval."}
          </li>
          <li>
            {isAr
              ? "بعد الاعتماد، رحّل المصروف لإثبات المصروف والالتزام، ثم سجّل الدفع الفعلي من تفاصيل المستند. الدفع الجزئي يبقي الرصيد المتبقي مفتوحًا."
              : "After approval, post the expense to recognize the expense and payable, then record actual payments from the document. Partial payment leaves the remaining payable open."}
          </li>
        </ol>
        <p className="rounded-lg bg-muted/50 p-3 text-sm font-medium">
          {isAr
            ? "الاعتماد وحده لا يخرج نقدًا ولا ينشئ قيدًا. الترحيل يثبت الاستحقاق، والدفع يسجل خروج النقد."
            : "Approval alone does not move cash or post a journal. Posting recognizes the payable; payment records the cash movement."}
        </p>
      </GuideSection>
      <GuideSection
        title={isAr ? "ثالثًا: مصروفات خدمة أجور الطحن" : "3. Milling-service expenses"}
      >
        <ol className="list-decimal space-y-2 ps-5">
          <li>
            {isAr
              ? "يحسب التقرير مصروفات الطحن من الحسابات المخصصة لهذا النشاط؛ لا حاجة إلى مراكز تكلفة أو توزيع الفواتير العامة."
              : "The report reads expenses from milling accounts; shared bills need no cost center or manual allocation."}
          </li>
          <li>
            {isAr
              ? "سجّل فقط أجور العمال والطاقة والوقود والمستهلكات التي يمكن قياسها لخدمة الطحن على حساباتها المخصصة. اترك الإيجار والكهرباء والصيانة المشتركة كمصروفات عامة."
              : "Record only measurable labor, energy, fuel, and consumables for milling on their dedicated accounts. Keep shared rent, electricity, and maintenance as general expenses."}
          </li>
          <li>
            {isAr
              ? "حبوب العميل أمانة وليست مخزون الشركة. هذه المصروفات تبقى مصروفات تشغيل خدمة، ولا تُرسمل على الحبوب أو المنتجات."
              : "Customer grain is custody, not company inventory. These are service operating costs and are not capitalized into the customer's grain or company products."}
          </li>
          <li>
            {isAr
              ? "افتح تحليل تكلفة خدمة الطحن. يقسم المصروفات المرحلة على حسابات الطحن على كمية الطحن المنفذة في الفترة."
              : "Open Milling service cost to divide posted expenses from milling accounts by processed quantities."}
          </li>
        </ol>
        <Link
          to="/expenses/service-costs"
          search={{
            create: false,
            section: undefined,
            costCenterId: undefined,
            categoryId: undefined,
          }}
          className="inline-flex items-center font-semibold text-primary hover:underline"
        >
          {isAr ? "فتح تحليل تكلفة خدمة الطحن" : "Open milling-service cost report"}
          <ArrowUpRight className="ms-1 size-4" />
        </Link>
      </GuideSection>
      <GuideSection
        title={
          isAr ? "مصروفات الإنتاج وكيف تُرسمل على الناتج" : "Production costs and capitalisation"
        }
      >
        <p>
          {isAr
            ? "أمر الإنتاج نفسه هو وعاء التكلفة. تُحمّل عليه فقط المصروفات القابلة للقياس المرتبطة بحسابات التصنيع 5251–5253؛ لا توزّع عليه المصروفات العامة."
            : "The production order itself is the cost object. Only measurable expenses mapped to accounts 5251–5253 are allocated; shared expenses are not distributed."}
        </p>
        <p>
          {isAr
            ? "لا يوجد إعداد أهلية على بند المصروف. الحساب المرتبط به هو الذي يحدد المسار: حسابات التصنيع تُعرض للتخصيص على التشغيلة، بينما الحسابات العامة وحسابات خدمة الطحن تبقى خارجها."
            : "Expense items no longer have a capitalisation switch. Their linked account determines the flow: manufacturing accounts appear for production allocation, while general and milling service accounts stay separate."}
        </p>
        <p className="rounded-lg bg-muted/50 p-3 font-medium">
          {isAr
            ? "لا تؤهل بنداً عاماً كاملاً (رواتب، أجور تشغيل عامة، إيجارات) — لا تُحمّل رواتب الموظفين أو العمالة غير المخصصة لتشغيلة على المخزون."
            : "Never mark a fully shared item (wages, rent) allocateable — create a partial item such as “Production share of rent” so admin and sales costs are not capitalised into stock."}
        </p>
        <Link
          to="/expenses/setup"
          search={{
            section: "categories",
            create: false,
            costCenterId: undefined,
            categoryId: undefined,
          }}
          className="inline-flex items-center font-semibold text-primary hover:underline"
        >
          {isAr ? "فتح إعداد تصنيفات المصروفات" : "Open expense categories setup"}
          <ArrowUpRight className="ms-1 size-4" />
        </Link>
      </GuideSection>
      <GuideSection
        title={
          isAr ? "سعر تكلفة صنف الخدمة: تقديري أم فعلي؟" : "Service-item cost: estimate or actual?"
        }
      >
        <p>
          {isAr
            ? "في بطاقة صنف أجور الطحن، سعر البيع هو أجرة الوحدة التي تُفوتر للعميل. أما سعر التكلفة فهو تقدير تكلفة الوحدة نفسها، ويجب أن تطابق وحدة الصنف أساس الفوترة: كيس أو كجم. سعر التكلفة لا ينشئ قيدًا ولا يسجل شراءً للخدمة."
            : "On the milling service item, sale price is the fee charged per billing unit. Its cost price estimates the cost of that same unit, so the service item's base unit must match billing by bag or kg. Cost price creates no journal and does not represent a purchase."}
        </p>
        <p>
          {isAr
            ? "عند استلام الحبوب تُحفظ لقطة من التقدير على المستند. بعد ذلك يحسب التقرير الفعلي من المصروفات المرحلة على حسابات الطحن. استخدم الفرق لتحسين التسعير."
            : "At intake, the estimate is snapshotted on the service document. The report derives actual cost from posted milling-account expenses."}
        </p>
      </GuideSection>
      <GuideSection title={isAr ? "حدود التقرير" : "Report limits"}>
        <p>
          {isAr
            ? "التكلفة لكل كيس/كجم متوسط للفترة، ويشمل فقط المصروفات المسجلة على حسابات خدمة الطحن. لا تُنسب المصروفات العامة إلى فاتورة عميل بعينها، ولا يغيّر التقرير مخزون الأمانات."
            : "Cost per bag/kg is a period average and includes only expenses recorded to milling-service accounts. Shared expenses are not assigned to tickets, and the report does not change custody inventory."}
        </p>
      </GuideSection>
    </div>
  );
}

function CostMetric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="min-w-0 rounded-2xl border border-border/70 bg-card/70 p-4">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className="mt-2 break-words font-mono text-xl font-bold tabular-nums sm:text-2xl">
        {value}
      </p>
      <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}

function GuideSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl border border-border/70 bg-card/70 p-4 leading-7 text-sm text-muted-foreground sm:p-5">
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

const workspaceTones = {
  amber: {
    icon: "bg-amber-500/12 text-amber-600 ring-amber-500/25 dark:text-amber-400",
    accent: "bg-amber-500",
    hover: "hover:border-amber-500/40",
  },
  rose: {
    icon: "bg-rose-500/12 text-rose-600 ring-rose-500/25 dark:text-rose-400",
    accent: "bg-rose-500",
    hover: "hover:border-rose-500/40",
  },
  primary: {
    icon: "bg-primary/10 text-primary ring-primary/20",
    accent: "bg-primary",
    hover: "hover:border-primary/40",
  },
} as const;

/**
 * بطاقة عمل مدمجة: أيقونة دائرية في البداية، العنوان والرقم في سطر واحد،
 * ثم سطر معلومة مالية مختصر — بلا ارتفاع زائد على الجوال أو الكمبيوتر.
 */
function WorkspaceCard({
  to,
  icon: Icon,
  title,
  value,
  unit,
  meta,
  hint,
  tone,
  loading = false,
  alert = false,
  className,
}: {
  to: string;
  icon: LucideIcon;
  title: string;
  value?: string;
  unit?: string;
  meta: string;
  hint: string;
  tone: keyof typeof workspaceTones;
  loading?: boolean;
  alert?: boolean;
  className?: string;
}) {
  const palette = workspaceTones[tone];
  return (
    <Link
      to={to as any}
      className={cn(
        "card-mullak group relative flex items-center gap-3 overflow-hidden rounded-2xl border border-border/70 p-3.5 transition-all duration-200 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:p-4",
        palette.hover,
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("absolute inset-y-3 start-0 w-1 rounded-e-full opacity-80", palette.accent)}
      />
      <span
        className={cn(
          "relative grid size-11 shrink-0 place-items-center rounded-full ring-1 transition-transform duration-200 group-hover:scale-105",
          palette.icon,
        )}
      >
        <Icon className="size-5" aria-hidden="true" />
        {alert ? (
          <span className="absolute -top-0.5 -end-0.5 size-2.5 rounded-full bg-rose-500 ring-2 ring-card" />
        ) : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[13px] font-semibold text-foreground">{title}</span>
          {value !== undefined ? (
            loading ? (
              <span className="shimmer h-5 w-10 shrink-0 rounded-md bg-surface-3/70" />
            ) : (
              <span className="shrink-0 font-mono text-xl font-black leading-none tabular-nums text-foreground">
                {value}
                {unit ? (
                  <span className="ms-1 font-sans text-[10px] font-medium text-muted-foreground">
                    {unit}
                  </span>
                ) : null}
              </span>
            )
          ) : null}
        </span>
        <span className="mt-1 block truncate font-mono text-xs font-semibold tabular-nums text-muted-foreground">
          {loading ? "…" : meta}
        </span>
        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground/80">{hint}</span>
      </span>
      <ChevronRight
        className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5"
        aria-hidden="true"
      />
    </Link>
  );
}
