/**
 * المستودع والوصول لقاعدة البيانات لنطاق تكاليف المشتريات الإضافية (Landed Costs Repository).
 */
import type { PoolClient } from "pg";

export interface LandedCostTypeRow {
  id: string;
  code: string;
  name: string;
  name_ar: string;
  default_split_method: "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT" | "MANUAL";
  is_active: boolean;
}

export interface LandedCostItemInput {
  costTypeId?: string | null;
  description: string;
  supplierId: string;
  amount: number;
  taxRate?: number;
  paymentMethod?: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentReference?: string | null;
  sourceExpenseId?: string | null;
}

export interface LandedCostVoucherRow {
  id: string;
  voucher_number: string;
  status: "DRAFT" | "POSTED" | "CANCELLED" | "REVERSED";
  voucher_date: string;
  warehouse_id: string;
  split_method: "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT" | "MANUAL";
  total_cost_amount: number;
  total_tax_amount: number;
  grand_total: number;
  inventory_absorbed_total: number;
  cogs_absorbed_total: number;
  journal_entry_id?: string | null;
  note?: string | null;
  created_at: string;
}

export interface PurchaseInvoiceTargetCandidate {
  invoiceId: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  warehouseId: string;
  warehouseName: string;
  createdAt: string;
  total: number;
  subtotal: number;
  landedCostStatus: string;
}

export interface TargetInvoiceItemDetails {
  invoiceItemId: string;
  invoiceId: string;
  invoiceNumber: string;
  productId: string;
  productName: string;
  productNameAr: string | null;
  itemClass: string;
  quantity: number; // Base quantity
  unitCost: number; // Base unit cost
  lineTotal: number;
  packageWeightKg: number | null;
  allocatedAdditionalCost: number;
  currentWarehouseStock: number;
  warehouseId: string;
}

/** جلب أنواع التكاليف المتاحة */
export async function getLandedCostTypes(tx: PoolClient): Promise<LandedCostTypeRow[]> {
  const { rows } = await tx.query<LandedCostTypeRow>(
    `SELECT id, code, name, name_ar, default_split_method, is_active
       FROM public.landed_cost_types
      WHERE is_active = true
      ORDER BY code ASC`,
  );
  return rows;
}

/** توليد رقم تسلسلي لمستند تكاليف المشتريات LC-YYYY-0000X */
export async function nextLandedCostVoucherNumber(tx: PoolClient): Promise<string> {
  const year = new Date().getFullYear();
  const { rows } = await tx.query<{ num: string }>(
    `SELECT lpad(nextval('public.landed_cost_voucher_seq')::text, 5, '0') AS num`,
  );
  return `LC-${year}-${rows[0]?.num ?? "00001"}`;
}

/** جلب فواتير الشراء المؤكدة المرشحة لتوزيع تكاليف عليها مع دعم الفلترة حسب المورد وتضمين الفاتورة المحددة */
export async function findCandidatePurchaseInvoices(
  tx: PoolClient,
  warehouseId?: string | null,
  supplierId?: string | null,
  includeInvoiceId?: string | null,
): Promise<PurchaseInvoiceTargetCandidate[]> {
  const conditions: string[] = ["pi.status::text NOT IN ('draft', 'cancelled')"];
  const params: unknown[] = [];

  if (warehouseId) {
    params.push(warehouseId);
    conditions.push(`pi.warehouse_id = $${params.length}::uuid`);
  }

  if (supplierId) {
    params.push(supplierId);
    if (includeInvoiceId) {
      params.push(includeInvoiceId);
      conditions.push(
        `(pi.supplier_id = $${params.length - 1}::uuid OR pi.id = $${params.length}::uuid)`,
      );
    } else {
      conditions.push(`pi.supplier_id = $${params.length}::uuid`);
    }
  }

  const query = `
    SELECT pi.id AS "invoiceId",
           pi.invoice_number AS "invoiceNumber",
           pi.supplier_id AS "supplierId",
           coalesce(s.name, 'مورد غير محدد') AS "supplierName",
           pi.warehouse_id AS "warehouseId",
           coalesce(w.name_ar, w.name, 'المستودع الرئيسي') AS "warehouseName",
           pi.created_at::text AS "createdAt",
           pi.total::float AS "total",
           coalesce(pi.subtotal, pi.total)::float AS "subtotal",
           coalesce(pi.landed_cost_status, 'NONE') AS "landedCostStatus"
      FROM public.purchase_invoices pi
      LEFT JOIN public.suppliers s ON s.id = pi.supplier_id
      LEFT JOIN public.warehouses w ON w.id = pi.warehouse_id
     WHERE ${conditions.join(" AND ")}
     ORDER BY pi.created_at DESC
     LIMIT 100
  `;
  const { rows } = await tx.query<PurchaseInvoiceTargetCandidate>(query, params);
  return rows;
}

