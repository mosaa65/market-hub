import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  ConflictError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { StockRepository, roundN } from "../infrastructure/stock.repository";
import { StockEngine } from "../domain/stock-engine";
import { inventoryAccountCodeForClass } from "../domain/inventory-account";
import {
  DirectStockInDto,
  StockTransferDto,
  StockAdjustmentDto,
  CostingMethodDto,
  ConvertStockDto,
} from "../dto/stock.dto";
import { normalizeAndBalanceOpeningLines } from "./opening-balance-lines";
import { readBaseCurrency } from "../../../common/money";
import {
  netJournalDifference,
  openingJournalLines,
  partyDeltas,
  planStockMoves,
  type OpeningLineLike,
} from "./opening-balance-adjustment";
import {
  type AdjustmentRequest,
  type AdjustmentValuationSource,
  adjustmentRequestHash,
  findDuplicateProduct,
  qty3,
  resolveAdjustmentDate,
  resolveSurplusUnitCost,
} from "./stock-adjustment.rules";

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

  private async insertOpeningBalanceLines(
    tx: any,
    documentId: string,
    lines: ReturnType<typeof normalizeAndBalanceOpeningLines>,
  ): Promise<void> {
    for (const line of lines) {
      // M4: الأعمدة الجديدة — قد لا يكون المخطط مُرحّلاً بعد (بيئة قديمة)؛
      // نحاول معها ونتراجع للاستعلام البسيط إذا رفض العمود.
      try {
        await tx.query(
          `INSERT INTO public.opening_balance_lines (
             document_id, section, side, ref_type, ref_id, product_id,
             warehouse_id, customer_id, supplier_id, cashbox_id, bank_account_id,
             quantity, unit_cost, amount, description, ledger_account_code,
             currency_code, exchange_rate, original_amount
           ) VALUES (
             $1::uuid, $2, $3, $4, $5::uuid, $6::uuid,
             $7::uuid, $8::uuid, $9::uuid, $10::uuid, $11::uuid,
             $12, $13, $14, $15, $16,
             $17, $18, $19
           )`,
          [
            documentId,
            line.section,
            line.side,
            line.ref_type,
            line.ref_id,
            line.product_id,
            line.warehouse_id,
            line.customer_id,
            line.supplier_id,
            line.cashbox_id,
            line.bank_account_id,
            line.quantity,
            line.unit_cost,
            line.amount,
            line.description,
            line.ledger_account_code,
            line.currency_code,
            line.exchange_rate,
            line.original_amount,
          ],
        );
      } catch (e: any) {
        if (!/column .* does not exist|42703/.test(String(e?.message ?? ""))) throw e;
        await tx.query(
          `INSERT INTO public.opening_balance_lines (
             document_id, section, side, ref_type, ref_id, product_id,
             warehouse_id, customer_id, supplier_id, cashbox_id, bank_account_id,
             quantity, unit_cost, amount, description, ledger_account_code
           ) VALUES (
             $1::uuid, $2, $3, $4, $5::uuid, $6::uuid,
             $7::uuid, $8::uuid, $9::uuid, $10::uuid, $11::uuid,
             $12, $13, $14, $15, $16
           )`,
          [
            documentId,
            line.section,
            line.side,
            line.ref_type,
            line.ref_id,
            line.product_id,
            line.warehouse_id,
            line.customer_id,
            line.supplier_id,
            line.cashbox_id,
            line.bank_account_id,
            line.quantity,
            line.unit_cost,
            line.amount,
            line.description,
            line.ledger_account_code,
          ],
        );
      }
    }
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

      const todayStr = businessTodayKey();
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
   * ترحيل تسوية جردية (Stock Adjustment) مع قيد محاسبي تلقائي — في معاملة ذرية واحدة.
   *
   * - الفرق يُحسب هنا: الكمية المعدودة − رصيد النظام المقفول (FOR UPDATE). إن تغيّر الرصيد
   *   عمّا رآه المستخدم وقت الجرد تُرفض التسوية كاملة (تعارض) بدل ترحيل فرق متقادم.
   * - التكلفة لا تأتي من العميل: العجز يُصرف بمتوسط طبقة المستودع، والزيادة تُقيَّم من
   *   بيانات النظام (resolveSurplusUnitCost). قيمة البند = قيمة الحركة = مبلغ القيد.
   * - مفتاح منع التكرار: إعادة الطلب نفسه تُرجع المستند الأصلي ولا ترحّل مرة ثانية.
   * - تاريخ المستند والحركة والقيد = اليوم التشغيلي.
   */
  async postStockAdjustment(
    session: ServerSession,
    dto: StockAdjustmentDto,
  ): Promise<{
    adjustmentId: string;
    documentNumber: string;
    replayed: boolean;
    totalValue: number;
    lines: Array<{
      productId: string;
      systemQty: number;
      countedQty: number;
      quantity: number;
      unitCost: number;
      totalCost: number;
      valuationSource: AdjustmentValuationSource;
    }>;
  }> {
    // الـ DTO مُتحقق منه مسبقاً (zod)؛ نعامله بنوعه الدقيق.
    const input = dto as unknown as AdjustmentRequest;
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAnyRole(
        session,
        ["owner", "manager", "warehouse", "accountant"],
        "غير مصرح لك بترحيل تسويات مخزنية",
        tx,
      );

      const effectiveDate = resolveAdjustmentDate(input.effectiveDate, businessTodayKey());

      const duplicate = findDuplicateProduct(input.items);
      if (duplicate) {
        throw new BusinessRuleError(
          `الصنف مكرر في التسوية (السطران ${duplicate.first + 1} و${duplicate.second + 1}). اجمع الكمية المعدودة في سطر واحد.`,
          { productId: duplicate.productId },
        );
      }

      const idempotencyKey = input.idempotencyKey?.trim() || null;
      const requestHash = adjustmentRequestHash(input);
      if (idempotencyKey) {
        await this.stockRepo.lockAdjustmentIdempotencyKey(tx, idempotencyKey);
        const existing = await this.stockRepo.findStockAdjustmentByIdempotencyKey(
          tx,
          idempotencyKey,
        );
        if (existing) {
          if (existing.requestHash && existing.requestHash !== requestHash) {
            throw new ConflictError(
              "مفتاح منع التكرار مستخدم لتسوية أخرى بمحتوى مختلف. افتح تسوية جديدة وأعد الإرسال.",
              { adjustmentId: existing.id },
            );
          }
          return {
            adjustmentId: existing.id,
            documentNumber: existing.documentNumber,
            replayed: true,
            totalValue: 0,
            lines: [],
          };
        }
      }

      // 1) قفل أرصدة كل الأصناف بترتيب ثابت (يمنع الجمود بين تسويتين متزامنتين)
      //    ثم حساب الفرق مقابل الرصيد المقفول.
      const keysOf = (productId: string) => ({
        productId,
        warehouseId: input.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
      });
      const systemQty = new Map<string, number>();
      for (const productId of [...input.items.map((i) => i.productId)].sort()) {
        systemQty.set(
          productId,
          qty3(await this.stockRepo.lockInventoryQty(tx, keysOf(productId))),
        );
      }

      const conflicts = input.items
        .map((i) => ({
          productId: i.productId,
          expectedQty: qty3(i.expectedQty),
          currentQty: systemQty.get(i.productId) ?? 0,
        }))
        .filter((c) => c.expectedQty !== c.currentQty);
      if (conflicts.length > 0) {
        const names = await this.stockRepo.productDisplayNames(
          tx,
          conflicts.map((c) => c.productId),
        );
        const detail = conflicts
          .map(
            (c) =>
              `«${names.get(c.productId) ?? c.productId}»: كان ${c.expectedQty} وأصبح ${c.currentQty}`,
          )
          .join("، ");
        throw new ConflictError(
          `تغيّر رصيد النظام منذ الجرد ولم تُرحَّل التسوية — ${detail}. حدّث الأرصدة وراجع الكميات المعدودة ثم أعد الاعتماد.`,
          { conflicts },
        );
      }

      const planned = input.items
        .map((i) => {
          const sys = systemQty.get(i.productId) ?? 0;
          const counted = qty3(i.countedQty);
          return { item: i, systemQty: sys, countedQty: counted, delta: qty3(counted - sys) };
        })
        .filter((p) => p.delta !== 0);
      if (planned.length === 0) {
        throw new BusinessRuleError(
          "لا توجد فروق بين الكميات المعدودة ورصيد النظام؛ لا يوجد ما يُرحَّل.",
        );
      }

      let canEnterManualCost: boolean | null = null;
      const documentNumber = await this.stockRepo.nextStockAdjustmentNumber(tx);
      const adjustmentId = await this.stockRepo.insertStockAdjustment(tx, {
        documentNumber,
        warehouseId: input.warehouseId,
        effectiveDate,
        reason: input.reason,
        note: input.note ?? null,
        createdBy: session.userId,
        idempotencyKey,
        requestHash,
      });

      let totalValue = 0;
      const resultLines: Array<{
        productId: string;
        systemQty: number;
        countedQty: number;
        quantity: number;
        unitCost: number;
        totalCost: number;
        valuationSource: AdjustmentValuationSource;
      }> = [];
      const journalLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string | null;
      }> = [];

      for (const p of planned) {
        const keys = keysOf(p.item.productId);
        let unitCost: number | null = null;
        let valuationSource: AdjustmentValuationSource;

        if (p.delta > 0) {
          const layer = await this.stockRepo.lockCostLayer(tx, keys);
          const resolved = resolveSurplusUnitCost({
            layerQty: layer.qty,
            layerValue: layer.value,
            lastUnitCost: await this.stockRepo.costLayerLastUnitCost(tx, keys),
            companyAverage: await this.stockRepo.productCostPrice(
              tx,
              p.item.productId,
              input.warehouseId,
            ),
          });
          unitCost = resolved.unitCost;
          valuationSource = resolved.source;
          if (p.item.manualUnitCost !== null && p.item.manualUnitCost !== undefined) {
            if (resolved.unitCost > 0) {
              throw new BusinessRuleError(
                `لا تُقبل تكلفة يدوية لصنف له تكلفة في النظام (${resolved.unitCost}). الزيادة تُقيَّم بمتوسط المستودع حتى لا يتغير متوسط التكلفة.`,
                { productId: p.item.productId },
              );
            }
            canEnterManualCost ??=
              (await this.identityRepo.hasRole(tx, session.userId, "owner")) ||
              (await this.identityRepo.hasRole(tx, session.userId, "accountant"));
            if (!canEnterManualCost) {
              throw new AuthorizationError(
                "إدخال تكلفة يدوية لزيادة جردية مقصور على المالك أو المحاسب",
              );
            }
            unitCost = roundN(p.item.manualUnitCost, 9);
            valuationSource = "MANUAL";
          }
        } else {
          // العجز يُصرف بمتوسط طبقة المستودع كما يحدده المحرك؛ لا تكلفة من العميل.
          valuationSource = "LAYER_AVERAGE";
        }

        const stockResult = await this.stockEngine.postStockDelta(tx, {
          ...keys,
          signedQty: p.delta,
          unitCost,
          movementKind: "ADJUSTMENT",
          sourceType: "stock_adjustment",
          sourceId: adjustmentId,
          note: input.reason,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });

        // قيمة البند = قيمة الحركة كما غيّرت طبقة التكلفة (9 منازل)؛ والقيد بدقة العملة.
        const exactValue = roundN(Math.abs(stockResult.exactValue), 9);
        const lineUnitCost = roundN(stockResult.unitCost, 9);
        if (exactValue === 0) valuationSource = valuationSource === "MANUAL" ? "MANUAL" : "ZERO";
        totalValue = roundN(totalValue + exactValue, 9);

        await this.stockRepo.insertStockAdjustmentItem(tx, {
          adjustmentId,
          productId: p.item.productId,
          quantity: p.delta,
          unitCost: lineUnitCost,
          totalCost: exactValue,
          note: p.item.note ?? null,
          countedQty: p.countedQty,
          systemQty: p.systemQty,
          valuationSource,
        });
        resultLines.push({
          productId: p.item.productId,
          systemQty: p.systemQty,
          countedQty: p.countedQty,
          quantity: p.delta,
          unitCost: lineUnitCost,
          totalCost: exactValue,
          valuationSource,
        });

        const amount = roundN(Math.abs(stockResult.layerDelta), 2);
        if (amount === 0) continue;
        const stockAccount = await this.stockRepo.stockItemClassCode(tx, p.item.productId);
        if (stockResult.layerDelta > 0) {
          journalLines.push(
            { account_code: stockAccount, debit: amount, memo: `زيادة جرد: ${p.item.productId}` },
            { account_code: "5911", credit: amount, memo: `فروق جرد (زيادة): ${p.item.productId}` },
          );
        } else {
          journalLines.push(
            { account_code: "5921", debit: amount, memo: `عجز جرد: ${p.item.productId}` },
            { account_code: stockAccount, credit: amount, memo: `نقص مخزون: ${p.item.productId}` },
          );
        }
      }

      await this.stockRepo.updateStockAdjustmentTotal(tx, adjustmentId, totalValue);

      if (journalLines.length >= 2) {
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `تسوية مخزنية ${documentNumber} — ${input.reason}`,
          entryDate: effectiveDate,
          sourceType: "stock_adjustment",
          sourceId: adjustmentId,
          isSystem: true,
          lines: journalLines,
        });
      }

      return { adjustmentId, documentNumber, replayed: false, totalValue, lines: resultLines };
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
      // H-7: تمرير العملة الأساسية حتى يُرفض السطر الأجنبي بلا سعر صرف صريح.
      const baseCurrency = await readBaseCurrency(tx);
      const lines = normalizeAndBalanceOpeningLines(input.lines, baseCurrency);

      const { rows: seqRows } = await tx.query<{ n: string }>(
        "SELECT public.fn_next_document_number('opening_balance', NULL::uuid, NULL::uuid, NULL::uuid, $1::timestamp) AS n",
        [`${input.effectiveDate} 00:00:00`],
      );
      const number = seqRows[0].n;

      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO public.opening_balance_documents (document_number, effective_date, fiscal_year, notes, status, created_by)
         VALUES ($1, $2::date, EXTRACT(YEAR FROM $2::date)::int, $3, 'DRAFT', $4::uuid)
         RETURNING id::text AS id`,
        [number, input.effectiveDate, input.notes ?? null, session.userId],
      );
      const documentId = rows[0].id;
      await this.insertOpeningBalanceLines(tx, documentId, lines);

      return { documentId };
    });
  }

  async updateOpeningBalance(
    session: ServerSession,
    input: { documentId: string; effectiveDate: string; lines: any; notes?: string | null },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAnyRole(
        session,
        ["owner", "manager", "accountant"],
        "Only owner, manager or accountant may manage opening balances",
        tx,
      );
      const baseCurrency = await readBaseCurrency(tx);
      const lines = normalizeAndBalanceOpeningLines(input.lines, baseCurrency);
      const { rows: documents } = await tx.query<{ status: string }>(
        "SELECT status FROM public.opening_balance_documents WHERE id = $1::uuid FOR UPDATE",
        [input.documentId],
      );
      if (!documents[0]) throw new BusinessRuleError("Opening balance document not found");
      if (documents[0].status !== "DRAFT") {
        throw new BusinessRuleError("Only draft opening balance documents can be edited");
      }
      await tx.query(
        "UPDATE public.opening_balance_documents SET effective_date = $2::date, notes = $3 WHERE id = $1::uuid",
        [input.documentId, input.effectiveDate, input.notes ?? null],
      );
      await tx.query("DELETE FROM public.opening_balance_lines WHERE document_id = $1::uuid", [
        input.documentId,
      ]);
      await this.insertOpeningBalanceLines(tx, input.documentId, lines);

      return { documentId: input.documentId };
    });
  }

  async postOpeningBalance(session: ServerSession, documentId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAnyRole(
        session,
        ["owner", "manager", "accountant"],
        "Only an owner, manager or accountant may post opening balances",
        tx,
      );

      const { rows: docs } = await tx.query<{
        id: string;
        document_number: string;
        effective_date: string;
        status: string;
      }>(
        "SELECT id::text AS id, document_number, effective_date::text AS effective_date, status FROM public.opening_balance_documents WHERE id = $1::uuid FOR UPDATE",
        [documentId],
      );
      const doc = docs[0];
      if (!doc) throw new BusinessRuleError("Opening document not found");
      if (doc.status !== "DRAFT") {
        throw new BusinessRuleError(`Document ${doc.document_number} is already ${doc.status}`);
      }

      const { rows: lines } = await tx.query<{
        id: string;
        section: string;
        side: string;
        description: string;
        amount: string;
        product_id: string | null;
        warehouse_id: string | null;
        quantity: string | null;
        unit_cost: string | null;
        customer_id: string | null;
        supplier_id: string | null;
        ledger_account_code: string | null;
      }>("SELECT * FROM public.opening_balance_lines WHERE document_id = $1::uuid ORDER BY id", [
        documentId,
      ]);

      let totalDebit = 0;
      let totalCredit = 0;
      let totalCapital = 0;
      for (const l of lines) {
        const amt = Number(l.amount) || 0;
        if (l.side === "DEBIT") totalDebit += amt;
        else totalCredit += amt;
        if (l.section === "CAPITAL" && l.side === "CREDIT") totalCapital += amt;
      }
      totalDebit = roundN(totalDebit, 2);
      totalCredit = roundN(totalCredit, 2);
      totalCapital = roundN(totalCapital, 2);

      if (totalDebit <= 0 || totalDebit !== totalCredit) {
        throw new BusinessRuleError(
          `Opening entry must be non-zero and balanced: debits ${totalDebit} vs credits ${totalCredit}`,
        );
      }

      const journalLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string | null;
        currency_code?: string | null;
        exchange_rate?: number | null;
        original_debit?: number | null;
        original_credit?: number | null;
      }> = [];

      for (const l of lines) {
        const amt = roundN(Number(l.amount) || 0, 2);
        if (l.section === "STOCK") {
          const qty = Number(l.quantity) || 0;
          if (l.side !== "DEBIT" || qty <= 0 || !l.product_id || !l.warehouse_id) {
            throw new BusinessRuleError("Stock opening lines require a positive debit quantity");
          }
          await this.stockEngine.postStockDelta(tx, {
            productId: l.product_id,
            warehouseId: l.warehouse_id,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: qty,
            unitCost: Number(l.unit_cost) || 0,
            // قيمة الطبقة = مبلغ السطر في القيد تماماً (لا كمية × تكلفة مقرّبة).
            exactValue: amt,
            movementKind: "OPENING",
            sourceType: "opening_balance",
            sourceId: documentId,
            note: `رصيد افتتاحي ${doc.document_number}`,
            actorId: session.userId,
            movementTypeLegacy: "opening",
          });
          let accountCode = l.ledger_account_code;
          if (!accountCode) {
            const { rows: prodRows } = await tx.query<{ item_class: string | null }>(
              "SELECT item_class FROM public.products WHERE id = $1::uuid",
              [l.product_id],
            );
            accountCode = inventoryAccountCodeForClass(prodRows[0]?.item_class);
          }
          journalLines.push({
            account_code: accountCode,
            debit: amt,
            memo: `رصيد افتتاحي — ${l.description}`,
          });
        } else if (l.section === "RECEIVABLE") {
          if (!l.customer_id) {
            throw new BusinessRuleError("Customer receivable line requires a customer");
          }
          if (l.side === "DEBIT") {
            await tx.query(
              `INSERT INTO public.customer_ledger
                 (customer_id, entry_type, debit, credit, reference_id, reference_type,
                  occurred_at, created_by, note)
               VALUES ($1::uuid, 'adjustment', $2::numeric, 0, $3::uuid, 'opening_balance',
                       $4::timestamptz, $5::uuid, $6)`,
              [
                l.customer_id,
                String(amt),
                documentId,
                doc.effective_date,
                session.userId,
                `رصيد افتتاحي ${doc.document_number}`,
              ],
            );
            journalLines.push({
              account_code: l.ledger_account_code || "1211",
              debit: amt,
              memo: `رصيد مدين افتتاحي للعميل — ${l.description}`,
            });
          } else {
            await tx.query(
              `INSERT INTO public.customer_ledger
                 (customer_id, entry_type, debit, credit, reference_id, reference_type,
                  occurred_at, created_by, note)
               VALUES ($1::uuid, 'adjustment', 0, $2::numeric, $3::uuid, 'opening_balance',
                       $4::timestamptz, $5::uuid, $6)`,
              [
                l.customer_id,
                String(amt),
                documentId,
                doc.effective_date,
                session.userId,
                `دفعة مقدمة افتتاحية ${doc.document_number}`,
              ],
            );
            journalLines.push({
              account_code: "2121",
              credit: amt,
              memo: `دفعة مقدمة افتتاحية من العميل — ${l.description}`,
            });
          }
        } else if (l.section === "PAYABLE") {
          if (!l.supplier_id) {
            throw new BusinessRuleError("Supplier payable line requires a supplier");
          }
          const { rows: balRows } = await tx.query<{ bal: string }>(
            "SELECT coalesce(round(sum(credit - debit), 2), 0)::text AS bal FROM public.supplier_ledger WHERE supplier_id = $1::uuid",
            [l.supplier_id],
          );
          const vBalance = Number(balRows[0]?.bal ?? 0);
          const sourceKey = `OB-${documentId}-${l.id}`;

          if (l.side === "CREDIT") {
            await tx.query(
              `INSERT INTO public.supplier_ledger
                 (supplier_id, entry_type, debit, credit, balance_after, reference_type,
                  reference_id, occurred_at, source_key, note, created_by)
               VALUES ($1::uuid, 'OPENING_BALANCE', 0, $2::numeric, $3::numeric,
                       'opening_balance', $4::uuid, $5::timestamptz, $6, $7, $8::uuid)
               ON CONFLICT (source_key) DO NOTHING`,
              [
                l.supplier_id,
                String(amt),
                String(roundN(vBalance + amt, 2)),
                documentId,
                doc.effective_date,
                sourceKey,
                `رصيد افتتاحي ${doc.document_number}`,
                session.userId,
              ],
            );
            journalLines.push({
              account_code: l.ledger_account_code || "2111",
              credit: amt,
              memo: `رصيد دائن افتتاحي للمورد — ${l.description}`,
            });
          } else {
            await tx.query(
              `INSERT INTO public.supplier_ledger
                 (supplier_id, entry_type, debit, credit, balance_after, reference_type,
                  reference_id, occurred_at, source_key, note, created_by)
               VALUES ($1::uuid, 'OPENING_BALANCE', $2::numeric, 0, $3::numeric,
                       'opening_balance', $4::uuid, $5::timestamptz, $6, $7, $8::uuid)
               ON CONFLICT (source_key) DO NOTHING`,
              [
                l.supplier_id,
                String(amt),
                String(roundN(vBalance - amt, 2)),
                documentId,
                doc.effective_date,
                sourceKey,
                `دفعة مقدمة افتتاحية للمورد ${doc.document_number}`,
                session.userId,
              ],
            );
            journalLines.push({
              account_code: "1132",
              debit: amt,
              memo: `دفعة مقدمة افتتاحية للمورد — ${l.description}`,
            });
          }
        } else {
          const fallbackMap: Record<string, string> = {
            CASH: "1101",
            BANK: "1111",
            ASSET: "1411",
            LIABILITY: "2111",
            CAPITAL: "3111",
          };
          const accountCode = l.ledger_account_code || fallbackMap[l.section] || null;
          if (!accountCode) {
            throw new BusinessRuleError(`No ledger account mapping for section ${l.section}`);
          }
          // M4: سطر نقدي بعملة — يحمل عملته وسعره ومبلغه الأصلي في القيد
          // ليدخل رصيد العملة الأجنبية في الأستاذ وإعادة التقييم.
          const lineCurrency = (l as any).currency_code ?? null;
          const lineRate = Number((l as any).exchange_rate ?? 1) || 1;
          const lineOriginal = (l as any).original_amount ?? (lineCurrency ? amt / lineRate : null);
          journalLines.push(
            l.side === "DEBIT"
              ? {
                  account_code: accountCode,
                  debit: amt,
                  currency_code: lineCurrency ?? undefined,
                  exchange_rate: lineCurrency ? lineRate : undefined,
                  original_debit: lineCurrency ? lineOriginal : undefined,
                  memo: `رصيد افتتاحي — ${l.description}`,
                }
              : {
                  account_code: accountCode,
                  credit: amt,
                  currency_code: lineCurrency ?? undefined,
                  exchange_rate: lineCurrency ? lineRate : undefined,
                  original_credit: lineCurrency ? lineOriginal : undefined,
                  memo: `رصيد افتتاحي — ${l.description}`,
                },
          );
        }
      }

      const { entryId: journalId } = await this.accountingService.createJournalEntryInner(
        tx,
        session,
        {
          memo: `رصيد افتتاحي ${doc.document_number}`,
          entryDate: doc.effective_date,
          sourceType: "opening_balance",
          sourceId: documentId,
          isSystem: true,
          lines: journalLines,
        },
      );

      await tx.query(
        `UPDATE public.opening_balance_documents
            SET total_assets = $2::numeric,
                total_liabilities = $3::numeric,
                capital_required = $4::numeric,
                status = 'POSTED',
                posted_by = $5::uuid,
                posted_at = now()
          WHERE id = $1::uuid`,
        [
          documentId,
          String(totalDebit),
          String(roundN(totalCredit - totalCapital, 2)),
          String(roundN(totalDebit - totalCredit + totalCapital, 2)),
          session.userId,
        ],
      );

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'opening_balance.posted', 'opening_balance', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          documentId,
          JSON.stringify({
            document_number: doc.document_number,
            debits: totalDebit,
            credits: totalCredit,
            journal_entry_id: journalId,
          }),
        ],
      );

      return { documentId };
    });
  }

  /**
   * تعديل مستند أرصدة افتتاحية مرحّل بقيد تسوية بالفرق (لا عكس كامل ولا حذف):
   * تُستبدل بنود المستند بالبنود المعدّلة، ويُرحَّل صافي الفرق فقط إلى الأستاذ
   * والذمم والمخزون، ويُحفظ قبل/بعد في سجل المراجعات وسجل التدقيق.
   */
  async adjustPostedOpeningBalance(
    session: ServerSession,
    input: {
      documentId: string;
      effectiveDate?: string | null;
      lines: any;
      notes?: string | null;
      reason: string;
    },
  ) {
    const newLines = normalizeAndBalanceOpeningLines(input.lines);
    const reason = (input.reason ?? "").trim();
    if (!reason) {
      throw new BusinessRuleError("Editing a posted opening entry requires a reason");
    }
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAnyRole(
        session,
        ["owner", "manager", "accountant"],
        "Only an owner, manager or accountant may edit posted opening balances",
        tx,
      );

      const { rows: docs } = await tx.query<{
        id: string;
        document_number: string;
        effective_date: string;
        status: string;
        notes: string | null;
        reverses_document_id: string | null;
        revision_count: number | null;
      }>(
        `SELECT id::text AS id, document_number, effective_date::text AS effective_date, status,
                notes, reverses_document_id::text AS reverses_document_id, revision_count
           FROM public.opening_balance_documents WHERE id = $1::uuid FOR UPDATE`,
        [input.documentId],
      );
      const doc = docs[0];
      if (!doc) throw new BusinessRuleError("Opening balance document not found");
      if (doc.status !== "POSTED") {
        throw new BusinessRuleError("Only a posted opening document can be adjusted");
      }
      if (doc.reverses_document_id) {
        throw new BusinessRuleError("A reversal document cannot be edited");
      }
      if (input.effectiveDate && input.effectiveDate !== doc.effective_date) {
        throw new BusinessRuleError(
          "The effective date of a posted opening entry cannot change — reverse it and create a new one",
        );
      }

      const { rows: oldLines } = await tx.query<OpeningLineLike & { id: string }>(
        "SELECT * FROM public.opening_balance_lines WHERE document_id = $1::uuid ORDER BY id",
        [input.documentId],
      );

      // الدفعات المقدمة الافتتاحية للعملاء المخصّصة لفواتير لا يجوز تغييرها.
      const receivableChanges = partyDeltas(oldLines, newLines, "RECEIVABLE");
      const oldCustomerCredits = new Map<string, number>();
      const newCustomerCredits = new Map<string, number>();
      for (const [list, map] of [
        [oldLines, oldCustomerCredits],
        [newLines, newCustomerCredits],
      ] as const) {
        for (const l of list as OpeningLineLike[]) {
          if (l.section === "RECEIVABLE" && l.side === "CREDIT" && l.customer_id) {
            map.set(
              l.customer_id,
              (map.get(l.customer_id) ?? 0) + Math.round(Number(l.amount) * 100),
            );
          }
        }
      }
      const creditsChanged = [
        ...new Set([...oldCustomerCredits.keys(), ...newCustomerCredits.keys()]),
      ].some((id) => (oldCustomerCredits.get(id) ?? 0) !== (newCustomerCredits.get(id) ?? 0));
      if (creditsChanged) {
        const { rows: allocRows } = await tx.query<{ exists: boolean }>(
          "SELECT EXISTS(SELECT 1 FROM public.customer_opening_credit_allocations WHERE opening_balance_id = $1::uuid) AS exists",
          [input.documentId],
        );
        if (allocRows[0]?.exists) {
          throw new BusinessRuleError(
            "Opening customer credit has been applied to invoices and cannot be changed",
          );
        }
      }

      const revision = (Number(doc.revision_count) || 1) + 1;
      const memo = `تسوية تعديل رصيد افتتاحي ${doc.document_number} (مراجعة ${revision}): ${reason}`;

      // 1) المخزون — الأصناف التي تغيّرت كميتها أو تكلفتها فقط.
      for (const move of planStockMoves(oldLines, newLines)) {
        await this.stockEngine.postStockDelta(tx, {
          productId: move.productId,
          warehouseId: move.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: move.signedQty,
          unitCost: move.unitCost,
          exactUnitCost: move.kind === "reversal" ? move.unitCost : undefined,
          exactValue: move.kind === "post" ? move.exactValue : undefined,
          movementKind: move.kind === "post" ? "OPENING" : "ADJUSTMENT",
          sourceType:
            move.kind === "post"
              ? "opening_balance_adjustment"
              : "opening_balance_adjustment_reversal",
          sourceId: input.documentId,
          note: memo,
          actorId: session.userId,
          movementTypeLegacy: "opening",
        });
      }

      // 2) ذمم العملاء — صافي فرق كل عميل.
      for (const [customerId, cents] of receivableChanges) {
        const amount = String(Math.abs(cents) / 100);
        await tx.query(
          `INSERT INTO public.customer_ledger
             (customer_id, entry_type, debit, credit, reference_id, reference_type,
              occurred_at, created_by, note)
           VALUES ($1::uuid, 'adjustment', $2::numeric, $3::numeric, $4::uuid,
                   'opening_balance_adjustment', $5::timestamptz, $6::uuid, $7)`,
          [
            customerId,
            cents > 0 ? amount : "0",
            cents < 0 ? amount : "0",
            input.documentId,
            doc.effective_date,
            session.userId,
            memo,
          ],
        );
      }

      // 3) ذمم الموردين — صافي فرق كل مورد (مدين − دائن).
      for (const [supplierId, cents] of partyDeltas(oldLines, newLines, "PAYABLE")) {
        const amount = Math.abs(cents) / 100;
        const { rows: balRows } = await tx.query<{ bal: string }>(
          "SELECT coalesce(round(sum(credit - debit), 2), 0)::text AS bal FROM public.supplier_ledger WHERE supplier_id = $1::uuid",
          [supplierId],
        );
        const balance = Number(balRows[0]?.bal ?? 0);
        await tx.query(
          `INSERT INTO public.supplier_ledger
             (supplier_id, entry_type, debit, credit, balance_after, reference_type,
              reference_id, occurred_at, source_key, note, created_by)
           VALUES ($1::uuid, 'OPENING_BALANCE', $2::numeric, $3::numeric, $4::numeric,
                   'opening_balance_adjustment', $5::uuid, $6::timestamptz, $7, $8, $9::uuid)`,
          [
            supplierId,
            cents > 0 ? String(amount) : "0",
            cents < 0 ? String(amount) : "0",
            String(roundN(balance - cents / 100, 2)),
            input.documentId,
            doc.effective_date,
            `OBA-${input.documentId}-r${revision}-${supplierId}`,
            memo,
            session.userId,
          ],
        );
      }

      // 4) الأستاذ العام — قيد تسوية واحد بصافي الفرق.
      const stockAccounts = new Map<string, string>();
      const productIds = [
        ...new Set(
          [...oldLines, ...newLines]
            .filter((l) => l.section === "STOCK" && l.product_id && !l.ledger_account_code)
            .map((l) => l.product_id as string),
        ),
      ];
      for (const productId of productIds) {
        const { rows } = await tx.query<{ item_class: string | null }>(
          "SELECT item_class FROM public.products WHERE id = $1::uuid",
          [productId],
        );
        stockAccounts.set(productId, inventoryAccountCodeForClass(rows[0]?.item_class));
      }
      const stockAccountFor = (l: OpeningLineLike) =>
        stockAccounts.get(l.product_id ?? "") ?? inventoryAccountCodeForClass(null);
      const diffLines = netJournalDifference(
        openingJournalLines(oldLines, stockAccountFor),
        openingJournalLines(newLines, stockAccountFor),
        memo,
      );
      let adjustmentJournalId: string | null = null;
      if (diffLines.length > 0) {
        const { entryId } = await this.accountingService.createJournalEntryInner(tx, session, {
          memo,
          entryDate: doc.effective_date,
          sourceType: "opening_balance_adjustment",
          sourceId: input.documentId,
          isSystem: true,
          lines: diffLines,
        });
        adjustmentJournalId = entryId;
      }

      // 5) البنود الجديدة تحل محل القديمة، والمستند يبقى مرحّلاً برقمه نفسه.
      await tx.query("DELETE FROM public.opening_balance_lines WHERE document_id = $1::uuid", [
        input.documentId,
      ]);
      await this.insertOpeningBalanceLines(tx, input.documentId, newLines);

      let totalDebit = 0;
      let totalCredit = 0;
      let totalCapital = 0;
      for (const l of newLines) {
        if (l.side === "DEBIT") totalDebit += l.amount;
        else totalCredit += l.amount;
        if (l.section === "CAPITAL" && l.side === "CREDIT") totalCapital += l.amount;
      }
      totalDebit = roundN(totalDebit, 2);
      totalCredit = roundN(totalCredit, 2);
      totalCapital = roundN(totalCapital, 2);

      const notes = input.notes === undefined ? doc.notes : input.notes;
      await tx.query(
        `UPDATE public.opening_balance_documents
            SET notes = $2,
                total_assets = $3::numeric,
                total_liabilities = $4::numeric,
                capital_required = $5::numeric,
                revision_count = $6,
                last_edited_at = now(),
                last_edited_by = $7::uuid,
                last_edit_reason = $8
          WHERE id = $1::uuid`,
        [
          input.documentId,
          notes ?? null,
          String(totalDebit),
          String(roundN(totalCredit - totalCapital, 2)),
          String(roundN(totalDebit - totalCredit + totalCapital, 2)),
          revision,
          session.userId,
          reason,
        ],
      );

      const snapshot = (rows: OpeningLineLike[]) =>
        rows.map((l) => ({
          section: l.section,
          side: l.side,
          description: l.description ?? null,
          amount: Number(l.amount),
          product_id: l.product_id ?? null,
          warehouse_id: l.warehouse_id ?? null,
          quantity: l.quantity != null ? Number(l.quantity) : null,
          unit_cost: l.unit_cost != null ? Number(l.unit_cost) : null,
          customer_id: l.customer_id ?? null,
          supplier_id: l.supplier_id ?? null,
          ledger_account_code: l.ledger_account_code ?? null,
          currency_code: l.currency_code ?? null,
          exchange_rate: l.exchange_rate != null ? Number(l.exchange_rate) : null,
          original_amount: l.original_amount != null ? Number(l.original_amount) : null,
        }));

      await tx.query(
        `INSERT INTO public.opening_balance_revisions
           (document_id, revision_no, reason, before_lines, after_lines,
            before_notes, after_notes, adjustment_journal_entry_id, created_by)
         VALUES ($1::uuid, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8::uuid, $9::uuid)`,
        [
          input.documentId,
          revision,
          reason,
          JSON.stringify(snapshot(oldLines)),
          JSON.stringify(snapshot(newLines)),
          doc.notes,
          notes ?? null,
          adjustmentJournalId,
          session.userId,
        ],
      );

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'opening_balance.adjusted', 'opening_balance', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          input.documentId,
          JSON.stringify({
            document_number: doc.document_number,
            revision,
            reason,
            adjustment_journal_entry_id: adjustmentJournalId,
            journal_lines: diffLines,
          }),
        ],
      );

      return {
        documentId: input.documentId,
        revision,
        adjustmentJournalEntryId: adjustmentJournalId,
      };
    });
  }

  async reverseOpeningBalance(
    session: ServerSession,
    input: { documentId: string; reason: string },
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAnyRole(
        session,
        ["owner", "manager", "accountant"],
        "Only an owner, manager or accountant may reverse opening balances",
        tx,
      );
      const reason = (input.reason ?? "").trim();
      if (!reason) {
        throw new BusinessRuleError("Reversing an opening entry requires a reason");
      }

      const { rows: docs } = await tx.query<{
        id: string;
        document_number: string;
        effective_date: string;
        fiscal_year: number;
        status: string;
      }>(
        "SELECT id::text AS id, document_number, effective_date::text AS effective_date, fiscal_year, status, reverses_document_id::text AS reverses_document_id FROM public.opening_balance_documents WHERE id = $1::uuid FOR UPDATE",
        [input.documentId],
      );
      const doc = docs[0] as (typeof docs)[number] & { reverses_document_id: string | null };
      if (!doc || doc.status !== "POSTED") {
        throw new BusinessRuleError("Only a posted opening document can be reversed");
      }
      if (doc.reverses_document_id) {
        throw new BusinessRuleError(
          "This document is itself a reversal of another opening entry and cannot be reversed",
        );
      }

      const { rows: allocRows } = await tx.query<{ exists: boolean }>(
        "SELECT EXISTS(SELECT 1 FROM public.customer_opening_credit_allocations WHERE opening_balance_id = $1::uuid) AS exists",
        [input.documentId],
      );
      if (allocRows[0]?.exists) {
        throw new BusinessRuleError(
          "Opening customer credit has been applied to invoices and cannot be reversed",
        );
      }

      const { rows: revDocs } = await tx.query<{ id: string }>(
        `INSERT INTO public.opening_balance_documents
           (document_number, effective_date, status, fiscal_year, reverses_document_id,
            notes, created_by, posted_at, posted_by)
         VALUES ($1, $2::date, 'POSTED', $3, $4::uuid, $5, $6::uuid, now(), $6::uuid)
         RETURNING id::text AS id`,
        [
          `OBR-${doc.document_number}`,
          doc.effective_date,
          doc.fiscal_year,
          input.documentId,
          `عكس القيد الافتتاحي ${doc.document_number}: ${reason}`,
          session.userId,
        ],
      );
      const reversalId = revDocs[0].id;

      await tx.query(
        `INSERT INTO public.opening_balance_lines
           (document_id, section, side, ref_type, ref_id, product_id, warehouse_id,
            customer_id, supplier_id, cashbox_id, bank_account_id, description,
            quantity, unit_cost, amount, ledger_account_code,
            currency_code, exchange_rate, original_amount)
         SELECT $1::uuid, section, CASE WHEN side = 'DEBIT' THEN 'CREDIT' ELSE 'DEBIT' END,
                ref_type, ref_id, product_id, warehouse_id, customer_id, supplier_id,
                cashbox_id, bank_account_id, 'عكس: ' || description,
                quantity, unit_cost, amount, ledger_account_code,
                currency_code, exchange_rate, original_amount
           FROM public.opening_balance_lines
          WHERE document_id = $2::uuid`,
        [reversalId, input.documentId],
      );

      const { rows: lines } = await tx.query<{
        id: string;
        section: string;
        side: string;
        amount: string;
        product_id: string | null;
        warehouse_id: string | null;
        quantity: string | null;
        unit_cost: string | null;
        customer_id: string | null;
        supplier_id: string | null;
      }>("SELECT * FROM public.opening_balance_lines WHERE document_id = $1::uuid ORDER BY id", [
        input.documentId,
      ]);

      for (const l of lines) {
        const amt = roundN(Number(l.amount) || 0, 2);
        if (l.section === "STOCK" && l.product_id && l.warehouse_id) {
          await this.stockEngine.postStockDelta(tx, {
            productId: l.product_id,
            warehouseId: l.warehouse_id,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: -(Number(l.quantity) || 0),
            unitCost: Number(l.unit_cost) || 0,
            exactUnitCost: Number(l.unit_cost) || 0,
            movementKind: "ADJUSTMENT",
            sourceType: "opening_balance_reversal",
            sourceId: reversalId,
            note: `عكس رصيد افتتاحي ${doc.document_number}`,
            actorId: session.userId,
            movementTypeLegacy: "opening",
          });
        } else if (l.section === "RECEIVABLE" && l.customer_id) {
          await tx.query(
            `INSERT INTO public.customer_ledger
               (customer_id, entry_type, debit, credit, reference_id, reference_type,
                occurred_at, created_by, note)
             VALUES ($1::uuid, 'adjustment', $2::numeric, $3::numeric, $4::uuid,
                     'opening_balance_reversal', now(), $5::uuid, $6)`,
            [
              l.customer_id,
              l.side === "CREDIT" ? String(amt) : "0",
              l.side === "DEBIT" ? String(amt) : "0",
              reversalId,
              session.userId,
              `عكس رصيد افتتاحي ${doc.document_number}: ${reason}`,
            ],
          );
        } else if (l.section === "PAYABLE" && l.supplier_id) {
          const { rows: balRows } = await tx.query<{ bal: string }>(
            "SELECT coalesce(round(sum(credit - debit), 2), 0)::text AS bal FROM public.supplier_ledger WHERE supplier_id = $1::uuid",
            [l.supplier_id],
          );
          const vBalance = Number(balRows[0]?.bal ?? 0);
          const delta = l.side === "CREDIT" ? -amt : amt;
          await tx.query(
            `INSERT INTO public.supplier_ledger
               (supplier_id, entry_type, debit, credit, balance_after, reference_type,
                reference_id, occurred_at, source_key, note, created_by)
             VALUES ($1::uuid, 'OPENING_BALANCE', $2::numeric, $3::numeric, $4::numeric,
                     'opening_balance_reversal', $5::uuid, now(), $6, $7, $8::uuid)
             ON CONFLICT (source_key) DO NOTHING`,
            [
              l.supplier_id,
              l.side === "CREDIT" ? String(amt) : "0",
              l.side === "DEBIT" ? String(amt) : "0",
              String(roundN(vBalance + delta, 2)),
              reversalId,
              `OBR-${input.documentId}-${l.id}`,
              `عكس رصيد افتتاحي ${doc.document_number}: ${reason}`,
              session.userId,
            ],
          );
        }
      }

      // القيد الأصلي وكل قيود تسوية التعديل اللاحقة تُعكس معاً، فيصبح صافي أثر
      // المستند على الأستاذ صفراً مطابقاً لعكس أثره على المخزون والذمم أعلاه.
      const { rows: jeRows } = await tx.query<{
        id: string;
        source_type: string;
        entry_date: string;
      }>(
        `SELECT id::text AS id, source_type, entry_date::text AS entry_date FROM public.journal_entries
          WHERE source_type IN ('opening_balance', 'opening_balance_adjustment')
            AND source_id = $1::uuid AND status = 'POSTED'
          ORDER BY created_at, id
          FOR UPDATE`,
        [input.documentId],
      );
      const journalId = jeRows.find((r) => r.source_type === "opening_balance")?.id;
      if (!journalId) {
        throw new BusinessRuleError("Posted opening balance has no posted journal entry");
      }
      for (const je of jeRows) {
        await this.accountingService.reverseJournalEntryInner(tx, session, {
          entryId: je.id,
          reason,
          reversalDate: je.entry_date,
        });
      }

      await tx.query(
        "UPDATE public.opening_balance_documents SET status = 'REVERSED' WHERE id = $1::uuid",
        [input.documentId],
      );

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'opening_balance.reversed', 'opening_balance', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          input.documentId,
          JSON.stringify({
            reversal_document_id: reversalId,
            journal_entry_id: journalId,
            reason,
          }),
        ],
      );

      return { reversalDocumentId: reversalId };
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
    private readonly accountingService: AccountingService,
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

      // معرف مستند لربط الحركات بالقيد — كان sourceId = null فلا يمكن ربط القيد بالحركة.
      const conversionId = randomUUID();

      // 1. صرف المصدر (الكمية المحوّلة فقط دون الفاقد حتى لا يُخصم الفاقد مرتين)
      const outputQtyTotal = roundN(
        outputs.reduce((s, o) => s + Number(o.qty), 0),
        3,
      );
      const issueRes = await this.stockEngine.postStockDelta(tx, {
        productId: input.sourceItemId,
        warehouseId: input.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: -outputQtyTotal,
        unitCost: null,
        movementKind: "ISSUE",
        sourceType: "stock_conversion",
        sourceId: conversionId,
        note: `تحويل مخزني — ${input.notes ?? ""}`,
        actorId: session.userId,
        movementTypeLegacy: "adjustment",
      });

      // 2. الفاقد الفعلي كخروج تسوية صريح (يُحمّل على 5921 عبر convMoves)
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
          sourceId: conversionId,
          note: `فاقد تحويل مخزني — ${input.notes ?? "بدون سبب محدد"}`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }

      // 3. توزيع تكلفة المصدر المحوّل على النواتج وتمرير unitCost صريح لكل ناتج (C-02)
      const sourceTransferCost = roundN(Math.abs(issueRes.totalCost), 9);
      let remainingTransferCost = sourceTransferCost;
      for (let i = 0; i < outputs.length; i++) {
        const o = outputs[i];
        const qty = Number(o.qty);
        const allocatedCost =
          i === outputs.length - 1
            ? roundN(remainingTransferCost, 9)
            : outputQtyTotal > 0
              ? roundN((sourceTransferCost * qty) / outputQtyTotal, 9)
              : 0;
        remainingTransferCost = roundN(remainingTransferCost - allocatedCost, 9);
        const explicitUnitCost = qty > 0 ? roundN(allocatedCost / qty, 9) : 0;

        await this.stockEngine.postStockDelta(tx, {
          productId: o.itemId,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: qty,
          unitCost: explicitUnitCost,
          movementKind: "RECEIPT",
          sourceType: "stock_conversion",
          sourceId: conversionId,
          note: `ناتج تحويل مخزني — ${input.notes ?? ""}`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }

      // ── قيد التحويل المخزني: نقل القيمة بين حسابات المخزون حسب فئة الصنف ──
      const { rows: convMoves } = await tx.query<{
        direction: string;
        item_class: string | null;
        cost: string;
      }>(
        `SELECT CASE WHEN sm.quantity > 0 THEN 'IN' ELSE 'OUT' END AS direction,
                p.item_class::text,
                round(coalesce(sum(sm.total_cost), 0), 2)::text AS cost
           FROM public.stock_movements sm
           JOIN public.products p ON p.id = sm.product_id
          WHERE sm.source_type = 'stock_conversion' AND sm.source_id = $1::uuid
          GROUP BY p.item_class, (sm.quantity > 0)`,
        [conversionId],
      );
      const journalLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string;
      }> = [];
      let inTotal = 0;
      let outTotal = 0;
      for (const row of convMoves) {
        const cost = Number(row.cost);
        if (cost <= 0) continue;
        const code = inventoryAccountCodeForClass(row.item_class);
        if (row.direction === "IN") {
          journalLines.push({ account_code: code, debit: cost, memo: `ناتج تحويل مخزني` });
          inTotal = roundN(inTotal + cost, 2);
        } else {
          journalLines.push({ account_code: code, credit: cost, memo: `صرف تحويل مخزني` });
          outTotal = roundN(outTotal + cost, 2);
        }
      }
      // الفاقد يُحمّل على 5921 (فاقد وتلف) إذا كان الخروج أكبر من الدخول.
      const lossValue = roundN(outTotal - inTotal, 2);
      if (lossValue > 0) {
        journalLines.push({
          account_code: "5921",
          debit: lossValue,
          memo: `فاقد تحويل مخزني — ${input.notes ?? ""}`,
        });
      } else if (lossValue < 0) {
        journalLines.push({
          account_code: "5921",
          credit: Math.abs(lossValue),
          memo: `فائض تحويل مخزني — ${input.notes ?? ""}`,
        });
      }
      if (journalLines.length >= 2) {
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `تحويل مخزني — ${input.notes ?? conversionId}`,
          entryDate: null,
          sourceType: "stock_conversion",
          sourceId: conversionId,
          isSystem: true,
          lines: journalLines,
        });
      }

      return { ok: true, ref: `CONV-${Date.now()}` };
    });
  }
}
