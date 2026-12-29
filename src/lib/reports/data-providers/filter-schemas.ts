/**
 * Vortex ERP — مخططات التحقق من فلاتر التقارير باستخدام Zod
 * المرحلة 2: REP-011
 */

import { z } from "zod";

export const DateRangeFilterSchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

const PaginationSchema = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(500).default(50),
});

const SortSchema = z.object({
  field: z.string(),
  order: z.enum(["asc", "desc"]).default("desc"),
});

export const SalesRegisterFilterSchema = DateRangeFilterSchema.extend({
  customerId: z.string().uuid().optional(),
  customerIds: z.array(z.string().uuid()).optional(),
  productId: z.string().uuid().optional(),
  productIds: z.array(z.string().uuid()).optional(),
  status: z.string().optional(),
  statuses: z.array(z.string()).optional(),
  paymentMethod: z.string().optional(),
  paymentMethods: z.array(z.string()).optional(),
  branchId: z.string().uuid().optional(),
  branchIds: z.array(z.string().uuid()).optional(),
  warehouseId: z.string().uuid().optional(),
  warehouseIds: z.array(z.string().uuid()).optional(),
  collectionStatus: z
    .enum(["all", "has_remaining", "settled", "partial", "unpaid", "has_returns"])
    .optional(),
  excludeWalkIn: z.boolean().optional(),
  minNetSales: z.number().min(0).optional(),
  search: z.string().optional(),
});

export type SalesRegisterFilters = z.infer<typeof SalesRegisterFilterSchema>;

export const InventoryMovementsFilterSchema = DateRangeFilterSchema.extend({
  productId: z.string().uuid().optional(),
  productIds: z.array(z.string().uuid()).optional(),
  warehouseId: z.string().uuid().optional(),
  warehouseIds: z.array(z.string().uuid()).optional(),
  movementType: z.string().optional(),
  movementTypes: z.array(z.string()).optional(),
  documentType: z.string().optional(),
  documentTypes: z.array(z.string()).optional(),
  createdBy: z.string().uuid().optional(),
  documentStatus: z.string().optional(),
  documentStatuses: z.array(z.string()).optional(),
  searchScope: z.enum(["all", "document_number", "reference", "note"]).optional(),
  includeFinancials: z.boolean().optional(),
  includeCancelled: z.boolean().optional(),
  forExport: z.boolean().optional(),
  search: z.string().optional(),
});

export type InventoryMovementsFilters = z.infer<typeof InventoryMovementsFilterSchema>;

export const PurchaseRegisterFilterSchema = DateRangeFilterSchema.extend({
  supplierId: z.string().uuid().optional(),
  supplierIds: z.array(z.string().uuid()).optional(),
  productId: z.string().uuid().optional(),
  productIds: z.array(z.string().uuid()).optional(),
  warehouseId: z.string().uuid().optional(),
  warehouseIds: z.array(z.string().uuid()).optional(),
  status: z.string().optional(),
  statuses: z.array(z.string()).optional(),
  paymentMethod: z.string().optional(),
  paymentMethods: z.array(z.string()).optional(),
  search: z.string().optional(),
});

export type PurchaseRegisterFilters = z.infer<typeof PurchaseRegisterFilterSchema>;

export const StockReconciliationFilterSchema = DateRangeFilterSchema.extend({
  warehouseId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  createdBy: z.string().uuid().optional(),
  reason: z.string().max(120).optional(),
  varianceType: z.enum(["all", "shortage", "surplus", "matched"]).optional(),
  healthFilter: z.enum(["all", "healthy", "attention", "legacy"]).optional(),
  docStatus: z.enum(["all", "POSTED", "REVERSED"]).optional(),
  costingMethod: z.string().max(40).optional(),
  currencyCode: z.string().max(8).optional(),
  forExport: z.boolean().optional(),
  search: z.string().max(120).optional(),
});

export type StockReconciliationFilters = z.infer<typeof StockReconciliationFilterSchema>;

/** فلاتر تقرير حركة الموردين والأصناف. */
export const SupplierItemMovementFilterSchema = DateRangeFilterSchema.extend({
  supplierIds: z.array(z.string().uuid()).max(200).optional(),
  /** مشتريات بلا مورد محدد فقط. */
  unknownSupplierOnly: z.boolean().optional(),
  productIds: z.array(z.string().uuid()).max(500).optional(),
  warehouseIds: z.array(z.string().uuid()).max(100).optional(),
  categoryIds: z.array(z.string().uuid()).max(200).optional(),
  /** period: الموردون الذين اشترينا منهم خلال الفترة؛ all_time: كل من اشترينا منهم يومًا. */
  linkScope: z.enum(["period", "all_time"]).optional(),
  attribution: z.enum(["all", "exclusive", "shared"]).optional(),
  stockState: z.enum(["all", "in_stock", "zero", "negative"]).optional(),
  activity: z.enum(["all", "with_sales", "no_sales", "uncosted"]).optional(),
  search: z.string().max(120).optional(),
  forExport: z.boolean().optional(),
});

export type SupplierItemMovementFilters = z.infer<typeof SupplierItemMovementFilterSchema>;
