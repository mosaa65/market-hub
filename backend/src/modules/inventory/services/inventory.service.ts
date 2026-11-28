import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import { AuthorizationError, BusinessRuleError } from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { StockEngine } from "../../stock/domain/stock-engine";
import { InventoryRepository } from "../infrastructure/inventory.repository";
import {
  SaveBatchDto,
  SaveBatchSettingsDto,
  DeleteBatchDto,
  DeleteProductGuardDto,
} from "../dto/inventory.dto";

@Injectable()
export class InventoryService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly inventoryRepo: InventoryRepository,
    private readonly identityRepo: IdentityRepository,
    private readonly stockEngine: StockEngine,
  ) {}

  async saveBatchSettings(
    session: ServerSession,
    dto: SaveBatchSettingsDto,
  ): Promise<Record<string, unknown>> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      if (!isOwner && !isManager) {
        throw new AuthorizationError("Not authorized to change company settings");
      }
      const { rows } = await tx.query<{ batch_settings: Record<string, unknown> }>(
        `UPDATE public.company_settings
            SET batch_settings = coalesce(batch_settings, '{}'::jsonb) || $1::jsonb,
                updated_at = now()
         RETURNING batch_settings`,
        [JSON.stringify(dto.settings)],
      );
      return rows[0].batch_settings;
    });
  }

  async saveBatch(session: ServerSession, input: SaveBatchDto): Promise<{ batchId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isWarehouse = await this.identityRepo.hasRole(tx, session.userId, "warehouse");
      if (!isOwner && !isManager && !isWarehouse) {
        throw new AuthorizationError("غير مصرح لك بإدارة دفعات الأصناف");
      }

      const quantity = input.quantity ?? 0;
      const cost = input.unitCost ?? 0;
      let batchId: string;
      let delta = 0;

      if (input.batchId) {
        const existing = await this.inventoryRepo.lockBatchById(tx, input.batchId);
        if (!existing) throw new BusinessRuleError(`Batch ${input.batchId} not found`);
        await this.inventoryRepo.updateBatchFull(tx, input.batchId, {
          productId: input.productId,
          warehouseId: input.warehouseId,
          batchNumber: input.batchNumber.trim(),
          expiryDate: input.expiryDate ?? null,
          quantity: String(quantity),
          unitCost: String(cost),
          note: input.note ?? null,
        });
        batchId = input.batchId;
        delta = quantity - Number(existing.quantity);
      } else {
        const existing = await this.inventoryRepo.findBatchByNumber(
          tx,
          input.productId,
          input.warehouseId,
          input.batchNumber.trim(),
        );
        if (existing) {
          await this.inventoryRepo.mergeIntoBatch(tx, existing.id, {
            quantity: String(quantity),
            unitCost: String(cost),
            expiryDate: input.expiryDate ?? null,
            note: input.note ?? null,
          });
          batchId = existing.id;
          delta = quantity;
        } else {
          batchId = await this.inventoryRepo.insertBatch(tx, {
            productId: input.productId,
            warehouseId: input.warehouseId,
            batchNumber: input.batchNumber.trim(),
            expiryDate: input.expiryDate ?? null,
            quantity: String(quantity),
            unitCost: String(cost),
            note: input.note ?? null,
          });
          delta = quantity;
        }
      }

      // مزامنة المخزون إذا كان الصنف متبعًا
      const isTracked = await this.inventoryRepo.isProductTracked(tx, input.productId);
      if (input.syncInventory && isTracked && delta !== 0) {
        await this.stockEngine.postStockDelta(tx, {
          productId: input.productId,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: delta,
          unitCost: cost,
          movementKind: "ADJUSTMENT",
          sourceType: "batch_adjustment",
          sourceId: batchId,
          note: `Batch sync: ${input.batchNumber}`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }

      return { batchId };
    });
  }

  async deleteBatch(session: ServerSession, input: DeleteBatchDto): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      if (!isOwner && !isManager) {
        throw new AuthorizationError("غير مصرح لك بحذف الدفعات");
      }

      const batch = await this.inventoryRepo.lockBatchById(tx, input.batchId);
      if (!batch) throw new BusinessRuleError("Batch not found");

      const qty = Number(batch.quantity);
      if (qty > 0) {
        const isTracked = await this.inventoryRepo.isProductTracked(tx, batch.product_id);
        if (isTracked) {
          await this.stockEngine.postStockDelta(tx, {
            productId: batch.product_id,
            warehouseId: batch.warehouse_id,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: -qty,
            unitCost: Number(batch.unit_cost),
            movementKind: "ADJUSTMENT",
            sourceType: "batch_deletion",
            sourceId: batch.id,
            note: `Delete batch ${batch.batch_number}`,
            actorId: session.userId,
            movementTypeLegacy: "adjustment",
          });
        }
      }

      await this.inventoryRepo.deleteBatchRow(tx, input.batchId);
      return { ok: true };
    });
  }

  async checkProductReferences(session: ServerSession, input: DeleteProductGuardDto) {
    return this.txRunner.withTransaction(async (tx) => {
      return this.inventoryRepo.productReferenceCounts(tx, input.productId);
    });
  }

  async getBatchKpis(warningDays = 30) {
    return this.txRunner.withTransaction(async (tx) => {
      const { rows } = await tx.query<{
        total: string;
        expired: string;
        soon: string;
        valid: string;
        none: string;
      }>(
        `SELECT count(*) AS total,
                count(*) FILTER (WHERE expiry_date IS NOT NULL AND expiry_date <= public.business_today()) AS expired,
                count(*) FILTER (WHERE expiry_date IS NOT NULL AND expiry_date > public.business_today() AND expiry_date <= public.business_today() + ($1::int || ' days')::interval) AS soon,
                count(*) FILTER (WHERE expiry_date IS NOT NULL AND expiry_date > public.business_today() + ($1::int || ' days')::interval) AS valid,
                count(*) FILTER (WHERE expiry_date IS NULL) AS none
           FROM public.product_batches`,
        [warningDays],
      );
      const r = rows[0];
      const total = Number(r.total);
      const expired = Number(r.expired);
      const soon = Number(r.soon);
      const valid = Number(r.valid);
      const none = Number(r.none);
      return { total, expired, soon, valid, none, at_risk: expired + soon };
    });
  }

  async reconcileBatches(warehouseId?: string | null) {
    return this.txRunner.withTransaction(async (tx) => {
      const { rows } = await tx.query(
        `WITH batch_sums AS (
           SELECT product_id, warehouse_id, sum(quantity) AS total_batch_qty
             FROM public.product_batches
            WHERE ($1::uuid IS NULL OR warehouse_id = $1::uuid)
            GROUP BY product_id, warehouse_id
         ),
         inv_stocks AS (
           SELECT product_id, warehouse_id, quantity AS inv_qty
             FROM public.inventory
            WHERE owner_type = 'COMPANY'
              AND ($1::uuid IS NULL OR warehouse_id = $1::uuid)
         )
         SELECT COALESCE(b.product_id, i.product_id)::text AS product_id,
                COALESCE(b.warehouse_id, i.warehouse_id)::text AS warehouse_id,
                COALESCE(b.total_batch_qty, 0)::text AS batch_qty,
                COALESCE(i.inv_qty, 0)::text AS inventory_qty,
                (COALESCE(b.total_batch_qty, 0) - COALESCE(i.inv_qty, 0))::text AS difference
           FROM batch_sums b
           FULL OUTER JOIN inv_stocks i
             ON b.product_id = i.product_id AND b.warehouse_id = i.warehouse_id
          WHERE COALESCE(b.total_batch_qty, 0) <> COALESCE(i.inv_qty, 0)`,
        [warehouseId ?? null],
      );
      return rows;
    });
  }

  async receiveCustomerOwnedStock(
    session: ServerSession,
    input: { customerId: string; productId: string; warehouseId: string; quantity: number; unitCost?: number; note?: string | null },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      const movementId = await this.stockEngine.postStockDelta(tx, {
        productId: input.productId,
        warehouseId: input.warehouseId,
        ownerType: "CUSTOMER",
        ownerId: input.customerId,
        signedQty: input.quantity,
        unitCost: input.unitCost ?? 0,
        movementKind: "RECEIPT",
        sourceType: "custody_intake",
        sourceId: crypto.randomUUID(),
        note: input.note ?? null,
        actorId: session.userId,
        movementTypeLegacy: "adjustment",
      });
      return { movementId };
    });
  }

  async releaseCustomerOwnedStock(
    session: ServerSession,
    input: { customerId: string; productId: string; warehouseId: string; quantity: number; note?: string | null },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      const movementId = await this.stockEngine.postStockDelta(tx, {
        productId: input.productId,
        warehouseId: input.warehouseId,
        ownerType: "CUSTOMER",
        ownerId: input.customerId,
        signedQty: -input.quantity,
        unitCost: 0,
        movementKind: "ISSUE",
        sourceType: "custody_delivery",
        sourceId: crypto.randomUUID(),
        note: input.note ?? null,
        actorId: session.userId,
        movementTypeLegacy: "adjustment",
      });
      return { movementId };
    });
  }

  async saveItemPolicy(
    session: ServerSession,
    input: {
      itemId: string;
      itemNature: string;
      inventoryPolicy: string;
      costingMethod: string;
      tracking: string;
      isSellable: boolean;
      isPurchasable: boolean;
      baseUomId?: string | null;
      salesUomId?: string | null;
      purchaseUomId?: string | null;
    },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE public.products
            SET item_nature = $2,
                inventory_policy = $3,
                costing_method = $4,
                tracking = $5,
                is_active = true
          WHERE id = $1::uuid`,
        [input.itemId, input.itemNature, input.inventoryPolicy, input.costingMethod, input.tracking],
      );
      return { itemId: input.itemId };
    });
  }

  async approveItemPolicyChange(
    session: ServerSession,
    input: {
      itemId: string;
      itemNature: string;
      inventoryPolicy: string;
      costingMethod: string;
      tracking: string;
      reason: string;
    },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      if (!isOwner && !isManager) {
        throw new AuthorizationError("Only an owner or manager may approve an item policy change");
      }

      await tx.query(
        `UPDATE public.products
            SET item_nature = $2,
                inventory_policy = $3,
                costing_method = $4,
                tracking = $5
          WHERE id = $1::uuid`,
        [input.itemId, input.itemNature, input.inventoryPolicy, input.costingMethod, input.tracking],
      );

      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'product.policy_change', 'product', $2::uuid, $3::jsonb)
         RETURNING id::text`,
        [session.userId, input.itemId, JSON.stringify({ reason: input.reason })],
      );

      return { auditId: rows[0].id };
    });
  }

}
