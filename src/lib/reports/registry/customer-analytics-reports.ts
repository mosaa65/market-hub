/**
 * تقارير تحليل العملاء: أفضل العملاء مبيعاً، والأكثر ربحية، والنشطون، وغير
 * النشطين، والمتأخرون في السداد. تُنفّذ كلها في الخادم عبر `dp-server-report`
 * (`execution/customer-analytics.ts`)؛ الواجهة تعرض الأعمدة فقط.
 */
import type { ReportColumnDefinition, ReportDefinition, ReportMetricDefinition } from "../types";
import { COMMON_REPORT_FILTERS } from "./filter-registry";

const col = (
  key: string,
  labelAr: string,
  labelEn: string,
  dataType: ReportColumnDefinition["dataType"],
  extra: Partial<ReportColumnDefinition> = {},
): ReportColumnDefinition => ({
  key,
  labelAr,
  labelEn,
  dataType,
  defaultVisible: true,
  align: dataType === "text" || dataType === "date" || dataType === "code" ? "right" : "left",
  aggregate:
    dataType === "money" ? "sum" : dataType === "status_badge" ? undefined : ("none" as const),
  ...extra,
});

const money = (
  key: string,
  labelAr: string,
  labelEn: string,
  extra: Partial<ReportColumnDefinition> = {},
) => col(key, labelAr, labelEn, "money", extra);

const count = (
  key: string,
  labelAr: string,
  labelEn: string,
  extra: Partial<ReportColumnDefinition> = {},
) => col(key, labelAr, labelEn, "quantity", extra);

const percent = (
  key: string,
  labelAr: string,
  labelEn: string,
  extra: Partial<ReportColumnDefinition> = {},
) => col(key, labelAr, labelEn, "percentage", extra);

const date = (
  key: string,
  labelAr: string,
  labelEn: string,
  extra: Partial<ReportColumnDefinition> = {},
) => col(key, labelAr, labelEn, "date", extra);

const rankColumn = count("rank", "الترتيب", "Rank", { align: "center", essential: true });

const customerColumn: ReportColumnDefinition = col("customer_name", "العميل", "Customer", "text", {
  essential: true,
});

const phoneColumn: ReportColumnDefinition = col("phone", "الهاتف", "Phone", "code", {
  defaultVisible: false,
});

const metric = (
  key: string,
  labelAr: string,
  labelEn: string,
  calculationRuleAr: string,
  format: ReportMetricDefinition["format"] = "money",
): ReportMetricDefinition => ({ key, labelAr, labelEn, format, calculationRuleAr });

const exportCapabilities = {
  pdfTemplate: "detailed",
  excelMultiSheet: true,
  csvSupported: true,
  directPrintSlip: false,
} as const;

const periodFilters = [
  COMMON_REPORT_FILTERS.dateRange,
  COMMON_REPORT_FILTERS.customer,
  COMMON_REPORT_FILTERS.search,
];

const base = {
  domain: "customers",
  viewTemplate: "detailed_table",
  dataProviderId: "dp-server-report",
  dataSourceName: "customer_analytics",
  exportCapabilities,
} as const;

// ─────────────────────────── أفضل العملاء من حيث المبيعات ───────────────────────────

