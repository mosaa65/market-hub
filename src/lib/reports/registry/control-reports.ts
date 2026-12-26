/**
 * تعريفات تقارير الرقابة (R7): السجل اليومي الموحد، حالة الترحيل، والخصومات.
 * تُنفّذ في الخادم عبر `dp-server-report`.
 */
import type { ReportColumnDefinition, ReportDefinition, ReportMetricDefinition } from "../types";
import { COMMON_REPORT_FILTERS } from "./filter-registry";
import { OPERATION_TYPE_LABELS_AR, POSTING_STATE_LABELS_AR } from "../server/calculations/control";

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

const metric = (
  key: string,
  labelAr: string,
  labelEn: string,
  calculationRuleAr: string,
  format: ReportMetricDefinition["format"] = "integer",
): ReportMetricDefinition => ({ key, labelAr, labelEn, format, calculationRuleAr });

const exportCapabilities = {
  pdfTemplate: "detailed",
  excelMultiSheet: true,
  csvSupported: true,
  directPrintSlip: false,
} as const;

export const REPORT_OPERATIONS_DAILY_AUDIT: ReportDefinition = {
  id: "rep-operations-daily-audit",
  domain: "operations_audit",
  viewTemplate: "detailed_table",
  titleAr: "السجل اليومي للعمليات",
  titleEn: "Daily Operations Log",
  descriptionAr:
    "كل عمليات اليوم في سجل واحد: فواتير البيع والشراء، المرتجعات، سندات القبض والصرف، والإلغاءات.",
  dataProviderId: "dp-server-report",
  dataSourceName: "sales_invoice_register",
  rowGrainAr: "مستند واحد",
  defaultSortField: "occurred_at",
  defaultSortOrder: "desc",
  filters: [COMMON_REPORT_FILTERS.dateRange, COMMON_REPORT_FILTERS.search],
  columns: [
    {
      key: "occurred_at",
      labelAr: "الوقت",
      labelEn: "Time",
      dataType: "datetime",
      essential: true,
      defaultVisible: true,
      align: "right",
    },
    text("operation_type", "نوع العملية", "Operation", {
      essential: true,
      valueMap: OPERATION_TYPE_LABELS_AR,
    }),
    text("document_number", "رقم المستند", "Document No", { dataType: "code" }),
    text("party_name", "الطرف", "Party"),
    money("amount", "المبلغ", "Amount", { essential: true }),
    text("user_name", "المستخدم", "User"),
    text("status", "الحالة", "Status", { dataType: "status_badge" }),
  ],
  metrics: [
    metric("operationCount", "عدد العمليات", "Operations", "عدد المستندات في الفترة"),
    metric(
      "totalAmount",
      "مجموع المبالغ",
      "Total Amount",
      "مجموع مبالغ العمليات عدا الإلغاءات (الاسترداد يُطرح)",
      "money",
    ),
    metric("salesCount", "فواتير البيع", "Sales", "عدد فواتير البيع غير الملغاة"),
    metric("cancellationCount", "الإلغاءات", "Cancellations", "عدد الفواتير الملغاة"),
  ],
  exportCapabilities,
};

