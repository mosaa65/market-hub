/**
 * تعريفات التقارير التحليلية الإضافية في الخادم (`dp-server-report`).
 * جميع التسميات الظاهرة عربية خالصة، وأعمدة التكلفة والهامش محمية في الخادم والواجهة.
 */
import type { ReportColumnDefinition, ReportDefinition, ReportMetricDefinition } from "../types";
import { COMMON_REPORT_FILTERS } from "./filter-registry";

const text = (
  key: string,
  labelAr: string,
  labelEn: string,
  extra: Partial<ReportColumnDefinition> = {},
): ReportColumnDefinition => ({
  key,
  labelAr,
  labelEn,
  dataType: "text",
  defaultVisible: true,
  align: "right",
  ...extra,
});

const money = (
  key: string,
  labelAr: string,
  labelEn: string,
  extra: Partial<ReportColumnDefinition> = {},
): ReportColumnDefinition => ({
  key,
  labelAr,
  labelEn,
  dataType: "money",
  defaultVisible: true,
  align: "left",
  aggregate: "sum",
  ...extra,
});

const qty = (
  key: string,
  labelAr: string,
  labelEn: string,
  extra: Partial<ReportColumnDefinition> = {},
): ReportColumnDefinition => ({
  key,
  labelAr,
  labelEn,
  dataType: "quantity",
  defaultVisible: true,
  align: "left",
  aggregate: "sum",
  ...extra,
});

const pct = (
  key: string,
  labelAr: string,
  labelEn: string,
  extra: Partial<ReportColumnDefinition> = {},
): ReportColumnDefinition => ({
  key,
  labelAr,
  labelEn,
  dataType: "percentage",
  defaultVisible: true,
  align: "left",
  ...extra,
});

const metric = (
  key: string,
  labelAr: string,
  labelEn: string,
  calculationRuleAr: string,
  format: ReportMetricDefinition["format"] = "money",
): ReportMetricDefinition => ({ key, labelAr, labelEn, format, calculationRuleAr });

const printCaps = {
  pdfTemplate: "detailed",
  excelMultiSheet: false,
  csvSupported: false,
  directPrintSlip: false,
} as const;

export const REPORT_SALES_CASHIER: ReportDefinition = {
  id: "rep-sales-cashier",
  domain: "sales",
  viewTemplate: "detailed_table",
  titleAr: "المبيعات حسب الكاشير",
  titleEn: "Sales by Cashier",
  descriptionAr: "مقارنة مبيعات ومرتجعات وربحية كل مستخدم أصدر فواتير بيع خلال الفترة.",
  dataProviderId: "dp-server-report",
  dataSourceName: "sales_register",
  rowGrainAr: "مستخدم (كاشير)",
  defaultSortField: "net_after_returns",
  defaultSortOrder: "desc",
  filters: [COMMON_REPORT_FILTERS.dateRange, COMMON_REPORT_FILTERS.warehouse, COMMON_REPORT_FILTERS.search],
  columns: [
    text("cashier_name", "الكاشير", "Cashier", { essential: true }),
    qty("invoice_count", "عدد الفواتير", "Invoices"),
    qty("quantity", "الكمية المباعة", "Quantity"),
    money("net_sales", "المبيعات الصافية", "Net Sales"),
    money("sales_returns", "المرتجعات", "Returns"),
    money("net_after_returns", "الصافي بعد المرتجع", "Net After Returns", { essential: true }),
    money("total_cost", "التكلفة", "Cost"),
    money("gross_margin", "مجمل الربح", "Gross Margin"),
    pct("margin_percentage", "نسبة الهامش", "Margin %"),
  ],
  metrics: [
    metric("invoiceCount", "عدد الفواتير", "Invoices", "الفواتير المميزة", "integer"),
    metric("netSalesAfterReturns", "الصافي بعد المرتجع", "Net After Returns", "صافي المبيعات − المرتجعات"),
    metric("salesReturns", "المرتجعات", "Returns", "صافي مرتجعات الفترة"),
    metric("grossMarginAfterReturns", "مجمل الربح", "Gross Margin", "الربح بعد المرتجعات"),
  ],
  exportCapabilities: printCaps,
};

