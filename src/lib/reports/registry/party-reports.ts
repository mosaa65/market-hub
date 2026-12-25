/**
 * تعريفات تقارير الحسابات (العملاء R4، الموردون R5).
 * تُنفّذ كلها في الخادم عبر `dp-server-report`؛ الواجهة تعرض الأعمدة فقط.
 */
import type { ReportColumnDefinition, ReportDefinition, ReportMetricDefinition } from "../types";
import { COMMON_REPORT_FILTERS } from "./filter-registry";

type PartyKind = "customer" | "supplier";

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

const partyColumn = (kind: PartyKind): ReportColumnDefinition => ({
  key: `${kind}_name`,
  labelAr: kind === "customer" ? "العميل" : "المورد",
  labelEn: kind === "customer" ? "Customer" : "Supplier",
  dataType: "text",
  essential: true,
  defaultVisible: true,
  align: "right",
});

const phoneColumn: ReportColumnDefinition = {
  key: "phone",
  labelAr: "الهاتف",
  labelEn: "Phone",
  dataType: "code",
  defaultVisible: false,
  align: "right",
};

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

const partyFilter = (kind: PartyKind) =>
  kind === "customer" ? COMMON_REPORT_FILTERS.customer : COMMON_REPORT_FILTERS.supplier;

function balancesReport(kind: PartyKind): ReportDefinition {
  const isCustomer = kind === "customer";
  const sign = isCustomer ? "المدين − الدائن" : "الدائن − المدين";
  return {
    id: isCustomer ? "rep-customers-balances" : "rep-suppliers-balances",
    domain: isCustomer ? "customers" : "suppliers",
    viewTemplate: "detailed_table",
    titleAr: isCustomer ? "أرصدة العملاء" : "أرصدة الموردين",
    titleEn: isCustomer ? "Customer Balances" : "Supplier Balances",
    descriptionAr: isCustomer
      ? "الرصيد الافتتاحي والفواتير والمرتجعات والمقبوضات والتسويات والرصيد الختامي لكل عميل."
      : "الرصيد الافتتاحي والفواتير والمرتجعات والمدفوعات والتسويات والرصيد الختامي لكل مورد.",
    dataProviderId: "dp-server-report",
    dataSourceName: isCustomer ? "customer_ledger_report_rows" : "supplier_ledger_report_rows",
    rowGrainAr: isCustomer ? "عميل" : "مورد",
    defaultSortField: "closing_balance",
    defaultSortOrder: "desc",
    filters: [COMMON_REPORT_FILTERS.dateRange, partyFilter(kind), COMMON_REPORT_FILTERS.search],
    columns: [
      partyColumn(kind),
      phoneColumn,
      money("opening_balance", "الرصيد الافتتاحي", "Opening Balance"),
      money("invoices", "الفواتير", "Invoices"),
      money("returns", "المرتجعات", "Returns"),
      money(
        "payments",
        isCustomer ? "المقبوضات" : "المدفوعات",
        isCustomer ? "Receipts" : "Payments",
      ),
      money("adjustments", "التسويات", "Adjustments"),
      money("closing_balance", "الرصيد الختامي", "Closing Balance", { essential: true }),
      money("overdue_amount", "المتأخر", "Overdue"),
      ...(isCustomer
        ? [
            money("credit_limit", "حد الائتمان", "Credit Limit", {
              defaultVisible: false,
              aggregate: "none",
            }),
            money("over_limit_amount", "تجاوز الحد", "Over Limit"),
          ]
        : []),
      {
        key: "last_payment_at",
        labelAr: "آخر سداد",
        labelEn: "Last Payment",
        dataType: "date",
        defaultVisible: true,
        align: "right",
      },
      {
        key: "days_since_last_payment",
        labelAr: "أيام منذ آخر سداد",
        labelEn: "Days Since Payment",
        dataType: "quantity",
        defaultVisible: false,
        align: "left",
        aggregate: "none",
      },
    ],
    metrics: [
      isCustomer
        ? metric(
            "receivables",
            "المستحق على العملاء",
            "Receivables",
            "مجموع الأرصدة الختامية المدينة",
          )
        : metric("payables", "المستحق للموردين", "Payables", "مجموع الأرصدة الختامية الدائنة"),
      isCustomer
        ? metric("collected", "المحصّل خلال الفترة", "Collected", "مجموع سندات القبض في الفترة")
        : metric("paid", "المدفوع خلال الفترة", "Paid", "مجموع سندات الصرف في الفترة"),
      metric(
        "closingBalance",
        "صافي الرصيد الختامي",
        "Net Closing Balance",
        `الافتتاحي + الفواتير − المرتجعات − ${isCustomer ? "المقبوضات" : "المدفوعات"} ± التسويات (${sign})`,
      ),
      metric(
        "overdueAmount",
        "المتأخر",
        "Overdue",
        isCustomer
          ? "رصيد الحركات التي مضى عليها أكثر من 30 يوماً"
          : "الرصيد الذي تجاوز تاريخ استحقاقه",
      ),
      ...(isCustomer
        ? [
            metric(
              "collectionRate",
              "نسبة التحصيل",
              "Collection Rate",
              "المقبوضات ÷ (الافتتاحي + الفواتير)",
              "percentage",
            ),
          ]
        : []),
    ],
    exportCapabilities,
  };
}

