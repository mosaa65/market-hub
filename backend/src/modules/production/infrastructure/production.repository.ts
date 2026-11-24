import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";

export interface ProductionOrderRow {
  id: string;
  order_number: string;
  status: string;
  warehouse_id: string;
  total_cost: string;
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
    await tx.query(
      `INSERT INTO public.production_order_materials
         (order_id, product_id, quantity, unit_cost, total_cost)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4::numeric, $5::numeric)`,
      [m.orderId, m.productId, String(m.quantity), String(m.unitCost), String(m.totalCost)],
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
    await tx.query(
      `INSERT INTO public.production_order_outputs
         (order_id, product_id, quantity, unit_cost, total_cost, batch_number)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4::numeric, $5::numeric, $6)`,
      [
        out.orderId,
        out.productId,
        String(out.quantity),
        String(out.unitCost),
        String(out.totalCost),
        out.batchNumber,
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

  async updateOrderPosted(tx: PoolClient, orderId: string, totalCost: number): Promise<void> {
    await tx.query(
      "UPDATE public.production_orders SET status = 'COMPLETED', total_cost = $2::numeric, updated_at = now() WHERE id = $1::uuid",
      [orderId, String(totalCost)],
    );
  }
}
