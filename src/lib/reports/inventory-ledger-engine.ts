/**
 * محرك كشف حركة صنف مخزني — منطق نقي وحتمي قابل للاختبار دون اتصال بالشبكة.
 *
 * يعالج:
 * 1. رصيد أول المدة من الأثر الفعلي الموقّع لجميع الحركات السابقة لتاريخ البداية.
 * 2. الترتيب الزمني الحتمي (created_at, id) وتوحيد الرصيد التراكمي عبر المستودعات.
 * 3. استبعاد المستندات الملغاة/المعكوسة/غير المرحلة عند تفعيل قواعد دورة الحياة.
 * 4. حفظ معاملات التحويل التاريخية لوحدات القياس دون استخدام معامل الصنف الحالي.
 * 5. التكلفة التاريخية الفعلية فقط دون الرجوع إلى products.cost_price.
 * 6. الفلاتر المركبة والترقيم دون إعادة ضبط الرصيد التراكمي بين الصفحات.
 * 7. معادلات المطابقة التلقائية (الختامي = الافتتاحي + الوارد - الصادر).
 */
import { resolveMovementDirection, round6, round9 } from "./rules";
import {
  describeMovementDocument,
  documentStatusLabelAr,
  isCancelledDocumentStatus,
  resolveJournalEntryLink,
} from "./inventory-ledger-documents";
import { movementUnitInfo, type MovementUnitSource } from "../units/movement-unit";

export interface InventoryLedgerRawMovement extends MovementUnitSource {
  id: string;
  product_id: string;
  warehouse_id: string;
  movement_type: string;
  movement_kind?: string | null;
  quantity: number | string;
  unit_cost?: number | string | null;
  total_cost?: number | string | null;
  reference?: string | null;
  reference_type?: string | null;
  reference_id?: string | null;
  source_type?: string | null;
  source_id?: string | null;
  production_order_id?: string | null;
  adjustment_reason?: string | null;
  note?: string | null;
  created_by?: string | null;
  created_by_name?: string | null;
  created_at: string;
  warehouse_name?: string | null;
  warehouse_name_ar?: string | null;
  base_uom_id?: string | null;
  base_uom_name?: string | null;
  base_uom_name_ar?: string | null;
  // بيانات إضافية من المستند التجاري (إن حُلّت)
  document_number?: string | null;
  document_status?: string | null;
  // بيانات طبقة التكلفة التاريخية (إن توفرت)
  cost_tx_id?: string | null;
  valuation_method?: string | null;
  ctx_unit_cost?: number | string | null;
  ctx_value?: number | string | null;
  ctx_value_after?: number | string | null;
  // بيانات القيد المحاسبي المرتبط (إن توفر)
  journal_entry_id?: string | null;
  journal_entry_number?: string | null;
  journal_entry_date?: string | null;
  journal_entry_status?: string | null;
  journal_total_debit?: number | string | null;
  journal_total_credit?: number | string | null;
  // اختياري: رصيد تراكمي جاهز قادم من دالة PostgreSQL
  running_balance?: number | string | null;
}

export interface InventoryLedgerRow {
  id: string;
  product_id: string;
  warehouse_id: string;
  warehouse_name: string | null;
  warehouse_name_ar: string | null;
  created_at: string;
  movement_type: string;
  movement_kind: string | null;
  direction: "IN" | "OUT";
  source_type: string | null;
  source_id: string | null;
  document_type_ar: string;
  document_number: string | null;
  document_status: string | null;
  document_status_ar: string;
  document_link: { to: string; search?: Record<string, string> } | null;
  is_reversal: boolean;
  is_cancelled_excluded: boolean;
  reference: string | null;
  note: string | null;
  adjustment_reason: string | null;
  created_by: string | null;
  created_by_name: string | null;
  // بيانات الكميات بوحدة الحركة ووحدة الأساس
  base_uom_id: string | null;
  base_uom_name: string | null;
  base_uom_name_ar: string | null;
  movement_unit_name: string | null;
  movement_unit_name_ar: string | null;
  movement_unit_factor: number | null;
  movement_unit_quantity: number | null;
  movement_unit_display_ar: string | null;
  quantity: number;
  signed_quantity: number;
  inbound_quantity: number;
  outbound_quantity: number;
  running_balance: number;
  // البيانات المالية التاريخية (null إذا تعذر احتسابها بشكل موثوق)
  unit_cost: number | null;
  total_cost: number | null;
  inbound_value: number | null;
  outbound_value: number | null;
  valuation_method: string | null;
  cost_layer_ref: string | null;
  // الربط المحاسبي
  journal_entry_id: string | null;
  journal_entry_number: string | null;
  journal_entry_date: string | null;
  journal_entry_status: string | null;
  journal_total_debit: number | null;
  journal_total_credit: number | null;
  journal_entry_link: { to: string; search?: Record<string, string> } | null;
}