/** جلب سطور أصناف الفواتير المستهدفة مع رصيد المخزون الحالي وأوزان العبوات */
export async function getTargetInvoicesItems(
  tx: PoolClient,
  invoiceIds: string[],
): Promise<TargetInvoiceItemDetails[]> {
  if (invoiceIds.length === 0) return [];

  const { rows } = await tx.query<TargetInvoiceItemDetails>(
    `WITH target_lines AS (
       SELECT pii.id AS "invoiceItemId",
              pii.invoice_id AS "invoiceId",
              pi.invoice_number AS "invoiceNumber",
              pii.product_id AS "productId",
              p.name AS "productName",
              p.name_ar AS "productNameAr",
              coalesce(p.item_class::text, 'FINISHED_GOOD') AS "itemClass",
              coalesce(pii.base_quantity, pii.quantity)::float AS quantity,
              coalesce(pii.base_unit_cost, pii.unit_cost)::float AS "unitCost",
              pii.total::float AS "lineTotal",
              p.package_weight_kg::float AS "packageWeightKg",
              coalesce(pii.allocated_additional_cost, 0)::float AS "allocatedAdditionalCost",
              coalesce(inv.quantity, 0)::float AS "warehouseStock",
              pi.warehouse_id AS "warehouseId",
              pi.created_at AS "invoiceCreatedAt"
         FROM public.purchase_invoice_items pii
         JOIN public.purchase_invoices pi ON pi.id = pii.invoice_id
         JOIN public.products p ON p.id = pii.product_id
         LEFT JOIN public.inventory inv ON inv.product_id = pii.product_id
                                       AND inv.warehouse_id = pi.warehouse_id
                                       AND inv.owner_type = 'COMPANY'
        WHERE pii.invoice_id = ANY($1::uuid[])
          AND coalesce(pii.stock_effect::text, 'STOCK_RECEIPT') <> 'NONE'
     ), ordered_lines AS (
       SELECT target_lines.*,
              sum(quantity) OVER (
                PARTITION BY "productId", "warehouseId"
                ORDER BY "invoiceCreatedAt", "invoiceItemId"
                ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
              ) AS "cumulativeTargetQty"
         FROM target_lines
     )
     SELECT "invoiceItemId", "invoiceId", "invoiceNumber", "productId", "productName", "productNameAr",
            "itemClass", quantity, "unitCost", "lineTotal", "packageWeightKg", "allocatedAdditionalCost",
            greatest(0, least(quantity, "warehouseStock" - ("cumulativeTargetQty" - quantity)))::float AS "currentWarehouseStock",
            "warehouseId"
       FROM ordered_lines
      ORDER BY "invoiceCreatedAt" ASC, "invoiceItemId" ASC`,
    [invoiceIds],
  );

  return rows;
}