export const REPORT_OPERATIONS_POSTING_STATUS: ReportDefinition = {
  id: "rep-operations-posting-status",
  domain: "operations_audit",
  viewTemplate: "detailed_table",
  titleAr: "حالة الترحيل وسلامة القيود",
  titleEn: "Posting Status",
  descriptionAr: "فواتير البيع والشراء وحالة ترحيلها المحاسبي، مع مدين القيد ودائنه والفرق بينهما.",
  dataProviderId: "dp-server-report",
  dataSourceName: "invoice_ledger_status",
  rowGrainAr: "فاتورة بيع أو شراء",
  defaultSortField: "created_at",
  defaultSortOrder: "desc",
  filters: [
    COMMON_REPORT_FILTERS.dateRange,
    COMMON_REPORT_FILTERS.warehouse,
    COMMON_REPORT_FILTERS.search,
    {
      key: "problemsOnly",
      labelAr: "غير المرحّلة وغير المتوازنة فقط",
      labelEn: "Problems Only",
      controlType: "boolean_toggle",
      required: false,
    },
  ],
  columns: [
    text("document_type", "النوع", "Type", {
      valueMap: { sale: "فاتورة بيع", purchase: "فاتورة شراء" },
    }),
    text("invoice_number", "رقم الفاتورة", "Invoice No", { dataType: "code", essential: true }),
    {
      key: "created_at",
      labelAr: "التاريخ",
      labelEn: "Date",
      dataType: "datetime",
      defaultVisible: true,
      align: "right",
    },
    text("party_name", "الطرف", "Party"),
    text("status", "حالة الفاتورة", "Status", { dataType: "status_badge" }),
    money("total", "الإجمالي", "Total"),
    text("posting_state", "حالة الترحيل", "Posting", {
      dataType: "status_badge",
      essential: true,
      valueMap: POSTING_STATE_LABELS_AR,
    }),
    text("entry_number", "رقم القيد", "Entry No", { dataType: "code" }),
    money("total_debit", "مدين القيد", "Debit", { defaultVisible: false }),
    money("total_credit", "دائن القيد", "Credit", { defaultVisible: false }),
    money("entry_difference", "الفرق", "Difference"),
  ],
  metrics: [
    metric("postedCount", "مرحّلة", "Posted", "فواتير لها قيد متوازن"),
    metric("notPostedCount", "غير مرحّلة", "Not Posted", "فواتير مؤكدة بلا قيد"),
    metric("unbalancedCount", "قيود غير متوازنة", "Unbalanced", "مدين القيد لا يساوي دائنه"),
    metric("neverPostsCount", "لا تُرحّل", "Never Posts", "مسودات وملغاة وفواتير صفرية"),
  ],
  exportCapabilities,
};

export const REPORT_SALES_DISCOUNTS: ReportDefinition = {
  id: "rep-operations-discounts",
  domain: "operations_audit",
  viewTemplate: "detailed_table",
  titleAr: "الخصومات الممنوحة",
  titleEn: "Discounts Granted",
  descriptionAr: "فواتير البيع التي عليها خصم: المستخدم والعميل ومبلغ الخصم ونسبته من الإجمالي.",
  dataProviderId: "dp-server-report",
  dataSourceName: "sales_invoice_register",
  rowGrainAr: "فاتورة بيع عليها خصم",
  defaultSortField: "discount",
  defaultSortOrder: "desc",
  filters: [
    COMMON_REPORT_FILTERS.dateRange,
    COMMON_REPORT_FILTERS.customer,
    COMMON_REPORT_FILTERS.warehouse,
    COMMON_REPORT_FILTERS.search,
  ],
  columns: [
    text("invoice_number", "رقم الفاتورة", "Invoice No", { dataType: "code", essential: true }),
    {
      key: "created_at",
      labelAr: "التاريخ",
      labelEn: "Date",
      dataType: "datetime",
      defaultVisible: true,
      align: "right",
    },
    text("customer_name", "العميل", "Customer"),
    text("user_name", "المستخدم", "User"),
    money("subtotal", "الإجمالي قبل الخصم", "Subtotal"),
    money("discount", "الخصم", "Discount", { essential: true }),
    {
      key: "discount_percent",
      labelAr: "نسبة الخصم",
      labelEn: "Discount %",
      dataType: "percentage",
      defaultVisible: true,
      align: "left",
    },
    money("total", "الصافي", "Total"),
  ],
  metrics: [
    metric("discountedInvoices", "فواتير بخصم", "Invoices", "عدد الفواتير التي عليها خصم"),
    metric("totalDiscount", "مجموع الخصومات", "Total Discount", "مجموع خصم الفواتير", "money"),
    metric(
      "averageDiscountPercent",
      "متوسط نسبة الخصم",
      "Average Discount %",
      "مجموع الخصم ÷ مجموع الإجمالي قبل الخصم",
      "percentage",
    ),
  ],
  exportCapabilities,
};

export const CONTROL_SERVER_REPORTS: ReportDefinition[] = [
  REPORT_OPERATIONS_POSTING_STATUS,
  REPORT_SALES_DISCOUNTS,
];