export interface InventoryLedgerFilterInput {
  movementType?: string;
  movementTypes?: string[];
  documentType?: string;
  documentTypes?: string[];
  createdBy?: string;
  documentStatus?: string;
  documentStatuses?: string[];
  search?: string;
  searchScope?: "all" | "document_number" | "reference" | "note";
  includeCancelled?: boolean;
}

export interface InventoryLedgerMetrics {
  openingBalance: number;
  totalInbound: number;
  totalOutbound: number;
  netMovement: number;
  closingBalance: number;
  openingInventoryValue: number | null;
  totalInboundValue: number | null;
  totalOutboundValue: number | null;
  closingInventoryValue: number | null;
  uncostedMovementsCount: number;
  excludedCancelledCount: number;
  totalRowCount: number;
  reconciledInventoryQty: number | null;
  reconciledInventoryValue: number | null;
  reconciliationDiff: number | null;
  isReconciled: boolean | null;
}

function parseNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function compareByTimeAndId(
  a: { created_at: string; id: string },
  b: { created_at: string; id: string },
): number {
  if (a.created_at !== b.created_at) {
    const ta = Date.parse(a.created_at);
    const tb = Date.parse(b.created_at);
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
      return ta - tb;
    }
    return a.created_at.localeCompare(b.created_at);
  }
  return a.id.localeCompare(b.id);
}

/**
 * حساب رصيد أول المدة الكمي من جميع الحركات السابقة لبداية الفترة.
 * يعتمد الأثر الفعلي الموقّع للحركة، ويستبعد الحركات المرتبطة بمستندات ملغاة إن عُرفت حالتها.
 */
export function computeOpeningBalanceFromMovements(
  beforeMovements: Array<{
    movement_type: string;
    quantity: number | string;
    source_type?: string | null;
    document_status?: string | null;
  }>,
  includeCancelled = false,
): number {
  let balance = 0;
  for (const m of beforeMovements) {
    if (!includeCancelled && isCancelledDocumentStatus(m.document_status)) continue;
    const rawQty = Number(m.quantity);
    if (!Number.isFinite(rawQty) || rawQty === 0) continue;
    const dir = resolveMovementDirection(m.movement_type, rawQty, m.source_type);
    balance = round6(balance + dir.signedQty);
  }
  return round6(balance);
}