export const REPORT_SALES_RETURNS_ANALYSIS: ReportDefinition = {
  id: "rep-sales-returns-analysis",
  domain: "sales",
  viewTemplate: "detailed_table",
  titleAr: "تحليل مرتجعات المبيعات",
  titleEn: "Sales Returns Analysis",
  descriptionAr: "تحليل الأصناف الأكثر إرجاعًا خلال الفترة ونسبة مساهمة كل صنف من المرتجعات.",
  dataProviderId: "dp-server-report",
  dataSourceName: "sales_return_register",
  rowGrainAr: "صنف مرتجع",
  defaultSortField: "net_returns",
  defaultSortOrder: "desc",
  filters: [COMMON_REPORT_FILTERS.dateRange, COMMON_REPORT_FILTERS.customer, COMMON_REPORT_FILTERS.warehouse],
  columns: [
    text("sku", "رمز الصنف", "SKU", { dataType: "code", essential: true }),
    text("product_name", "اسم الصنف", "Product", { essential: true }),
    qty("return_count", "عدد المرتجعات", "Return Docs"),
    qty("quantity", "الكمية المرتجعة", "Returned Qty"),
    money("net_returns", "صافي المرتجع", "Net Returns", { essential: true }),
    money("tax", "الضريبة", "Tax"),
    money("total", "الإجمالي", "Total"),
    pct("share_pct", "الحصة من المرتجعات", "Share %"),
  ],
  metrics: [
    metric("returnCount", "عدد مستندات الإرجاع", "Returns", "المرتجعات المميزة", "integer"),
    metric("salesReturns", "صافي المرتجعات", "Net Returns", "مجموع صافي بنود الإرجاع"),
    metric("returnRatePct", "نسبة الإرجاع من المبيعات", "Return Rate %", "صافي المرتجعات ÷ صافي المبيعات", "percentage"),
  ],
  exportCapabilities: printCaps,
};

export const REPORT_SALES_LOSS_ITEMS: ReportDefinition = {
  id: "rep-sales-loss-items",
  domain: "sales",
  viewTemplate: "detailed_table",
  titleAr: "الأصناف المباعة بخسارة",
  titleEn: "Loss-Making Items",
  descriptionAr: "رصد الأصناف التي حققت مجمل ربح سالب بعد خصم المرتجعات خلال الفترة.",
  dataProviderId: "dp-server-report",
  dataSourceName: "sales_register",
  rowGrainAr: "صنف بخسارة",
  defaultSortField: "gross_margin",
  defaultSortOrder: "asc",
  filters: [COMMON_REPORT_FILTERS.dateRange, COMMON_REPORT_FILTERS.warehouse],
  columns: [
    text("sku", "رمز الصنف", "SKU", { dataType: "code", essential: true }),
    text("product_name", "اسم الصنف", "Product", { essential: true }),
    qty("quantity", "الكمية المباعة", "Quantity"),
    money("net_after_returns", "الصافي بعد المرتجع", "Net After Returns", { essential: true }),
    money("total_cost", "التكلفة", "Cost"),
    money("gross_margin", "مقدار الخسارة", "Loss", { essential: true }),
    pct("margin_percentage", "نسبة الهامش", "Margin %"),
  ],
  metrics: [
    metric("lossItemsCount", "عدد الأصناف الخاسرة", "Loss Items", "أصناف بهامش سالب", "integer"),
    metric("grossMarginAfterReturns", "إجمالي الخسارة", "Total Loss", "مجموع مجمل الربح السالب"),
  ],
  exportCapabilities: printCaps,
};

