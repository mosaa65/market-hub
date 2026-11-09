/** الواجهة العامة لنطاق المخزون الثابت (ADR-007). */
export { saveBatchSettings } from "./application/save-batch-settings.usecase";
export {
  saveProductBatch,
  deleteProductBatch,
  batchKpis,
  reconcileBatchesWithInventory,
  receiveCustomerOwnedStock,
  releaseCustomerOwnedStock,
  saveItemPolicy,
} from "./application/batches.usecase";
export {
  countProductReferences,
  deleteProductGuarded,
} from "./application/product-delete-guard.usecase";
export { approveItemPolicyChange } from "./application/approve-policy-change.usecase";
export { saveProductUomSettings } from "./application/product-uom-settings.usecase";
export type {
  ApprovePolicyChangeInput,
  ApprovePolicyChangeResult,
} from "./application/approve-policy-change.usecase";
export type {
  SaveProductUomSettingsInput,
  UomUnitInput,
  UomBarcodeInput,
} from "./application/product-uom-settings.usecase";
export type { BatchSettingsPayload } from "./application/save-batch-settings.usecase";
export type { SaveBatchInput } from "./application/batches.usecase";
export type {
  ProductReferenceCounts,
  DeleteGuardResult,
} from "./infrastructure/product.repository";
