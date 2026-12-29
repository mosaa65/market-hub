/**
 * تعريف تقرير حركة الموردين والأصناف (مشتريات، مرتجعات، مبيعات، تكلفة فعلية، أرصدة).
 */
import type { ReportColumnDefinition, ReportDefinition } from "../types";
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
  align: dataType === "text" || dataType === "code" || dataType === "date" ? "right" : "left",
  ...(dataType === "money" || dataType === "quantity" ? { aggregate: "sum" as const } : {}),
  ...extra,
});

export const REPORT_SUPPLIERS_ITEM_MOVEMENT: ReportDefinition = {
  id: "rep-suppliers-item-movement",
  domain: "suppliers",
  viewTemplate: "supplier_item_movement",
  titleAr: "تقرير حركة الموردين والأصناف",
  titleEn: "Supplier & Item Movement",
  descriptionAr:
    "الأصناف المشتراة من كل مورد مع المشتريات ومرتجعاتها، والمبيعات ومرتجعاتها، وتكلفة المبيعات الفعلية والهامش والرصيد الحالي، من المستندات الأصلية مع فحوص مطابقة.",
  dataProviderId: "dp-server-report",
  dataSourceName: "supplier_item_movement",
  rowGrainAr: "صنف لدى مورد",
  defaultSortField: "net_purchase_value",
  defaultSortOrder: "desc",
  costBasisNotice: "ACTUAL",
  exportCapabilities: {
    pdfTemplate: "detailed",
    excelMultiSheet: true,
    csvSupported: true,
    directPrintSlip: false,
  },
  metrics: [
    {
      key: "netPurchaseValue",
      labelAr: "صافي المشتريات",
      labelEn: "Net purchases",
      format: "money",
      calculationRuleAr: "صافي أسطر الشراء قبل الضريبة − صافي مرتجعات الشراء",
    },
    {
      key: "netSalesValue",
      labelAr: "صافي المبيعات",
      labelEn: "Net sales",
      format: "money",
      calculationRuleAr: "صافي أسطر البيع − مرتجعات البيع، كل صنف مرة واحدة",
    },
    {
      key: "totalCogs",
      labelAr: "تكلفة المبيعات الفعلية",
      labelEn: "Actual COGS",
      format: "money",
      calculationRuleAr: "تكلفة الأسطر الفعلية − تكلفة حركات مرتجع البيع",
    },
    {
      key: "grossProfit",
      labelAr: "مجمل الربح",
      labelEn: "Gross profit",
      format: "money",
      calculationRuleAr: "صافي المبيعات ذات التكلفة المعروفة − تكلفتها",
    },
    {
      key: "sharedItemCount",
      labelAr: "أصناف مشتركة",
      labelEn: "Shared items",
      format: "integer",
      calculationRuleAr: "أصناف لها أكثر من مورد في النطاق",
    },
  ],
  filters: [
    COMMON_REPORT_FILTERS.dateRange,
    COMMON_REPORT_FILTERS.supplier,
    COMMON_REPORT_FILTERS.product,
    COMMON_REPORT_FILTERS.warehouse,
    COMMON_REPORT_FILTERS.search,
  ],
  columns: [
    col("supplier_name", "المورد", "Supplier", "text", { essential: true, aggregate: undefined }),
    col("sku", "رمز الصنف", "Item Code", "code"),
    col("product_name", "الصنف", "Item", "text", { essential: true }),
    col("unit_name", "الوحدة", "Unit", "text", { defaultVisible: false }),
    col("category_name", "التصنيف", "Category", "text", { defaultVisible: false }),
    col("purchase_qty", "كمية المشتريات", "Purchased Qty", "quantity"),
    col("purchase_net", "صافي المشتريات", "Net Purchases", "money", { essential: true }),
    col("purchase_discount", "خصم المشتريات", "Purchase Discount", "money", {
      defaultVisible: false,
    }),
    col("purchase_tax", "ضريبة المشتريات", "Purchase Tax", "money", { defaultVisible: false }),
    col("avg_purchase_unit_cost", "متوسط سعر الشراء", "Avg Purchase Cost", "money", {
      defaultVisible: false,
      aggregate: undefined,
    }),
    col("last_purchase_unit_cost", "آخر سعر شراء", "Last Purchase Cost", "money", {
      defaultVisible: false,
      aggregate: undefined,
    }),
    col("last_purchase_date", "آخر شراء", "Last Purchase", "date", { defaultVisible: false }),
    col("purchase_return_qty", "كمية مرتجع الشراء", "Purchase Return Qty", "quantity", {
      defaultVisible: false,
    }),
    col("purchase_return_value", "مرتجع الشراء", "Purchase Returns", "money"),
    col("net_purchase_qty", "صافي كمية الشراء", "Net Purchased Qty", "quantity", {
      defaultVisible: false,
    }),
    col("net_purchase_value", "صافي قيمة الشراء", "Net Purchase Value", "money"),
    col("sales_qty", "كمية المبيعات", "Sold Qty", "quantity"),
    col("sales_return_qty", "كمية مرتجع البيع", "Sales Return Qty", "quantity", {
      defaultVisible: false,
    }),
    col("net_sales_qty", "صافي الكمية المباعة", "Net Sold Qty", "quantity"),
    col("net_sales_value", "صافي المبيعات", "Net Sales", "money", { essential: true }),
    col("item_cogs", "تكلفة المبيعات الفعلية", "Actual COGS", "money"),
    col("item_gross_profit", "مجمل الربح", "Gross Profit", "money"),
    col("item_margin_pct", "هامش الربح %", "Margin %", "percentage"),
    col("sell_through_pct", "نسبة التصريف %", "Sell-through %", "percentage", {
      defaultVisible: false,
    }),
    col("stock_qty", "الرصيد الحالي", "Current Stock", "quantity"),
    col("stock_qty_period_end", "رصيد نهاية الفترة", "Period-end Stock", "quantity", {
      defaultVisible: false,
    }),
    col("stock_value", "قيمة المخزون", "Stock Value", "money", { defaultVisible: false }),
    col("attribution", "الإسناد", "Attribution", "status_badge", { aggregate: undefined }),
  ],
};

export const SUPPLIER_ITEM_REPORTS: ReportDefinition[] = [REPORT_SUPPLIERS_ITEM_MOVEMENT];