/** فحص مطابقة الصف للفلاتر المركبة. */
export function matchesInventoryLedgerFilters(
  row: InventoryLedgerRow,
  filters: InventoryLedgerFilterInput,
): boolean {
  if (filters.movementType && row.movement_type !== filters.movementType) return false;
  if (filters.movementTypes?.length && !filters.movementTypes.includes(row.movement_type)) {
    return false;
  }

  if (filters.documentType) {
    const dt = filters.documentType.toLowerCase();
    const rowSt = (row.source_type ?? "").toLowerCase();
    const matchesDocType =
      rowSt === dt ||
      (dt === "production_order" && rowSt.startsWith("production")) ||
      (dt === "purchase_invoice" && rowSt === "purchase");
    if (!matchesDocType) return false;
  }
  if (filters.documentTypes?.length) {
    const allowed = filters.documentTypes.map((v) => v.toLowerCase());
    const rowSt = (row.source_type ?? "").toLowerCase();
    if (!allowed.includes(rowSt)) return false;
  }

  if (filters.createdBy && row.created_by !== filters.createdBy) return false;

  if (filters.documentStatus) {
    const normalizedRowStatus = (row.document_status ?? "posted").toLowerCase();
    if (normalizedRowStatus !== filters.documentStatus.toLowerCase()) return false;
  }
  if (filters.documentStatuses?.length) {
    const normalizedRowStatus = (row.document_status ?? "posted").toLowerCase();
    if (!filters.documentStatuses.map((s) => s.toLowerCase()).includes(normalizedRowStatus)) {
      return false;
    }
  }

  const query = (filters.search ?? "").trim().toLowerCase();
  if (query) {
    const scope = filters.searchScope ?? "all";
    const docNum = (row.document_number ?? "").toLowerCase();
    const ref = (row.reference ?? "").toLowerCase();
    const note = (row.note ?? "").toLowerCase();
    const reason = (row.adjustment_reason ?? "").toLowerCase();
    const docType = row.document_type_ar.toLowerCase();
    const user = (row.created_by_name ?? "").toLowerCase();
    const jeNum = (row.journal_entry_number ?? "").toLowerCase();

    if (scope === "document_number") {
      return docNum.includes(query) || jeNum.includes(query);
    }
    if (scope === "reference") {
      return ref.includes(query) || docNum.includes(query);
    }
    if (scope === "note") {
      return note.includes(query) || reason.includes(query);
    }
    return (
      docNum.includes(query) ||
      ref.includes(query) ||
      note.includes(query) ||
      reason.includes(query) ||
      docType.includes(query) ||
      user.includes(query) ||
      jeNum.includes(query)
    );
  }
  return true;
}

/**
 * بناء كشف حركة الصنف الكامل بالرصيد التراكمي الموحد عبر المستودعات،
 * ثم تطبيق الفلاتر المركبة والترقيم مع الحفاظ على دقة الأرصدة والتكاليف التاريخية.
 */
