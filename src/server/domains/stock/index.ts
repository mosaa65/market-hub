/** الواجهة العامة لنطاق المخزون المتحرك (ADR-007). */
export { postStockDelta, applyCostMovement } from "./application/engine";
export {
  postStockAdjustment,
  createOpeningBalance,
  updateOpeningBalance,
  setCompanyCostingMethod,
} from "./application/stock.usecases";
export type { StockDeltaArgs } from "./application/engine";
export type { AdjustmentLineInput } from "./application/stock.usecases";

export { applyLandedCostRevaluation } from "./application/engine";