function agingReport(kind: PartyKind): ReportDefinition {
  const isCustomer = kind === "customer";
  return {
    id: isCustomer ? "rep-customers-aging" : "rep-suppliers-aging",
    domain: isCustomer ? "customers" : "suppliers",
    viewTemplate: "detailed_table",
    titleAr: isCustomer ? "أعمار ديون العملاء" : "أعمار مستحقات الموردين",
    titleEn: isCustomer ? "Customer Aging" : "Supplier Aging",
    descriptionAr: isCustomer
      ? "توزيع رصيد كل عميل على شرائح العمر من تاريخ الحركة، والسداد يغطي أقدم الحركات أولاً."
      : "توزيع رصيد كل مورد على شرائح التأخير من تاريخ الاستحقاق، والسداد يغطي أقدم الحركات أولاً.",
    dataProviderId: "dp-server-report",
    dataSourceName: isCustomer ? "customer_ledger_report_rows" : "supplier_ledger_report_rows",
    rowGrainAr: isCustomer ? "عميل" : "مورد",
    defaultSortField: "balance",
    defaultSortOrder: "desc",
    filters: [partyFilter(kind), COMMON_REPORT_FILTERS.search],
    columns: [
      partyColumn(kind),
      phoneColumn,
      money("balance", "الرصيد", "Balance", { essential: true }),
      money("current", isCustomer ? "جارٍ" : "غير مستحق", "Current"),
      money("d1_30", "1–30 يوماً", "1–30 days"),
      money("d31_60", "31–60 يوماً", "31–60 days"),
      money("d61_90", "61–90 يوماً", "61–90 days"),
      money("d90_plus", "أكثر من 90 يوماً", "90+ days"),
      {
        key: "oldest_open_date",
        labelAr: "أقدم حركة مفتوحة",
        labelEn: "Oldest Open",
        dataType: "date",
        defaultVisible: true,
        align: "right",
      },
      {
        key: "max_days_overdue",
        labelAr: "أقصى تأخير (يوم)",
        labelEn: "Max Days Overdue",
        dataType: "quantity",
        defaultVisible: true,
        align: "left",
        aggregate: "none",
      },
    ],
    metrics: [
      metric("balance", "إجمالي الرصيد", "Total Balance", "مجموع الشرائح = مجموع الأرصدة"),
      metric("d90_plus", "أكثر من 90 يوماً", "90+ days", "رصيد تجاوز عمره 90 يوماً"),
      metric("overdueAmount", "المتأخر", "Overdue", "مجموع الشرائح المتأخرة"),
      metric(
        "partyCount",
        isCustomer ? "عدد العملاء" : "عدد الموردين",
        "Count",
        "أطراف برصيد غير صفري",
        "integer",
      ),
    ],
    exportCapabilities,
  };
}

