import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import { AuthorizationError, BusinessRuleError } from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { StockRepository, roundN } from "../infrastructure/stock.repository";
import { StockEngine } from "../domain/stock-engine";
import {
  DirectStockInDto,
  StockTransferDto,
  StockAdjustmentDto,
  CostingMethodDto,
  ConvertStockDto,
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

  async createOpeningBalance(
    session: ServerSession,
    input: { effectiveDate: string; lines: any; notes?: string | null },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isManager && !isAccountant) {
        throw new AuthorizationError(
          "Only owner, manager or accountant may manage opening balances",
        );
      }

      const { rows: seqRows } = await tx.query<{ n: string }>(
        "SELECT 'OB-' || to_char($1::date, 'YYYYMMDD') || '-' || lpad(nextval('public.opening_balance_seq')::text, 3, '0') AS n",
        [input.effectiveDate],
      );
      const number = seqRows[0].n;

      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO public.opening_balance_documents (document_number, effective_date, fiscal_year, notes, status, created_by)
         VALUES ($1, $2::date, EXTRACT(YEAR FROM $2::date)::int, $3, 'DRAFT', $4::uuid)
         RETURNING id::text AS id`,
        [number, input.effectiveDate, input.notes ?? null, session.userId],
      );
      const documentId = rows[0].id;

      if (Array.isArray(input.lines)) {
        for (const l of input.lines) {
          await tx.query(
            `INSERT INTO public.opening_balance_lines (
               document_id, section, side, ref_type, ref_id, product_id,
               warehouse_id, customer_id, supplier_id,
               quantity, unit_cost, amount, description
             ) VALUES (
               $1::uuid, $2, coalesce($3, 'DEBIT'), $4, $5::uuid, $6::uuid,
               $7::uuid, $8::uuid, $9::uuid,
               $10, $11, $12, $13
             )`,
            [
              documentId,
              l.section,
              l.side || "DEBIT",
              l.refType || null,
              l.refId || null,
              l.productId || l.product_id || null,
              l.warehouseId || l.warehouse_id || null,
              l.customerId || l.customer_id || null,
              l.supplierId || l.supplier_id || null,
              l.quantity || 0,
              l.unitCost || l.unit_cost || 0,
              (l.credit || 0) > 0 ? -(l.credit || 0) : l.debit || 0,
              l.description || null,
            ],
          );
        }
      }

      return { documentId };
    });
  }

  async updateOpeningBalance(
    session: ServerSession,
    input: { documentId: string; effectiveDate: string; lines: any; notes?: string | null },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      await tx.query(
        "UPDATE public.opening_balance_documents SET effective_date = $2::date, notes = $3 WHERE id = $1::uuid",
        [input.documentId, input.effectiveDate, input.notes ?? null],
      );
      await tx.query("DELETE FROM public.opening_balance_lines WHERE document_id = $1::uuid", [
        input.documentId,
      ]);

      if (Array.isArray(input.lines)) {
        for (const l of input.lines) {
          await tx.query(
            `INSERT INTO public.opening_balance_lines (
               document_id, section, side, ref_type, ref_id, product_id,
               warehouse_id, customer_id, supplier_id,
               quantity, unit_cost, amount, description
             ) VALUES (
               $1::uuid, $2, coalesce($3, 'DEBIT'), $4, $5::uuid, $6::uuid,
               $7::uuid, $8::uuid, $9::uuid,
               $10, $11, $12, $13
             )`,
            [
              input.documentId,
              l.section,
              l.side || "DEBIT",
              l.refType || null,
              l.refId || null,
              l.productId || l.product_id || null,
              l.warehouseId || l.warehouse_id || null,
              l.customerId || l.customer_id || null,
              l.supplierId || l.supplier_id || null,
              l.quantity || 0,
              l.unitCost || l.unit_cost || 0,
              (l.credit || 0) > 0 ? -(l.credit || 0) : l.debit || 0,
              l.description || null,
            ],
          );
        }
      }

      return { documentId: input.documentId };
    });
  }

  async postOpeningBalance(session: ServerSession, documentId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await tx.query(
        "UPDATE public.opening_balance_documents SET status = 'POSTED', posted_at = now(), posted_by = $2::uuid WHERE id = $1::uuid",
        [documentId, session.userId],
      );
      return { documentId };
    });
  }

  async reverseOpeningBalance(
    session: ServerSession,
    input: { documentId: string; reason: string },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      await tx.query(
        "UPDATE public.opening_balance_documents SET status = 'REVERSED', notes = coalesce(notes, '') || ' — Reversed: ' || $2 WHERE id = $1::uuid",
        [input.documentId, input.reason],
      );
      return { reversalDocumentId: input.documentId };
    });
  }
}

@Injectable()
export class StockConversionService {
  /** B2: تحويل مخزني بعدّ المنتجات (V1) — المصدر يُصرف، النواتج تدخل، الفاقد اختياري. */
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly stockRepo: StockRepository,
    private readonly stockEngine: StockEngine,
    private readonly identityRepo: IdentityRepository,
  ) {}

  private async assertWarehouseRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "warehouse"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بتحويل المخزون");
  }

  async convertStock(
    session: ServerSession,
    input: ConvertStockDto,
  ): Promise<{ ok: boolean; ref: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertWarehouseRole(session, tx);

      const lossQty = roundN(input.lossQty ?? 0, 3);
      const outputs = input.outputs.filter((o) => Number(o.qty) > 0);
      if (input.sourceQty <= 0) {
        throw new BusinessRuleError("كمية المصدر يجب أن تكون أكبر من صفر");
      }
      if (outputs.length === 0) {
        throw new BusinessRuleError("أضف ناتجاً واحداً على الأقل (منتج + كمية)");
      }
      const totalOut = roundN(outputs.reduce((s, o) => s + Number(o.qty), 0) + lossQty, 3);
      if (Math.abs(totalOut - input.sourceQty) > 0.001) {
        throw new BusinessRuleError(
          `النواتج + الفاقد (${totalOut.toFixed(3)}) يجب أن تساوي كمية المصدر (${input.sourceQty.toFixed(3)})`,
        );
      }

      // التحقق من رصيد المصدر قبل الصرف (قفل تكلفة الطبقة)
      await this.stockRepo.lockCostLayer(tx, {
        productId: input.sourceItemId,
        warehouseId: input.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
      });

      // 1. صرف المصدر
      await this.stockEngine.postStockDelta(tx, {
        productId: input.sourceItemId,
        warehouseId: input.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: -input.sourceQty,
        unitCost: null,
        movementKind: "ISSUE",
        sourceType: "stock_conversion",
        sourceId: null,
        note: `تحويل مخزني — ${input.notes ?? ""}`,
        actorId: session.userId,
        movementTypeLegacy: "adjustment",
      });

      // 2. الفاقد كخروج تسوية صريح
      if (lossQty > 0) {
        await this.stockEngine.postStockDelta(tx, {
          productId: input.sourceItemId,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -lossQty,
          unitCost: null,
          movementKind: "ADJUSTMENT",
          sourceType: "stock_conversion",
          sourceId: null,
          note: `فاقد تحويل مخزني — ${input.notes ?? "بدون سبب محدد"}`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }

      // 3. توريد النواتج (تكلفة ثابتة لكل منتج يديرها المحرك بالمتوسط)
      for (const o of outputs) {
        await this.stockEngine.postStockDelta(tx, {
          productId: o.itemId,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: Number(o.qty),
          unitCost: null,
          movementKind: "RECEIPT",
          sourceType: "stock_conversion",
          sourceId: null,
          note: `ناتج تحويل مخزني — ${input.notes ?? ""}`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }

      return { ok: true, ref: `CONV-${Date.now()}` };
    });
  }
}
