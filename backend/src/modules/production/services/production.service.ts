import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession } from "../../../core/auth/session-context";
import { AuthorizationError, BusinessRuleError, NotFoundError } from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { StockEngine } from "../../stock/domain/stock-engine";
import { StockRepository, roundN } from "../../stock/infrastructure/stock.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { ProductionRepository } from "../infrastructure/production.repository";
import {
  CreateProductionOrderDto,
  ReverseProductionOrderDto,
  SmartManufactureDto,
} from "../dto/production.dto";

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

      const todayStr = businessTodayKey();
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
          // B3: خروج المادة الخام للإنتاج = production_out (وليس «تسوية»).
          movementTypeLegacy: "production_out",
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
          // B3: توريد المنتج التام = production_in (وليس «تسوية»).
          movementTypeLegacy: "production_in",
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

      const reason = (input.reason ?? "").trim();
      if (reason.length < 3) {
        throw new BusinessRuleError("سبب العكس مطلوب (٣ أحرف على الأقل) لتوثيق إلغاء أمر الإنتاج");
      }

      const order = await this.productionRepo.lockProductionOrder(tx, input.orderId);
      if (!order) throw new NotFoundError("production order", input.orderId);
      // عقد القاعدة: العكس مسموح من POSTED فقط (لا DRAFT ولا REVERSED).
      if (order.status !== "POSTED") {
        throw new BusinessRuleError(
          `لا يمكن عكس أمر إنتاج حالته الحالية: ${order.status} — العكس مسموح من الحالة POSTED فقط`,
        );
      }

      // 1. عكس حركات المخزون: إعادة المواد إلى المخزون وسحب المخرجات منه.
      for (const mat of await this.productionRepo.loadOrderMaterials(tx, input.orderId)) {
        await this.stockEngine.postStockDelta(tx, {
          productId: mat.product_id,
          warehouseId: order.warehouse_id,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: Number(mat.quantity),
          unitCost: null,
          movementKind: "ADJUSTMENT",
          sourceType: "production_reversal",
          sourceId: input.orderId,
          note: `عكس أمر إنتاج ${order.order_number} — إعادة خامات`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }
      for (const out of await this.productionRepo.loadOrderOutputs(tx, input.orderId)) {
        await this.stockEngine.postStockDelta(tx, {
          productId: out.product_id,
          warehouseId: order.warehouse_id,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -Number(out.quantity),
          unitCost: null,
          movementKind: "ADJUSTMENT",
          sourceType: "production_reversal",
          sourceId: input.orderId,
          note: `عكس أمر إنتاج ${order.order_number} — سحب إنتاج تام`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }

      // 2. عكس القيد المحاسبي المرحل المرتبط (إن وجد).
      const journalEntryId = await this.productionRepo.findOrderJournalEntry(tx, input.orderId);
      if (journalEntryId) {
        await this.accountingService.reverseJournalEntryInner(tx, session, {
          entryId: journalEntryId,
          reason: `عكس أمر إنتاج ${order.order_number}: ${reason}`,
        });
      }

      // 3. تحديث الحالة مع أعمدة التدقيق الإلزامية (عقد القاعدة).
      await this.productionRepo.reverseOrderAudit(tx, input.orderId, reason, session.userId);

      return { ok: true };
    });
  }
}