export const REPORT_CUSTOMERS_TOP_SALES: ReportDefinition = {
  ...base,
  id: "rep-customers-top-sales",
  titleAr: "أفضل العملاء من حيث المبيعات",
  titleEn: "Top Customers by Sales",
  descriptionAr:
    "ترتيب العملاء حسب صافي المبيعات بعد المرتجعات، مع حصة كل عميل والنسبة التراكمية وتصنيف (أ، ب، ج): أ أول 80% من المبيعات، ثم ب حتى 95%، ثم ج للباقي. العميل النقدي العام مستبعد.",
  rowGrainAr: "عميل مرتّب حسب المبيعات خلال الفترة",
  defaultSortField: "rank",
  defaultSortOrder: "asc",
  filters: periodFilters,
  columns: [
    rankColumn,
    customerColumn,
    phoneColumn,
    col("abc_class", "الفئة", "ABC Class", "status_badge", {
      align: "center",
      valueMap: { A: "أ", B: "ب", C: "ج" },
    }),
    count("invoice_count", "عدد الفواتير", "Invoices", { aggregate: "sum" }),
    money("net_sales", "صافي المبيعات", "Net Sales", { defaultVisible: false }),
    money("sales_returns", "المرتجعات", "Returns"),
    money("net_after_returns", "الصافي بعد المرتجعات", "Net After Returns", { essential: true }),
    percent("sales_share", "الحصة من المبيعات", "Sales Share"),
    percent("cumulative_share", "النسبة التراكمية", "Cumulative Share"),
    money("average_invoice", "متوسط الفاتورة", "Average Invoice", { aggregate: "none" }),
    money("paid_amount", "المسدد", "Paid", { defaultVisible: false }),
    money("remaining_amount", "المتبقي", "Remaining"),
    date("last_invoice_at", "آخر فاتورة", "Last Invoice"),
  ],
  metrics: [
    metric(
      "customerCount",
      "عدد العملاء",
      "Customers",
      "عملاء لهم صافي مبيعات موجب في الفترة",
      "integer",
    ),
    metric(
      "netSalesAfterReturns",
      "الصافي بعد المرتجعات",
      "Net After Returns",
      "صافي المبيعات − المرتجعات",
    ),
    metric(
      "classACount",
      "عملاء الفئة أ",
      "Class A",
      "العملاء الذين يصنعون 80% من المبيعات",
      "integer",
    ),
    metric(
      "top10Share",
      "حصة أفضل 10 عملاء",
      "Top 10 Share",
      "مبيعات أول 10 عملاء ÷ إجمالي المبيعات",
      "percentage",
    ),
    metric(
      "averagePerCustomer",
      "متوسط مبيعات العميل",
      "Average per Customer",
      "الصافي ÷ عدد العملاء",
    ),
  ],
};

// ─────────────────────────── العملاء الأكثر ربحية ───────────────────────────

export const REPORT_CUSTOMERS_MOST_PROFITABLE: ReportDefinition = {
  ...base,
  id: "rep-customers-most-profitable",
  titleAr: "العملاء الأكثر ربحية",
  titleEn: "Most Profitable Customers",
  descriptionAr:
    "ترتيب العملاء حسب مجمل الربح بعد المرتجعات (الصافي − التكلفة)، مع هامش الربح وحصة كل عميل من الأرباح. يظهر لمن يملك صلاحية عرض التكلفة فقط.",
  rowGrainAr: "عميل مرتّب حسب الربح خلال الفترة",
  defaultSortField: "rank",
  defaultSortOrder: "asc",
  filters: periodFilters,
  columns: [
    rankColumn,
    customerColumn,
    phoneColumn,
    count("invoice_count", "عدد الفواتير", "Invoices", { aggregate: "sum" }),
    money("net_after_returns", "الصافي بعد المرتجعات", "Net After Returns"),
    money("total_cost", "التكلفة", "Cost"),
    money("gross_margin", "مجمل الربح", "Gross Margin", { essential: true }),
    percent("margin_percentage", "هامش الربح", "Margin %"),
    percent("profit_share", "الحصة من الأرباح", "Profit Share"),
    money("profit_per_invoice", "الربح لكل فاتورة", "Profit per Invoice", { aggregate: "none" }),
    count("uncosted_lines", "بنود بلا تكلفة", "Uncosted Lines", {
      defaultVisible: false,
      aggregate: "sum",
    }),
    date("last_invoice_at", "آخر فاتورة", "Last Invoice", { defaultVisible: false }),
  ],
  metrics: [
    metric(
      "grossMarginAfterReturns",
      "مجمل الربح",
      "Gross Margin",
      "الصافي بعد المرتجعات − التكلفة بعد المرتجعات",
    ),
    metric(
      "marginPercentageAfterReturns",
      "هامش الربح",
      "Margin %",
      "مجمل الربح ÷ الصافي",
      "percentage",
    ),
    metric(
      "netSalesAfterReturns",
      "الصافي بعد المرتجعات",
      "Net After Returns",
      "صافي المبيعات − المرتجعات",
    ),
    metric(
      "lossMakingCustomers",
      "عملاء بخسارة",
      "Loss-making",
      "عملاء ربحهم سالب في الفترة",
      "integer",
    ),
  ],
};

// ─────────────────────────── العملاء النشطون ───────────────────────────

