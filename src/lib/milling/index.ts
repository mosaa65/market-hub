/**
 * Market-Hub ERP — Milling module barrel.
 *
 * The simplified mill has ONE data layer: custody (docs/milling/00 — ق9).
 * Intake, milling, delivery, adjustments and the statement all go through
 * `custody.ts` — one ledger line per movement, balances always derived.
 *
 * Everything the old module held (jobs, agreements, grain grades, packaging
 * units, print tickets) was removed with the old system; see
 * docs/milling/01_التحليل_المعمق_وحذف_التعقيد.md.
 */

export {
  // types
  type CustodyEntryType,
  type ProductOption,
  type CustodyBalance,
  type CustodyStatementRow,
  type CustodyMoneyRow,
  type CustodyLossRow,
  type CustodyLine,
  type OpResult,
  type CustodyIntakeInput,
  type CustodyMillingInput,
  type CustodyDeliveryInput,
  type CustodyAdjustmentInput,
  type MillingServiceDocument,
  type MillingServiceDocumentCreated,
  type MillingDocumentLine,
  type MillingDocumentDetails,
  type GrainType,
  type GrainOutputDefault,
  type MillingIntakeEditContext,
  type MillingDeliveryEditContext,
  type UpdateMillingIntakeArgs,
  type UpdateMillingIntakeResult,
  type UpdateMillingDeliveryArgs,
  type UpdateMillingDeliveryResult, // reads
  fetchGrainItems,
  fetchOutputItems,
  fetchServiceItem,
  fetchMillingServiceDocument,
  fetchMillingDocumentDetails,
  fetchCustodyBalances,
  fetchCustodyStatement,
  fetchCustodyServiceMoney,
  getMillingIntakeEditContext,
  getMillingDeliveryEditContext, // writes (RPC only)
  createMillingServiceDocument,
  createMillingServiceDocumentMulti,
  executeUpdateMillingIntake,
  processMillingServiceDocument,
  deliverMillingServiceDocument,
  custodyMillingMulti,
  custodyDelivery,
  executeUpdateMillingDelivery,
  type UnlinkedMillingEntry, // print vouchers (05 §بند 8.4)
  buildCustodyDeliveryDoc,
  buildMillingDocumentUnifiedDoc,
  type CustodyVoucherData, // helpers
  capacityKgOf,
} from "./custody";

export {
  type MillingCustomerOption,
  isCashCustomer,
  withoutCashCustomers,
  fetchMillingCustomers,
  MILLING_CUSTOMERS_QUERY_KEY,
} from "./customers";

export {
  type MillingHandoff,
  type MillingHandoffLine,
  type MillingHandoffTarget,
  saveMillingHandoff,
  readMillingHandoff,
  clearMillingHandoff,
  showMillingNextStepToast,
  MILLING_NEXT_STEP_TOAST_MS,
} from "./handoff";