function voucherReport(kind: PartyKind): ReportDefinition {
  const isCustomer = kind === "customer";
  return {
    id: isCustomer ? "rep-customers-receipts" : "rep-suppliers-payments",
    domain: isCustomer ? "customers" : "suppliers",
    viewTemplate: "detailed_table",
    titleAr: isCustomer ? "سجل سندات القبض" : "سجل سندات الصرف للموردين",
    titleEn: isCustomer ? "Customer Receipts" : "Supplier Payments",
    descriptionAr: isCustomer
      ? "كل سند قبض أو دفعة مقدمة أو رد للعميل، مع طريقة الدفع والصندوق أو الحساب."
      : "كل سند صرف لمورد، مع طريقة الدفع والصندوق أو الحساب.",
    dataProviderId: "dp-server-report",
    dataSourceName: isCustomer ? "customer_receipt_register" : "supplier_payment_register",
    rowGrainAr: "سند",
    defaultSortField: "payment_date",
    defaultSortOrder: "desc",
    filters: [
      COMMON_REPORT_FILTERS.dateRange,
      partyFilter(kind),
      COMMON_REPORT_FILTERS.paymentMethod,
      COMMON_REPORT_FILTERS.search,
    ],
    columns: [
      {
        key: "voucher_number",
        labelAr: "رقم السند",
        labelEn: "Voucher No",
        dataType: "code",
        essential: true,
        defaultVisible: true,
        align: "right",
      },
      {
        key: "payment_date",
        labelAr: "التاريخ",
        labelEn: "Date",
        dataType: "date",
        defaultVisible: true,
        align: "right",
      },
      partyColumn(kind),
      ...(isCustomer
        ? [
            {
              key: "transaction_type",
              labelAr: "النوع",
              labelEn: "Type",
              dataType: "status_badge",
              defaultVisible: true,
              align: "center",
              valueMap: { receipt: "قبض", advance: "دفعة مقدمة", refund: "رد" },
            } satisfies ReportColumnDefinition,
            {
              key: "invoice_number",
              labelAr: "الفاتورة",
              labelEn: "Invoice",
              dataType: "code",
              defaultVisible: true,
              align: "right",
            } satisfies ReportColumnDefinition,
          ]
        : []),
      money("amount", "المبلغ", "Amount", { essential: true }),
      {
        key: "payment_method",
        labelAr: "طريقة الدفع",
        labelEn: "Method",
        dataType: "status_badge",
        defaultVisible: true,
        align: "center",
      },
      {
        key: "account_name",
        labelAr: "الصندوق / الحساب",
        labelEn: "Cashbox / Account",
        dataType: "text",
        defaultVisible: true,
        align: "right",
      },
      {
        key: "created_by_name",
        labelAr: "المستخدم",
        labelEn: "User",
        dataType: "text",
        defaultVisible: false,
        align: "right",
      },
    ],
    metrics: [
      metric(
        "totalAmount",
        "إجمالي السندات",
        "Total",
        isCustomer ? "القبض والمقدم − الرد" : "مجموع سندات الصرف",
      ),
      metric("voucherCount", "عدد السندات", "Vouchers", "عدد السندات في الفترة", "integer"),
    ],
    exportCapabilities,
  };
}