export function buildInventoryLedger(input: {
  rawMovements: InventoryLedgerRawMovement[];
  openingBalance: number;
  openingInventoryValue?: number | null;
  baseUom?: { id?: string | null; name?: string | null; name_ar?: string | null };
  filters?: InventoryLedgerFilterInput;
  page?: number;
  pageSize?: number;
  forExport?: boolean;
  reconciledInventoryQty?: number | null;
  reconciledInventoryValue?: number | null;
  isOpenEnd?: boolean;
}): {
  allRows: InventoryLedgerRow[];
  filteredRows: InventoryLedgerRow[];
  pageRows: InventoryLedgerRow[];
  metrics: InventoryLedgerMetrics;
} {
  const filters = input.filters ?? {};
  const includeCancelled = filters.includeCancelled === true;
  const sorted = [...input.rawMovements].sort(compareByTimeAndId);

  let runningBalance = round6(input.openingBalance);
  let excludedCancelledCount = 0;

  const allRows: InventoryLedgerRow[] = sorted.map((src) => {
    const rawQty = Number(src.quantity);
    const descriptor = describeMovementDocument({
      source_type: src.source_type ?? null,
      source_id: src.source_id ?? null,
      reference_type: src.reference_type ?? null,
      reference_id: src.reference_id ?? null,
      production_order_id: src.production_order_id ?? null,
      movement_type: src.movement_type,
      reference: src.reference ?? null,
    });
    const cancelled = isCancelledDocumentStatus(src.document_status);
    const excluded = cancelled && !includeCancelled;
    if (excluded) excludedCancelledCount += 1;

    const dir = resolveMovementDirection(src.movement_type, rawQty, descriptor.sourceType);
    const inQty = excluded ? 0 : dir.inQty;
    const outQty = excluded ? 0 : dir.outQty;
    const signedQty = excluded ? 0 : dir.signedQty;

    // الرصيد التراكمي الموحد: لا يُعاد ضبطه حسب المستودع ولا بين الصفحات.
    if (
      src.running_balance !== undefined &&
      src.running_balance !== null &&
      !excluded &&
      Number.isFinite(Number(src.running_balance))
    ) {
      runningBalance = round6(Number(src.running_balance));
    } else {
      runningBalance = round6(runningBalance + inQty - outQty);
    }

    // بيانات وحدة الحركة التاريخية (لا نستخدم معامل الصنف الحالي مطلقًا).
    const uomAr = movementUnitInfo(src, true);
    const uomEn = movementUnitInfo(src, false);
    const baseUomName = src.base_uom_name ?? input.baseUom?.name ?? null;
    const baseUomNameAr = src.base_uom_name_ar ?? input.baseUom?.name_ar ?? baseUomName;

    const unitDisplay = uomAr
      ? uomAr.factor !== 1
        ? `${uomAr.enteredQuantity.toLocaleString("en-US", { maximumFractionDigits: 6 })} ${uomAr.unitName} × ${uomAr.factor.toLocaleString("en-US", { maximumFractionDigits: 12 })}`
        : `${uomAr.enteredQuantity.toLocaleString("en-US", { maximumFractionDigits: 6 })} ${uomAr.unitName}`
      : baseUomNameAr;

    // التكلفة التاريخية الفعلية فقط — لا نرجع إلى products.cost_price إطلاقًا.
    const rawUnitCost =
      parseNullableNumber(src.unit_cost) ?? parseNullableNumber(src.ctx_unit_cost);
    const rawTotalCost = parseNullableNumber(src.total_cost) ?? parseNullableNumber(src.ctx_value);
    const unitCost = rawUnitCost === null ? null : round9(Math.abs(rawUnitCost));
    const totalCost =
      rawTotalCost !== null
        ? round9(Math.abs(rawTotalCost))
        : unitCost !== null && dir.inQty + dir.outQty > 0
          ? round9(Math.abs(unitCost * (dir.inQty + dir.outQty)))
          : null;

    const inboundValue = excluded ? 0 : dir.inQty > 0 && totalCost !== null ? totalCost : null;
    const outboundValue = excluded ? 0 : dir.outQty > 0 && totalCost !== null ? totalCost : null;

    const jeId = src.journal_entry_id ?? null;
    const jeDate = src.journal_entry_date ?? null;

    return {
      id: src.id,
      product_id: src.product_id,
      warehouse_id: src.warehouse_id,
      warehouse_name: src.warehouse_name ?? null,
      warehouse_name_ar: src.warehouse_name_ar ?? src.warehouse_name ?? null,
      created_at: src.created_at,
      movement_type: src.movement_type,
      movement_kind: src.movement_kind ?? null,
      direction: dir.direction,
      source_type: descriptor.sourceType || null,
      source_id: descriptor.sourceId,
      document_type_ar: descriptor.typeLabelAr,
      document_number: src.document_number ?? null,
      document_status: src.document_status ?? null,
      document_status_ar: documentStatusLabelAr(src.document_status),
      document_link: descriptor.link,
      is_reversal: descriptor.isReversal,
      is_cancelled_excluded: excluded,
      reference: src.reference ?? null,
      note: src.note ?? null,
      adjustment_reason: src.adjustment_reason ?? null,
      created_by: src.created_by ?? null,
      created_by_name: src.created_by_name ?? null,
      base_uom_id: src.base_uom_id ?? input.baseUom?.id ?? null,
      base_uom_name: baseUomName,
      base_uom_name_ar: baseUomNameAr,
      movement_unit_name: uomEn?.unitName ?? baseUomName,
      movement_unit_name_ar: uomAr?.unitName ?? baseUomNameAr,
      movement_unit_factor: uomAr?.factor ?? (uomAr === null && baseUomNameAr ? 1 : null),
      movement_unit_quantity: uomAr?.enteredQuantity ?? Math.abs(dir.signedQty),
      movement_unit_display_ar: unitDisplay ?? null,
      quantity: Math.abs(dir.signedQty),
      signed_quantity: signedQty,
      inbound_quantity: inQty,
      outbound_quantity: outQty,
      running_balance: runningBalance,
      unit_cost: unitCost,
      total_cost: totalCost,
      inbound_value: inboundValue,
      outbound_value: outboundValue,
      valuation_method: src.valuation_method ?? null,
      cost_layer_ref: src.cost_tx_id ?? null,
      journal_entry_id: jeId,
      journal_entry_number: src.journal_entry_number ?? null,
      journal_entry_date: jeDate,
      journal_entry_status: src.journal_entry_status ?? null,
      journal_total_debit: parseNullableNumber(src.journal_total_debit),
      journal_total_credit: parseNullableNumber(src.journal_total_credit),
      journal_entry_link: jeId ? resolveJournalEntryLink(jeDate) : null,
    };
  });

  const activeRows = allRows.filter((r) => !r.is_cancelled_excluded);
  const filteredRows = activeRows.filter((r) => matchesInventoryLedgerFilters(r, filters));

  const hasSecondaryFilter = Boolean(
    filters.movementType ||
    filters.movementTypes?.length ||
    filters.documentType ||
    filters.documentTypes?.length ||
    filters.createdBy ||
    filters.documentStatus ||
    filters.documentStatuses?.length ||
    (filters.search ?? "").trim(),
  );

  // عند وجود فلتر ثانوي على الصفوف، تبقى المعادلة صحيحة للنتائج المفلترة أيضًا!
  const totalInbound = round6(filteredRows.reduce((s, r) => s + r.inbound_quantity, 0));
  const totalOutbound = round6(filteredRows.reduce((s, r) => s + r.outbound_quantity, 0));
  const netMovement = round6(totalInbound - totalOutbound);
  const closingBalance = round6(input.openingBalance + netMovement);

  // الحساب المالي: نُرجع null إذا تعذر احتسابه بموثوقية (بلا اختراع قيم).
  let totalInboundValueSum = 0;
  let totalOutboundValueSum = 0;
  let hasInboundVal = false;
  let hasOutboundVal = false;
  let uncostedMovementsCount = 0;

  for (const r of filteredRows) {
    if (r.total_cost === null) {
      uncostedMovementsCount += 1;
      continue;
    }
    if (r.inbound_quantity > 0 && r.inbound_value !== null) {
      totalInboundValueSum = round9(totalInboundValueSum + r.inbound_value);
      hasInboundVal = true;
    }
    if (r.outbound_quantity > 0 && r.outbound_value !== null) {
      totalOutboundValueSum = round9(totalOutboundValueSum + r.outbound_value);
      hasOutboundVal = true;
    }
  }

  const openingValue = input.openingInventoryValue ?? null;
  const totalInboundValue = hasInboundVal
    ? totalInboundValueSum
    : filteredRows.every((r) => r.inbound_quantity === 0)
      ? 0
      : null;
  const totalOutboundValue = hasOutboundVal
    ? totalOutboundValueSum
    : filteredRows.every((r) => r.outbound_quantity === 0)
      ? 0
      : null;

  const closingInventoryValue =
    openingValue !== null && uncostedMovementsCount === 0
      ? round9(openingValue + (totalInboundValue ?? 0) - (totalOutboundValue ?? 0))
      : null;

  const isOpenEnd = input.isOpenEnd === true;
  const reconciledQty = input.reconciledInventoryQty ?? null;
  const shouldCheckReconciliation = isOpenEnd && !hasSecondaryFilter && reconciledQty !== null;
  const reconciliationDiff = shouldCheckReconciliation
    ? round6(closingBalance - reconciledQty!)
    : null;
  const isReconciled = shouldCheckReconciliation
    ? Math.abs(reconciliationDiff ?? 0) <= 0.001
    : null;

  const page = Math.max(1, input.page ?? 1);
  const pageSize = Math.max(1, input.pageSize ?? 50);
  const pageRows = input.forExport
    ? filteredRows
    : filteredRows.slice((page - 1) * pageSize, page * pageSize);

  return {
    allRows,
    filteredRows,
    pageRows,
    metrics: {
      openingBalance: round6(input.openingBalance),
      totalInbound,
      totalOutbound,
      netMovement,
      closingBalance,
      openingInventoryValue: openingValue,
      totalInboundValue,
      totalOutboundValue,
      closingInventoryValue,
      uncostedMovementsCount,
      excludedCancelledCount,
      totalRowCount: filteredRows.length,
      reconciledInventoryQty: reconciledQty,
      reconciledInventoryValue: input.reconciledInventoryValue ?? null,
      reconciliationDiff,
      isReconciled,
    },
  };
}
