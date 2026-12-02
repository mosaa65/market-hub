import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { roundN } from "../../stock/infrastructure/stock.repository";
import { BusinessRuleError } from "../../../core/errors/domain-error";

export interface ProductionOrderRow {
  id: string;
  order_number: string;
  status: string;
  warehouse_id: string;
  cost_center_id: string | null;
  production_date: string;
  total_cost: string;
}

export interface ProductionMaterialRow {
  product_id: string;
  quantity: string;
}

export interface ProductionOutputRow {
  product_id: string;
  quantity: string;
}

export interface ProductDetails {
  id: string;
  sku: string | null;
  name: string | null;
  name_ar: string | null;
  item_class: string | null;
  item_nature: string | null;
  inventory_policy: string | null;
  tracking: string | null;
  track_expiry: boolean;
  is_sellable: boolean;
  is_custody_item: boolean;
  package_weight_kg: number | null;
  unit_id: string | null;
  base_uom_id: string | null;
  batch_dispatch_strategy: string | null;
  inventory_account_code: string;
}

@Injectable()
export class ProductionRepository {
  async nextProductionOrderNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('production_order') AS n",
    );
    return rows[0].n;
  }

  async insertProductionOrder(
    tx: PoolClient,
    o: {
      orderNumber: string;
      warehouseId: string;
      costCenterId: string | null;
      productionDate: string;
      notes: string | null;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.production_orders
         (order_number, warehouse_id, cost_center_id, production_date, status, notes, created_by)
       VALUES ($1, $2::uuid, $3::uuid, $4::date, 'DRAFT', $5, $6::uuid)
       RETURNING id::text AS id`,
      [o.orderNumber, o.warehouseId, o.costCenterId, o.productionDate, o.notes, o.createdBy],
    );
    return rows[0].id;
  }

  async getProduct(tx: PoolClient, productId: string): Promise<ProductDetails | null> {
    const { rows } = await tx.query(
      `SELECT p.id::text, p.sku, p.name, p.name_ar, p.item_class, p.item_nature,
              p.inventory_policy, p.tracking, coalesce(p.track_expiry, false) AS track_expiry,
              coalesce(p.is_sellable, true) AS is_sellable, coalesce(p.is_custody_item, false) AS is_custody_item,
              p.package_weight_kg::numeric, p.unit_id::text, p.base_uom_id::text, p.batch_dispatch_strategy,
              public.production_inventory_account_code(COALESCE(p.item_class, 'FINISHED_GOOD')::public.item_class) AS inventory_account_code
         FROM public.products p
        WHERE p.id = $1::uuid`,
      [productId],
    );
    if (!rows[0]) return null;
    const r = rows[0];
    return {
      id: r.id,
      sku: r.sku,
      name: r.name,
      name_ar: r.name_ar,
      item_class: r.item_class,
      item_nature: r.item_nature,
      inventory_policy: r.inventory_policy,
      tracking: r.tracking,
      track_expiry: Boolean(r.track_expiry),
      is_sellable: Boolean(r.is_sellable),
      is_custody_item: Boolean(r.is_custody_item),
      package_weight_kg: r.package_weight_kg ? Number(r.package_weight_kg) : null,
      unit_id: r.unit_id,
      base_uom_id: r.base_uom_id,
      batch_dispatch_strategy: r.batch_dispatch_strategy,
      inventory_account_code: r.inventory_account_code || "1313",
    };
  }

  async toBaseUnits(
    tx: PoolClient,
    productId: string,
    qty: number,
    uomId?: string | null,
  ): Promise<number> {
    if (!uomId) return roundN(qty, 3);
    const { rows } = await tx.query<{ factor: string | null }>(
      `SELECT factor_to_base::text AS factor
         FROM public.product_uoms
        WHERE product_id = $1::uuid AND unit_id = $2::uuid`,
      [productId, uomId],
    );
    const factor = rows[0]?.factor ? Number(rows[0].factor) : 1;
    if (!factor || factor <= 0) {
      throw new BusinessRuleError(
        "وحدة القياس غير معرفة لهذا الصنف — أضف معامل التحويل أو استخدم وحدة الأساس",
      );
    }
    return roundN(qty * factor, 3);
  }

  async calculateMassKg(
    tx: PoolClient,
    productId: string,
    baseQty: number,
  ): Promise<number | null> {
    const { rows } = await tx.query<{ package_weight_kg: string | null; unit_id: string | null }>(
      `SELECT package_weight_kg::text, unit_id::text FROM public.products WHERE id = $1::uuid`,
      [productId],
    );
    const pkgWeight = rows[0]?.package_weight_kg ? Number(rows[0].package_weight_kg) : null;
    if (pkgWeight && pkgWeight > 0) {
      return roundN(baseQty * pkgWeight, 6);
    }
    if (rows[0]?.unit_id) {
      const { rows: unitRows } = await tx.query<{
        dimension_code: string;
        factor_to_reference: string | null;
      }>(`SELECT dimension_code, factor_to_reference::text FROM public.units WHERE id = $1::uuid`, [
        rows[0].unit_id,
      ]);
      if (unitRows[0]?.dimension_code === "MASS" && unitRows[0].factor_to_reference) {
        return roundN(baseQty * Number(unitRows[0].factor_to_reference), 6);
      }
    }
    return null;
  }

  async insertProductionMaterial(
    tx: PoolClient,
    m: {
      orderId: string;
      productId: string;
      enteredQuantity: number;
      uomId: string | null;
      baseUomId: string | null;
      uomConversionFactor: number;
      baseQuantity: number;
      massKg: number | null;
      unitCost: number;
      totalCost: number;
      inventoryAccountCode: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.production_order_materials
         (production_order_id, product_id, entered_quantity, uom_id, base_uom_id,
          uom_conversion_factor, base_quantity, mass_kg, unit_cost, total_cost, inventory_account_code)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4::uuid, $5::uuid, $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10::numeric, $11)
       RETURNING id::text AS id`,
      [
        m.orderId,
        m.productId,
        String(m.enteredQuantity),
        m.uomId,
        m.baseUomId,
        String(m.uomConversionFactor),
        String(m.baseQuantity),
        m.massKg !== null ? String(m.massKg) : null,
        String(m.unitCost),
        String(m.totalCost),
        m.inventoryAccountCode,
      ],
    );
    return rows[0].id;
  }

  async updateMaterialCostAndMovement(
    tx: PoolClient,
    materialId: string,
    stockMovementId: string,
    unitCost: number,
    totalCost: number,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.production_order_materials
          SET stock_movement_id = $2::uuid,
              unit_cost = $3::numeric,
              total_cost = $4::numeric
        WHERE id = $1::uuid`,
      [materialId, stockMovementId, String(unitCost), String(totalCost)],
    );
  }

  async insertProductionOutput(
    tx: PoolClient,
    out: {
      orderId: string;
      productId: string;
      enteredQuantity: number;
      uomId: string | null;
      baseUomId: string | null;
      uomConversionFactor: number;
      baseQuantity: number;
      massKg: number | null;
      allocationValuePerBase: number;
      allocatedCost: number;
      unitCost: number;
      inventoryAccountCode: string;
      batchNumber: string | null;
      expiryDate: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.production_order_outputs
         (production_order_id, product_id, entered_quantity, uom_id, base_uom_id,
          uom_conversion_factor, base_quantity, mass_kg, allocation_value_per_base,
          allocated_cost, actual_stock_cost, unit_cost, inventory_account_code, batch_number, expiry_date)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4::uuid, $5::uuid, $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10::numeric, $10::numeric, $11::numeric, $12, $13, $14::date)
       RETURNING id::text AS id`,
      [
        out.orderId,
        out.productId,
        String(out.enteredQuantity),
        out.uomId,
        out.baseUomId,
        String(out.uomConversionFactor),
        String(out.baseQuantity),
        out.massKg !== null ? String(out.massKg) : null,
        String(out.allocationValuePerBase),
        String(out.allocatedCost),
        String(out.unitCost),
        out.inventoryAccountCode,
        out.batchNumber,
        out.expiryDate,
      ],
    );
    return rows[0].id;
  }

  async updateOutputCostAndMovement(
    tx: PoolClient,
    outputId: string,
    stockMovementId: string,
    batchId: string | null,
    actualCost: number,
    unitCost: number,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.production_order_outputs
          SET stock_movement_id = $2::uuid,
              batch_id = $3::uuid,
              actual_stock_cost = $4::numeric,
              unit_cost = $5::numeric
        WHERE id = $1::uuid`,
      [outputId, stockMovementId, batchId, String(actualCost), String(unitCost)],
    );
  }

  async insertCostAllocation(
    tx: PoolClient,
    a: {
      orderId: string;
      expenseLineId: string;
      expenseEntryId: string;
      costCenterId: string | null;
      expenseAccountCode: string;
      amount: number;
      allocationBasis: string;
      note: string | null;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.production_order_cost_allocations
         (production_order_id, expense_line_id, expense_entry_id, cost_center_id,
          expense_account_code, amount, allocation_basis, note, created_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6::numeric, $7, $8, $9::uuid)
       RETURNING id::text AS id`,
      [
        a.orderId,
        a.expenseLineId,
        a.expenseEntryId,
        a.costCenterId,
        a.expenseAccountCode,
        String(a.amount),
        a.allocationBasis,
        a.note,
        a.createdBy,
      ],
    );
    return rows[0].id;
  }

  async updateAllocationJournal(
    tx: PoolClient,
    allocationId: string,
    journalEntryId: string,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.production_order_cost_allocations
          SET journal_entry_id = $2::uuid
        WHERE id = $1::uuid`,
      [allocationId, journalEntryId],
    );
  }

  async insertProductionLoss(
    tx: PoolClient,
    l: {
      orderId: string;
      lossType: string;
      quantity: number;
      uomId: string | null;
      massKg: number;
      reason: string;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.production_order_losses
         (production_order_id, loss_type, quantity, uom_id, mass_kg, reason)
       VALUES ($1::uuid, $2, $3::numeric, $4::uuid, $5::numeric, $6)`,
      [l.orderId, l.lossType, String(l.quantity), l.uomId, String(l.massKg), l.reason],
    );
  }

  async findExpenseLineForAllocation(
    tx: PoolClient,
    expenseLineId: string,
  ): Promise<{
    lineId: string;
    entryId: string;
    entryReference: string;
    expenseDate: string;
    costCenterId: string | null;
    status: string;
    accountCode: string;
    netAmount: number;
    availableAmount: number;
  } | null> {
    const { rows } = await tx.query(
      `SELECT l.id::text AS line_id,
              e.id::text AS entry_id,
              e.reference AS entry_reference,
              e.expense_date::text AS expense_date,
              coalesce(l.cost_center_id, e.cost_center_id)::text AS cost_center_id,
              e.status::text AS status,
              a.code::text AS account_code,
              l.net_amount::numeric AS net_amount,
              greatest(
                round(l.net_amount + CASE WHEN coalesce(e.tax_recoverable, false) THEN 0 ELSE l.tax_amount END, 2)
                - coalesce((
                    SELECT sum(pa.amount)
                      FROM public.production_order_cost_allocations pa
                      JOIN public.production_orders po ON po.id = pa.production_order_id
                     WHERE pa.expense_line_id = l.id AND po.status <> 'REVERSED'
                  ), 0), 0
              )::numeric AS available_amount
         FROM public.expense_lines l
         JOIN public.expense_entries e ON e.id = l.entry_id
         JOIN public.expense_categories c ON c.id = l.category_id
         JOIN public.accounts a ON a.id = c.account_id
        WHERE l.id = $1::uuid
          AND c.is_active = true
          AND a.account_type::text = 'EXPENSE'
          AND a.is_active = true
          AND a.is_postable = true`,
      [expenseLineId],
    );
    if (!rows[0]) return null;
    const r = rows[0];
    return {
      lineId: r.line_id,
      entryId: r.entry_id,
      entryReference: r.entry_reference,
      expenseDate: r.expense_date,
      costCenterId: r.cost_center_id,
      status: r.status,
      accountCode: r.account_code,
      netAmount: Number(r.net_amount),
      availableAmount: Number(r.available_amount),
    };
  }

  async loadBatchSettings(tx: PoolClient): Promise<{
    strategy: string;
    preventExpired: boolean;
  }> {
    const { rows } = await tx.query<{ s: string | null; p: boolean | null }>(
      `SELECT coalesce(cs.batch_settings, '{}'::jsonb) ->> 'dispatch_strategy' AS s,
              (coalesce(cs.batch_settings, '{}'::jsonb) ->> 'prevent_selling_expired')::boolean AS p
         FROM public.company_settings cs LIMIT 1`,
    );
    let strategy = rows[0]?.s ?? "FEFO";
    if (!["FEFO", "FIFO", "MANUAL"].includes(strategy)) strategy = "FEFO";
    return { strategy, preventExpired: rows[0]?.p ?? true };
  }

  async findBatchForProduct(
    tx: PoolClient,
    args: { batchId: string; productId: string; warehouseId: string },
  ): Promise<{
    id: string;
    batchNumber: string;
    expiryDate: string | null;
    quantity: number;
  } | null> {
    const { rows } = await tx.query(
      `SELECT id::text, batch_number, expiry_date::text, quantity::numeric
         FROM public.product_batches
        WHERE id = $1::uuid AND product_id = $2::uuid AND warehouse_id = $3::uuid
        FOR UPDATE`,
      [args.batchId, args.productId, args.warehouseId],
    );
    if (!rows[0]) return null;
    return {
      id: rows[0].id,
      batchNumber: rows[0].batch_number,
      expiryDate: rows[0].expiry_date,
      quantity: Number(rows[0].quantity),
    };
  }

  async listCandidateBatches(
    tx: PoolClient,
    args: { productId: string; warehouseId: string; strategy: string; preventExpired: boolean },
  ): Promise<
    Array<{ id: string; batchNumber: string; expiryDate: string | null; quantity: number }>
  > {
    const orderClause =
      args.strategy === "FIFO"
        ? "pb.created_at ASC, pb.id ASC"
        : "pb.expiry_date ASC NULLS LAST, pb.created_at ASC, pb.id ASC";
    const { rows } = await tx.query(
      `SELECT pb.id::text, pb.batch_number, pb.expiry_date::text, pb.quantity::numeric
         FROM public.product_batches pb
        WHERE pb.product_id = $1::uuid
          AND pb.warehouse_id = $2::uuid
          AND pb.quantity > 0
          AND (NOT $3::boolean OR pb.expiry_date IS NULL OR pb.expiry_date > CURRENT_DATE)
        ORDER BY ${orderClause}
        FOR UPDATE`,
      [args.productId, args.warehouseId, args.preventExpired],
    );
    return rows.map((r) => ({
      id: r.id,
      batchNumber: r.batch_number,
      expiryDate: r.expiry_date,
      quantity: Number(r.quantity),
    }));
  }

  async decrementBatch(tx: PoolClient, batchId: string, qty: number): Promise<void> {
    await tx.query(
      `UPDATE public.product_batches
          SET quantity = round(quantity - $2::numeric, 3), updated_at = now()
        WHERE id = $1::uuid`,
      [batchId, String(qty)],
    );
  }

  async insertBatchAllocation(
    tx: PoolClient,
    args: { materialId: string; batchId: string; baseQuantity: number },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.production_order_batch_allocations (material_id, batch_id, base_quantity)
       VALUES ($1::uuid, $2::uuid, $3::numeric)`,
      [args.materialId, args.batchId, String(args.baseQuantity)],
    );
  }

  async insertOutputBatch(
    tx: PoolClient,
    args: {
      productId: string;
      warehouseId: string;
      batchNumber: string;
      expiryDate: string | null;
      quantity: number;
      unitCost: number;
      note: string;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.product_batches
         (product_id, warehouse_id, batch_number, expiry_date, quantity, unit_cost, note, created_by)
       VALUES ($1::uuid, $2::uuid, $3, $4::date, $5::numeric, $6::numeric, $7, $8::uuid)
       RETURNING id::text AS id`,
      [
        args.productId,
        args.warehouseId,
        args.batchNumber,
        args.expiryDate,
        String(args.quantity),
        String(args.unitCost),
        args.note,
        args.createdBy,
      ],
    );
    return rows[0].id;
  }

  async lockProductionOrder(tx: PoolClient, orderId: string): Promise<ProductionOrderRow | null> {
    const { rows } = await tx.query<ProductionOrderRow>(
      `SELECT id::text, order_number, status, warehouse_id::text,
              cost_center_id::text, production_date::text, coalesce(total_cost, 0)::text AS total_cost
         FROM public.production_orders WHERE id = $1::uuid FOR UPDATE`,
      [orderId],
    );
    return rows[0] ?? null;
  }

  async loadOrderMaterials(tx: PoolClient, orderId: string): Promise<ProductionMaterialRow[]> {
    const { rows } = await tx.query<ProductionMaterialRow>(
      `SELECT product_id::text, base_quantity::text AS quantity
         FROM public.production_order_materials
        WHERE production_order_id = $1::uuid AND base_quantity > 0
        ORDER BY id`,
      [orderId],
    );
    return rows;
  }

  async loadOrderOutputs(tx: PoolClient, orderId: string): Promise<ProductionOutputRow[]> {
    const { rows } = await tx.query<ProductionOutputRow>(
      `SELECT product_id::text, base_quantity::text AS quantity
         FROM public.production_order_outputs
        WHERE production_order_id = $1::uuid AND base_quantity > 0
        ORDER BY id`,
      [orderId],
    );
    return rows;
  }

  /** القيد المحاسبي المرحل المرتبط بأمر الإنتاج وكافة قيود التشغيلة */
  async findOrderJournalEntries(tx: PoolClient, orderId: string): Promise<string[]> {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id::text FROM public.journal_entries
        WHERE source_id = $1::uuid
          AND source_type IN ('production_order', 'production_material_issue', 'production_expense_allocation', 'production_completion')
          AND status = 'POSTED' AND reverses_id IS NULL
        ORDER BY created_at DESC`,
      [orderId],
    );
    return rows.map((r) => r.id);
  }

  /** تحديث الحالة مع أعمدة التدقيق الإلزامية (عقد القاعدة) */
  async reverseOrderAudit(
    tx: PoolClient,
    orderId: string,
    reason: string,
    reversedBy: string,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.production_orders
          SET status = 'REVERSED',
              reversal_reason = $2,
              reversed_at = now(),
              reversed_by = $3::uuid,
              updated_at = now()
        WHERE id = $1::uuid`,
      [orderId, reason, reversedBy],
    );
  }

  async updateOrderPosted(
    tx: PoolClient,
    args: {
      orderId: string;
      materialCost: number;
      conversionCost: number;
      totalCost: number;
      outputCost: number;
      abnormalLossCost: number;
      completedBy: string;
    },
  ): Promise<void> {
    await tx.query(
      `UPDATE public.production_orders
          SET status = 'POSTED',
              completed_at = now(),
              completed_by = $2::uuid,
              material_cost = $3::numeric,
              conversion_cost = $4::numeric,
              total_cost = $5::numeric,
              output_cost = $6::numeric,
              abnormal_loss_cost = $7::numeric,
              updated_at = now()
        WHERE id = $1::uuid`,
      [
        args.orderId,
        args.completedBy,
        String(args.materialCost),
        String(args.conversionCost),
        String(args.totalCost),
        String(args.outputCost),
        String(args.abnormalLossCost),
      ],
    );
  }

  async getCostSources(tx: PoolClient): Promise<any[]> {
    const { rows } = await tx.query(
      `SELECT l.id::text AS expense_line_id,
              e.id::text AS expense_entry_id,
              e.reference,
              e.expense_date::text AS expense_date,
              coalesce(l.description, e.description, 'مصروف') AS description,
              coalesce(c.name_ar, c.name, 'مصروف') AS category_name,
              coalesce(l.cost_center_id, e.cost_center_id)::text AS cost_center_id,
              a.code::text AS account_code,
              coalesce(a.name_ar, 'مصروف') AS account_name_ar,
              round(l.net_amount, 2)::numeric AS net_amount,
              coalesce(sum(pa.amount), 0)::numeric AS allocated_amount,
              /* المتاح = الصافي + الضريبة غير القابلة للاسترداد − المحمّل سابقاً.
                 الحساب السابق كان يستخدم CASE WHEN e.tax_recoverable THEN 0 ... — أي
                 يستبعد الضريبة القابلة للاسترداد فقط وينسى إضافة غير القابلة،
                 فتختلف عن production_expense_line_available وتفشل التحميل برسالة
                 «تتجاوز المتاح». */
              greatest(
                round(l.net_amount + CASE WHEN coalesce(e.tax_recoverable, false) THEN 0 ELSE l.tax_amount END, 2)
                - coalesce(sum(pa.amount), 0), 0
              )::numeric AS available_amount
         FROM public.expense_lines l
         JOIN public.expense_entries e ON e.id = l.entry_id
         JOIN public.expense_categories c ON c.id = l.category_id AND c.is_active
         JOIN public.accounts a ON a.id = c.account_id AND a.account_type::text = 'EXPENSE'
           AND a.is_active AND a.is_postable
           /* أهلية الرسملة مشتقة من نطاق الحساب (costing_scope='MANUFACTURING') —
              عمود production_cost_eligible غير موجود على قاعدة الإنتاج. */
           AND a.costing_scope = 'MANUFACTURING'
         LEFT JOIN public.production_order_cost_allocations pa ON pa.expense_line_id = l.id
        WHERE e.status::text IN ('POSTED', 'PARTIALLY_PAID', 'PAID', 'CLOSED')
          AND l.net_amount > 0
        GROUP BY l.id, e.id, e.reference, e.expense_date, l.description, e.description, c.name_ar, c.name,
                 l.cost_center_id, e.cost_center_id, a.code, a.name_ar, l.net_amount, l.tax_amount, e.tax_recoverable
       HAVING greatest(
                round(l.net_amount + CASE WHEN coalesce(e.tax_recoverable, false) THEN 0 ELSE l.tax_amount END, 2)
                - coalesce(sum(pa.amount), 0), 0
              ) > 0
        ORDER BY e.expense_date DESC, e.reference, l.line_no`,
    );
    return rows;
  }

  async getOrderCostDetail(tx: PoolClient, orderId: string): Promise<Record<string, unknown>> {
    /*
     * الراي الأساسي: دالة قاعدة البيانات production_order_cost_detail (المصدر الوحيد
     * للتكلفة). تُنشأ في الترحيل الجديد، ومع ذلك يبقى المسار اليدوي:
     *  - سقوط الدالة يستخدم بناءً يدوياً *بنفس شكل العقد* (JSON camel/snake) حتى
     *    تعرض نافذة التفاصيل المواد والمخرجات والتكاليف فعلياً بدل بطاقات صفرية.
     *  - القيم المالية تُقرأ من production_orders ومجاميع السطور الحقيقية.
     */
    try {
      const { rows } = await tx.query(
        `SELECT public.production_order_cost_detail($1::uuid) AS detail`,
        [orderId],
      );
      if (rows[0]?.detail) return rows[0].detail as Record<string, unknown>;
    } catch {
      // fallthrough to the manual contract below
    }

    const { rows: orderRows } = await tx.query(
      `SELECT o.*, w.name_ar AS warehouse_name, w.name AS warehouse_name_en,
              cc.name_ar AS cost_center_name
         FROM public.production_orders o
         LEFT JOIN public.warehouses w ON w.id = o.warehouse_id
         LEFT JOIN public.expense_cost_centers cc ON cc.id = o.cost_center_id
        WHERE o.id = $1::uuid`,
      [orderId],
    );
    const order = orderRows[0];
    if (!order) return {};

    const { rows: materials } = await tx.query(
      `SELECT m.*, p.name_ar AS product_name, p.name AS product_name_en,
              bu.short_name AS base_uom, eu.short_name AS entered_uom
         FROM public.production_order_materials m
         JOIN public.products p ON p.id = m.product_id
         LEFT JOIN public.units bu ON bu.id = m.base_uom_id
         LEFT JOIN public.units eu ON eu.id = m.uom_id
        WHERE m.production_order_id = $1::uuid
        ORDER BY m.id`,
      [orderId],
    );

    const { rows: outputs } = await tx.query(
      `SELECT o.*, p.name_ar AS product_name, p.name AS product_name_en, p.item_class,
              bu.short_name AS base_uom, eu.short_name AS entered_uom
         FROM public.production_order_outputs o
         JOIN public.products p ON p.id = o.product_id
         LEFT JOIN public.units bu ON bu.id = o.base_uom_id
         LEFT JOIN public.units eu ON eu.id = o.uom_id
        WHERE o.production_order_id = $1::uuid
        ORDER BY o.id`,
      [orderId],
    );

    const { rows: costSources } = await tx.query(
      `SELECT ca.*, ee.reference, ee.expense_date, ec.name_ar AS category
         FROM public.production_order_cost_allocations ca
         LEFT JOIN public.expense_entries ee ON ee.id = ca.expense_entry_id
         LEFT JOIN public.expense_lines el ON el.id = ca.expense_line_id
         LEFT JOIN public.expense_categories ec ON ec.id = el.category_id
        WHERE ca.production_order_id = $1::uuid
        ORDER BY ca.id`,
      [orderId],
    );

    const { rows: losses } = await tx.query(
      `SELECT l.*, u.short_name AS uom
         FROM public.production_order_losses l
         LEFT JOIN public.units u ON u.id = l.uom_id
        WHERE l.production_order_id = $1::uuid`,
      [orderId],
    );

    const { rows: journals } = await tx.query(
      `SELECT je.id::text, je.entry_number, je.entry_date, je.memo, je.source_type, je.status
         FROM public.journal_entries je
        WHERE ((je.source_type IN ('production_material_issue', 'production_completion',
                                    'production_direct_cost_payment')
                AND je.source_id = $1::uuid)
           OR je.id IN (SELECT journal_entry_id FROM public.production_order_cost_allocations
                         WHERE production_order_id = $1::uuid AND journal_entry_id IS NOT NULL))
        ORDER BY je.created_at, je.id`,
      [orderId],
    );

    const materialSubtotal = materials.reduce((s, m) => s + Number(m.total_cost ?? 0), 0);
    const conversionSubtotal = costSources.reduce((s, a) => s + Number(a.amount ?? 0), 0);

    return {
      order: {
        ...order,
        warehouse_name: order.warehouse_name ?? order.warehouse_name_en,
        cost_center_name: order.cost_center_name,
      },
      materials,
      outputs,
      cost_sources: costSources,
      losses,
      journals,
      excluded_expenses: [],
      summary: {
        wip_debit: 0,
        wip_credit: 0,
        conversion_from_expenses: conversionSubtotal,
        unallocated_conversion: Number(order.conversion_cost ?? 0) - conversionSubtotal,
        material_subtotal: materialSubtotal,
        conversion_subtotal: conversionSubtotal,
        wip_total_from_parts: materialSubtotal + conversionSubtotal,
        rounding_variance: 0,
        wip_balanced: true,
        allocation_basis: "RELATIVE_SALES_VALUE",
      },
    };
  }
}