function dueInvoicesReport(kind: PartyKind): ReportDefinition {
  const isCustomer = kind === "customer";
  return {
    id: isCustomer ? "rep-customers-due-invoices" : "rep-suppliers-due-invoices",
    domain: isCustomer ? "customers" : "suppliers",
    viewTemplate: "detailed_table",
    titleAr: isCustomer
      ? "فواتير العملاء المستحقة والمتأخرة"
      : "فواتير الموردين المستحقة والمتأخرة",
    titleEn: isCustomer ? "Customer Due Invoices" : "Supplier Due Invoices",
    descriptionAr: isCustomer
      ? "الفواتير غير المسددة كلياً مع المتبقي وتاريخ الاستحقاق (موعد التذكير أو تاريخ الفاتورة)."
      : "فواتير الشراء غير المسددة كلياً مع المتبقي وتاريخ الاستحقاق من دفتر المورد وأيام التأخير.",
    dataProviderId: "dp-server-report",
    dataSourceName: isCustomer ? "sales_invoice_register" : "purchase_invoice_register",
    rowGrainAr: "فاتورة",
    defaultSortField: "days_overdue",
    defaultSortOrder: "desc",
    filters: [COMMON_REPORT_FILTERS.dateRange, partyFilter(kind), COMMON_REPORT_FILTERS.search],
    columns: [
      {
        key: "invoice_number",
        labelAr: "رقم الفاتورة",
        labelEn: "Invoice No",
        dataType: "code",
        essential: true,
        defaultVisible: true,
        align: "right",
      },
      {
        key: "created_at",
        labelAr: "تاريخ الفاتورة",
        labelEn: "Invoice Date",
        dataType: "date",
        defaultVisible: true,
        align: "right",
      },
      partyColumn(kind),
      {
        key: "due_date",
        labelAr: "تاريخ الاستحقاق",
        labelEn: "Due Date",
        dataType: "date",
        defaultVisible: true,
        align: "right",
      },
      money("total", "الإجمالي", "Total"),
      money("paid", "المدفوع", "Paid"),
      money("remaining", "المتبقي", "Remaining", { essential: true }),
      {
        key: "days_overdue",
        labelAr: "أيام التأخير",
        labelEn: "Days Overdue",
        dataType: "quantity",
        defaultVisible: true,
        align: "left",
        aggregate: "none",
      },
      {
        key: "payment_status",
        labelAr: "حالة السداد",
        labelEn: "Payment Status",
        dataType: "status_badge",
        defaultVisible: true,
        align: "center",
      },
    ],
    metrics: [
      metric("remaining", "إجمالي المتبقي", "Remaining", "الإجمالي − المدفوع للفواتير المفتوحة"),
      metric("overdueAmount", "المتأخر", "Overdue", "المتبقي على فواتير تجاوزت الاستحقاق"),
      metric("dueThisWeek", "يستحق خلال 7 أيام", "Due in 7 days", "المتبقي المستحق خلال أسبوع"),
      metric("invoiceCount", "عدد الفواتير", "Invoices", "الفواتير المفتوحة", "integer"),
    ],
    exportCapabilities,
  };
}

export const REPORT_CUSTOMERS_BALANCES = balancesReport("customer");
export const REPORT_CUSTOMERS_AGING = agingReport("customer");
export const REPORT_CUSTOMERS_RECEIPTS = voucherReport("customer");
export const REPORT_CUSTOMERS_DUE_INVOICES = dueInvoicesReport("customer");

export const CUSTOMER_ACCOUNT_REPORTS: ReportDefinition[] = [
  REPORT_CUSTOMERS_BALANCES,
  REPORT_CUSTOMERS_AGING,
  REPORT_CUSTOMERS_RECEIPTS,
  REPORT_CUSTOMERS_DUE_INVOICES,
];

export const REPORT_SUPPLIERS_BALANCES = balancesReport("supplier");
export const REPORT_SUPPLIERS_AGING = agingReport("supplier");
export const REPORT_SUPPLIERS_PAYMENTS = voucherReport("supplier");
export const REPORT_SUPPLIERS_DUE_INVOICES = dueInvoicesReport("supplier");

export const SUPPLIER_ACCOUNT_REPORTS: ReportDefinition[] = [
  REPORT_SUPPLIERS_BALANCES,
  REPORT_SUPPLIERS_AGING,
  REPORT_SUPPLIERS_PAYMENTS,
  REPORT_SUPPLIERS_DUE_INVOICES,
];
