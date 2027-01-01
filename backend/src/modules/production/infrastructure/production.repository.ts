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
  /** العملة الأساسية للمنشأة — مخزّنة في company_settings.currency (كما في المشتريات). */
  async getBaseCurrency(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ currency: string | null }>(
      "SELECT currency FROM public.company_settings WHERE id = 1",
    );
    const raw = (rows[0]?.currency ?? "").trim().toUpperCase();
    return /^[A-Z]{3}$/.test(raw) ? raw : "YER";
  }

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
              public.item_effective_policy(p.id)::text AS inventory_policy,
              p.tracking, coalesce(p.track_expiry, false) AS track_expiry,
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
      /** نواتج مخصّصة؛ فراغ = مشتركة. يُكتب العمود فقط عند وجود تخصيص (توافق قواعد لم تُرحَّل بعد). */
      allocationTargetProductIds?: string[] | null;
    },
  ): Promise<string> {
    const targets = (m.allocationTargetProductIds ?? []).filter(Boolean);
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.production_order_materials
         (production_order_id, product_id, entered_quantity, uom_id, base_uom_id,
          uom_conversion_factor, base_quantity, mass_kg, unit_cost, total_cost, inventory_account_code${targets.length ? ", allocation_target_product_ids" : ""})
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4::uuid, $5::uuid, $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10::numeric, $11${targets.length ? ", $12::uuid[]" : ""})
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
        ...(targets.length ? [targets] : []),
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
      /** RECOVERY = أكياس منشأة مستردة بقيمة ثابتة. يُكتب العمود فقط لغير PRODUCT. */
      outputRole?: "PRODUCT" | "RECOVERY";
      /** المادة الخام التي خرجت منها الأكياس المستردة (ترحيل 20261231000053). يُكتب فقط عند تحديدها. */
      recoverySourceProductId?: string | null;
    },
  ): Promise<string> {
    const isRecovery = out.outputRole === "RECOVERY";
    const sourceId = isRecovery ? (out.recoverySourceProductId ?? null) : null;
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.production_order_outputs
         (production_order_id, product_id, entered_quantity, uom_id, base_uom_id,
          uom_conversion_factor, base_quantity, mass_kg, allocation_value_per_base,
          allocated_cost, actual_stock_cost, unit_cost, inventory_account_code, batch_number, expiry_date${isRecovery ? ", output_role" : ""}${sourceId ? ", recovery_source_product_id" : ""})
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4::uuid, $5::uuid, $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10::numeric, $10::numeric, $11::numeric, $12, $13, $14::date${isRecovery ? ", 'RECOVERY'" : ""}${sourceId ? ", $15::uuid" : ""})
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
        ...(sourceId ? [sourceId] : []),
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

  /** صنف الديزل الافتراضي من الإعدادات (إن وُجد) لتمييز الوقود عن الحبوب في التكلفة. */
  async loadDefaultDieselProductId(tx: PoolClient): Promise<string | null> {
    const { rows } = await tx.query<{ id: string | null }>(
      `SELECT to_jsonb(cs)->>'milling_default_diesel_product_id' AS id
         FROM public.company_settings cs
        ORDER BY cs.id
        LIMIT 1`,
    );
    return rows[0]?.id ?? null;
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
       ON CONFLICT (product_id, warehouse_id, batch_number)
       DO UPDATE SET
         quantity = round(public.product_batches.quantity + EXCLUDED.quantity, 3),
         expiry_date = COALESCE(EXCLUDED.expiry_date, public.product_batches.expiry_date),
         unit_cost = EXCLUDED.unit_cost,
         note = EXCLUDED.note,
         updated_at = now()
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

  async findDefaultMassUomId(tx: PoolClient): Promise<string | null> {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id::text
         FROM public.units
        WHERE dimension_code = 'MASS'
        ORDER BY CASE WHEN lower(short_name) IN ('kg', 'كجم', 'كيلوجرام') THEN 0 ELSE 1 END,
                 id
        LIMIT 1`,
    );
    return rows[0]?.id ?? null;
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
      if (rows[0]?.detail) {
        const detail = rows[0].detail as Record<string, unknown>;
        // دالة القراءة تبني المخرجات بأعمدة صريحة؛ نُلحق دور السطر (منتج/استرداد أكياس).
        // to_jsonb يقرأ الأعمدة الأحدث إن وُجدت دون كسر قاعدة لم تُطبّق ترحيلاتها بعد.
        const { rows: roles } = await tx.query<{
          id: string;
          output_role: string;
          recovery_source_product_id: string | null;
          recovery_source_name: string | null;
        }>(
          `SELECT o.id::text,
                  coalesce(to_jsonb(o)->>'output_role', 'PRODUCT') AS output_role,
                  to_jsonb(o)->>'recovery_source_product_id' AS recovery_source_product_id,
                  coalesce(sp.name_ar, sp.name) AS recovery_source_name
             FROM public.production_order_outputs o
             LEFT JOIN public.products sp
               ON sp.id::text = to_jsonb(o)->>'recovery_source_product_id'
            WHERE o.production_order_id = $1::uuid`,
          [orderId],
        );
        const roleById = new Map(roles.map((r) => [r.id, r]));
        if (Array.isArray(detail.outputs)) {
          detail.outputs = (detail.outputs as Array<Record<string, unknown>>).map((o) => {
            const r = roleById.get(String(o.id ?? ""));
            return {
              ...o,
              output_role: r?.output_role ?? "PRODUCT",
              recovery_source_product_id: r?.recovery_source_product_id ?? null,
              recovery_source_name: r?.recovery_source_name ?? null,
            };
          });
        }
        const { rows: targets } = await tx.query<{
          id: string;
          allocation_target_product_ids: string[] | null;
          allocation_target_names: string[] | null;
          item_class: string | null;
        }>(
          `SELECT m.id::text,
                  t.ids AS allocation_target_product_ids,
                  (SELECT array_agg(coalesce(p.name_ar, p.name) ORDER BY coalesce(p.name_ar, p.name))
                     FROM public.products p
                    WHERE p.id::text = ANY (t.ids)) AS allocation_target_names,
                  mp.item_class
             FROM public.production_order_materials m
             JOIN public.products mp ON mp.id = m.product_id
             LEFT JOIN LATERAL (
               SELECT array_agg(x) AS ids
                 FROM jsonb_array_elements_text(
                        coalesce(to_jsonb(m)->'allocation_target_product_ids', '[]'::jsonb)
                      ) AS x
             ) t ON true
            WHERE m.production_order_id = $1::uuid`,
          [orderId],
        );
        const targetById = new Map(targets.map((t) => [t.id, t]));
        if (Array.isArray(detail.materials)) {
          detail.materials = (detail.materials as Array<Record<string, unknown>>).map((m) => {
            const t = targetById.get(String(m.id ?? ""));
            return {
              ...m,
              item_class: t?.item_class ?? (m.item_class as string | null) ?? null,
              allocation_target_product_ids: t?.allocation_target_product_ids ?? [],
              allocation_target_names: t?.allocation_target_names ?? [],
            };
          });
        }
        return detail;
      }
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
      `SELECT m.*, p.name_ar AS product_name, p.name AS product_name_en, p.item_class,
              bu.short_name AS base_uom, eu.short_name AS entered_uom,
              (SELECT array_agg(coalesce(tp.name_ar, tp.name) ORDER BY coalesce(tp.name_ar, tp.name))
                 FROM public.products tp
                WHERE tp.id::text IN (
                  SELECT jsonb_array_elements_text(
                           coalesce(to_jsonb(m)->'allocation_target_product_ids', '[]'::jsonb)))
              ) AS allocation_target_names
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
              bu.short_name AS base_uom, eu.short_name AS entered_uom,
              coalesce(to_jsonb(o)->>'output_role', 'PRODUCT') AS output_role,
              coalesce(sp.name_ar, sp.name) AS recovery_source_name
         FROM public.production_order_outputs o
         JOIN public.products p ON p.id = o.product_id
         LEFT JOIN public.products sp ON sp.id::text = to_jsonb(o)->>'recovery_source_product_id'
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

  // ── Production Order Editing & Revision Tracking ───────────────────────────

  async lockProductionOrderForEdit(tx: PoolClient, orderId: string) {
    const { rows } = await tx.query<{
      id: string;
      order_number: string;
      status: string;
      warehouse_id: string;
      cost_center_id: string | null;
      production_date: string;
      material_cost: string;
      conversion_cost: string;
      total_cost: string;
      output_cost: string;
      abnormal_loss_cost: string;
      notes: string | null;
      completed_at: string | null;
      created_at: string;
      revision_count: number;
      last_edited_at: string | null;
      last_edited_by: string | null;
      last_edit_reason: string | null;
    }>(
      `SELECT o.id::text,
              o.order_number,
              o.status,
              o.warehouse_id::text,
              o.cost_center_id::text,
              o.production_date::text,
              coalesce(o.material_cost, 0)::text AS material_cost,
              coalesce(o.conversion_cost, 0)::text AS conversion_cost,
              coalesce(o.total_cost, 0)::text AS total_cost,
              coalesce(o.output_cost, 0)::text AS output_cost,
              coalesce(o.abnormal_loss_cost, 0)::text AS abnormal_loss_cost,
              o.notes,
              o.completed_at::text,
              o.created_at::text,
              coalesce(o.revision_count, 1)::int AS revision_count,
              o.last_edited_at::text,
              o.last_edited_by::text,
              o.last_edit_reason
         FROM public.production_orders o
        WHERE o.id = $1::uuid
        FOR UPDATE`,
      [orderId],
    );
    return rows[0] ?? null;
  }

  async getOrderMaterialsSnapshot(tx: PoolClient, orderId: string) {
    const { rows } = await tx.query<{
      id: string;
      product_id: string;
      product_name: string | null;
      entered_quantity: string;
      uom_id: string | null;
      base_uom_id: string | null;
      uom_conversion_factor: string;
      base_quantity: string;
      mass_kg: string | null;
      unit_cost: string;
      total_cost: string;
      inventory_account_code: string;
      stock_movement_id: string | null;
      allocation_target_product_ids: string[];
      batches: Array<{
        batch_id: string;
        batch_number: string;
        expiry_date: string | null;
        current_quantity: number;
        base_quantity: number;
      }>;
    }>(
      `SELECT m.id::text,
              m.product_id::text,
              coalesce(p.name_ar, p.name) AS product_name,
              m.entered_quantity::text,
              m.uom_id::text,
              m.base_uom_id::text,
              m.uom_conversion_factor::text,
              m.base_quantity::text,
              m.mass_kg::text,
              m.unit_cost::text,
              m.total_cost::text,
              m.inventory_account_code,
              m.stock_movement_id::text,
              -- to_jsonb يقرأ العمود إن وُجد دون كسر قواعد لم تُطبّق ترحيل 20261231000042 بعد
              coalesce(to_jsonb(m)->'allocation_target_product_ids', '[]'::jsonb) AS allocation_target_product_ids,
              coalesce((
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'batch_id', a.batch_id::text,
                    'batch_number', pb.batch_number,
                    'expiry_date', pb.expiry_date::text,
                    'current_quantity', pb.quantity::numeric,
                    'base_quantity', a.base_quantity::numeric
                  )
                  ORDER BY pb.expiry_date ASC NULLS LAST, pb.created_at ASC
                )
                  FROM public.production_order_batch_allocations a
                  JOIN public.product_batches pb ON pb.id = a.batch_id
                 WHERE a.material_id = m.id
              ), '[]'::jsonb) AS batches
         FROM public.production_order_materials m
         JOIN public.products p ON p.id = m.product_id
        WHERE m.production_order_id = $1::uuid
        ORDER BY m.created_at ASC, m.id ASC`,
      [orderId],
    );
    return rows;
  }

  async getOrderOutputsSnapshot(tx: PoolClient, orderId: string) {
    const { rows } = await tx.query<{
      id: string;
      product_id: string;
      product_name: string | null;
      item_class: string | null;
      entered_quantity: string;
      uom_id: string | null;
      base_uom_id: string | null;
      uom_conversion_factor: string;
      base_quantity: string;
      mass_kg: string | null;
      allocation_value_per_base: string;
      allocated_cost: string;
      actual_stock_cost: string;
      unit_cost: string;
      inventory_account_code: string;
      batch_id: string | null;
      batch_number: string | null;
      expiry_date: string | null;
      stock_movement_id: string | null;
      output_role: "PRODUCT" | "RECOVERY";
      recovery_source_product_id: string | null;
    }>(
      `SELECT o.id::text,
              o.product_id::text,
              coalesce(p.name_ar, p.name) AS product_name,
              p.item_class,
              o.entered_quantity::text,
              o.uom_id::text,
              o.base_uom_id::text,
              o.uom_conversion_factor::text,
              o.base_quantity::text,
              o.mass_kg::text,
              o.allocation_value_per_base::text,
              o.allocated_cost::text,
              o.actual_stock_cost::text,
              o.unit_cost::text,
              o.inventory_account_code,
              o.batch_id::text,
              o.batch_number,
              o.expiry_date::text,
              o.stock_movement_id::text,
              coalesce(to_jsonb(o)->>'output_role', 'PRODUCT') AS output_role,
              to_jsonb(o)->>'recovery_source_product_id' AS recovery_source_product_id
         FROM public.production_order_outputs o
         JOIN public.products p ON p.id = o.product_id
        WHERE o.production_order_id = $1::uuid
        ORDER BY o.created_at ASC, o.id ASC`,
      [orderId],
    );
    return rows;
  }

  async getOrderAllocationsSnapshot(tx: PoolClient, orderId: string) {
    const { rows } = await tx.query<{
      id: string;
      expense_line_id: string;
      expense_entry_id: string;
      category_id: string | null;
      category_name: string | null;
      reference: string | null;
      expense_date: string | null;
      account_code: string;
      account_name_ar: string | null;
      description: string | null;
      net_amount: string;
      available_amount: string;
      amount: string;
      allocation_basis: string;
      note: string | null;
      journal_entry_id: string | null;
      is_direct_cost: boolean;
      vessel_account_code: string | null;
      cashbox_id: string | null;
      bank_account_id: string | null;
      payment_method_id: string | null;
      payment_method: string | null;
    }>(
      `SELECT ca.id::text,
              ca.expense_line_id::text,
              ca.expense_entry_id::text,
              el.category_id::text,
              coalesce(ec.name_ar, ec.name) AS category_name,
              ee.reference,
              ee.expense_date::text,
              ca.expense_account_code AS account_code,
              acc.name_ar AS account_name_ar,
              coalesce(el.description, ee.description) AS description,
              coalesce(el.net_amount, ca.amount)::text AS net_amount,
              greatest(
                round(coalesce(el.net_amount, 0) + CASE WHEN coalesce(ee.tax_recoverable, false) THEN 0 ELSE coalesce(el.tax_amount, 0) END, 2)
                - coalesce((
                    SELECT sum(pa.amount)
                      FROM public.production_order_cost_allocations pa
                      JOIN public.production_orders po ON po.id = pa.production_order_id
                     WHERE pa.expense_line_id = ca.expense_line_id AND po.status <> 'REVERSED'
                  ), 0),
                0
              )::text AS available_amount,
              ca.amount::text,
              ca.allocation_basis,
              ca.note,
              ca.journal_entry_id::text,
              EXISTS (
                SELECT 1
                  FROM public.journal_entries dcje
                 WHERE dcje.source_type = 'production_direct_cost_payment'
                   AND dcje.source_id = ee.id
                   AND dcje.status <> 'REVERSED'
              ) AS is_direct_cost,
              vessel.vessel_account_code,
              vessel.cashbox_id::text,
              vessel.bank_account_id::text,
              vessel.payment_method_id,
              vessel.payment_method
         FROM public.production_order_cost_allocations ca
         LEFT JOIN public.expense_entries ee ON ee.id = ca.expense_entry_id
         LEFT JOIN public.expense_lines el ON el.id = ca.expense_line_id
         LEFT JOIN public.expense_categories ec ON ec.id = el.category_id
         LEFT JOIN public.accounts acc ON acc.code = ca.expense_account_code
         LEFT JOIN LATERAL (
           SELECT va.code::text AS vessel_account_code,
                  cb.id AS cashbox_id,
                  ba.id AS bank_account_id,
                  pm.id AS payment_method_id,
                  CASE
                    WHEN ba.id IS NOT NULL THEN 'bank_transfer'
                    WHEN pm.id IS NOT NULL THEN coalesce(pm.legacy_id, 'cash')
                    ELSE 'cash'
                  END AS payment_method
             FROM public.journal_entries dcje
             JOIN public.journal_lines dcl ON dcl.entry_id = dcje.id AND dcl.credit > 0
             JOIN public.accounts va ON va.id = dcl.account_id
             LEFT JOIN public.cashboxes cb ON cb.account_id = va.id AND cb.is_active = true
             LEFT JOIN public.company_bank_accounts ba ON ba.account_id = va.id AND ba.is_active = true
             LEFT JOIN public.payment_methods pm ON pm.default_account_code = va.code AND pm.is_active = true
                  AND NOT pm.is_credit_term
            WHERE dcje.source_type = 'production_direct_cost_payment'
              AND dcje.source_id = ee.id
              AND dcje.status <> 'REVERSED'
            ORDER BY dcl.id ASC, pm.sort_order ASC NULLS LAST, pm.id ASC
            LIMIT 1
         ) vessel ON true
        WHERE ca.production_order_id = $1::uuid
        ORDER BY ca.created_at ASC, ca.id ASC`,
      [orderId],
    );
    return rows;
  }

  async getOrderLossesSnapshot(tx: PoolClient, orderId: string) {
    const { rows } = await tx.query<{
      id: string;
      loss_type: "NORMAL" | "ABNORMAL";
      quantity: string;
      uom_id: string | null;
      uom: string | null;
      mass_kg: string;
      reason: string;
    }>(
      `SELECT l.id::text,
              l.loss_type,
              l.quantity::text,
              l.uom_id::text,
              u.short_name AS uom,
              l.mass_kg::text,
              l.reason
         FROM public.production_order_losses l
         LEFT JOIN public.units u ON u.id = l.uom_id
        WHERE l.production_order_id = $1::uuid
        ORDER BY l.created_at ASC, l.id ASC`,
      [orderId],
    );
    return rows;
  }

  async getOrderJournalsSnapshot(tx: PoolClient, orderId: string) {
    const { rows } = await tx.query<{
      id: string;
      entry_number: string;
      entry_date: string;
      memo: string;
      source_type: string;
      status: string;
    }>(
      `SELECT je.id::text, je.entry_number, je.entry_date::text, je.memo, je.source_type, je.status, je.created_at
         FROM public.journal_entries je
        WHERE (je.source_type IN ('production_order', 'production_material_issue', 'production_completion')
               AND je.source_id = $1::uuid)
           OR je.id IN (
                SELECT a.journal_entry_id
                  FROM public.production_order_cost_allocations a
                 WHERE a.production_order_id = $1::uuid
                   AND a.journal_entry_id IS NOT NULL
              )
           OR (je.source_type = 'production_direct_cost_payment'
               AND je.source_id IN (
                 SELECT a.expense_entry_id
                   FROM public.production_order_cost_allocations a
                  WHERE a.production_order_id = $1::uuid
               ))
        ORDER BY je.created_at ASC, je.id ASC`,
      [orderId],
    );
    return rows;
  }

  async checkProductionOrderBlockers(
    tx: PoolClient,
    orderId: string,
    header: {
      status: string;
      production_date: string;
      warehouse_id: string;
      completed_at: string | null;
    },
  ): Promise<string[]> {
    const blockers: string[] = [];

    if (header.status !== "POSTED" || !header.completed_at) {
      blockers.push(
        "لا يمكن تعديل أمر إنتاج مسودة أو ملغى أو معكوس — التعديل مسموح للتشغيلات المرحّلة فقط",
      );
      return blockers;
    }

    const { rows: periodRows } = await tx.query<{ status: string | null }>(
      `SELECT status::text
         FROM public.fiscal_periods
        WHERE $1::date BETWEEN start_date AND end_date
        LIMIT 1`,
      [header.production_date],
    );
    if (periodRows[0]?.status === "CLOSED") {
      blockers.push(`الفترة المالية لتاريخ التشغيلة (${header.production_date}) مقفلة`);
    }

    // ١. منع تعديل تشغيلة قديمة كانت تضم نفس الصنف كمادة وناتج معاً
    const { rows: selfRefRows } = await tx.query<{ name: string | null }>(
      `SELECT coalesce(p.name_ar, p.name) AS name
         FROM public.production_order_materials m
         JOIN public.production_order_outputs o
           ON o.production_order_id = m.production_order_id
          AND o.product_id = m.product_id
         JOIN public.products p ON p.id = m.product_id
        WHERE m.production_order_id = $1::uuid
        LIMIT 1`,
      [orderId],
    );
    if (selfRefRows[0]) {
      blockers.push(
        `لا يمكن تعديل تشغيلة تعيد إنتاج الصنف نفسه المستخدم كمدخل (${selfRefRows[0].name ?? ""})`,
      );
    }

    // ٢. فحص النواتج: وجود حركة مخزنية موثقة، عدم وجود استخدام لاحق، وكفاية الرصيد الحالي والدفعات
    const { rows: outputChecks } = await tx.query<{
      output_id: string;
      product_id: string;
      product_name: string | null;
      base_quantity: string;
      stock_movement_id: string | null;
      batch_id: string | null;
      batch_number: string | null;
      batch_qty: string | null;
      batch_used_cnt: string;
      has_downstream: boolean;
    }>(
      `SELECT o.id::text AS output_id,
              o.product_id::text,
              coalesce(p.name_ar, p.name) AS product_name,
              o.base_quantity::text,
              o.stock_movement_id::text,
              o.batch_id::text,
              o.batch_number,
              pb.quantity::text AS batch_qty,
              CASE WHEN o.batch_id IS NULL THEN '0' ELSE (
                (SELECT count(*) FROM public.sales_invoice_item_batch_allocations sba WHERE sba.batch_id = o.batch_id)
                +
                (SELECT count(*) FROM public.production_order_batch_allocations pba WHERE pba.batch_id = o.batch_id)
              )::text END AS batch_used_cnt,
              EXISTS (
                SELECT 1 FROM public.stock_movements sm
                 WHERE sm.product_id = o.product_id
                   AND sm.warehouse_id = $2::uuid
                   AND sm.owner_type = 'COMPANY'
                   AND sm.owner_id IS NULL
                   AND sm.created_at > $3::timestamptz
                   AND NOT (sm.source_type IN ('production_output', 'production_reversal_output') AND sm.source_id = o.id)
                   AND NOT (sm.source_type IN ('production_order_superseded', 'production_order_edit_reversal') AND sm.production_order_id = $1::uuid)
              ) AS has_downstream
         FROM public.production_order_outputs o
         JOIN public.products p ON p.id = o.product_id
         LEFT JOIN public.product_batches pb ON pb.id = o.batch_id
        WHERE o.production_order_id = $1::uuid`,
      [orderId, header.warehouse_id, header.completed_at],
    );

    const missingOutMov = outputChecks.some(
      (o) => Number(o.base_quantity) > 0 && !o.stock_movement_id,
    );
    if (missingOutMov) {
      blockers.push("بعض نواتج التشغيلة لا تملك حركة مخزون موثقة ولا يمكن عكسها بأمان");
    }

    for (const o of outputChecks) {
      if (o.has_downstream) {
        blockers.push(
          `تم تسجيل حركات مخزنية لاحقة على الناتج (${o.product_name ?? o.product_id}) بعد ترحيل التشغيلة`,
        );
        break;
      }
      if (
        o.batch_id &&
        (Number(o.batch_used_cnt) > 0 ||
          Number(o.batch_qty ?? 0) + 0.0005 < Number(o.base_quantity))
      ) {
        blockers.push(
          `تم صرف أو بيع أو تخصيص جزء من دفعة الناتج (${o.batch_number ?? o.batch_id}) بعد الترحيل`,
        );
        break;
      }
    }

    const { rows: outputStockSums } = await tx.query<{
      product_id: string;
      product_name: string | null;
      required_qty: string;
      available_qty: string;
    }>(
      `SELECT o.product_id::text,
              coalesce(p.name_ar, p.name) AS product_name,
              sum(o.base_quantity)::text AS required_qty,
              coalesce(inv.quantity, 0)::text AS available_qty
         FROM public.production_order_outputs o
         JOIN public.products p ON p.id = o.product_id
         LEFT JOIN public.inventory inv
           ON inv.product_id = o.product_id
          AND inv.warehouse_id = $2::uuid
          AND inv.owner_type = 'COMPANY'
          AND inv.owner_id IS NULL
        WHERE o.production_order_id = $1::uuid
        GROUP BY o.product_id, coalesce(p.name_ar, p.name), inv.quantity`,
      [orderId, header.warehouse_id],
    );
    for (const row of outputStockSums) {
      if (Number(row.available_qty) + 0.0005 < Number(row.required_qty)) {
        blockers.push(
          `الرصيد المتاح في المستودع للناتج (${row.product_name ?? row.product_id}) أقل من الكمية المنتجة ولا يمكن عكسه`,
        );
        break;
      }
    }

    // ٣. فحص سلامة المواد الخام وحركاتها ودفعاتها
    const { rows: missingMatMov } = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
         FROM public.production_order_materials m
        WHERE m.production_order_id = $1::uuid
          AND m.base_quantity > 0
          AND m.stock_movement_id IS NULL`,
      [orderId],
    );
    if (Number(missingMatMov[0]?.cnt ?? 0) > 0) {
      blockers.push("بعض المواد المصروفة في التشغيلة لا تملك حركة مخزون موثقة");
    }

    // ٤. فحص المصروفات والتكاليف المباشرة المرتبطة
    const { rows: directCostConflicts } = await tx.query<{
      reference: string | null;
      status: string;
      shared_count: string;
      external_payment_count: string;
    }>(
      `SELECT DISTINCT ee.reference,
              ee.status::text AS status,
              (SELECT count(*)
                 FROM public.production_order_cost_allocations pa2
                 JOIN public.production_orders po2 ON po2.id = pa2.production_order_id
                WHERE pa2.expense_entry_id = ee.id
                  AND pa2.production_order_id <> $1::uuid
                  AND po2.status <> 'REVERSED')::text AS shared_count,
              (SELECT count(*)
                 FROM public.expense_payments ep
                WHERE ep.entry_id = ee.id)::text AS external_payment_count
         FROM public.production_order_cost_allocations ca
         JOIN public.expense_entries ee ON ee.id = ca.expense_entry_id
        WHERE ca.production_order_id = $1::uuid
          AND EXISTS (
            SELECT 1 FROM public.journal_entries dcje
             WHERE dcje.source_type = 'production_direct_cost_payment'
               AND dcje.source_id = ee.id
               AND dcje.status <> 'REVERSED'
          )`,
      [orderId],
    );
    for (const dc of directCostConflicts) {
      if (Number(dc.shared_count) > 0) {
        blockers.push(
          `التكلفة المباشرة (${dc.reference ?? ""}) محمّلة أيضاً على تشغيلة إنتاج أخرى ولا يمكن تعديلها من هنا`,
        );
        break;
      }
      if (Number(dc.external_payment_count) > 0) {
        blockers.push(`التكلفة المباشرة (${dc.reference ?? ""}) تحتوي على سندات سداد خارجية`);
        break;
      }
      if (["REVERSED", "CANCELLED"].includes(dc.status)) {
        blockers.push(`التكلفة المباشرة (${dc.reference ?? ""}) معكوسة أو ملغاة`);
        break;
      }
    }

    const { rows: badExtExpenses } = await tx.query<{ reference: string | null }>(
      `SELECT ee.reference
         FROM public.production_order_cost_allocations ca
         JOIN public.expense_entries ee ON ee.id = ca.expense_entry_id
        WHERE ca.production_order_id = $1::uuid
          AND ee.status::text IN ('REVERSED', 'CANCELLED')
        LIMIT 1`,
      [orderId],
    );
    if (badExtExpenses[0]) {
      blockers.push(
        `المصروف المحمّل (${badExtExpenses[0].reference ?? ""}) معكوس أو ملغى ولا يمكن إعادة تحميله`,
      );
    }

    return blockers;
  }

  async findAllOrderJournalEntriesToReverse(tx: PoolClient, orderId: string) {
    const { rows } = await tx.query<{
      id: string;
      entry_date: string;
      source_type: string | null;
      source_id: string | null;
    }>(
      `SELECT je.id::text, je.entry_date::text, je.source_type, je.source_id::text, je.created_at
         FROM public.journal_entries je
        WHERE je.status = 'POSTED'
          AND je.reverses_id IS NULL
          AND (
            (je.source_type IN ('production_order', 'production_material_issue', 'production_completion')
             AND je.source_id = $1::uuid)
            OR je.id IN (
                 SELECT ca.journal_entry_id
                   FROM public.production_order_cost_allocations ca
                  WHERE ca.production_order_id = $1::uuid
                    AND ca.journal_entry_id IS NOT NULL
               )
            OR (je.source_type = 'production_expense_allocation'
                AND je.source_id IN (
                  SELECT ca.id FROM public.production_order_cost_allocations ca WHERE ca.production_order_id = $1::uuid
                ))
          )
        ORDER BY je.created_at DESC, je.id DESC`,
      [orderId],
    );
    return rows;
  }

  async findInlineDirectCostEntries(tx: PoolClient, orderId: string) {
    const { rows } = await tx.query<{
      expense_entry_id: string;
      reference: string | null;
      je_id: string;
      je_date: string;
    }>(
      `SELECT DISTINCT ee.id::text AS expense_entry_id,
              ee.reference,
              dcje.id::text AS je_id,
              dcje.entry_date::text AS je_date
         FROM public.production_order_cost_allocations ca
         JOIN public.expense_entries ee ON ee.id = ca.expense_entry_id
         JOIN public.journal_entries dcje
           ON dcje.source_type = 'production_direct_cost_payment'
          AND dcje.source_id = ee.id
          AND dcje.status = 'POSTED'
          AND dcje.reverses_id IS NULL
        WHERE ca.production_order_id = $1::uuid`,
      [orderId],
    );
    return rows;
  }

  async markProductionMovementsSuperseded(
    tx: PoolClient,
    orderId: string,
    movementIds: string[],
  ): Promise<void> {
    if (movementIds.length === 0) return;
    await tx.query("SELECT set_config('app.stock_engine', 'on', true)");
    try {
      await tx.query(
        `UPDATE public.stock_movements
            SET source_type = 'production_order_superseded'
          WHERE id = ANY($1::uuid[])
            AND source_type IN ('production_material', 'production_output')`,
        [movementIds],
      );
      await tx.query(
        `UPDATE public.stock_movements
            SET production_order_id = coalesce(production_order_id, $1::uuid)
          WHERE id = ANY($2::uuid[])`,
        [orderId, movementIds],
      );
    } finally {
      await tx.query("SELECT set_config('app.stock_engine', 'off', true)");
    }
  }

  async restoreBatchesAndDeleteOrderDetails(tx: PoolClient, orderId: string): Promise<void> {
    // ١. استرجاع دفعات المواد المستهلكة
    const { rows: matBatchAllocs } = await tx.query<{ batch_id: string; base_quantity: string }>(
      `SELECT a.batch_id::text, a.base_quantity::text
         FROM public.production_order_batch_allocations a
         JOIN public.production_order_materials m ON m.id = a.material_id
         JOIN public.product_batches pb ON pb.id = a.batch_id
        WHERE m.production_order_id = $1::uuid
        FOR UPDATE OF pb`,
      [orderId],
    );
    for (const alloc of matBatchAllocs) {
      await tx.query(
        `UPDATE public.product_batches
            SET quantity = round(quantity + $2::numeric, 3),
                updated_at = now()
          WHERE id = $1::uuid`,
        [alloc.batch_id, alloc.base_quantity],
      );
    }

    // ٢. خصم دفعات النواتج المنتجة مسبقاً
    const { rows: outBatches } = await tx.query<{ batch_id: string; base_quantity: string }>(
      `SELECT o.batch_id::text, o.base_quantity::text
         FROM public.production_order_outputs o
         JOIN public.product_batches pb ON pb.id = o.batch_id
        WHERE o.production_order_id = $1::uuid
          AND o.batch_id IS NOT NULL
        FOR UPDATE OF pb`,
      [orderId],
    );
    for (const ob of outBatches) {
      await tx.query(
        `UPDATE public.product_batches
            SET quantity = GREATEST(0, round(quantity - $2::numeric, 3)),
                updated_at = now()
          WHERE id = $1::uuid`,
        [ob.batch_id, ob.base_quantity],
      );
    }

    // ٣. حذف السطور والتخصيصات تحت الحارس المعاملاتي
    await tx.query(
      `DELETE FROM public.production_order_batch_allocations a
        USING public.production_order_materials m
        WHERE a.material_id = m.id
          AND m.production_order_id = $1::uuid`,
      [orderId],
    );
    await tx.query(
      "DELETE FROM public.production_order_cost_allocations WHERE production_order_id = $1::uuid",
      [orderId],
    );
    await tx.query(
      "DELETE FROM public.production_order_losses WHERE production_order_id = $1::uuid",
      [orderId],
    );
    await tx.query(
      "DELETE FROM public.production_order_materials WHERE production_order_id = $1::uuid",
      [orderId],
    );
    await tx.query(
      "DELETE FROM public.production_order_outputs WHERE production_order_id = $1::uuid",
      [orderId],
    );
  }

  /**
   * استرجاع دفعات المواد المستهلكة وخصم دفعات النواتج المنتجة عند عكس أمر إنتاج بالكامل،
   * مع الاحتفاظ بسجلات المواد والمخرجات والتخصيصات لأغراض التدقيق.
   */
  async restoreBatchesForReversal(tx: PoolClient, orderId: string): Promise<void> {
    const { rows: matBatchAllocs } = await tx.query<{ batch_id: string; base_quantity: string }>(
      `SELECT a.batch_id::text, a.base_quantity::text
         FROM public.production_order_batch_allocations a
         JOIN public.production_order_materials m ON m.id = a.material_id
         JOIN public.product_batches pb ON pb.id = a.batch_id
        WHERE m.production_order_id = $1::uuid
        FOR UPDATE OF pb`,
      [orderId],
    );
    for (const alloc of matBatchAllocs) {
      await tx.query(
        `UPDATE public.product_batches
            SET quantity = round(quantity + $2::numeric, 3),
                updated_at = now()
          WHERE id = $1::uuid`,
        [alloc.batch_id, alloc.base_quantity],
      );
    }

    const { rows: outBatches } = await tx.query<{ batch_id: string; base_quantity: string }>(
      `SELECT o.batch_id::text, o.base_quantity::text
         FROM public.production_order_outputs o
         JOIN public.product_batches pb ON pb.id = o.batch_id
        WHERE o.production_order_id = $1::uuid
          AND o.batch_id IS NOT NULL
        FOR UPDATE OF pb`,
      [orderId],
    );
    for (const ob of outBatches) {
      await tx.query(
        `UPDATE public.product_batches
            SET quantity = GREATEST(0, round(quantity - $2::numeric, 3)),
                updated_at = now()
          WHERE id = $1::uuid`,
        [ob.batch_id, ob.base_quantity],
      );
    }
  }

  async markDirectCostExpensesReversed(tx: PoolClient, expenseEntryIds: string[]): Promise<void> {
    if (expenseEntryIds.length === 0) return;
    await tx.query(
      `UPDATE public.expense_entries
          SET status = 'REVERSED'::public.expense_status,
              paid_amount = 0,
              updated_at = now()
        WHERE id = ANY($1::uuid[])`,
      [expenseEntryIds],
    );
  }

  async updateOrderHeaderForEdit(
    tx: PoolClient,
    args: {
      orderId: string;
      warehouseId: string;
      costCenterId: string | null;
      productionDate: string;
      notes: string | null;
      revisionCount: number;
      editedBy: string;
      editReason: string;
    },
  ): Promise<void> {
    await tx.query(
      `UPDATE public.production_orders
          SET warehouse_id = $2::uuid,
              cost_center_id = $3::uuid,
              production_date = $4::date,
              notes = $5,
              revision_count = $6::int,
              last_edited_at = now(),
              last_edited_by = $7::uuid,
              last_edit_reason = $8,
              updated_at = now()
        WHERE id = $1::uuid`,
      [
        args.orderId,
        args.warehouseId,
        args.costCenterId,
        args.productionDate,
        args.notes,
        args.revisionCount,
        args.editedBy,
        args.editReason,
      ],
    );
  }

  async insertOrderRevision(
    tx: PoolClient,
    args: {
      documentId: string;
      documentNumber: string;
      revisionNumber: number;
      editReason: string;
      editedBy: string;
      beforeSnapshot: Record<string, unknown>;
      afterSnapshot: Record<string, unknown>;
      reversedJournalEntryId: string | null;
      newJournalEntryId: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.invoice_revisions
         (document_type, document_id, document_number, revision_number, edit_reason, edited_by,
          before_snapshot, after_snapshot, reversed_journal_entry_id, new_journal_entry_id)
       VALUES ('production_order', $1::uuid, $2, $3::int, $4, $5::uuid, $6::jsonb, $7::jsonb, $8::uuid, $9::uuid)
       RETURNING id::text AS id`,
      [
        args.documentId,
        args.documentNumber,
        args.revisionNumber,
        args.editReason,
        args.editedBy,
        JSON.stringify(args.beforeSnapshot),
        JSON.stringify(args.afterSnapshot),
        args.reversedJournalEntryId,
        args.newJournalEntryId,
      ],
    );
    return rows[0].id;
  }

  async getOrderRevisions(tx: PoolClient, orderId: string) {
    const { rows } = await tx.query<{
      id: string;
      document_type: string;
      document_id: string;
      document_number: string;
      revision_number: number;
      edit_reason: string;
      edited_by: string | null;
      edited_by_name: string | null;
      edited_at: string;
      before_snapshot: Record<string, unknown>;
      after_snapshot: Record<string, unknown>;
      reversed_journal_entry_id: string | null;
      new_journal_entry_id: string | null;
    }>(
      `SELECT r.id::text,
              r.document_type,
              r.document_id::text,
              r.document_number,
              r.revision_number,
              r.edit_reason,
              r.edited_by::text,
              coalesce(nullif(trim(p.full_name), ''), r.edited_by::text) AS edited_by_name,
              r.edited_at::text,
              r.before_snapshot,
              r.after_snapshot,
              r.reversed_journal_entry_id::text,
              r.new_journal_entry_id::text
         FROM public.invoice_revisions r
         LEFT JOIN public.profiles p ON p.id = r.edited_by
        WHERE r.document_type = 'production_order'
          AND r.document_id = $1::uuid
        ORDER BY r.revision_number DESC`,
      [orderId],
    );
    return rows;
  }
}
