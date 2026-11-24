import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "@/core/database/transaction-runner";
import { ServerSession } from "@/core/auth/session-context";
import { AuthorizationError, BusinessRuleError } from "@/core/errors/domain-error";
import { IdentityRepository } from "@/modules/identity/infrastructure/identity.repository";
import { AccountingService } from "@/modules/accounting/services/accounting.service";
import { StockRepository, roundN } from "../infrastructure/stock.repository";
import { StockEngine } from "../domain/stock-engine";
import {
  DirectStockInDto,
  StockTransferDto,
  StockAdjustmentDto,
  CostingMethodDto,
} from "../dto/stock.dto";

@Injectable()
export class StockService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly stockRepo: StockRepository,
    private readonly stockEngine: StockEngine,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
  ) {}

  private async assertAnyRole(
    session: ServerSession,
    roles: string[],
    message: string,
    tx: any,
  ): Promise<void> {
    for (const r of roles) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError(message);
  }

  /**
   * إدخال مخزني مباشر (Direct Stock In)
   */
  async directStockIn(session: ServerSession, input: DirectStockInDto): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAnyRole(
        session,
        ["owner", "manager", "warehouse"],
        "غير مصرح لك بإجراء إدخال مخزني مباشر",
        tx,
      );

      const { nature } = await this.stockRepo.itemNatureAndPolicy(tx, input.productId);
      if (nature === "SERVICE") {
        throw new BusinessRuleError("لا يمكن إدخال صنف خدمي إلى المخزون");
      }

      await this.stockEngine.postStockDelta(tx, {
        productId: input.productId,
        warehouseId: input.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: input.quantity,
        unitCost: input.unitCost ?? null,
        movementKind: "RECEIPT",
        sourceType: "direct_stock_in",
        sourceId: null,
        note: input.note ?? "Direct stock in",
        actorId: session.userId,
        movementTypeLegacy: "adjustment",
      });

      return { ok: true };
    });
  }

  /**
   * تحويل مخزني بين مستودعين (Stock Transfer)
   */
  async createStockTransfer(
    session: ServerSession,
    input: StockTransferDto,
  ): Promise<{ transferId: string; transferNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAnyRole(
        session,
        ["owner", "manager", "warehouse"],
        "غير مصرح لك بإجراء مناقلات مخزنية",
        tx,
      );

      if (input.fromWarehouseId === input.toWarehouseId) {
        throw new BusinessRuleError("لا يمكن التحويل لنفس المستودع");
      }

      const todayStr = new Date().toISOString().slice(0, 10);
      const transferDate = input.transferDate ?? todayStr;
      const transferNumber = await this.stockRepo.nextTransferNumber(tx);

      const transferId = await this.stockRepo.insertStockTransfer(tx, {
        transferNumber,
        fromWarehouseId: input.fromWarehouseId,
        toWarehouseId: input.toWarehouseId,
        transferDate,
        status: "COMPLETED",
        note: input.note ?? null,
        createdBy: session.userId,
      });

      for (const item of input.items) {
        let unitCost = item.unitCost ?? null;
        if (unitCost === null || unitCost === undefined) {
          unitCost = await this.stockRepo.productCostPrice(
            tx,
            item.productId,
            input.fromWarehouseId,
          );
        }

        await this.stockRepo.insertStockTransferItem(tx, {
          transferId,
          productId: item.productId,
          quantity: item.quantity,
          unitCost: unitCost ?? 0,
          note: item.note ?? null,
        });

        // 1. خروج من المستودع المصدر
        await this.stockEngine.postStockDelta(tx, {
          productId: item.productId,
          warehouseId: input.fromWarehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -item.quantity,
          unitCost,
          movementKind: "TRANSFER_OUT",
          sourceType: "stock_transfer",
          sourceId: transferId,
          note: `Transfer out to ${input.toWarehouseId}`,
          actorId: session.userId,
          movementTypeLegacy: "transfer_out",
        });

        // 2. دخول إلى مستودع الوجهة
        await this.stockEngine.postStockDelta(tx, {
          productId: item.productId,
          warehouseId: input.toWarehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: item.quantity,
          unitCost,
          movementKind: "TRANSFER_IN",
          sourceType: "stock_transfer",
          sourceId: transferId,
          note: `Transfer in from ${input.fromWarehouseId}`,
          actorId: session.userId,
          movementTypeLegacy: "transfer_in",
        });
      }

      return { transferId, transferNumber };
    });
  }

  /**
   * ترحيل تسوية مخزنية (Stock Adjustment) مع إنشاء قيد محاسبي توازني تلقائي
   */
  async postStockAdjustment(
    session: ServerSession,
    input: StockAdjustmentDto,
  ): Promise<{ adjustmentId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAnyRole(
        session,
        ["owner", "manager", "warehouse", "accountant"],
        "غير مصرح لك بترحيل تسويات مخزنية",
        tx,
      );

      const todayStr = new Date().toISOString().slice(0, 10);
      const effectiveDate = input.effectiveDate ?? todayStr;
      const documentNumber = await this.stockRepo.nextStockAdjustmentNumber(tx);

      const adjustmentId = await this.stockRepo.insertStockAdjustment(tx, {
        documentNumber,
        warehouseId: input.warehouseId,
        effectiveDate,
        reason: input.reason,
        note: input.note ?? null,
        createdBy: session.userId,
      });

      let totalValue = 0;
      const journalLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string | null;
      }> = [];

      for (const item of input.items) {
        if (item.quantity === 0) continue;

        let unitCost = item.unitCost;
        if (!unitCost || unitCost <= 0) {
          unitCost =
            (await this.stockRepo.productCostPrice(tx, item.productId, input.warehouseId)) ?? 0;
        }

        const lineTotal = roundN(Math.abs(item.quantity) * unitCost, 2);
        totalValue = roundN(totalValue + lineTotal, 2);

        await this.stockRepo.insertStockAdjustmentItem(tx, {
          adjustmentId,
          productId: item.productId,
          quantity: item.quantity,
          unitCost,
          totalCost: lineTotal,
          note: item.note ?? null,
        });

        // حركة المخزون الذرية
        await this.stockEngine.postStockDelta(tx, {
          productId: item.productId,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: item.quantity,
          unitCost,
          movementKind: "ADJUSTMENT",
          sourceType: "stock_adjustment",
          sourceId: adjustmentId,
          note: input.reason,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });

        // إعداد أطراف القيد المحاسبي (حساب الصنف 1311 وحساب فروق الجرد 5911)
        const stockAccount = await this.stockRepo.stockItemClassCode(tx, item.productId);
        if (item.quantity > 0) {
          // زيادة مخزون: Dr المخزون / Cr فروق الجرد
          journalLines.push({
            account_code: stockAccount,
            debit: lineTotal,
            memo: `زيادة جرد: ${item.productId}`,
          });
          journalLines.push({
            account_code: "5911",
            credit: lineTotal,
            memo: `فروق جرد: ${item.productId}`,
          });
        } else {
          // عجز مخزون: Dr فروق الجرد / Cr المخزون
          journalLines.push({
            account_code: "5911",
            debit: lineTotal,
            memo: `عجز جرد: ${item.productId}`,
          });
          journalLines.push({
            account_code: stockAccount,
            credit: lineTotal,
            memo: `نقص مخزون: ${item.productId}`,
          });
        }
      }

      await this.stockRepo.updateStockAdjustmentTotal(tx, adjustmentId, totalValue);

      // إنشاء القيد المحاسبي المتوازن إذا كانت هناك قيمة
      if (totalValue > 0 && journalLines.length >= 2) {
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `تسوية مخزنية ${documentNumber} — ${input.reason}`,
          entryDate: effectiveDate,
          sourceType: "stock_adjustment",
          sourceId: adjustmentId,
          isSystem: true,
          lines: journalLines,
        });
      }

      return { adjustmentId };
    });
  }

  /**
   * تعيين طريقة التكلفة المعتمدة للمنشأة
   */
  async setCompanyCostingMethod(
    session: ServerSession,
    input: CostingMethodDto,
  ): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAnyRole(
        session,
        ["owner"],
        "تعديل طريقة التكلفة متاح لمالك المنشأة فقط",
        tx,
      );

      await tx.query(
        "UPDATE public.company_settings SET costing_method = $1, updated_at = now() WHERE id = 1",
        [input.method],
      );

      return { ok: true };
    });
  }
}
