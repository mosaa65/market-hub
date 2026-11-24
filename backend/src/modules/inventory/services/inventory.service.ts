import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "@/core/database/transaction-runner";
import { ServerSession } from "@/core/auth/session-context";
import { AuthorizationError, BusinessRuleError } from "@/core/errors/domain-error";
import { IdentityRepository } from "@/modules/identity/infrastructure/identity.repository";
import { StockEngine } from "@/modules/stock/domain/stock-engine";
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
  ) { }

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
}
