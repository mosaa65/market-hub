import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";

@Injectable()
export class CustodyRepository {
  async nextCustodyReceiptNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('custody_receipt') AS n",
    );
    return rows[0].n;
  }

  async insertCustodyMovement(
    tx: PoolClient,
    m: {
      customerId: string;
      warehouseId: string;
      itemId: string;
      movementType: string;
      bags: number;
      kg: number;
      referenceNumber: string;
      notes: string | null;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.customer_custody_movements
         (customer_id, warehouse_id, item_id, movement_type, bags, quantity_kg, reference_no, notes, created_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::numeric, $6::numeric, $7, $8, $9::uuid)
       RETURNING id::text AS id`,
      [
        m.customerId,
        m.warehouseId,
        m.itemId,
        m.movementType,
        String(m.bags),
        String(m.kg),
        m.referenceNumber,
        m.notes,
        m.createdBy,
      ],
    );
    return rows[0].id;
  }

  async lockCustodyBalance(
    tx: PoolClient,
    customerId: string,
    itemId: string,
  ): Promise<number> {
    const { rows } = await tx.query<{ balance_kg: string | null }>(
      `SELECT coalesce(sum(
         case when movement_type in ('INTAKE', 'OUTPUT') then quantity_kg
              when movement_type in ('MILLING_INPUT', 'DELIVERY') then -quantity_kg
              else 0 end
       ), 0)::text as balance_kg
       FROM public.customer_custody_movements
       WHERE customer_id = $1::uuid AND item_id = $2::uuid`,
      [customerId, itemId],
    );
    return rows[0]?.balance_kg ? Number(rows[0].balance_kg) : 0;
  }
}
