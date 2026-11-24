import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "@/core/database/transaction-runner";
import { ServerSession } from "@/core/auth/session-context";
import { AuthorizationError, BusinessRuleError, NotFoundError } from "@/core/errors/domain-error";
import { IdentityRepository } from "@/modules/identity/infrastructure/identity.repository";
import { StockEngine } from "@/modules/stock/domain/stock-engine";
import { StockRepository, roundN } from "@/modules/stock/infrastructure/stock.repository";
import { AccountingService } from "@/modules/accounting/services/accounting.service";
import { ProductionRepository } from "../infrastructure/production.repository";
import { CreateProductionOrderDto, ReverseProductionOrderDto } from "../dto/production.dto";

@Injectable()
export class ProductionService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly productionRepo: ProductionRepository,
    private readonly stockRepo: StockRepository,
    private readonly stockEngine: StockEngine,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
  ) {}

  private async assertProductionRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "warehouse", "accountant"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بإجراء أوامر الإنتاج والتصنيع");
  }

  async createAndPostProductionOrder(
    session: ServerSession,
    input: CreateProductionOrderDto,
  ): Promise<{ orderId: string; orderNumber: string; totalCost: number }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertProductionRole(session, tx);

      const todayStr = new Date().toISOString().slice(0, 10);
      const productionDate = input.productionDate ?? todayStr;
      const orderNumber = await this.productionRepo.nextProductionOrderNumber(tx);

      const orderId = await this.productionRepo.insertProductionOrder(tx, {
        orderNumber,
        warehouseId: input.warehouseId,
        costCenterId: input.costCenterId ?? null,
        productionDate,
        notes: input.notes ?? null,
        createdBy: session.userId,
      });

      // 1. صرف المواد الخام واحتساب تكلفتها الفعلية
      let totalMaterialCost = 0;
      for (const mat of input.materials) {
        const unitCost =
          (await this.stockRepo.productCostPrice(tx, mat.product_id, input.warehouseId)) ?? 0;
        const lineCost = roundN(mat.quantity * unitCost, 2);
        totalMaterialCost = roundN(totalMaterialCost + lineCost, 2);

        await this.productionRepo.insertProductionMaterial(tx, {
          orderId,
          productId: mat.product_id,
          quantity: mat.quantity,
          unitCost,
          totalCost: lineCost,
        });

        // خروج المادة الخام من المخزون
        await this.stockEngine.postStockDelta(tx, {
          productId: mat.product_id,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -mat.quantity,
          unitCost,
          movementKind: "PRODUCTION",
          sourceType: "production_order",
          sourceId: orderId,
          note: `صرف خامات لأمر إنتاج ${orderNumber}`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }

      // 2. توزيع التكلفة على المخرجات وتوريدها للمخزون
      const totalOutputQty = input.outputs.reduce((acc, out) => acc + out.quantity, 0);
      for (const out of input.outputs) {
        // توزيع نسبي للتكلفة بناءً على الكمية المنتجة
        const share = totalOutputQty > 0 ? out.quantity / totalOutputQty : 0;
        const lineTotalCost = roundN(totalMaterialCost * share, 2);
        const unitCost = out.quantity > 0 ? roundN(lineTotalCost / out.quantity, 4) : 0;

        await this.productionRepo.insertProductionOutput(tx, {
          orderId,
          productId: out.product_id,
          quantity: out.quantity,
          unitCost,
          totalCost: lineTotalCost,
          batchNumber: out.batch_number ?? null,
        });

        // توريد المنتج التام إلى المخزون مع التكلفة الجديدة
        await this.stockEngine.postStockDelta(tx, {
          productId: out.product_id,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: out.quantity,
          unitCost,
          movementKind: "PRODUCTION",
          sourceType: "production_order",
          sourceId: orderId,
          note: `إنتاج تام من أمر إنتاج ${orderNumber}`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }

      await this.productionRepo.updateOrderPosted(tx, orderId, totalMaterialCost);

      // 3. القيد المحاسبي المتوازن: Dr بضاعة تامة الصنع 1315 / Cr خامات أولية 1312
      if (totalMaterialCost > 0) {
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `إقفال أمر إنتاج ${orderNumber}`,
          entryDate: productionDate,
          sourceType: "production_order",
          sourceId: orderId,
          isSystem: true,
          lines: [
            {
              account_code: "1315",
              debit: totalMaterialCost,
              memo: `إنتاج تام أمر ${orderNumber}`,
            },
            {
              account_code: "1312",
              credit: totalMaterialCost,
              memo: `خامات مستهلكة أمر ${orderNumber}`,
            },
          ],
        });
      }

      return { orderId, orderNumber, totalCost: totalMaterialCost };
    });
  }

  async reverseProductionOrder(
    session: ServerSession,
    input: ReverseProductionOrderDto,
  ): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertProductionRole(session, tx);

      const order = await this.productionRepo.lockProductionOrder(tx, input.orderId);
      if (!order) throw new NotFoundError("production order", input.orderId);
      if (order.status !== "COMPLETED") {
        throw new BusinessRuleError(`لا يمكن عكس أمر إنتاج حالته الحالية: ${order.status}`);
      }

      await tx.query(
        "UPDATE public.production_orders SET status = 'REVERSED', notes = coalesce(notes, '') || ' [عكس: ' || $2 || ']', updated_at = now() WHERE id = $1::uuid",
        [input.orderId, input.reason],
      );

      return { ok: true };
    });
  }
}