/** إدراج رأس مستند تكاليف المشتريات */
export async function insertLandedCostVoucher(
  tx: PoolClient,
  voucher: {
    voucherNumber: string;
    voucherDate: string;
    warehouseId: string;
    splitMethod: string;
    totalCostAmount: number;
    totalTaxAmount: number;
    grandTotal: number;
    note?: string | null;
    createdBy: string;
  },
): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO public.landed_cost_vouchers (
       voucher_number, voucher_date, warehouse_id, split_method,
       total_cost_amount, total_tax_amount, grand_total, note, created_by
     ) VALUES ($1, $2::date, $3::uuid, $4, $5::numeric, $6::numeric, $7::numeric, $8, $9::uuid)
     RETURNING id`,
    [
      voucher.voucherNumber,
      voucher.voucherDate,
      voucher.warehouseId,
      voucher.splitMethod,
      String(voucher.totalCostAmount),
      String(voucher.totalTaxAmount),
      String(voucher.grandTotal),
      voucher.note ?? null,
      voucher.createdBy,
    ],
  );
  return rows[0].id;
}

/** ربط الفواتير المستهدفة بالمستند */
export async function insertLandedCostTargetInvoices(
  tx: PoolClient,
  voucherId: string,
  invoiceIds: string[],
): Promise<void> {
  for (const invId of invoiceIds) {
    await tx.query(
      `INSERT INTO public.landed_cost_target_invoices (voucher_id, purchase_invoice_id)
       VALUES ($1::uuid, $2::uuid)
       ON CONFLICT DO NOTHING`,
      [voucherId, invId],
    );
  }
}

/** إدراج بنود التكاليف الإضافية */
export async function insertLandedCostItems(
  tx: PoolClient,
  voucherId: string,
  items: LandedCostItemInput[],
): Promise<void> {
  for (const item of items) {
    const taxRate = item.taxRate ?? 0;
    const taxAmount = Math.round(((item.amount * taxRate) / 100) * 100) / 100;
    const totalAmount = Math.round((item.amount + taxAmount) * 100) / 100;

    await tx.query(
      `INSERT INTO public.landed_cost_items (
         voucher_id, cost_type_id, description, supplier_id,
         amount, tax_rate, tax_amount, total_amount, payment_method,
         cashbox_id, bank_account_id, payment_reference, source_expense_id
       ) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::numeric, $6::numeric, $7::numeric, $8::numeric, $9, $10::uuid, $11::uuid, $12, $13::uuid)`,
      [
        voucherId,
        item.costTypeId ?? null,
        item.description,
        item.supplierId,
        String(item.amount),
        String(taxRate),
        String(taxAmount),
        String(totalAmount),
        item.paymentMethod ?? "credit",
        item.cashboxId ?? null,
        item.bankAccountId ?? null,
        item.paymentReference ?? null,
        item.sourceExpenseId ?? null,
      ],
    );
  }
}

/** إدراج تفاصيل التوزيع على سطور الأصناف */
export async function insertLandedCostAllocations(
  tx: PoolClient,
  voucherId: string,
  allocations: Array<{
    invoiceItemId: string;
    productId: string;
    warehouseId: string;
    originalQty: number;
    remainingQty: number;
    originalUnitCost: number;
    allocatedCost: number;
    costPerUnit: number;
    inventoryAbsorbed: number;
    cogsAbsorbed: number;
    newUnitCost: number;
  }>,
): Promise<void> {
  for (const a of allocations) {
    await tx.query(
      `INSERT INTO public.landed_cost_allocations (
         voucher_id, purchase_invoice_item_id, product_id, warehouse_id,
         original_qty, remaining_qty, original_unit_cost, allocated_cost,
         cost_per_unit, inventory_absorbed, cogs_absorbed, new_unit_cost
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::numeric, $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10::numeric, $11::numeric, $12::numeric)`,
      [
        voucherId,
        a.invoiceItemId,
        a.productId,
        a.warehouseId,
        String(a.originalQty),
        String(a.remainingQty),
        String(a.originalUnitCost),
        String(a.allocatedCost),
        String(a.costPerUnit),
        String(a.inventoryAbsorbed),
        String(a.cogsAbsorbed),
        String(a.newUnitCost),
      ],
    );

    // تحديث التكلفة المحملة في سطر فاتورة المشتريات
    await tx.query(
      `UPDATE public.purchase_invoice_items
          SET allocated_additional_cost = allocated_additional_cost + $2::numeric,
              effective_unit_cost = $3::numeric
        WHERE id = $1::uuid`,
      [a.invoiceItemId, String(a.allocatedCost), String(a.newUnitCost)],
    );
  }
}

/** تحديث حالة مستند التكاليف وإجمالي الامتصاص ورقم القيد */
export async function updateLandedCostVoucherPosted(
  tx: PoolClient,
  voucherId: string,
  inventoryAbsorbedTotal: number,
  cogsAbsorbedTotal: number,
  journalEntryId: string,
  postedBy: string,
): Promise<void> {
  await tx.query(
    `UPDATE public.landed_cost_vouchers
        SET status = 'POSTED',
            inventory_absorbed_total = $2::numeric,
            cogs_absorbed_total = $3::numeric,
            journal_entry_id = $4::uuid,
            posted_at = now(),
            posted_by = $5::uuid,
            updated_at = now()
      WHERE id = $1::uuid`,
    [
      voucherId,
      String(inventoryAbsorbedTotal),
      String(cogsAbsorbedTotal),
      journalEntryId,
      postedBy,
    ],
  );
}

/** تحديث حالة الفواتير المستهدفة وإجمالي تكاليفها الإضافية */
export async function updateTargetInvoicesLandedStatus(
  tx: PoolClient,
  invoiceIds: string[],
): Promise<void> {
  for (const invId of invoiceIds) {
    await tx.query(
      `UPDATE public.purchase_invoices
          SET additional_costs_total = coalesce((
                SELECT sum(pii.allocated_additional_cost)
                  FROM public.purchase_invoice_items pii
                 WHERE pii.invoice_id = $1::uuid
              ), 0),
              landed_cost_status = 'ALLOCATED',
              updated_at = now()
        WHERE id = $1::uuid`,
      [invId],
    );
  }
}

/** قفل المستند وفحصه للترحيل */
export async function lockLandedCostVoucher(
  tx: PoolClient,
  voucherId: string,
): Promise<LandedCostVoucherRow | null> {
  const { rows } = await tx.query<LandedCostVoucherRow>(
    `SELECT id, voucher_number, status, voucher_date::text, warehouse_id,
            split_method, total_cost_amount::float, total_tax_amount::float,
            grand_total::float, inventory_absorbed_total::float,
            cogs_absorbed_total::float, journal_entry_id, note, created_at::text
       FROM public.landed_cost_vouchers
      WHERE id = $1::uuid
        FOR UPDATE`,
    [voucherId],
  );
  return rows[0] ?? null;
}