export const REPORT_SALES_HOURLY: ReportDefinition = {
  id: "rep-sales-hourly",
  domain: "sales",
  viewTemplate: "detailed_table",
  titleAr: "توزيع المبيعات حسب الساعة",
  titleEn: "Sales by Hour",
  descriptionAr: "معرفة ساعات الذروة بتوقيت المنشأة عبر عدد الفواتير وصافي المبيعات لكل ساعة.",
  dataProviderId: "dp-server-report",
  dataSourceName: "sales_register",
  rowGrainAr: "ساعة من اليوم",
  defaultSortField: "hour_number",
  defaultSortOrder: "asc",
  filters: [COMMON_REPORT_FILTERS.dateRange, COMMON_REPORT_FILTERS.warehouse],
  columns: [
    text("hour_label", "الساعة", "Hour", { essential: true }),
    qty("invoice_count", "عدد الفواتير", "Invoices"),
    qty("quantity", "الكمية", "Quantity"),
    money("net_sales", "صافي المبيعات", "Net Sales", { essential: true }),
    pct("share_pct", "الحصة من المبيعات", "Share %"),
  ],
  metrics: [
    metric("activeHoursCount", "الساعات النشطة", "Active Hours", "ساعات سجّلت مبيعات", "integer"),
    metric("invoiceCount", "إجمالي الفواتير", "Invoices", "الفواتير المميزة", "integer"),
    metric("netSales", "صافي المبيعات", "Net Sales", "إجمالي صافي المبيعات"),
  ],
  exportCapabilities: printCaps,
};

export const REPORT_PURCHASES_PRICE_ANALYSIS: ReportDefinition = {
  id: "rep-purchases-price-analysis",
  domain: "purchases",
  viewTemplate: "detailed_table",
  titleAr: "تحليل أسعار الشراء",
  titleEn: "Purchase Price Analysis",
  descriptionAr: "مقارنة أدنى وأعلى ومتوسط وآخر سعر شراء لكل صنف ونسبة تغيّره خلال الفترة.",
  dataProviderId: "dp-server-report",
  dataSourceName: "purchase_register",
  rowGrainAr: "صنف مشترى",
  defaultSortField: "price_change_pct",
  defaultSortOrder: "desc",
  filters: [COMMON_REPORT_FILTERS.dateRange, COMMON_REPORT_FILTERS.supplier, COMMON_REPORT_FILTERS.product],
  columns: [
    text("sku", "رمز الصنف", "SKU", { dataType: "code", essential: true }),
    text("product_name", "اسم الصنف", "Product", { essential: true }),
    qty("purchase_count", "عدد المرات", "Purchases"),
    qty("quantity", "الكمية المشتراة", "Quantity"),
    money("min_unit_cost", "أدنى سعر", "Min Cost", { aggregate: "none" }),
    money("max_unit_cost", "أعلى سعر", "Max Cost", { aggregate: "none" }),
    money("avg_unit_cost", "المتوسط المرجح", "Weighted Avg", { aggregate: "none" }),
    money("last_unit_cost", "آخر سعر", "Last Cost", { aggregate: "none" }),
    pct("price_change_pct", "نسبة التغيّر", "Change %"),
  ],
  metrics: [
    metric("productsCount", "الأصناف المحللة", "Products", "عدد الأصناف المشتراة", "integer"),
    metric("increasedCount", "أصناف ارتفع سعرها", "Increased", "تغير سعر موجب", "integer"),
    metric("decreasedCount", "أصناف انخفض سعرها", "Decreased", "تغير سعر سالب", "integer"),
  ],
  exportCapabilities: printCaps,
};

export const ANALYTICS_REPORTS: ReportDefinition[] = [
  REPORT_SALES_CASHIER,
  REPORT_SALES_RETURNS_ANALYSIS,
  REPORT_SALES_LOSS_ITEMS,
  REPORT_SALES_HOURLY,
  REPORT_PURCHASES_PRICE_ANALYSIS,
];
