/**
 * تعريفات تقارير المخزون المحسوبة في الخادم (R6).
 */
import type { ReportColumnDefinition, ReportDefinition } from "../types";
import { COMMON_REPORT_FILTERS } from "./filter-registry";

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

const itemColumns: ReportColumnDefinition[] = [
  {
    key: "sku",
    labelAr: "رمز الصنف",
    labelEn: "Item Code",
    dataType: "code",
    essential: true,
    defaultVisible: true,
    align: "right",
  },
  {
    key: "item_name_ar",
    labelAr: "الصنف",
    labelEn: "Item",
    dataType: "text",
    essential: true,
    defaultVisible: true,
    align: "right",
  },
  {
    key: "warehouse_name",
    labelAr: "المستودع",
    labelEn: "Warehouse",
    dataType: "text",
    defaultVisible: true,
    align: "right",
  },
];

const exportCapabilities = {
  pdfTemplate: "detailed",
  excelMultiSheet: true,
  csvSupported: true,
  directPrintSlip: false,
} as const;

export const REPORT_INVENTORY_VALUATION: ReportDefinition = {
  id: "rep-inventory-valuation",
  domain: "inventory",
  viewTemplate: "detailed_table",
  titleAr: "أرصدة وتقييم المخزون",
  titleEn: "Stock Balances & Valuation",
  descriptionAr:
    "الرصيد الحالي لكل صنف في كل مستودع بوحدة الأساس، مع متوسط التكلفة المرجعية والقيمة والحالة مقابل الحد الأدنى.",
  dataProviderId: "dp-server-report",
  dataSourceName: "inventory_valuation",
  rowGrainAr: "صنف في مستودع",
  defaultSortField: "reference_valuation",
  defaultSortOrder: "desc",
  costBasisNotice: "REFERENCE_ONLY",
  filters: [
    COMMON_REPORT_FILTERS.warehouse,
    COMMON_REPORT_FILTERS.product,
    COMMON_REPORT_FILTERS.search,
  ],
  columns: [
    ...itemColumns,
    qty("quantity", "الكمية", "Quantity", { essential: true }),
    {
      key: "unit_name",
      labelAr: "الوحدة",
      labelEn: "Unit",
      dataType: "text",
      defaultVisible: true,
      align: "right",
    },
    {
      key: "reference_unit_cost",
      labelAr: "متوسط التكلفة",
      labelEn: "Average Cost",
      dataType: "money",
      defaultVisible: true,
      align: "left",
      aggregate: "none",
    },
    {
      key: "reference_valuation",
      labelAr: "القيمة",
      labelEn: "Value",
      dataType: "money",
      essential: true,
      defaultVisible: true,
      align: "left",
      aggregate: "sum",
    },
    qty("min_stock", "الحد الأدنى", "Minimum", { aggregate: "none" }),
    {
      key: "stock_status",
      labelAr: "الحالة",
      labelEn: "Status",
      dataType: "status_badge",
      defaultVisible: true,
      align: "center",
      valueMap: { available: "متوفر", low_stock: "منخفض", out_of_stock: "نافد" },
    },
  ],
  metrics: [
    {
      key: "inventoryValue",
      labelAr: "قيمة المخزون",
      labelEn: "Inventory Value",
      format: "money",
      calculationRuleAr: "مجموع الكمية × متوسط التكلفة المرجعية",
    },
    {
      key: "itemCount",
      labelAr: "عدد الأصناف",
      labelEn: "Items",
      format: "integer",
      calculationRuleAr: "أصناف لها رصيد مسجل",
    },
    {
      key: "lowStockCount",
      labelAr: "المنخفض",
      labelEn: "Low Stock",
      format: "integer",
      calculationRuleAr: "أرصدة موجبة لا تتجاوز الحد الأدنى",
    },
    {
      key: "outOfStockCount",
      labelAr: "النافد",
      labelEn: "Out of Stock",
      format: "integer",
      calculationRuleAr: "أرصدة صفرية أو سالبة",
    },
  ],
  exportCapabilities,
};

export const REPORT_INVENTORY_MOVEMENT_SUMMARY: ReportDefinition = {
  id: "rep-inventory-movement-summary",
  domain: "inventory",
  viewTemplate: "detailed_table",
  titleAr: "ملخص حركة المخزون",
  titleEn: "Stock Movement Summary",
  descriptionAr:
    "أول المدة وحركات الفترة حسب النوع وآخر المدة لكل صنف بوحدة الأساس؛ الصادر بإشارة سالبة، وآخر المدة = أول المدة + مجموع الحركات.",
  dataProviderId: "dp-server-report",
  dataSourceName: "stock_movement_report_rows",
  rowGrainAr: "صنف (أو صنف في مستودع عند اختيار مستودع)",
  defaultSortField: "item_name_ar",
  defaultSortOrder: "asc",
  filters: [
    COMMON_REPORT_FILTERS.dateRange,
    COMMON_REPORT_FILTERS.warehouse,
    COMMON_REPORT_FILTERS.product,
    COMMON_REPORT_FILTERS.search,
  ],
  columns: [
    ...itemColumns.map((column) =>
      column.key === "warehouse_name" ? { ...column, defaultVisible: false } : column,
    ),
    qty("opening_quantity", "أول المدة", "Opening"),
    qty("purchases", "المشتريات", "Purchases"),
    qty("purchase_returns", "مرتجع المشتريات", "Purchase Returns"),
    qty("sales", "المبيعات", "Sales"),
    qty("sale_returns", "مرتجع المبيعات", "Sales Returns"),
    qty("production", "الإنتاج والطحن", "Production"),
    qty("transfer_in", "تحويل وارد", "Transfer In"),
    qty("transfer_out", "تحويل صادر", "Transfer Out"),
    qty("adjustments", "التسويات", "Adjustments"),
    qty("closing_quantity", "آخر المدة", "Closing", { essential: true }),
    qty("position_difference", "الفرق عن الرصيد الحالي", "Difference vs Position", {
      defaultVisible: false,
    }),
  ],
  metrics: [
    {
      key: "openingQuantity",
      labelAr: "أول المدة",
      labelEn: "Opening",
      format: "quantity",
      calculationRuleAr: "مجموع الحركات قبل بداية الفترة",
    },
    {
      key: "closingQuantity",
      labelAr: "آخر المدة",
      labelEn: "Closing",
      format: "quantity",
      calculationRuleAr: "أول المدة + مجموع حركات الفترة",
    },
    {
      key: "itemCount",
      labelAr: "عدد الأصناف",
      labelEn: "Items",
      format: "integer",
      calculationRuleAr: "أصناف لها حركة حتى نهاية الفترة",
    },
    {
      key: "positionMismatchCount",
      labelAr: "فروق عن الرصيد",
      labelEn: "Mismatches",
      format: "integer",
      calculationRuleAr: "أصناف يختلف آخر مدتها عن الرصيد الحالي (حين تنتهي الفترة اليوم)",
    },
  ],
  exportCapabilities,
};

export const INVENTORY_SERVER_REPORTS: ReportDefinition[] = [
  REPORT_INVENTORY_VALUATION,
  REPORT_INVENTORY_MOVEMENT_SUMMARY,
];