export const REPORT_CUSTOMERS_ACTIVE: ReportDefinition = {
  ...base,
  id: "rep-customers-active",
  titleAr: "العملاء النشطون",
  titleEn: "Active Customers",
  descriptionAr:
    "العملاء الذين لهم فاتورة مبيعات واحدة على الأقل خلال الفترة، مع تكرار الشراء وآخر شراء والرصيد الحالي، وتمييز العملاء الجدد (أول فاتورة لهم داخل الفترة).",
  rowGrainAr: "عميل اشترى خلال الفترة",
  defaultSortField: "net_after_returns",
  defaultSortOrder: "desc",
  filters: periodFilters,
  columns: [
    customerColumn,
    phoneColumn,
    col("customer_type", "النوع", "Type", "status_badge", {
      align: "center",
      valueMap: { new: "عميل جديد", returning: "عميل متكرر" },
    }),
    count("invoice_count", "عدد الفواتير", "Invoices", { aggregate: "sum" }),
    money("net_after_returns", "الصافي بعد المرتجعات", "Net After Returns", { essential: true }),
    money("average_invoice", "متوسط الفاتورة", "Average Invoice", { aggregate: "none" }),
    date("first_invoice_at", "أول فاتورة في الفترة", "First Invoice", { defaultVisible: false }),
    date("last_invoice_at", "آخر فاتورة", "Last Invoice"),
    count("days_since_last_purchase", "أيام منذ آخر شراء", "Days Since Purchase"),
    count("purchase_interval_days", "متوسط الأيام بين الفواتير", "Days Between Invoices"),
    money("remaining_amount", "المتبقي من فواتير الفترة", "Remaining", { defaultVisible: false }),
    money("closing_balance", "الرصيد الحالي", "Balance"),
  ],
  metrics: [
    metric("activeCount", "العملاء النشطون", "Active", "عملاء لهم فاتورة في الفترة", "integer"),
    metric(
      "activeShare",
      "نسبة النشاط",
      "Active Share",
      "النشطون ÷ العملاء المسجلين الفعّالين",
      "percentage",
    ),
    metric("newCustomers", "عملاء جدد", "New", "أول فاتورة للعميل داخل الفترة", "integer"),
    metric(
      "netSalesAfterReturns",
      "الصافي بعد المرتجعات",
      "Net After Returns",
      "صافي المبيعات − المرتجعات",
    ),
    metric(
      "averagePerCustomer",
      "متوسط مبيعات العميل",
      "Average per Customer",
      "الصافي ÷ عدد النشطين",
    ),
  ],
};

// ─────────────────────────── العملاء غير النشطين ───────────────────────────

export const REPORT_CUSTOMERS_INACTIVE: ReportDefinition = {
  ...base,
  id: "rep-customers-inactive",
  titleAr: "العملاء غير النشطين",
  titleEn: "Inactive Customers",
  descriptionAr:
    "العملاء المسجلون الذين لم يشتروا خلال الفترة المحددة (غيّر الفترة إلى آخر 60 أو 90 يوماً مثلاً)، مرتبين حسب قيمة مشترياتهم السابقة لتبدأ المتابعة بالأهم، مع آخر شراء والرصيد المستحق.",
  rowGrainAr: "عميل بلا مشتريات خلال الفترة",
  defaultSortField: "lifetime_sales",
  defaultSortOrder: "desc",
  filters: periodFilters,
  columns: [
    customerColumn,
    phoneColumn,
    col("inactivity_status", "الحالة", "Status", "status_badge", {
      align: "center",
      valueMap: {
        never: "لم يشترِ قط",
        recent: "توقف حديثاً (أقل من 30 يوماً)",
        slowing: "متباطئ (31–90 يوماً)",
        at_risk: "معرّض للفقد (91–180 يوماً)",
        lost: "مفقود (أكثر من 180 يوماً)",
      },
    }),
    date("last_invoice_at", "آخر شراء", "Last Purchase"),
    count("days_since_last_purchase", "أيام منذ آخر شراء", "Days Since Purchase"),
    count("lifetime_invoice_count", "فواتيره السابقة", "Past Invoices", { aggregate: "sum" }),
    money("lifetime_sales", "إجمالي مشترياته السابقة", "Past Purchases", { essential: true }),
    money("lifetime_average_invoice", "متوسط فاتورته", "Average Invoice", { aggregate: "none" }),
    money("closing_balance", "الرصيد المستحق", "Balance"),
    date("registered_at", "تاريخ التسجيل", "Registered", { defaultVisible: false }),
  ],
  metrics: [
    metric(
      "inactiveCount",
      "العملاء غير النشطين",
      "Inactive",
      "عملاء فعّالون بلا فاتورة في الفترة",
      "integer",
    ),
    metric("neverBought", "لم يشتروا قط", "Never Bought", "عملاء مسجلون بلا أي فاتورة", "integer"),
    metric(
      "lostValue",
      "قيمة مشترياتهم السابقة",
      "Past Value",
      "إجمالي فواتيرهم السابقة شامل الضريبة",
    ),
    metric(
      "receivables",
      "أرصدة مستحقة عليهم",
      "Receivables",
      "مجموع الأرصدة المدينة لهؤلاء العملاء",
    ),
  ],
};

