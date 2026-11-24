import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";

export interface BatchRow {
  id: string;
  product_id: string;
  warehouse_id: string;
  batch_number: string;
  expiry_date: string | null;
  quantity: string;
  unit_cost: string;
  note: string | null;
}

@Injectable()
export class InventoryRepository {
  async isProductTracked(tx: PoolClient, productId: string): Promise<boolean> {
    const { rows } = await tx.query<{ policy: string | null }>(
      "SELECT public.item_effective_policy($1::uuid)::text AS policy",
      [productId],
    );
    return rows[0]?.policy === "TRACKED";
  }

  async lockBatchById(tx: PoolClient, batchId: string): Promise<BatchRow | null> {
    const { rows } = await tx.query<BatchRow>(
      "SELECT * FROM public.product_batches WHERE id = $1::uuid FOR UPDATE",
      [batchId],
    );
    return rows[0] ?? null;
  }

  async findBatchByNumber(
    tx: PoolClient,
    productId: string,
    warehouseId: string,
    batchNumber: string,
  ): Promise<BatchRow | null> {
    const { rows } = await tx.query<BatchRow>(
      `SELECT * FROM public.product_batches
        WHERE product_id = $1::uuid AND warehouse_id = $2::uuid AND batch_number = $3
        FOR UPDATE`,
      [productId, warehouseId, batchNumber],
    );
    return rows[0] ?? null;
  }

  async insertBatch(
    tx: PoolClient,
    b: {
      productId: string;
      warehouseId: string;
      batchNumber: string;
      expiryDate: string | null;
      quantity: string;
      unitCost: string;
      note: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.product_batches
         (product_id, warehouse_id, batch_number, expiry_date, quantity, unit_cost, note)
       VALUES ($1::uuid, $2::uuid, $3, $4::date, $5::numeric, $6::numeric, $7)
       RETURNING id::text AS id`,
      [b.productId, b.warehouseId, b.batchNumber, b.expiryDate, b.quantity, b.unitCost, b.note],
    );
    return rows[0].id;
  }

  async updateBatchFull(
    tx: PoolClient,
    batchId: string,
    b: {
      productId: string;
      warehouseId: string;
      batchNumber: string;
      expiryDate: string | null;
      quantity: string;
      unitCost: string;
      note: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `UPDATE public.product_batches
          SET product_id = $2::uuid, warehouse_id = $3::uuid, batch_number = $4,
              expiry_date = $5::date, quantity = $6::numeric, unit_cost = $7::numeric,
              note = $8, updated_at = now()
        WHERE id = $1::uuid`,
      [
        batchId,
        b.productId,
        b.warehouseId,
        b.batchNumber,
        b.expiryDate,
        b.quantity,
        b.unitCost,
        b.note,
      ],
    );
  }

  async mergeIntoBatch(
    tx: PoolClient,
    batchId: string,
    b: {
      quantity: string;
      unitCost: string;
      expiryDate: string | null;
      note: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `UPDATE public.product_batches
          SET quantity = quantity + $2::numeric,
              unit_cost = CASE WHEN $3::numeric > 0 THEN $3::numeric ELSE unit_cost END,
              expiry_date = COALESCE($4::date, expiry_date),
              note = COALESCE($5, note),
              updated_at = now()
        WHERE id = $1::uuid`,
      [batchId, b.quantity, b.unitCost, b.expiryDate, b.note],
    );
  }

  async deleteBatchRow(tx: PoolClient, batchId: string): Promise<void> {
    await tx.query("DELETE FROM public.product_batches WHERE id = $1::uuid", [batchId]);
  }

  async productReferenceCounts(tx: PoolClient, productId: string) {
    const { rows } = await tx.query<{
      sales_lines: number;
      purchase_lines: number;
      stock_movements: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM public.sales_invoice_lines WHERE product_id = $1::uuid) AS sales_lines,
         (SELECT count(*)::int FROM public.purchase_invoice_lines WHERE product_id = $1::uuid) AS purchase_lines,
         (SELECT count(*)::int FROM public.stock_movements WHERE product_id = $1::uuid) AS stock_movements`,
      [productId],
    );
    return rows[0] ?? { sales_lines: 0, purchase_lines: 0, stock_movements: 0 };
  }
}