/** B2: التصنيع الذكي — يستبدل RPC المحذوف smart_manufacture. */
@Injectable()
export class SmartManufactureService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly stockRepo: StockRepository,
    private readonly stockEngine: StockEngine,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
  ) {}

  private async assertProductionRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "warehouse", "production"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بتنفيذ التصنيع الذكي");
  }

  /** تحويل كمية من وحدة قياس إلى وحدة أساس الصنف (factor_to_base). */
  private async toBaseUnits(
    tx: PoolClient,
    productId: string,
    qty: number,
    uomId: string | null,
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
        `وحدة القياس غير معرفة لهذا الصنف — أضف معامل التحويل أو استخدم وحدة الأساس`,
      );
    }
    return roundN(qty * factor, 3);
  }

  async smartManufacture(
    session: ServerSession,
    input: SmartManufactureDto,
  ): Promise<{ ok: boolean; ref: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertProductionRole(session, tx);

      if (input.grainQty <= 0) {
        throw new BusinessRuleError("كمية القمح يجب أن تكون أكبر من صفر");
      }
      const outputs = input.outputs.filter((o) => Number(o.qty) > 0);
      if (outputs.length === 0) {
        throw new BusinessRuleError("أضف ناتجاً واحداً على الأقل (صنف + كمية)");
      }

      // تحويل كل الكميات إلى وحدات الأساس
      const grainQtyBase = await this.toBaseUnits(
        tx,
        input.grainItemId,
        input.grainQty,
        input.grainUomId ?? null,
      );
      const outputsBase: Array<{ itemId: string; qtyBase: number; cost: number }> = [];
      for (const o of outputs) {
        outputsBase.push({
          itemId: o.item_id,
          qtyBase: await this.toBaseUnits(tx, o.item_id, Number(o.qty), o.uom_id ?? null),
          cost: 0,
        });
      }

      // قفل تكلفة القمح لضمان التزامن وقراءة التكلفة قبل الصرف
      const before = await this.stockRepo.lockCostLayer(tx, {
        productId: input.grainItemId,
        warehouseId: input.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
      });
      const grainAvgCost =
        before.qty > 0
          ? roundN(before.value / before.qty, 4)
          : ((await this.stockRepo.productCostPrice(tx, input.grainItemId, input.warehouseId)) ??
            0);
      const totalGrainCost = roundN(grainAvgCost * grainQtyBase, 2);

      // 1. صرف القمح (production_out)
      await this.stockEngine.postStockDelta(tx, {
        productId: input.grainItemId,
        warehouseId: input.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: -grainQtyBase,
        unitCost: null,
        movementKind: "PRODUCTION",
        sourceType: "smart_manufacture",
        sourceId: null,
        note: `تصنيع ذكي — صرف حبوب — ${input.notes ?? ""}`,
        actorId: session.userId,
        movementTypeLegacy: "production_out",
      });

      // 2. توزيع التكلفة نسبياً وتوريد النواتج (production_in)
      const totalOutQty = outputsBase.reduce((s, o) => s + o.qtyBase, 0);
      if (totalOutQty <= 0) {
        throw new BusinessRuleError("مجموع النواتج بوحدة الأساس يجب أن يكون أكبر من صفر");
      }
      for (const o of outputsBase) {
        const share = o.qtyBase / totalOutQty;
        const lineCost = roundN(totalGrainCost * share, 2);
        o.cost = o.qtyBase > 0 ? roundN(lineCost / o.qtyBase, 4) : 0;
        await this.stockEngine.postStockDelta(tx, {
          productId: o.itemId,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: o.qtyBase,
          unitCost: o.cost,
          movementKind: "PRODUCTION",
          sourceType: "smart_manufacture",
          sourceId: null,
          note: `تصنيع ذكي — ناتج تام — ${input.notes ?? ""}`,
          actorId: session.userId,
          movementTypeLegacy: "production_in",
        });
      }

      // 3. قيد محاسبي متوازن: Dr بضاعة تامة الصنع 1315 / Cr خامات 1312
      if (totalGrainCost > 0) {
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `تصنيع ذكي — ${input.notes ?? "بدون ملاحظات"}`,
          sourceType: "smart_manufacture",
          sourceId: null,
          isSystem: true,
          lines: [
            {
              account_code: "1315",
              debit: totalGrainCost,
              memo: "إنتاج تام من التصنيع الذكي",
            },
            {
              account_code: "1312",
              credit: totalGrainCost,
              memo: "صرف خامات للتصنيع الذكي",
            },
          ],
        });
      }

      return { ok: true, ref: `SM-${Date.now()}` };
    });
  }
}