// ─────────────────────────── العملاء المتأخرون في السداد ───────────────────────────

export const REPORT_CUSTOMERS_LATE_PAYERS: ReportDefinition = {
  ...base,
  id: "rep-customers-late-payers",
  titleAr: "العملاء المتأخرون في السداد",
  titleEn: "Late-paying Customers",
  descriptionAr:
    "العملاء الذين لديهم فواتير آجلة تجاوزت موعد استحقاقها حتى اليوم: موعد التذكير المسجّل للفاتورة، أو 30 يوماً من تاريخها إن لم يُسجَّل موعد. مع أقدم تأخير ومستوى الخطر وآخر سداد وحد الائتمان.",
  rowGrainAr: "عميل لديه فواتير متأخرة اليوم",
  defaultSortField: "overdue_amount",
  defaultSortOrder: "desc",
  filters: [COMMON_REPORT_FILTERS.customer, COMMON_REPORT_FILTERS.search],
  columns: [
    customerColumn,
    phoneColumn,
    col("risk_level", "مستوى الخطر", "Risk", "status_badge", {
      align: "center",
      valueMap: {
        low: "منخفض (حتى 30 يوماً)",
        medium: "متوسط (31–60 يوماً)",
        high: "مرتفع (61–90 يوماً)",
        critical: "حرج (أكثر من 90 يوماً)",
      },
    }),
    count("late_invoice_count", "فواتير متأخرة", "Late Invoices", { aggregate: "sum" }),
    money("overdue_amount", "المبلغ المتأخر", "Overdue", { essential: true }),
    money("overdue_90_plus", "متأخر أكثر من 90 يوماً", "Over 90 Days"),
    count("max_days_late", "أقصى أيام تأخير", "Max Days Late"),
    date("oldest_due_date", "أقدم استحقاق", "Oldest Due"),
    money("open_amount", "إجمالي غير المسدد", "Open Amount", { defaultVisible: false }),
    count("open_invoice_count", "الفواتير المفتوحة", "Open Invoices", {
      defaultVisible: false,
      aggregate: "sum",
    }),
    money("closing_balance", "الرصيد الحالي", "Balance"),
    money("credit_limit", "حد الائتمان", "Credit Limit", {
      defaultVisible: false,
      aggregate: "none",
    }),
    money("over_limit_amount", "تجاوز الحد", "Over Limit", { defaultVisible: false }),
    date("last_payment_at", "آخر سداد", "Last Payment"),
    count("days_since_last_payment", "أيام منذ آخر سداد", "Days Since Payment", {
      defaultVisible: false,
    }),
  ],
  metrics: [
    metric(
      "lateCustomers",
      "عملاء متأخرون",
      "Late Customers",
      "عملاء لديهم فاتورة متأخرة واحدة على الأقل",
      "integer",
    ),
    metric("overdueAmount", "المبلغ المتأخر", "Overdue", "المتبقي على الفواتير المتأخرة"),
    metric(
      "overdue90Plus",
      "متأخر أكثر من 90 يوماً",
      "Over 90 Days",
      "المتبقي على فواتير تأخرت أكثر من 90 يوماً",
    ),
    metric(
      "averageMaxDaysLate",
      "متوسط أقصى تأخير",
      "Avg Max Days Late",
      "متوسط أقدم تأخير لكل عميل",
      "quantity",
    ),
  ],
};

export const CUSTOMER_ANALYTICS_REPORTS: ReportDefinition[] = [
  REPORT_CUSTOMERS_TOP_SALES,
  REPORT_CUSTOMERS_MOST_PROFITABLE,
  REPORT_CUSTOMERS_ACTIVE,
  REPORT_CUSTOMERS_INACTIVE,
  REPORT_CUSTOMERS_LATE_PAYERS,
];
