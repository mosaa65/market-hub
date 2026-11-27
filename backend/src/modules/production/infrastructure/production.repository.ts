import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";

export interface ProductionOrderRow {
  id: string;
  order_number: string;
  status: string;
  warehouse_id: string;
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

  async insertProductionMaterial(
    tx: PoolClient,
    m: {
      orderId: string;
      productId: string;
      quantity: number;
      unitCost: number;
      totalCost: number;
    },
  ): Promise<void> {
    // جلب inventory_account_code من دالة قاعدة البيانات بناءً على item_class للمنتج
    const { rows: productRows } = await tx.query<{ item_class: string }>(
      `SELECT COALESCE(item_class, 'FINISHED_GOOD') AS item_class
         FROM public.products WHERE id = $1::uuid`,
      [m.productId],
    );
    const itemClass = productRows[0]?.item_class ?? "FINISHED_GOOD";

    const { rows: codeRows } = await tx.query<{ code: string }>(
      `SELECT public.production_inventory_account_code($1::public.item_class) AS code`,
      [itemClass],
    );
    const inventoryAccountCode = codeRows[0]?.code ?? "1313";

    await tx.query(
      // عقد القاعدة: base_quantity > 0 و uom_conversion_factor > 0 إلزاميان.
      // المواد تُدخل بالوحدة الأساس في هذا المسار (factor = 1)؛ مسارات الوحدات البديلة تُمرر factor صريحاً لاحقاً.
      `INSERT INTO public.production_order_materials
         (production_order_id, product_id, entered_quantity, base_quantity,
          uom_conversion_factor, unit_cost, total_cost, inventory_account_code)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $3::numeric, 1, $4::numeric, $5::numeric, $6)`,
      [m.orderId, m.productId, String(m.quantity), String(m.unitCost), String(m.totalCost), inventoryAccountCode],
    );
  }

  async insertProductionOutput(
    tx: PoolClient,
    out: {
      orderId: string;
      productId: string;
      quantity: number;
      unitCost: number;
      totalCost: number;
      batchNumber: string | null;
    },
  ): Promise<void> {
    // جلب inventory_account_code من دالة قاعدة البيانات بناءً على item_class للمنتج
    const { rows: productRows } = await tx.query<{ item_class: string }>(
      `SELECT COALESCE(item_class, 'FINISHED_GOOD') AS item_class
         FROM public.products WHERE id = $1::uuid`,
      [out.productId],
    );
    const itemClass = productRows[0]?.item_class ?? "FINISHED_GOOD";

    const { rows: codeRows } = await tx.query<{ code: string }>(
      `SELECT public.production_inventory_account_code($1::public.item_class) AS code`,
      [itemClass],
    );
    const inventoryAccountCode = codeRows[0]?.code ?? "1313";

    await tx.query(
      // عقد القاعدة: base_quantity > 0 و uom_conversion_factor > 0 إلزاميان (factor = 1 للوحدة الأساس).
      `INSERT INTO public.production_order_outputs
         (production_order_id, product_id, entered_quantity, base_quantity,
          uom_conversion_factor, unit_cost, allocated_cost, batch_number, inventory_account_code)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $3::numeric, 1, $4::numeric, $5::numeric, $6, $7)`,
      [
        out.orderId,
        out.productId,
        String(out.quantity),
        String(out.unitCost),
        String(out.totalCost),
        out.batchNumber,
        inventoryAccountCode,
      ],
    );
  }

  async lockProductionOrder(tx: PoolClient, orderId: string): Promise<ProductionOrderRow | null> {
    const { rows } = await tx.query<ProductionOrderRow>(
      `SELECT id::text, order_number, status, warehouse_id::text, coalesce(total_cost, 0)::text AS total_cost
         FROM public.production_orders WHERE id = $1::uuid FOR UPDATE`,
      [orderId],
    );
    return rows[0] ?? null;
  }

  async loadOrderMaterials(tx: PoolClient, orderId: string): Promise<ProductionMaterialRow[]> {
    const { rows } = await tx.query<ProductionMaterialRow>(
      `SELECT product_id::text, entered_quantity::text AS quantity
         FROM public.production_order_materials
        WHERE production_order_id = $1::uuid AND entered_quantity > 0
        ORDER BY id`,
      [orderId],
    );
    return rows;
  }

  async loadOrderOutputs(tx: PoolClient, orderId: string): Promise<ProductionOutputRow[]> {
    const { rows } = await tx.query<ProductionOutputRow>(
      `SELECT product_id::text, entered_quantity::text AS quantity
         FROM public.production_order_outputs
        WHERE production_order_id = $1::uuid AND entered_quantity > 0
        ORDER BY id`,
      [orderId],
    );
    return rows;
  }

  /** القيد المحاسبي المرحل المرتبط بأمر الإنتاج (إن وجد) */
  async findOrderJournalEntry(tx: PoolClient, orderId: string): Promise<string | null> {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id::text FROM public.journal_entries
        WHERE source_type = 'production_order' AND source_id = $1::uuid
          AND status = 'POSTED' AND reverses_id IS NULL
        ORDER BY created_at DESC LIMIT 1`,
      [orderId],
    );
    return rows[0]?.id ?? null;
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

  async updateOrderPosted(tx: PoolClient, orderId: string, totalCost: number): Promise<void> {
    await tx.query(
      // عقد القاعدة: POSTED يتطلب completed_at (production_orders_posted_has_completion)
      "UPDATE public.production_orders SET status = 'POSTED', completed_at = now(), total_cost = $2::numeric, updated_at = now() WHERE id = $1::uuid",
      [orderId, String(totalCost)],
    );
  }
}
