import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { resolveBusinessTimestamp } from "../../../core/database/business-time";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import {
  resolveWritablePaymentMethod,
  assertNotCreditTender,
} from "../../../core/database/payment-method-resolver";
import {
  partitionSplitPayment,
  settleAdvanceAndDeferred,
} from "../../../core/database/payment-settlement";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { CacheService } from "../../../core/cache/cache.service";
import { SalesRepository, round2 } from "../../sales/infrastructure/sales.repository";
import { StockEngine } from "../../stock/domain/stock-engine";
import { StockRepository } from "../../stock/infrastructure/stock.repository";
import { CustodyRepository, CustodyDocumentRepository } from "../infrastructure/custody.repository";
import { MillingSchemaRepairService } from "../infrastructure/milling-schema-repair.service";
import { equivalentFeeBags, packKgOfProduct } from "./milling-fee-units";
import type { MillingBagExchangeInput, MillingPackagingLineInput } from "../dto/milling.dto";
import {
  assertPackagingSchema,
  bagExchangeValue,
  insertPackagingRows,
  issueBilledPackaging,
  loadActivePackagingRows,
  loadPackagingProduct,
  normalizePackagingLines,
  packagingBilledTotal,
  postIncludedPackaging,
  receiveExchangeBags,
  reversePackaging,
  type PackagingPostedLine,
} from "./milling-packaging";
import {
  CustodyIntakeDto,
  CustodyMillingDto,
  CustodyDeliveryDto,
  CustodyDeliveryBatchDto,
  CustodyIntakeMultiDto,
  CustodyMillingMultiDto,
  CustodyDeliveryMultiDto,
  CustodyAdjustmentDto,
  CustodyLinkInvoiceDto,
  MillingDocumentProcessDto,
  MillingServiceDocumentDto,
  UpdateMillingIntakeDto,
  UpdateMillingDeliveryDto,
  ReverseMillingOperationInput,
  UpdateMillingOperationInput,
} from "../dto/milling.dto";

/** سعر/أجرة الوحدة يُحفظ بـ 9 منازل حتى لا يضيع كسر القسمة عند إعادة الضرب بالكمية. */
function round3(value: number): number {
  return Math.round((Number(value) || 0) * 1000) / 1000;
}

function roundUnit9(value: number): number {
  return Math.round((Number(value) || 0) * 1e9) / 1e9;
}

/** حقول فاتورة أجور الطحن المشتركة بين الاستلام والطحن. */
/** نص حاجب الفاتورة المرتبطة بعملية طحن (يُستثنى عند العكس من داخل الطحن نفسه). */
export const MILLING_OPERATION_INVOICE_BLOCKER = "الفاتورة مرتبطة بعملية طحن";

interface MillingFeeInvoiceInput {
  customerId: string;
  warehouseId: string;
  serviceItemId: string;
  serviceTotal: number;
  discount?: number;
  paymentMethod: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
  paymentReference?: string | null;
  paid?: number;
  paymentSplits?: any[] | null;
  notes?: string | null;
  feeQuantity: number;
  documentDate?: string | null;
  /** مواد تعبئة مفوترة كبنود بضاعة في الفاتورة نفسها. */
  packaging?: MillingPackagingLineInput[];
  /** أكياس العميل المستلمة: قيمتها تسوية عينية تُخصم من الفاتورة. */
  bagExchange?: MillingBagExchangeInput | null;
}

/** تصنيفات أصناف الأمانات القابلة للتسليم للعميل: الحبوب الخام ونواتج الطحن. */
const CUSTODY_DELIVERY_ITEM_CLASSES = new Set(["RAW_MATERIAL", "FINISHED_GOOD", "BY_PRODUCT"]);
/**
 * نواتج الطحن والحبوب الخام يجوز تسليمها بالسالب عند تفعيل
 * company_settings.allow_negative_custody_delivery؛ الواجهة تعرض الحبوب الخام في ظرف مستقل.
 */
const CUSTODY_NEGATIVE_DELIVERY_OUTPUT_CLASSES = new Set([
  "RAW_MATERIAL",
  "FINISHED_GOOD",
  "BY_PRODUCT",
]);

@Injectable()
export class MillingService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly custodyRepo: CustodyRepository,
    private readonly custodyDocRepo: CustodyDocumentRepository,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
    private readonly salesRepo: SalesRepository,
    private readonly cacheService: CacheService,
    private readonly stockEngine: StockEngine,
    private readonly stockRepo: StockRepository,
    private readonly schemaRepair: MillingSchemaRepairService,
  ) {}

  private packagingDeps() {
    return {
      stockEngine: this.stockEngine,
      accountingService: this.accountingService,
      markSalesMovementsSuperseded: (tx: any, invoiceId: string) =>
        this.salesRepo.markSalesMovementsSuperseded(tx, invoiceId),
    };
  }

  /**
   * يضمن جاهزية مخطط أجور الطحن قبل فتح معاملة العمل. أي فشل هنا (صلاحيات
   * قاعدة البيانات مثلاً) لا يُخفي السبب: الفحص داخل المعاملة يعرض رسالة واضحة.
   */
  private async ensureFeeStageSchema(): Promise<void> {
    await this.schemaRepair.ensure().catch(() => undefined);
  }

  private async millingCostsSettings(tx: any): Promise<{ enabled: boolean; ratePerBag: number }> {
    const { rows } = await tx.query(
      `SELECT milling_costs_enabled, milling_fuel_rate_per_bag
         FROM public.company_settings
        WHERE id = 1
        LIMIT 1`,
    );
    return {
      enabled: rows[0]?.milling_costs_enabled !== false,
      ratePerBag: Number(rows[0]?.milling_fuel_rate_per_bag ?? 0),
    };
  }

  private async assertMillingModeActive(tx: any): Promise<void> {
    const { rows } = await tx.query(
      `SELECT catalog_modules->>'millingMode' AS milling_mode
         FROM public.company_settings
        WHERE id = 1
        LIMIT 1`,
    );
    if (rows[0]?.milling_mode === "none") {
      throw new BusinessRuleError(
        "وظائف المطحنة معطّلة حالياً لأن المنشأة مضبوطة على نمط (منشأة تجارية عامة)",
      );
    }
  }

  private async assertMillingRole(session: ServerSession, tx: any): Promise<void> {
    await this.assertMillingModeActive(tx);
    for (const r of ["owner", "manager", "warehouse", "cashier"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بإدارة أمانات وعمليات الطحن");
  }

  private async assertMillingEditRole(session: ServerSession, tx: any): Promise<void> {
    await this.assertMillingModeActive(tx);
    for (const r of ["owner", "manager", "accountant"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError(
      "تعديل سندات المطحنة المعتمدة مقتصر على المالك أو المدير أو المحاسب",
    );
  }

  private async assertMillingViewRole(session: ServerSession, tx: any): Promise<void> {
    await this.assertMillingModeActive(tx);
    for (const r of ["owner", "manager", "accountant", "warehouse", "cashier"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بعرض سجل تعديلات سندات المطحنة");
  }

  /**
   * صرف الوقود من المخزون + قيدا الوقود والعمالة لعملية طحن (دون صف التكلفة).
   * يُستخدم عند الإنشاء وعند تعديل العملية بعد عكس تكاليفها السابقة.
   */
  private async postOperationCostEntries(
    session: ServerSession,
    tx: any,
    args: {
      operationId: string;
      operationNumber: string;
      warehouseId: string;
      dieselProductId?: string | null;
      dieselQuantity?: number;
      directLaborCost?: number;
      entryDate?: string | null;
    },
  ): Promise<{
    productId: string | null;
    quantity: number;
    dieselCost: number;
    dieselUnitCost: number;
    laborCost: number;
  }> {
    const productId = args.dieselProductId ?? null;
    const quantity = Number(args.dieselQuantity ?? 0);
    const laborCost = round2(Number(args.directLaborCost ?? 0));

    if (!Number.isFinite(quantity) || quantity < 0) {
      throw new BusinessRuleError("كمية الديزل يجب أن تكون رقمًا موجبًا");
    }
    if (!Number.isFinite(laborCost) || laborCost < 0) {
      throw new BusinessRuleError("أجور العمالة المباشرة يجب أن تكون رقمًا غير سالب");
    }
    if (!productId || quantity <= 0) {
      throw new BusinessRuleError("يجب اختيار صنف الديزل وتحديد الكمية المصروفة لكل عملية طحن");
    }

    let dieselCost = 0;
    let dieselUnitCost = 0;
    if (productId && quantity > 0) {
      const { rows } = await tx.query(
        `SELECT p.name_ar AS name, p.item_class::text, p.item_nature::text, p.is_custody_item,
                public.production_inventory_account_code(p.item_class) AS inventory_account_code
           FROM public.products p
          WHERE p.id = $1::uuid AND p.is_active = true`,
        [productId],
      );
      const product = rows[0];
      if (
        !product ||
        product.item_nature !== "GOOD" ||
        product.item_class !== "RAW_MATERIAL" ||
        product.is_custody_item
      ) {
        throw new BusinessRuleError(
          "اختر صنف وقود/ديزل مخزنياً مملوكاً للمنشأة، وليس صنف أمانة أو خدمة",
        );
      }
      if (quantity !== Math.round(quantity * 1000) / 1000) {
        throw new BusinessRuleError("كمية الوقود تتجاوز دقة المخزون (ثلاث منازل عشرية)");
      }
      const { totalCost, unitCost } = await this.stockEngine.postStockDelta(tx, {
        productId,
        warehouseId: args.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: -quantity,
        unitCost: null,
        movementKind: "ISSUE",
        sourceType: "milling_fuel",
        sourceId: args.operationId,
        note: `صرف وقود لعملية الطحن ${args.operationNumber}`,
        actorId: session.userId,
        movementTypeLegacy: "adjustment",
      });
      dieselCost = round2(totalCost);
      dieselUnitCost = unitCost;
      if (dieselCost > 0) {
        const inventoryAccount = product.inventory_account_code || "1311";
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `تكلفة وقود مخزني لعملية الطحن ${args.operationNumber}`,
          entryDate: args.entryDate ?? undefined,
          sourceType: "milling_fuel_cost",
          sourceId: args.operationId,
          isSystem: true,
          lines: [
            {
              account_code: "5352",
              debit: dieselCost,
              memo: `وقود مصروف للطحن ${args.operationNumber}`,
            },
            {
              account_code: inventoryAccount,
              credit: dieselCost,
              memo: `صرف مخزون الوقود ${product.name}`,
            },
          ],
        });
      }
    }

    if (laborCost > 0) {
      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `أجور عمالة مباشرة لخدمة الطحن ${args.operationNumber}`,
        entryDate: args.entryDate ?? undefined,
        sourceType: "milling_direct_labor",
        sourceId: args.operationId,
        isSystem: true,
        lines: [
          {
            account_code: "5351",
            debit: laborCost,
            memo: `عمالة مباشرة للطحن ${args.operationNumber}`,
          },
          {
            account_code: "2221",
            credit: laborCost,
            memo: `أجور مستحقة لعملية ${args.operationNumber}`,
          },
        ],
      });
    }

    return { productId, quantity, dieselCost, dieselUnitCost, laborCost };
  }

  private async postMillingOperationCosts(
    session: ServerSession,
    tx: any,
    args: {
      operationId: string;
      operationNumber: string;
      requestId?: string | null;
      idempotencyKey?: string | null;
      millingDocumentId?: string | null;
      customerId: string;
      warehouseId: string;
      dieselProductId?: string | null;
      dieselQuantity?: number;
      directLaborCost?: number;
      entryDate?: string | null;
    },
  ): Promise<{ dieselCost: number; laborCost: number }> {
    const settings = await this.millingCostsSettings(tx);
    // تكاليف التشغيل اختيارية: عند تعطيل ميزتها تُسجَّل العملية بلا وقود ولا عمالة
    // (السجل يبقى لأنه رقم العملية ومفتاح التكرار ومرجع العكس).
    const { productId, quantity, dieselCost, dieselUnitCost, laborCost } = settings.enabled
      ? await this.postOperationCostEntries(session, tx, args)
      : { productId: null, quantity: 0, dieselCost: 0, dieselUnitCost: 0, laborCost: 0 };

    await tx.query(
      `INSERT INTO public.milling_operation_costs
         (operation_id, operation_number, request_id, milling_document_id, customer_id, warehouse_id,
          diesel_product_id, diesel_quantity, diesel_unit_cost, diesel_total_cost,
          direct_labor_cost, created_by, created_at)
       VALUES ($1::uuid, $2, $3, $4::uuid, $5::uuid, $6::uuid, $7::uuid, $8::numeric,
               $12::numeric,
               $9::numeric, $10::numeric, $11::uuid, $13::timestamptz)`,
      [
        args.operationId,
        args.operationNumber,
        args.requestId ?? args.idempotencyKey ?? null,
        args.millingDocumentId ?? null,
        args.customerId,
        args.warehouseId,
        productId,
        String(quantity),
        String(dieselCost),
        String(laborCost),
        session.userId,
        String(dieselUnitCost),
        resolveBusinessTimestamp(args.entryDate),
      ],
    );
    // تكلفة الوحدة من حركة المخزون نفسها، لا من إجمالي قيد مقرب إلى منزلتين.
    return { dieselCost, laborCost };
  }

  /**
   * منع التكرار: يعيد العملية القائمة المرتبطة بمفتاح الطلب، أو null إذا لم يوجد.
   */
  private async findOperationByIdempotencyKey(
    tx: any,
    idempotencyKey: string | null | undefined,
  ): Promise<{
    referenceNumber: string;
    dieselCost: number;
    laborCost: number;
    invoiceId: string | null;
    invoiceNumber: string | null;
    feeQuantity: number;
    prepaidApplied: number;
    total: number;
    paid: number;
  } | null> {
    if (!idempotencyKey) return null;
    const { rows } = await tx.query(
      `SELECT c.operation_number, c.diesel_total_cost, c.direct_labor_cost,
              moi.sales_invoice_id::text AS invoice_id, si.invoice_number,
              coalesce(moi.fee_quantity, 0)::text AS fee_quantity,
              coalesce(moi.prepaid_quantity_applied, 0)::text AS prepaid_applied,
              coalesce(si.total, 0)::text AS total, coalesce(si.paid, 0)::text AS paid
         FROM public.milling_operation_requests r
         JOIN public.milling_operation_costs c ON c.operation_id = r.operation_id
         LEFT JOIN public.milling_operation_invoices moi ON moi.operation_id = r.operation_id
         LEFT JOIN public.sales_invoices si ON si.id = moi.sales_invoice_id
        WHERE r.idempotency_key = $1
        FOR SHARE OF r`,
      [idempotencyKey],
    );
    if (!rows[0]) return null;
    return {
      referenceNumber: rows[0].operation_number,
      dieselCost: Number(rows[0].diesel_total_cost),
      laborCost: Number(rows[0].direct_labor_cost),
      invoiceId: rows[0].invoice_id ?? null,
      invoiceNumber: rows[0].invoice_number ?? null,
      feeQuantity: Number(rows[0].fee_quantity),
      prepaidApplied: Number(rows[0].prepaid_applied),
      total: Number(rows[0].total),
      paid: Number(rows[0].paid),
    };
  }

  async custodyIntake(
    session: ServerSession,
    input: CustodyIntakeDto,
  ): Promise<{ entryId: string; receiptNumber: string }> {
    await this.ensureFeeStageSchema();
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const receiptNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const entryId = await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        movementType: "INTAKE",
        bags: input.bags,
        kg: input.kg,
        referenceNumber: receiptNumber,
        notes: input.notes ?? null,
        createdBy: session.userId,
      });

      return { entryId, receiptNumber };
    });
  }

  /* ------------------------------------------------------------------ */
  /* سجلات الطحن: تحميل العملية، عكسها الكامل، وتعديلها بنسخة جديدة      */
  /* ------------------------------------------------------------------ */

  private async lockOperationRow(tx: any, operationNumber: string) {
    const { rows } = await tx.query(
      `SELECT c.operation_id::text, c.operation_number, c.milling_document_id::text,
              c.customer_id::text, c.warehouse_id::text, c.diesel_product_id::text,
              c.diesel_quantity, c.diesel_unit_cost, c.diesel_total_cost, c.direct_labor_cost,
              c.reversed_at, c.reversal_reason, c.created_at,
              coalesce(c.revision_count, 1) AS revision_count, c.notes,
              c.last_edit_reason, c.last_edited_at
         FROM public.milling_operation_costs c
        WHERE c.operation_number = $1 OR c.operation_id::text = $1
        FOR UPDATE OF c`,
      [operationNumber],
    );
    const op = rows[0];
    if (!op) throw new NotFoundError("عملية الطحن", operationNumber);
    return op as {
      operation_id: string;
      operation_number: string;
      milling_document_id: string | null;
      customer_id: string | null;
      warehouse_id: string;
      diesel_product_id: string | null;
      diesel_quantity: string;
      diesel_unit_cost: string;
      diesel_total_cost: string;
      direct_labor_cost: string;
      reversed_at: string | null;
      reversal_reason: string | null;
      created_at: string;
      revision_count: number;
      notes: string | null;
      last_edit_reason: string | null;
      last_edited_at: string | null;
    };
  }

  /** سطور دفتر الأمانة الأصلية للعملية: MILLING = حبوب مصروفة، ADJUSTMENT = ناتج مضاف. */
  private async loadOperationLines(tx: any, operationNumber: string, lock = false) {
    const { rows } = await tx.query(
      `SELECT l.id::text, l.entry_type::text, l.item_id::text,
              coalesce(nullif(p.name_ar, ''), p.name, '—') AS item_name,
              l.bags_in, l.bags_out, l.kg_in, l.kg_out
         FROM public.custody_ledger l
         LEFT JOIN public.products p ON p.id = l.item_id
        WHERE l.doc_number = $1
          AND l.entry_type IN ('MILLING', 'ADJUSTMENT')
        ORDER BY l.created_at, l.id
        ${lock ? "FOR UPDATE OF l" : ""}`,
      [operationNumber],
    );
    const grains: Array<{
      id: string;
      itemId: string;
      itemName: string;
      bags: number;
      kg: number;
    }> = [];
    const outputs: Array<{
      id: string;
      itemId: string;
      itemName: string;
      bags: number;
      kg: number;
    }> = [];
    for (const r of rows) {
      if (r.entry_type === "MILLING") {
        grains.push({
          id: r.id,
          itemId: r.item_id,
          itemName: r.item_name,
          bags: Number(r.bags_out),
          kg: Number(r.kg_out),
        });
      } else if (Number(r.kg_in) > 0 || Number(r.bags_in) > 0) {
        outputs.push({
          id: r.id,
          itemId: r.item_id,
          itemName: r.item_name,
          bags: Number(r.bags_in),
          kg: Number(r.kg_in),
        });
      }
    }
    return { grains, outputs };
  }

  private operationSnapshot(
    op: Awaited<ReturnType<MillingService["lockOperationRow"]>>,
    lines: Awaited<ReturnType<MillingService["loadOperationLines"]>>,
  ): Record<string, unknown> {
    const strip = (l: { itemId: string; itemName: string; bags: number; kg: number }) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      bags: l.bags,
      kg: l.kg,
    });
    return {
      operationNumber: op.operation_number,
      grains: lines.grains.map(strip),
      outputs: lines.outputs.map(strip),
      totalGrainKg: round2(lines.grains.reduce((a, l) => a + l.kg, 0)),
      totalOutputKg: round2(lines.outputs.reduce((a, l) => a + l.kg, 0)),
      dieselProductId: op.diesel_product_id,
      dieselQuantity: Number(op.diesel_quantity),
      dieselTotalCost: Number(op.diesel_total_cost),
      directLaborCost: Number(op.direct_labor_cost),
      total: round2(Number(op.diesel_total_cost) + Number(op.direct_labor_cost)),
      notes: op.notes ?? null,
    };
  }

  /**
   * عكس تكاليف العملية: إعادة الوقود بالتكلفة الحرفية المخزنة + عكس قيدي الوقود والعمالة.
   */
  private async undoOperationCosts(
    session: ServerSession,
    tx: any,
    op: Awaited<ReturnType<MillingService["lockOperationRow"]>>,
    reason: string,
    opts: { includedPackagingOnly?: boolean } = {},
  ): Promise<{ fuelRestocked: number; reversedEntryIds: string[] }> {
    let fuelRestocked = 0;
    const qty = Number(op.diesel_quantity);
    const unitCost = Number(op.diesel_unit_cost);
    if (op.diesel_product_id && qty > 0) {
      const { totalCost } = await this.stockEngine.postStockDelta(tx, {
        productId: op.diesel_product_id,
        warehouseId: op.warehouse_id,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: qty,
        unitCost,
        exactUnitCost: unitCost,
        movementKind: "RECEIPT",
        sourceType: "milling_fuel_reversal",
        sourceId: op.operation_id,
        note: `إعادة وقود عملية الطحن ${op.operation_number}: ${reason}`,
        actorId: session.userId,
        movementTypeLegacy: "adjustment",
      });
      fuelRestocked = round2(totalCost);
    }

    const { rows: entries } = await tx.query(
      `SELECT e.id::text AS id, e.entry_date::text AS entry_date
         FROM public.journal_entries e
        WHERE e.source_type IN ('milling_fuel_cost', 'milling_direct_labor')
          AND e.source_id = $1::uuid
                 AND e.status = 'POSTED'
                 AND NOT EXISTS (
                   SELECT 1 FROM public.journal_entries r
                    WHERE r.reverses_id = e.id::uuid
                      OR (r.source_type = 'journal_entry' AND r.source_id = e.id::uuid)
                 )`,
      [op.operation_id],
    );
    const reversedEntryIds: string[] = [];
    for (const e of entries as Array<{ id: string; entry_date?: string | null }>) {
      await this.accountingService.reverseJournalEntryInner(tx, session, {
        entryId: e.id,
        reason: `عملية الطحن ${op.operation_number}: ${reason}`,
        ...(e.entry_date ? { reversalDate: String(e.entry_date).slice(0, 10) } : {}),
      });
      reversedEntryIds.push(e.id);
    }
    // مواد التعبئة: تعود بالتكلفة الحرفية المحفوظة، وتخرج أكياس العميل، ويُعكس قيد 5354.
    const packagingReversal = await reversePackaging(
      this.packagingDeps(),
      tx,
      session,
      op,
      reason,
      { includedOnly: opts.includedPackagingOnly === true },
    );
    reversedEntryIds.push(...packagingReversal.reversedEntryIds);
    return { fuelRestocked, reversedEntryIds };
  }

  /**
   * قواعد تسليم الأمانات لكل صنف من بيانات الكتالوج داخل المعاملة:
   * الصنف يجب أن يكون موجوداً ونشطاً ومؤهلاً للأمانات (is_custody_item) وبتصنيف أمانة معروف،
   * وإلا يُرفض الطلب حتى لو أُرسل مباشرة إلى الـ API دون المرور بالواجهة.
   * allowsNegative صحيح عند تفعيل إعداد التسليم بالسالب لأي صنف أمانة مؤهل.
   */
  private async resolveCustodyDeliveryRules(
    tx: any,
    itemIds: string[],
  ): Promise<Map<string, { name: string; itemClass: string; allowsNegative: boolean }>> {
    const companyAllowsNegative = await this.custodyRepo.companyAllowsNegativeCustodyDelivery(tx);
    const items = await this.custodyRepo.getCustodyDeliveryItems(tx, itemIds);
    const rules = new Map<string, { name: string; itemClass: string; allowsNegative: boolean }>();
    for (const itemId of itemIds) {
      const key = itemId.toLowerCase();
      if (rules.has(key)) continue;
      const item = items.get(key);
      if (!item) {
        throw new BusinessRuleError("الصنف المطلوب تسليمه غير موجود في كتالوج الأصناف");
      }
      if (!item.isActive) {
        throw new BusinessRuleError(`لا يمكن تسليم الصنف «${item.name}» لأنه غير نشط`);
      }
      const itemClass = item.itemClass ?? "";
      if (!item.isCustodyItem || !CUSTODY_DELIVERY_ITEM_CLASSES.has(itemClass)) {
        throw new BusinessRuleError(`الصنف «${item.name}» غير مؤهل للتسليم من أمانات المطحنة`);
      }
      rules.set(key, {
        name: item.name,
        itemClass,
        // السماح مركزي من إعداد المنشأة، مع بقاء اختيار الحبوب الخام مسؤولية الواجهة.
        allowsNegative:
          companyAllowsNegative && CUSTODY_NEGATIVE_DELIVERY_OUTPUT_CLASSES.has(itemClass),
      });
    }
    return rules;
  }

  /** يمنع ترك رصيد نواتج سالب في أمانة العميل ما لم تسمح المنشأة بالسالب. */
  private async assertNonNegativeCustody(
    tx: any,
    customerId: string,
    warehouseId: string,
    items: Array<{ itemId: string; itemName: string }>,
    context: string,
  ): Promise<void> {
    if (await this.custodyRepo.getAllowNegativeCustodyDelivery(tx)) return;
    const seen = new Set<string>();
    for (const it of items) {
      if (seen.has(it.itemId)) continue;
      seen.add(it.itemId);
      const bal = await this.custodyRepo.lockCustodyBalance(tx, customerId, warehouseId, it.itemId);
      if (bal.kg < -0.0005 || bal.bags < -0.0005) {
        throw new BusinessRuleError(
          `${context}: رصيد ${it.itemName} في أمانة العميل سيصبح سالباً (${round2(bal.kg)} كجم / ${round2(bal.bags)} كيس) — غالباً سُلّمت النواتج للعميل، فعدّل أو اعكس سند التسليم أولاً`,
        );
      }
    }
  }

  private assertOperationDirectlyEditable(
    op: Awaited<ReturnType<MillingService["lockOperationRow"]>>,
    action: "تعديل" | "عكس",
  ) {
    if (op.reversed_at) {
      throw new BusinessRuleError(
        `عملية الطحن ${op.operation_number} معكوسة مسبقاً — لا يمكن ${action}ها`,
      );
    }
    if (op.milling_document_id) {
      throw new BusinessRuleError(
        `عملية الطحن ${op.operation_number} جزء من مستند خدمة مطحنة — ${action}ها يتم من سجلات الاستلام والتسليم`,
      );
    }
    if (!op.customer_id) {
      throw new BusinessRuleError(
        `عملية الطحن ${op.operation_number} بلا عميل — لا يمكن ${action}ها`,
      );
    }
  }

  async getOperationEditContext(session: ServerSession, operationNumber: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingViewRole(session, tx);
      const op = await this.lockOperationRow(tx, operationNumber);
      const lines = await this.loadOperationLines(tx, op.operation_number);
      const blockers: string[] = [];
      if (op.reversed_at) blockers.push("العملية معكوسة");
      if (op.milling_document_id)
        blockers.push("العملية جزء من مستند خدمة — تُعدّل من سجلات الاستلام والتسليم");
      const feeInvoice = await this.getOperationInvoice(tx, op.operation_id);
      const activeFee = feeInvoice && !feeInvoice.reversed_at ? feeInvoice : null;
      if (activeFee?.sales_invoice_id) {
        const invoiceBlockers = (
          await this.salesRepo.checkSalesInvoiceBlockers(tx, activeFee.sales_invoice_id, {
            status: activeFee.invoice_status,
            sale_date: (activeFee.sale_date || "").slice(0, 10),
          })
        ).filter((b) => b !== MILLING_OPERATION_INVOICE_BLOCKER);
        for (const b of invoiceBlockers) {
          blockers.push(`فاتورة الأجور ${activeFee.invoice_number}: ${b}`);
        }
      }
      return {
        feeInvoice: activeFee
          ? {
              invoiceId: activeFee.sales_invoice_id ?? null,
              invoiceNumber: activeFee.invoice_number ?? null,
              billingBasis: activeFee.billing_basis,
              feePerUnit: Number(activeFee.fee_per_unit),
              feeQuantity: Number(activeFee.fee_quantity),
              discount: Number(activeFee.discount),
              total: Number(activeFee.total),
            }
          : null,
        operationId: op.operation_id,
        operationNumber: op.operation_number,
        customerId: op.customer_id,
        warehouseId: op.warehouse_id,
        millingDocumentId: op.milling_document_id,
        dieselProductId: op.diesel_product_id,
        dieselQuantity: Number(op.diesel_quantity),
        dieselTotalCost: Number(op.diesel_total_cost),
        directLaborCost: Number(op.direct_labor_cost),
        packaging: (await loadActivePackagingRows(tx, op.operation_id)).map((r) => ({
          productId: r.product_id,
          productName: r.product_name,
          direction: r.direction,
          billing: r.billing,
          quantity: Number(r.quantity),
          unitCost: Number(r.unit_cost),
          totalCost: Number(r.total_cost),
          unitPrice: Number(r.unit_price),
          lineTotal: Number(r.line_total),
        })),
        notes: op.notes ?? null,
        createdAt: op.created_at,
        revisionCount: Number(op.revision_count ?? 1),
        reversedAt: op.reversed_at,
        grains: lines.grains,
        outputs: lines.outputs,
        blockers,
      };
    });
  }

  async getOperationRevisions(session: ServerSession, operationNumber: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingViewRole(session, tx);
      const { rows } = await tx.query(
        `SELECT r.id::text, r.document_type, r.document_id::text, r.document_number,
                r.revision_number, r.edit_reason, r.edited_by::text,
                coalesce(nullif(trim(p.full_name), ''), r.edited_by::text) AS edited_by_name,
                r.edited_at::text, r.before_snapshot, r.after_snapshot,
                r.reversed_journal_entry_id::text, r.new_journal_entry_id::text
           FROM public.invoice_revisions r
           LEFT JOIN public.profiles p ON p.id = r.edited_by
          WHERE r.document_type = 'milling_operation'
            AND (r.document_number = $1 OR r.document_id::text = $1)
          ORDER BY r.revision_number DESC`,
        [operationNumber],
      );
      return rows;
    });
  }

  /**
   * عكس كامل لعملية طحن مسجّلة (ذرّي في معاملة واحدة):
   * 1) إعادة الحبوب المصروفة إلى أمانة العميل وسحب النواتج المضافة (سطور تسوية عكسية).
   * 2) إعادة الوقود إلى مخزون المنشأة بالتكلفة الفعلية المخزنة على العملية.
   * 3) عكس قيد تكلفة الوقود وقيد أجور العمالة، ووسم صف التكلفة بالعكس.
   * العمليات المرتبطة بمستند خدمة مطحنة تُدار من سجلات الاستلام والتسليم.
   */
  async reverseMillingOperation(
    session: ServerSession,
    input: ReverseMillingOperationInput,
  ): Promise<{
    ok: boolean;
    operationNumber: string;
    fuelRestocked: number;
    laborReversed: number;
    grainsReturnedKg: number;
    outputsWithdrawnKg: number;
  }> {
    return this.txRunner
      .withTransaction(async (tx) => {
        await this.assertMillingEditRole(session, tx);
        const reason = (input.reason ?? "").trim();
        if (!reason) throw new BusinessRuleError("سبب العكس إلزامي");

        const op = await this.lockOperationRow(tx, input.operationNumber);
        this.assertOperationDirectlyEditable(op, "عكس");
        if (op.created_at && typeof this.accountingService.assertPeriodOpen === "function") {
          await this.accountingService.assertPeriodOpen(tx, String(op.created_at).slice(0, 10));
        }
        const customerId = op.customer_id as string;
        const lines = await this.loadOperationLines(tx, op.operation_number, true);
        const reversalRef = `${op.operation_number}-R`;

        // 1) أمانة العميل: الحبوب تعود، والنواتج تُسحب
        for (const g of lines.grains) {
          if (g.kg <= 0 && g.bags <= 0) continue;
          await this.custodyDocRepo.insertAdjustment(tx, {
            customerId,
            warehouseId: op.warehouse_id,
            itemId: g.itemId,
            bagsDelta: g.bags,
            kgDelta: g.kg,
            reason: `عكس الطحنة ${op.operation_number} — إعادة حبوب: ${reason}`,
            referenceNumber: reversalRef,
            createdBy: session.userId,
          });
        }
        for (const o of lines.outputs) {
          if (o.kg <= 0 && o.bags <= 0) continue;
          await this.custodyDocRepo.insertAdjustment(tx, {
            customerId,
            warehouseId: op.warehouse_id,
            itemId: o.itemId,
            bagsDelta: -o.bags,
            kgDelta: -o.kg,
            reason: `عكس الطحنة ${op.operation_number} — سحب ناتج: ${reason}`,
            referenceNumber: reversalRef,
            createdBy: session.userId,
          });
        }
        await this.assertNonNegativeCustody(
          tx,
          customerId,
          op.warehouse_id,
          lines.outputs,
          "تعذر عكس الطحنة",
        );

        // 2+3) الوقود والقيود
        const { fuelRestocked, reversedEntryIds } = await this.undoOperationCosts(
          session,
          tx,
          op,
          `عكس: ${reason}`,
        );

        // 4) فاتورة الأجور (إن وُجدت) تُلغى، ويعود المدفوع مسبقاً الذي استهلكته العملية
        const feeReversal = await this.cancelOperationInvoice(tx, session, op, reason);
        reversedEntryIds.push(...feeReversal.reversedEntryIds);
        await this.restorePrepaidForOperation(tx, session, op.operation_id, reversalRef);

        await tx.query(
          `UPDATE public.milling_operation_costs
            SET reversed_at = now(), reversal_reason = $2, reversed_by = $3::uuid
          WHERE operation_id = $1::uuid`,
          [op.operation_id, reason, session.userId],
        );

        const grainsReturnedKg = round2(lines.grains.reduce((a, l) => a + l.kg, 0));
        const outputsWithdrawnKg = round2(lines.outputs.reduce((a, l) => a + l.kg, 0));
        await tx.query(
          `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'milling.operation.reversed', 'milling_operation_cost', $2::uuid,
           jsonb_build_object('operation_number', $3::text, 'reason', $4::text,
                              'fuel_restocked', $5::numeric, 'labor_reversed', $6::numeric,
                              'reversed_entries', $7::int, 'grains_returned_kg', $8::numeric,
                              'outputs_withdrawn_kg', $9::numeric))`,
          [
            session.userId,
            op.operation_id,
            op.operation_number,
            reason,
            String(fuelRestocked),
            String(round2(Number(op.direct_labor_cost))),
            reversedEntryIds.length,
            String(grainsReturnedKg),
            String(outputsWithdrawnKg),
          ],
        );

        return {
          ok: true,
          operationNumber: op.operation_number,
          fuelRestocked,
          laborReversed: round2(Number(op.direct_labor_cost)),
          grainsReturnedKg,
          outputsWithdrawnKg,
        };
      })
      .then((result) => {
        this.cacheService.delete("catalog:customers");
        return result;
      });
  }

  /**
   * تعديل عملية طحن معتمدة: يعكس أثرها (الأمانة + الوقود + القيود) ثم يعيد ترحيلها
   * بالقيم الجديدة تحت نفس الرقم، ويرفع رقم النسخة ويحفظ لقطة قبل/بعد في سجل التعديلات.
   */
  async updateMillingOperation(
    session: ServerSession,
    operationNumber: string,
    input: UpdateMillingOperationInput,
  ): Promise<{
    ok: true;
    operationNumber: string;
    revisionNumber: number;
    dieselCost: number;
    laborCost: number;
  }> {
    await this.ensureFeeStageSchema();
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingEditRole(session, tx);
      const settings = await this.millingCostsSettings(tx);
      const reason = (input.editReason ?? "").trim();
      if (reason.length < 3) throw new ValidationError("سبب التعديل إلزامي (3 أحرف على الأقل)");

      const op = await this.lockOperationRow(tx, operationNumber);
      this.assertOperationDirectlyEditable(op, "تعديل");
      if (op.created_at && typeof this.accountingService.assertPeriodOpen === "function") {
        await this.accountingService.assertPeriodOpen(tx, String(op.created_at).slice(0, 10));
      }
      const currentRevision = Number(op.revision_count ?? 1);
      if (input.expectedRevision && input.expectedRevision !== currentRevision) {
        throw new BusinessRuleError(
          `تم تعديل عملية الطحن ${op.operation_number} من مستخدم آخر (النسخة الحالية V${currentRevision}) — أعد تحميل الشاشة`,
        );
      }
      const customerId = op.customer_id as string;
      const before = await this.loadOperationLines(tx, op.operation_number, true);
      const beforeSnapshot = this.operationSnapshot(op, before);

      // مواد التعبئة: التعديل يقبل «ضمن الخدمة» فقط (المفوترة جزء من فاتورة تُعكس لا تُعدّل).
      // إن لم يرسل العميل القديم الحقل نحتفظ بالمواد السابقة كما هي (تُعكس ثم يُعاد صرفها).
      // المفوترة وأكياس العميل جزء من فاتورة الأجور: تبقى كما هي ويُعاد تسعير الفاتورة حولها.
      const previousPackaging = (await loadActivePackagingRows(tx, op.operation_id)).filter(
        (r) => r.billing === "INCLUDED",
      );
      const nextPackaging = normalizePackagingLines(
        input.packaging ??
          previousPackaging.map((r) => ({
            productId: r.product_id,
            quantity: Number(r.quantity),
            billing: "INCLUDED" as const,
            unitPrice: 0,
          })),
      ).filter((l) => l.billing === "INCLUDED");
      if (settings.enabled && input.packaging?.some((l) => l.billing !== "INCLUDED")) {
        throw new BusinessRuleError(
          "لا يمكن إضافة مواد تعبئة مفوترة عند التعديل — اجعلها «ضمن الخدمة» أو اعكس العملية وأعد تسجيلها",
        );
      }
      if (!settings.enabled && nextPackaging.length > 0) {
        throw new BusinessRuleError(
          "ميزة تكاليف الطحن معطلة في إعدادات المنشأة — لا يمكن تعديل مواد التعبئة لهذه العملية",
        );
      }
      if (nextPackaging.length > 0) await assertPackagingSchema(tx);

      // 1) عكس التكاليف السابقة
      const { reversedEntryIds } = await this.undoOperationCosts(
        session,
        tx,
        op,
        `تعديل V${currentRevision + 1}: ${reason}`,
        { includedPackagingOnly: true },
      );

      // 2) حذف سطور الأمانة السابقة ثم التحقق من رصيد الحبوب للقيم الجديدة
      await tx.query(
        `DELETE FROM public.custody_ledger
          WHERE doc_number = $1 AND entry_type IN ('MILLING', 'ADJUSTMENT')`,
        [op.operation_number],
      );
      type Line = { itemId: string; bags: number; kg: number };
      const grains = input.grains as Line[];
      const outputs = input.outputs as Line[];
      const requested = new Map<string, { bags: number; kg: number }>();
      for (const g of grains) {
        const r = requested.get(g.itemId) ?? { bags: 0, kg: 0 };
        r.bags += g.bags;
        r.kg += g.kg;
        requested.set(g.itemId, r);
      }
      for (const [itemId, r] of requested) {
        const bal = await this.custodyRepo.lockCustodyBalance(
          tx,
          customerId,
          op.warehouse_id,
          itemId,
        );
        if (bal.kg < r.kg || (r.bags > 0 && bal.bags < r.bags)) {
          throw new BusinessRuleError(
            `رصيد أمانات الحبوب غير كافٍ للتعديل: المتاح (${round2(bal.kg)} كجم / ${round2(bal.bags)} كيس)، المطلوب (${round2(r.kg)} كجم / ${round2(r.bags)} كيس)`,
          );
        }
      }

      // 3) إعادة ترحيل التكاليف (عند تعطيل ميزة التكاليف: بلا وقود ولا عمالة)
      const costs = settings.enabled
        ? await this.postOperationCostEntries(session, tx, {
            operationId: op.operation_id,
            operationNumber: op.operation_number,
            warehouseId: op.warehouse_id,
            dieselProductId: input.dieselProductId,
            dieselQuantity: input.dieselQuantity,
            directLaborCost: input.directLaborCost ?? 0,
            entryDate: op.created_at ? String(op.created_at).slice(0, 10) : null,
          })
        : { productId: null, quantity: 0, dieselCost: 0, dieselUnitCost: 0, laborCost: 0 };
      if (settings.enabled && (!costs.productId || costs.quantity <= 0)) {
        throw new BusinessRuleError("يجب اختيار صنف الديزل وتحديد الكمية المصروفة لكل عملية طحن");
      }
      if (nextPackaging.length > 0) {
        const included = await postIncludedPackaging(this.packagingDeps(), tx, session, {
          operationId: op.operation_id,
          operationNumber: op.operation_number,
          warehouseId: op.warehouse_id,
          lines: nextPackaging,
          entryDate: op.created_at ? String(op.created_at).slice(0, 10) : null,
        });
        await insertPackagingRows(tx, session, {
          operationId: op.operation_id,
          operationNumber: op.operation_number,
          customerId,
          warehouseId: op.warehouse_id,
          lines: included,
        });
      }

      // 4) سطور الأمانة الجديدة بنفس الرقم والتاريخ الأصلي
      const nextRevision = currentRevision + 1;
      const notes = input.notes ?? op.notes ?? "";
      for (const g of grains) {
        await this.custodyRepo.insertCustodyMovement(tx, {
          customerId,
          warehouseId: op.warehouse_id,
          itemId: g.itemId,
          movementType: "MILLING_INPUT",
          bags: g.bags,
          kg: g.kg,
          referenceNumber: op.operation_number,
          notes: `صرف حبوب للطحن — ${notes}`,
          createdBy: session.userId,
          createdAt: op.created_at,
          revisionCount: nextRevision,
          editedBy: session.userId,
          editReason: reason,
        });
      }
      for (const o of outputs) {
        await this.custodyRepo.insertCustodyMovement(tx, {
          customerId,
          warehouseId: op.warehouse_id,
          itemId: o.itemId,
          movementType: "OUTPUT",
          bags: o.bags,
          kg: o.kg,
          referenceNumber: op.operation_number,
          notes: `ناتج طحن — ${notes}`,
          createdBy: session.userId,
          createdAt: op.created_at,
          revisionCount: nextRevision,
          editedBy: session.userId,
          editReason: reason,
        });
      }
      // تقليل ناتج سبق تسليمه لا يجوز أن يترك أمانة سالبة
      await this.assertNonNegativeCustody(
        tx,
        customerId,
        op.warehouse_id,
        before.outputs,
        "تعذر تعديل الطحنة",
      );

      // 4-ب) فاتورة الأجور المرتبطة تُعدَّل في مكانها بالكمية الجديدة (نفس الرقم والسعر والدفع)
      const feeRepricing = await this.repriceOperationInvoice(tx, session, op, {
        grains,
        reason,
        revision: nextRevision,
        notes: input.notes ?? op.notes ?? null,
      });
      if (feeRepricing?.reversedEntryIds?.length)
        reversedEntryIds.push(...feeRepricing.reversedEntryIds);

      // 5) تحديث صف التكلفة والنسخة
      await tx.query(
        `UPDATE public.milling_operation_costs
            SET diesel_product_id = $2::uuid,
                diesel_quantity = $3::numeric,
                diesel_total_cost = $4::numeric,
                diesel_unit_cost = $10::numeric,
                direct_labor_cost = $5::numeric,
                notes = $6,
                revision_count = $7::int,
                last_edited_at = now(),
                last_edited_by = $8::uuid,
                last_edit_reason = $9
          WHERE operation_id = $1::uuid`,
        [
          op.operation_id,
          costs.productId,
          String(costs.quantity),
          String(costs.dieselCost),
          String(costs.laborCost),
          input.notes ?? op.notes ?? null,
          nextRevision,
          session.userId,
          reason,
          String(costs.dieselUnitCost),
        ],
      );

      const updatedOp = await this.lockOperationRow(tx, op.operation_number);
      const afterLines = await this.loadOperationLines(tx, op.operation_number);
      await this.custodyDocRepo.insertMillingRevision(tx, {
        documentType: "milling_operation",
        documentId: op.operation_id,
        documentNumber: op.operation_number,
        revisionNumber: nextRevision,
        editReason: reason,
        editedBy: session.userId,
        beforeSnapshot,
        afterSnapshot: {
          ...this.operationSnapshot(updatedOp, afterLines),
          ...(feeRepricing ? { feeInvoice: feeRepricing.snapshot } : {}),
        },
        reversedJournalEntryId: reversedEntryIds[0] ?? null,
        newJournalEntryId: null,
      });

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'milling.operation.edited', 'milling_operation_cost', $2::uuid,
           jsonb_build_object('operation_number', $3::text, 'reason', $4::text,
                              'revision', $5::int))`,
        [session.userId, op.operation_id, op.operation_number, reason, nextRevision],
      );

      return {
        ok: true as const,
        operationNumber: op.operation_number,
        revisionNumber: nextRevision,
        dieselCost: costs.dieselCost,
        laborCost: costs.laborCost,
      };
    });
  }

  /**
   * مفتاح تكرار (idempotency) لمسارات الطحن المباشرة: إعادة إرسال الطلب نفسه
   * تعيد رقم العملية الأصلي بدل إنشاء صرف وقود/قيد ثاني. يُنفّذ داخل نفس المعاملة
   * فأي تزامن يفشل بقيد المفتاح الأساسي ويرجع المعاملة كلها.
   */
  private async registerOperationRequest(
    tx: any,
    idempotencyKey: string,
    operationId: string,
  ): Promise<void> {
    await this.assertOperationRequestFresh(tx, idempotencyKey);
    await tx.query(
      `INSERT INTO public.milling_operation_requests (idempotency_key, operation_id)
       VALUES ($1, $2::uuid)`,
      [idempotencyKey, operationId],
    );
  }

  /** يرفض مبكراً (قبل أي صرف وقود أو قيد) طلباً سبق تسجيله بنفس مفتاح التكرار. */
  private async assertOperationRequestFresh(tx: any, idempotencyKey: string): Promise<void> {
    const { rows } = await tx.query(
      `SELECT operation_id::text FROM public.milling_operation_requests
        WHERE idempotency_key = $1
        FOR UPDATE`,
      [idempotencyKey],
    );
    if (rows[0]) {
      const { rows: op } = await tx.query(
        `SELECT operation_number FROM public.milling_operation_costs WHERE operation_id = $1::uuid`,
        [rows[0].operation_id],
      );
      throw new BusinessRuleError(
        op[0]?.operation_number
          ? `تم تسجيل هذه العملية مسبقاً تحت الرقم ${op[0].operation_number} — لن تُكرر التكلفة`
          : "تم تسجيل هذه العملية مسبقاً — لن تُكرر التكلفة",
      );
    }
  }

  /** المسارات القديمة (طحن صنف واحد / معالجة مستند) لا تُصدر فاتورة أجور:
   *  تستهلك المدفوع مسبقاً، وفي مرحلة «الطحن» ترفض أي كمية غير مدفوعة. */
  private async consumePrepaidOrRequireMillingScreen(
    tx: any,
    session: ServerSession,
    args: {
      customerId: string;
      warehouseId: string;
      grains: Array<{ itemId: string; bags: number; kg: number }>;
      operationId: string;
      reference: string;
    },
  ): Promise<void> {
    const stage = await this.millingFeeStage(tx);
    const { milledQty, prepaidApplied } = await this.consumePrepaidForMilling(tx, session, {
      ...args,
      basis: "PER_KG",
    });
    if (stage === "milling" && milledQty - prepaidApplied > 0.0005) {
      throw new BusinessRuleError(
        "توجد كمية غير مدفوعة الأجور — سجّل الطحن من شاشة طحن الحبوب لإصدار فاتورة الأجور",
      );
    }
  }

  async custodyMilling(
    session: ServerSession,
    input: CustodyMillingDto,
  ): Promise<{ ok: boolean; referenceNumber: string; dieselCost: number; laborCost: number }> {
    await this.ensureFeeStageSchema();
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const existing = await this.findOperationByIdempotencyKey(tx, input.requestId);
      if (existing) {
        return {
          ok: true,
          referenceNumber: existing.referenceNumber,
          dieselCost: existing.dieselCost,
          laborCost: existing.laborCost,
        };
      }

      const currentBalance = await this.custodyRepo.lockCustodyBalance(
        tx,
        input.customerId,
        input.warehouseId,
        input.grainItemId,
      );

      // B6: الحاجب بالوزن والأكياس معًا — يفشل إن لم يكن كلاهما كافياً.
      if (
        currentBalance.kg < input.kgIn ||
        (input.bagsIn > 0 && currentBalance.bags < input.bagsIn)
      ) {
        throw new BusinessRuleError(
          `رصيد أمانات الحبوب غير كافٍ للطحن: المتاح (${currentBalance.kg} كجم / ${currentBalance.bags} كيس)، المطلوب (${input.kgIn} كجم / ${input.bagsIn} كيس)`,
        );
      }

      const referenceNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const operationId = randomUUID();
      if (input.requestId) await this.assertOperationRequestFresh(tx, input.requestId);
      const operationCosts = await this.postMillingOperationCosts(session, tx, {
        operationId,
        operationNumber: referenceNumber,
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        dieselProductId: input.dieselProductId,
        dieselQuantity: input.dieselQuantity,
        directLaborCost: input.directLaborCost,
      });
      // يُسجَّل مفتاح التكرار بعد إنشاء سجل milling_operation_costs لأن
      // milling_operation_requests.operation_id مفتاح أجنبي فوري إليه؛ تسجيله قبله
      // كان يُفشل كل عملية طحن بخطأ «مرجع غير صالح» (409). أي تكرار يُرجع المعاملة كاملة.
      if (input.requestId) {
        await this.registerOperationRequest(tx, input.requestId, operationId);
      }
      await this.consumePrepaidOrRequireMillingScreen(tx, session, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        grains: [{ itemId: input.grainItemId, bags: input.bagsIn, kg: input.kgIn }],
        operationId,
        reference: referenceNumber,
      });

      // 1. خروج الحبوب للطحن
      await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.grainItemId,
        movementType: "MILLING_INPUT",
        bags: input.bagsIn,
        kg: input.kgIn,
        referenceNumber,
        notes: `صرف حبوب للطحن — ${input.notes ?? ""}`,
        createdBy: session.userId,
      });

      // 2. دخول النواتج (دقيق/ردة) في أمانات العميل
      await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.outputItemId,
        movementType: "OUTPUT",
        bags: input.bagsOut,
        kg: input.kgOut,
        referenceNumber,
        notes: `ناتج طحن — ${input.notes ?? ""}`,
        createdBy: session.userId,
      });

      return { ok: true, referenceNumber, ...operationCosts };
    });
  }

  async custodyDelivery(
    session: ServerSession,
    input: CustodyDeliveryDto,
  ): Promise<{ entryId: string; deliveryNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const rules = await this.resolveCustodyDeliveryRules(tx, [input.itemId]);

      const currentBalance = await this.custodyRepo.lockCustodyBalance(
        tx,
        input.customerId,
        input.warehouseId,
        input.itemId,
      );

      const allowsNegative = rules.get(input.itemId.toLowerCase())?.allowsNegative === true;

      // B6: الحاجب بالوزن والأكياس معًا — يفشل إن لم يكن كلاهما كافياً، إلا لنواتج الطحن عند تفعيل التسليم السالب.
      if (
        !allowsNegative &&
        (currentBalance.kg < input.kg || (input.bags > 0 && currentBalance.bags < input.bags))
      ) {
        throw new BusinessRuleError(
          `رصيد الأمانات المتاح للتسليم غير كافٍ: المتاح (${currentBalance.kg} كجم / ${currentBalance.bags} كيس)، المطلوب (${input.kg} كجم / ${input.bags} كيس)`,
        );
      }

      const deliveryNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const entryId = await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        movementType: "DELIVERY",
        bags: input.bags,
        kg: input.kg,
        referenceNumber: deliveryNumber,
        notes: input.notes ?? null,
        createdBy: session.userId,
      });

      return { entryId, deliveryNumber };
    });
  }

  async custodyDeliveryBatch(
    session: ServerSession,
    input: CustodyDeliveryBatchDto,
  ): Promise<{ deliveryNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const groupedLines = new Map<string, { itemId: string; bags: number; kg: number }>();
      for (const line of input.lines) {
        const existing = groupedLines.get(line.itemId);
        if (existing) {
          existing.bags += line.bags;
          existing.kg += line.kg;
        } else {
          groupedLines.set(line.itemId, {
            itemId: line.itemId,
            bags: line.bags ?? 0,
            kg: line.kg ?? 0,
          });
        }
      }

      const deliveryLines = [...groupedLines.values()].sort((left, right) =>
        left.itemId.localeCompare(right.itemId),
      );

      const rules = await this.resolveCustodyDeliveryRules(
        tx,
        deliveryLines.map((line) => line.itemId),
      );

      for (const line of deliveryLines) {
        const currentBalance = await this.custodyRepo.lockCustodyBalance(
          tx,
          input.customerId,
          input.warehouseId,
          line.itemId,
        );
        const allowsNegative = rules.get(line.itemId.toLowerCase())?.allowsNegative === true;
        if (
          !allowsNegative &&
          (currentBalance.kg < line.kg || (line.bags > 0 && currentBalance.bags < line.bags))
        ) {
          throw new BusinessRuleError(
            `رصيد الأمانات المتاح للتسليم غير كافٍ لأحد الأصناف: المتاح (${currentBalance.kg} كجم / ${currentBalance.bags} كيس)، المطلوب (${line.kg} كجم / ${line.bags} كيس)`,
          );
        }
      }

      const deliveryNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      for (const line of deliveryLines) {
        await this.custodyRepo.insertCustodyMovement(tx, {
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          itemId: line.itemId,
          movementType: "DELIVERY",
          bags: line.bags,
          kg: line.kg,
          referenceNumber: deliveryNumber,
          notes: input.notes ?? null,
          createdBy: session.userId,
          createdAt: input.documentDate ?? null,
        });
      }

      return { deliveryNumber };
    });
  }

  /**
   * B1: استلام أمانة متعدد الأصناف — سند واحد لكل أنواع الحبوب المستلمة.
   */
  async custodyIntakeMulti(
    session: ServerSession,
    input: CustodyIntakeMultiDto,
  ): Promise<{ ok: boolean; receiptNumber: string; entryIds: string[] }> {
    await this.ensureFeeStageSchema();
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const receiptNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const entryIds: string[] = [];
      for (const line of input.lines) {
        entryIds.push(
          await this.custodyRepo.insertCustodyMovement(tx, {
            customerId: input.customerId,
            warehouseId: input.warehouseId,
            itemId: line.itemId,
            movementType: "INTAKE",
            bags: line.bags,
            kg: line.kg,
            referenceNumber: receiptNumber,
            notes: input.notes ?? null,
            createdBy: session.userId,
          }),
        );
      }
      return { ok: true, receiptNumber, entryIds };
    });
  }

  /**
   * B1: طحن متعدد — عدة أنواع حبوب تُصرف وتدخل نواتج عدة في العملية نفسها.
   * كل صنف حبوب يُحاجب برصيده (أكياس + وزن) قبل الصرف.
   * منع التكرار: request_id المرسل من العميل — إعادة الطلب نفسه
   * تعيد العملية القائمة بدل إنشاء صرف وتكلفة مكررين.
   */
  /**
   * يستهلك رصيد «المدفوع مسبقاً» لكل صنف حبوب داخل عملية الطحن ويعيد الكمية
   * المطحونة والمستهلكة بوحدة أساس الفوترة. يُستدعى قبل إدراج حركات الصرف.
   */
  private async consumePrepaidForMilling(
    tx: any,
    session: ServerSession,
    args: {
      customerId: string;
      warehouseId: string;
      grains: Array<{ itemId: string; bags: number; kg: number }>;
      basis: "PER_BAG" | "PER_KG";
      operationId: string;
      reference: string;
    },
  ): Promise<{ milledQty: number; prepaidApplied: number }> {
    await this.assertMillingFeeStageSchema(tx);
    const byItem = new Map<string, { bags: number; kg: number }>();
    for (const g of args.grains) {
      const cur = byItem.get(g.itemId) ?? { bags: 0, kg: 0 };
      cur.bags += Number(g.bags || 0);
      cur.kg += Number(g.kg || 0);
      byItem.set(g.itemId, cur);
    }
    // الأجر بالكيس = أجر كيس 50 كجم: كيس صنف 25 كجم نصف كيس، و10 كجم خُمس كيس.
    const packKgByItem = new Map<string, number | null>();
    if (args.basis === "PER_BAG" && byItem.size > 0) {
      const { rows: products } = await tx.query(
        `SELECT id::text, package_weight_kg::text AS package_weight_kg, name_ar, name
           FROM public.products WHERE id = ANY($1::uuid[])`,
        [[...byItem.keys()]],
      );
      for (const p of products as Array<{
        id: string;
        package_weight_kg: string | null;
        name_ar: string | null;
        name: string | null;
      }>) {
        packKgByItem.set(p.id.toLowerCase(), packKgOfProduct(p));
      }
    }
    let milledQty = 0;
    let prepaidApplied = 0;
    for (const [itemId, q] of byItem) {
      const packKg = packKgByItem.get(itemId.toLowerCase()) ?? null;
      const { rows } = await tx.query(
        `SELECT prepaid_bags::text AS bags, prepaid_kg::text AS kg
           FROM public.milling_fee_prepaid_balances
          WHERE customer_id = $1::uuid AND warehouse_id = $2::uuid AND item_id = $3::uuid`,
        [args.customerId, args.warehouseId, itemId],
      );
      const pb = Number(rows[0]?.bags ?? 0);
      const pk = Number(rows[0]?.kg ?? 0);
      // رصيد مسبق سالب (تعديل سند استلام بعد استهلاكه) لا يُستهلك ولا يرفع الكمية المفوترة.
      const useBags = round3(Math.max(0, Math.min(pb, q.bags)));
      const useKg = round3(Math.max(0, Math.min(pk, q.kg)));
      milledQty += args.basis === "PER_BAG" ? equivalentFeeBags(q.bags, packKg) : q.kg;
      prepaidApplied += args.basis === "PER_BAG" ? equivalentFeeBags(useBags, packKg) : useKg;
      if (useBags > 0 || useKg > 0) {
        await this.insertPrepaidRow(tx, session, {
          customerId: args.customerId,
          warehouseId: args.warehouseId,
          itemId,
          bags: -useBags,
          kg: -useKg,
          sourceType: "milling_consumed",
          sourceId: args.operationId,
          reference: args.reference,
        });
      }
    }
    return { milledQty: round3(milledQty), prepaidApplied: round3(prepaidApplied) };
  }

  /** يعيد ما استهلكته عملية طحن من رصيد «المدفوع مسبقاً» (عند العكس). */
  private async restorePrepaidForOperation(
    tx: any,
    session: ServerSession,
    operationId: string,
    reference: string,
  ): Promise<void> {
    const { rows } = await tx.query(
      `SELECT customer_id::text, warehouse_id::text, item_id::text,
              sum(bags)::text AS bags, sum(kg)::text AS kg
         FROM public.milling_fee_prepaid_ledger
        WHERE source_id = $1::uuid
          AND source_type IN ('milling_consumed', 'milling_reversed')
        GROUP BY customer_id, warehouse_id, item_id`,
      [operationId],
    );
    for (const r of rows) {
      await this.insertPrepaidRow(tx, session, {
        customerId: r.customer_id,
        warehouseId: r.warehouse_id,
        itemId: r.item_id,
        bags: -Number(r.bags),
        kg: -Number(r.kg),
        sourceType: "milling_reversed",
        sourceId: operationId,
        reference,
      });
    }
  }

  /**
   * فاتورة أجور عملية الطحن: الكمية المفوترة = المطحون − المدفوع مسبقاً.
   * لا يُسمح بأجور صفرية على كمية غير مدفوعة.
   */
  private async issueMillingOperationInvoice(
    tx: any,
    session: ServerSession,
    args: {
      operationId: string;
      operationNumber: string;
      customerId: string;
      warehouseId: string;
      fee: NonNullable<CustodyMillingMultiDto["fee"]>;
      milledQty: number;
      prepaidApplied: number;
      notes?: string | null;
      documentDate?: string | null;
      packaging?: MillingPackagingLineInput[];
      bagExchange?: MillingBagExchangeInput | null;
    },
  ): Promise<{
    invoiceId: string | null;
    invoiceNumber: string | null;
    feeQuantity: number;
    total: number;
    paid: number;
    advanceApplied: number;
    remaining: number;
    packagingTotal: number;
    inKindApplied: number;
  }> {
    const feeQuantity = round3(Math.max(0, args.milledQty - args.prepaidApplied));
    const basis = args.fee.billingBasis;
    const feePerUnit = Number(args.fee.feePerUnit);
    if (feeQuantity > 0 && !(feePerUnit > 0)) {
      throw new BusinessRuleError("لا يُسمح بالطحن بأجور صفرية — أدخل الأجر لكل وحدة");
    }
    let invoiceId: string | null = null;
    let invoiceNumber: string | null = null;
    let gross = 0;
    let discount = 0;
    let total = 0;
    let paid = 0;
    let advanceApplied = 0;
    let remaining = 0;
    let inKindApplied = 0;
    const billedPackaging = (args.packaging ?? []).filter((l) => l.billing === "BILLED");
    const packagingTotal = packagingBilledTotal(billedPackaging);
    if (feeQuantity <= 0 && packagingTotal <= 0 && args.bagExchange) {
      throw new BusinessRuleError(
        "لا توجد فاتورة يُخصم منها ثمن أكياس العميل — كل الكمية مدفوعة الأجور مسبقاً ولا مواد تعبئة مفوترة",
      );
    }
    if (feeQuantity > 0 || packagingTotal > 0) {
      gross = feeQuantity > 0 ? round2(feePerUnit * feeQuantity) : 0;
      if (feeQuantity > 0 && !(gross > 0)) {
        throw new BusinessRuleError(
          "لا يُسمح بالطحن بأجور صفرية — إجمالي الأجور يجب أن يكون أكبر من صفر",
        );
      }
      discount = round2(args.fee.discount ?? 0);
      if (discount > gross) {
        throw new BusinessRuleError("الخصم لا يمكن أن يتجاوز إجمالي أجور الخدمة");
      }
      const feeInput: MillingFeeInvoiceInput = {
        customerId: args.customerId,
        warehouseId: args.warehouseId,
        serviceItemId: args.fee.serviceItemId,
        serviceTotal: gross,
        discount,
        paymentMethod: args.fee.paymentMethod,
        cashboxId: args.fee.cashboxId ?? null,
        bankAccountId: args.fee.bankAccountId ?? null,
        paymentMethodId: args.fee.paymentMethodId ?? null,
        paymentReference: args.fee.paymentReference ?? null,
        paid: args.fee.paid ?? 0,
        paymentSplits: args.fee.paymentSplits ?? null,
        notes: [`أجور طحن العملية ${args.operationNumber}`, args.notes?.trim() || null]
          .filter(Boolean)
          .join(" — "),
        feeQuantity,
        documentDate: args.documentDate ?? null,
        packaging: billedPackaging,
        bagExchange: args.bagExchange ?? null,
      };
      const settlement = await this.prepareFeeSettlement(tx, feeInput);
      const inv = await this.insertFeeInvoice(tx, session, feeInput, settlement);
      invoiceId = inv.invoiceId;
      invoiceNumber = inv.invoiceNumber;
      // المخزون قبل القيد: أكياس العميل تدخل أولاً ثم تُصرف المواد المفوترة بتكلفتها الفعلية.
      const packagingPosted: PackagingPostedLine[] = [];
      if (args.bagExchange) {
        packagingPosted.push(
          await receiveExchangeBags(this.packagingDeps(), tx, session, {
            operationId: args.operationId,
            operationNumber: args.operationNumber,
            warehouseId: args.warehouseId,
            exchange: args.bagExchange,
          }),
        );
      }
      if (billedPackaging.length > 0) {
        packagingPosted.push(
          ...(await issueBilledPackaging(this.packagingDeps(), tx, session, {
            invoiceId,
            invoiceNumber,
            operationNumber: args.operationNumber,
            warehouseId: args.warehouseId,
            lines: billedPackaging,
          })),
        );
      }
      await this.postFeeInvoiceEffects(tx, session, feeInput, settlement, {
        invoiceId,
        invoiceNumber,
        referenceNumber: args.operationNumber,
        journalSourceType: "sales_invoice",
        journalSourceId: invoiceId,
        packagingPosted,
      });
      if (packagingPosted.length > 0) {
        await insertPackagingRows(tx, session, {
          operationId: args.operationId,
          operationNumber: args.operationNumber,
          customerId: args.customerId,
          warehouseId: args.warehouseId,
          salesInvoiceId: invoiceId,
          lines: packagingPosted,
        });
      }
      total = settlement.total;
      paid = settlement.totalSettled;
      advanceApplied = settlement.advanceApplied;
      remaining = settlement.finalRemaining;
      inKindApplied = settlement.inKindApplied;
    }
    await tx.query(
      `INSERT INTO public.milling_operation_invoices
         (operation_id, operation_number, sales_invoice_id, customer_id, warehouse_id,
          service_item_id, billing_basis, fee_per_unit, milled_quantity,
          prepaid_quantity_applied, fee_quantity, gross_amount, discount, total, created_by)
       VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7, $8::numeric, $9::numeric,
               $10::numeric, $11::numeric, $12::numeric, $13::numeric, $14::numeric, $15::uuid)`,
      [
        args.operationId,
        args.operationNumber,
        invoiceId,
        args.customerId,
        args.warehouseId,
        args.fee.serviceItemId,
        basis,
        String(roundUnit9(feePerUnit)),
        String(args.milledQty),
        String(Math.min(args.prepaidApplied, args.milledQty)),
        String(feeQuantity),
        String(gross),
        String(discount),
        String(total),
        session.userId,
      ],
    );
    if (packagingTotal > 0 || inKindApplied > 0) {
      await tx.query(
        `UPDATE public.milling_operation_invoices
            SET packaging_total = $2::numeric, in_kind_credit = $3::numeric
          WHERE operation_id = $1::uuid`,
        [args.operationId, String(packagingTotal), String(inKindApplied)],
      );
    }
    return {
      invoiceId,
      invoiceNumber,
      feeQuantity,
      total,
      paid,
      advanceApplied,
      remaining,
      packagingTotal,
      inKindApplied,
    };
  }

  /**
   * تعديل فاتورة أجور عملية الطحن في مكانها عند تعديل الكميات المطحونة:
   * يُعكس قيدها وأثرها على ذمة العميل وتقسيمات الدفع، ثم يُعاد احتساب الكمية المفوترة
   * (المطحون − المدفوع مسبقاً) بنفس أجر الوحدة والخصم ووسيلة الدفع، وتبقى مواد التعبئة
   * المفوترة وأكياس العميل كما هي، ويُعاد ترحيل القيد والذمة تحت رقم الفاتورة نفسه.
   */
  private async repriceOperationInvoice(
    tx: any,
    session: ServerSession,
    op: Awaited<ReturnType<MillingService["lockOperationRow"]>>,
    args: {
      grains: Array<{ itemId: string; bags: number; kg: number }>;
      reason: string;
      revision: number;
      notes?: string | null;
    },
  ): Promise<{ reversedEntryIds: string[]; snapshot: Record<string, unknown> } | null> {
    const row = await this.getOperationInvoice(tx, op.operation_id);
    if (!row || row.reversed_at) return null;
    const customerId = op.customer_id as string;
    const reference = `${op.operation_number} v${args.revision}`;
    const basis: "PER_BAG" | "PER_KG" = row.billing_basis === "PER_BAG" ? "PER_BAG" : "PER_KG";

    // المدفوع مسبقاً يتبع الكمية الجديدة: يعود ما استهلكته العملية ثم يُستهلك من جديد.
    await this.restorePrepaidForOperation(tx, session, op.operation_id, reference);
    const { milledQty, prepaidApplied } = await this.consumePrepaidForMilling(tx, session, {
      customerId,
      warehouseId: op.warehouse_id,
      grains: args.grains,
      basis,
      operationId: op.operation_id,
      reference,
    });
    const feeQuantity = round3(Math.max(0, milledQty - prepaidApplied));
    const feePerUnit = Number(row.fee_per_unit) || 0;
    const reversedEntryIds: string[] = [];

    if (!row.sales_invoice_id) {
      if (feeQuantity > 0.0005) {
        throw new BusinessRuleError(
          `الكمية بعد التعديل تتجاوز المدفوع مسبقاً بـ ${feeQuantity} — لا توجد فاتورة أجور لهذه العملية؛ اعكسها ثم أعد تسجيلها من شاشة الطحن لإصدار الفاتورة`,
        );
      }
      await tx.query(
        `UPDATE public.milling_operation_invoices
            SET milled_quantity = $2::numeric, prepaid_quantity_applied = $3::numeric,
                fee_quantity = 0
          WHERE id = $1::uuid`,
        [row.id, String(milledQty), String(Math.min(prepaidApplied, milledQty))],
      );
      return { reversedEntryIds, snapshot: { milledQty, prepaidApplied, feeQuantity: 0 } };
    }

    const invoiceId: string = row.sales_invoice_id;
    const invoice = await this.salesRepo.lockSalesInvoiceForEdit(tx, invoiceId);
    if (!invoice) throw new BusinessRuleError("فاتورة أجور الطحن المرتبطة غير موجودة");
    const blockers = (
      await this.salesRepo.checkSalesInvoiceBlockers(tx, invoiceId, {
        status: invoice.status,
        sale_date: (invoice.sale_date || "").slice(0, 10),
      })
    ).filter((b) => b !== MILLING_OPERATION_INVOICE_BLOCKER);
    if (blockers.length > 0) {
      throw new BusinessRuleError(
        `تعذر تعديل فاتورة أجور الطحنة ${op.operation_number} (${invoice.invoice_number}): ${blockers.join("، ")}`,
      );
    }
    const saleDate = (invoice.sale_date || "").slice(0, 10) || null;
    if (saleDate) await this.accountingService.assertPeriodOpen(tx, saleDate);

    const { rows: kindRows } = await tx.query(
      `SELECT coalesce(in_kind_applied, 0)::text AS in_kind FROM public.sales_invoices WHERE id = $1::uuid`,
      [invoiceId],
    );
    const oldInKind = Number(kindRows[0]?.in_kind ?? 0);
    // paid = نقد + رصيد دائن فقط (المقايضة مخصومة من الإجمالي وليست مدفوعاً).
    void oldInKind;
    const oldCashPaid = round2(Math.max(0, Number(invoice.paid) - Number(invoice.advance_applied)));
    const oldSplits = await this.salesRepo.getSalesPaymentSplitsSnapshot(tx, invoiceId);

    // مواد التعبئة المفوترة وأكياس العميل (مخزونها مرحَّل ولا يُمس).
    const pkgRows = (await loadActivePackagingRows(tx, op.operation_id)).filter(
      (r) => r.billing !== "INCLUDED",
    );
    const billedLines: MillingPackagingLineInput[] = pkgRows
      .filter((r) => r.billing === "BILLED")
      .map((r) => ({
        productId: r.product_id,
        quantity: Number(r.quantity),
        billing: "BILLED" as const,
        unitPrice: Number(r.unit_price),
      }));
    const exchangeRow = pkgRows.find((r) => r.billing === "EXCHANGE");
    const bagExchange: MillingBagExchangeInput | null = exchangeRow
      ? {
          productId: exchangeRow.product_id,
          quantity: Number(exchangeRow.quantity),
          unitValue: Number(exchangeRow.unit_price),
        }
      : null;
    const packagingPosted: PackagingPostedLine[] = [];
    for (const r of pkgRows) {
      const info = await loadPackagingProduct(tx, r.product_id).catch(() => null);
      packagingPosted.push({
        productId: r.product_id,
        productName: r.product_name,
        direction: r.direction,
        billing: r.billing,
        quantity: Number(r.quantity),
        unitCost: Number(r.unit_cost),
        totalCost: Number(r.total_cost),
        unitPrice: Number(r.unit_price),
        lineTotal: Number(r.line_total),
        inventoryAccountCode: info?.inventoryAccountCode || "1311",
      });
    }

    const serviceGross = feeQuantity > 0 ? round2(feePerUnit * feeQuantity) : 0;
    if (feeQuantity > 0 && !(serviceGross > 0)) {
      throw new BusinessRuleError("لا يُسمح بالطحن بأجور صفرية — أجر الوحدة في الفاتورة صفر");
    }
    const discount = round2(Math.min(Number(row.discount) || 0, serviceGross));
    const packagingTotal = packagingBilledTotal(billedLines);
    const totalBeforeInKind = round2(Math.max(0, serviceGross + packagingTotal - discount));
    const inKind = bagExchangeValue(bagExchange);
    const cashable = round2(Math.max(0, totalBeforeInKind - Math.min(inKind, totalBeforeInKind)));
    const cashPaid = round2(Math.min(cashable, oldCashPaid));

    // 1) عكس القيد النشط للفاتورة + أثر الذمة + تقسيمات الدفع + بند الخدمة فقط
    const { rows: entries } = await tx.query(
      `SELECT e.id::text AS id, e.entry_date::text AS entry_date
         FROM public.journal_entries e
        WHERE e.source_type = 'sales_invoice'
          AND e.source_id = $1::uuid
          AND e.status = 'POSTED'
          AND NOT EXISTS (
            SELECT 1 FROM public.journal_entries r
             WHERE r.reverses_id = e.id::uuid
               OR (r.source_type = 'journal_entry' AND r.source_id = e.id::uuid)
          )`,
      [invoiceId],
    );
    for (const e of entries as Array<{ id: string; entry_date: string | null }>) {
      await this.accountingService.reverseJournalEntryInner(tx, session, {
        entryId: e.id,
        reason: `تعديل فاتورة أجور الطحنة ${op.operation_number} (v${args.revision}): ${args.reason}`,
        ...(e.entry_date ? { reversalDate: String(e.entry_date).slice(0, 10) } : {}),
      });
      reversedEntryIds.push(e.id);
    }
    await this.salesRepo.customerBalanceLock(tx, customerId);
    const balanceBeforeEdit = await this.salesRepo.getCustomerBalance(tx, customerId);
    await this.salesRepo.reverseSalesCustomerLedger(
      tx,
      invoiceId,
      customerId,
      invoice.invoice_number,
      args.revision,
      args.reason,
    );
    await this.salesRepo.deleteSalesPaymentSplits(tx, invoiceId);
    await tx.query(
      `DELETE FROM public.sales_invoice_items WHERE invoice_id = $1::uuid AND line_type = 'SERVICE'`,
      [invoiceId],
    );

    // لم يبقَ ما يُفوتر (الكمية كلها مدفوعة مسبقاً ولا مواد مفوترة): تُلغى الفاتورة.
    if (serviceGross <= 0 && packagingTotal <= 0) {
      if (bagExchange) {
        throw new BusinessRuleError(
          "لا تبقى فاتورة يُخصم منها ثمن أكياس العميل بعد التعديل — اعكس العملية ثم أعد تسجيلها",
        );
      }
      const cancelled = await this.cancelOperationInvoice(tx, session, op, args.reason);
      reversedEntryIds.push(...cancelled.reversedEntryIds);
      // النقد المحصَّل فعلاً لا يختفي من الصندوق: يبقى رصيداً دائناً للعميل.
      const creditedCash = await this.creditOverpaidMillingCash(tx, session, {
        op,
        invoiceId,
        invoiceNumber: invoice.invoice_number,
        paymentMethod: invoice.payment_method,
        paymentMethodId: invoice.payment_method_id ?? null,
        cashboxId: invoice.cashbox_id ?? null,
        bankAccountId: invoice.bank_account_id ?? null,
        oldSplits,
        keptSplits: [],
        excess: oldCashPaid,
        revision: args.revision,
        documentDate: saleDate,
      });
      return {
        reversedEntryIds,
        snapshot: {
          invoiceNumber: invoice.invoice_number,
          cancelled: true,
          milledQty,
          prepaidApplied,
          creditedCash,
        },
      };
    }

    // 2) تقسيمات الدفع القديمة تُحفظ وتُقلَّص من آخرها إن صار النقد المستحق أقل
    let splitsInput: any[] | null = null;
    if (invoice.payment_method === "split") {
      let budget = cashPaid;
      splitsInput = [];
      for (const sp of oldSplits) {
        const amount = round2(Math.min(Number(sp.amount) || 0, budget));
        if (amount <= 0) continue;
        budget = round2(budget - amount);
        splitsInput.push({
          method: sp.method,
          amount,
          paymentMethodId: sp.payment_method_id ?? null,
          payment_method_id: sp.payment_method_id ?? null,
          cashboxId: sp.cashbox_id ?? null,
          bankAccountId: sp.bank_account_id ?? null,
          reference: sp.reference_no ?? null,
        });
      }
    }
    const feeInput: MillingFeeInvoiceInput = {
      customerId,
      warehouseId: op.warehouse_id,
      serviceItemId: row.service_item_id,
      serviceTotal: serviceGross,
      discount,
      paymentMethod: invoice.payment_method,
      cashboxId: invoice.cashbox_id ?? null,
      bankAccountId: invoice.bank_account_id ?? null,
      paymentMethodId: invoice.payment_method_id ?? null,
      paymentReference: invoice.payment_reference ?? null,
      paid: invoice.payment_method === "credit" ? 0 : cashPaid,
      paymentSplits: splitsInput,
      notes: [`أجور طحن العملية ${op.operation_number}`, args.notes?.trim() || null]
        .filter(Boolean)
        .join(" — "),
      feeQuantity,
      documentDate: saleDate,
      packaging: billedLines,
      bagExchange,
    };
    const settlement = await this.prepareFeeSettlement(tx, feeInput, { balanceBeforeEdit });

    // 3) رأس الفاتورة بالقيم الجديدة (نفس الرقم والتاريخ) ثم التسوية العينية
    await this.salesRepo.updateSalesInvoiceHeader(tx, {
      invoiceId,
      customerId,
      warehouseId: op.warehouse_id,
      paymentMethod: invoice.payment_method,
      cashboxId: invoice.cashbox_id ?? null,
      bankAccountId: invoice.bank_account_id ?? null,
      paymentMethodId: invoice.payment_method_id ?? null,
      paymentReference: invoice.payment_reference ?? null,
      subtotal: settlement.gross,
      tax: 0,
      discount: settlement.discount,
      total: settlement.total,
      paid: settlement.paid,
      advanceApplied: settlement.advanceApplied,
      note: settlement.invoiceNote,
      saleDate: invoice.created_at,
      revisionCount: Number(invoice.revision_count ?? 1) + 1,
      editedBy: session.userId,
      editReason: `تعديل الطحنة ${op.operation_number}: ${args.reason}`,
    });
    await setInvoiceInKind(tx, invoiceId, settlement.inKindApplied);
    if (settlement.serviceGross > 0) {
      await this.salesRepo.insertSalesInvoiceItem(tx, {
        invoiceId,
        productId: row.service_item_id,
        quantity: feeQuantity,
        unitPrice: roundUnit9(
          feeQuantity > 0 ? settlement.serviceGross / feeQuantity : settlement.serviceGross,
        ),
        taxRate: 0,
        taxAmount: 0,
        total: settlement.serviceGross,
        lineType: "SERVICE",
        stockEffect: "NONE",
      });
    }

    // 4) الذمة + القيد + تقسيمات الدفع الجديدة
    await this.postFeeInvoiceEffects(tx, session, feeInput, settlement, {
      invoiceId,
      invoiceNumber: invoice.invoice_number,
      referenceNumber: op.operation_number,
      journalSourceType: "sales_invoice",
      journalSourceId: invoiceId,
      packagingPosted,
    });
    // انخفاض الأجور بعد التحصيل: الفرق النقدي يُقيَّد رصيداً دائناً للعميل بدل أن يُشطب صامتاً.
    const creditedCash =
      invoice.payment_method === "credit"
        ? 0
        : await this.creditOverpaidMillingCash(tx, session, {
            op,
            invoiceId,
            invoiceNumber: invoice.invoice_number,
            paymentMethod: invoice.payment_method,
            paymentMethodId: invoice.payment_method_id ?? null,
            cashboxId: invoice.cashbox_id ?? null,
            bankAccountId: invoice.bank_account_id ?? null,
            oldSplits,
            keptSplits: splitsInput ?? [],
            excess: round2(oldCashPaid - cashPaid),
            revision: args.revision,
            documentDate: saleDate,
          });

    await tx.query(
      `UPDATE public.milling_operation_invoices
          SET milled_quantity = $2::numeric,
              prepaid_quantity_applied = $3::numeric,
              fee_quantity = $4::numeric,
              gross_amount = $5::numeric,
              discount = $6::numeric,
              total = $7::numeric
        WHERE id = $1::uuid`,
      [
        row.id,
        String(milledQty),
        String(Math.min(prepaidApplied, milledQty)),
        String(feeQuantity),
        String(serviceGross),
        String(settlement.discount),
        String(settlement.total),
      ],
    );

    return {
      reversedEntryIds,
      snapshot: {
        invoiceNumber: invoice.invoice_number,
        previousTotal: Number(invoice.total),
        total: settlement.total,
        feeQuantity,
        feePerUnit,
        paid: settlement.totalSettled,
        remaining: settlement.finalRemaining,
        creditedCash,
      },
    };
  }

  /**
   * عند تعديل طحنة نقص بعده المستحق عن النقد المحصَّل سابقاً: يبقى النقد في قناته
   * (صندوق/بنك/محفظة) ويُقيَّد الفرق رصيداً دائناً للعميل (مدين القناة / دائن 1211 + دفتر العميل).
   * مصدره مستقل (milling_fee_overpayment) فلا يعكسه تعديل لاحق للفاتورة، ويُطبَّق تلقائياً
   * على أي مستحق قادم كرصيد دائن مسبق.
   */
  private async creditOverpaidMillingCash(
    tx: any,
    session: ServerSession,
    args: {
      op: { operation_id: string; operation_number: string; customer_id: string | null };
      invoiceId: string;
      invoiceNumber: string;
      paymentMethod: string | null;
      paymentMethodId: string | null;
      cashboxId: string | null;
      bankAccountId: string | null;
      oldSplits: any[];
      keptSplits: Array<{ amount: number }>;
      excess: number;
      revision: number;
      documentDate: string | null;
    },
  ): Promise<number> {
    const excess = round2(args.excess);
    const customerId = args.op.customer_id;
    if (!(excess > 0.004) || !customerId || args.paymentMethod === "credit") return 0;

    // القنوات التي خرج منها الفرق: في المجزأ تُقلَّص الأقساط من آخرها، فالفرق = الأصل − المُبقى.
    const channels: Array<{
      amount: number;
      paymentMethodId: string | null;
      cashboxId: string | null;
      bankAccountId: string | null;
    }> = [];
    if (args.paymentMethod === "split") {
      args.oldSplits.forEach((sp: any, index: number) => {
        const kept = Number(args.keptSplits[index]?.amount ?? 0);
        const trimmed = round2((Number(sp.amount) || 0) - kept);
        if (trimmed > 0.004) {
          channels.push({
            amount: trimmed,
            paymentMethodId: sp.payment_method_id ?? sp.method ?? null,
            cashboxId: sp.cashbox_id ?? null,
            bankAccountId: sp.bank_account_id ?? null,
          });
        }
      });
    } else {
      channels.push({
        amount: excess,
        paymentMethodId: args.paymentMethodId ?? args.paymentMethod,
        cashboxId: args.cashboxId,
        bankAccountId: args.bankAccountId,
      });
    }
    const channelTotal = round2(channels.reduce((sum, c) => sum + c.amount, 0));
    if (!(channelTotal > 0.004)) return 0;

    const reference = `${args.op.operation_number} v${args.revision}`;
    const lines: Array<{
      account_code: string;
      debit?: number;
      credit?: number;
      memo?: string | null;
      partner_type?: string | null;
      partner_id?: string | null;
    }> = [];
    for (const c of channels) {
      const account = await this.salesRepo.resolveVesselAccountCode(tx, {
        paymentMethodId: c.paymentMethodId,
        cashboxId: c.cashboxId,
        bankAccountId: c.bankAccountId,
      });
      lines.push({
        account_code: account,
        debit: c.amount,
        memo: `نقد محصَّل يتجاوز أجور الطحنة بعد التعديل — ${reference}`,
      });
    }
    lines.push({
      account_code: "1211",
      credit: channelTotal,
      partner_type: "customer",
      partner_id: customerId,
      memo: `رصيد دائن للعميل من فرق أجور الطحنة ${reference} (${args.invoiceNumber})`,
    });
    await this.accountingService.createJournalEntryInner(tx, session, {
      memo: `رصيد دائن للعميل — فرق أجور الطحنة ${reference}`,
      entryDate: args.documentDate ?? undefined,
      sourceType: "milling_fee_overpayment",
      sourceId: args.op.operation_id,
      isSystem: true,
      lines,
    });
    await this.salesRepo.insertCustomerLedgerEntry(tx, {
      customerId,
      entryType: "CUSTOMER_PAYMENT",
      amount: channelTotal,
      referenceId: args.op.operation_id,
      referenceType: "milling_fee_overpayment",
      notes: `رصيد دائن من فرق أجور الطحنة ${reference} — فاتورة ${args.invoiceNumber}`,
      createdAt: args.documentDate ?? null,
    });
    await this.salesRepo.recalculateCustomerBalance(tx, customerId);
    return channelTotal;
  }

  /** فاتورة أجور عملية طحن قائمة (غير معكوسة) إن وُجدت. */
  private async getOperationInvoice(tx: any, operationId: string) {
    const { rows } = await tx.query(
      `SELECT moi.id::text, moi.sales_invoice_id::text, moi.billing_basis,
              moi.service_item_id::text AS service_item_id,
              moi.fee_per_unit::text, moi.milled_quantity::text,
              moi.prepaid_quantity_applied::text, moi.fee_quantity::text,
              moi.gross_amount::text, moi.discount::text, moi.total::text,
              moi.reversed_at, si.invoice_number, si.status::text AS invoice_status,
              (SELECT si2.paid::text FROM public.sales_invoices si2 WHERE si2.id = moi.sales_invoice_id)
                AS invoice_paid,
              (SELECT (si2.created_at AT TIME ZONE 'Asia/Riyadh')::date::text
                 FROM public.sales_invoices si2 WHERE si2.id = moi.sales_invoice_id) AS sale_date
         FROM public.milling_operation_invoices moi
         LEFT JOIN public.sales_invoices si ON si.id = moi.sales_invoice_id
        WHERE moi.operation_id = $1::uuid
        FOR UPDATE OF moi`,
      [operationId],
    );
    return rows[0] ?? null;
  }

  /** إلغاء فاتورة أجور عملية طحن عند عكسها: القيد + الذمة + الدفع المجزأ + الحالة. */
  private async cancelOperationInvoice(
    tx: any,
    session: ServerSession,
    op: { operation_id: string; operation_number: string; customer_id: string | null },
    reason: string,
  ): Promise<{ invoiceNumber: string | null; reversedEntryIds: string[] }> {
    const row = await this.getOperationInvoice(tx, op.operation_id);
    if (!row || row.reversed_at) return { invoiceNumber: null, reversedEntryIds: [] };
    const reversedEntryIds: string[] = [];
    if (row.sales_invoice_id) {
      const blockers = (
        await this.salesRepo.checkSalesInvoiceBlockers(tx, row.sales_invoice_id, {
          status: row.invoice_status,
          sale_date: (row.sale_date || "").slice(0, 10),
        })
      ).filter((b) => b !== MILLING_OPERATION_INVOICE_BLOCKER);
      if (blockers.length > 0) {
        throw new BusinessRuleError(
          `تعذر عكس الطحنة ${op.operation_number} لأن فاتورة أجورها ${row.invoice_number}: ${blockers.join("، ")}`,
        );
      }
      const { rows: entries } = await tx.query(
        `SELECT e.id::text AS id, e.entry_date::text AS entry_date
           FROM public.journal_entries e
          WHERE e.source_type = 'sales_invoice'
            AND e.source_id = $1::uuid
            AND e.status = 'POSTED'
            AND NOT EXISTS (
              SELECT 1 FROM public.journal_entries r
               WHERE r.reverses_id = e.id::uuid
                 OR (r.source_type = 'journal_entry' AND r.source_id = e.id::uuid)
            )`,
        [row.sales_invoice_id],
      );
      for (const e of entries as Array<{ id: string; entry_date?: string | null }>) {
        await this.accountingService.reverseJournalEntryInner(tx, session, {
          entryId: e.id,
          reason: `عكس فاتورة أجور الطحنة ${op.operation_number}: ${reason}`,
          ...(e.entry_date ? { reversalDate: String(e.entry_date).slice(0, 10) } : {}),
        });
        reversedEntryIds.push(e.id);
      }
      if (op.customer_id) {
        const net = await this.custodyDocRepo.getInvoiceNetCustomerLedgerDebit(
          tx,
          row.sales_invoice_id,
          op.customer_id,
        );
        if (Math.abs(net) > 0.004) {
          await tx.query(
            `INSERT INTO public.customer_ledger
               (customer_id, entry_type, reference_type, reference_id, note, occurred_at,
                debit, credit, source_key)
             VALUES ($1::uuid, 'adjustment', 'sales_invoice', $2::uuid, $3, now(),
                     $4::numeric, $5::numeric, $6)`,
            [
              op.customer_id,
              row.sales_invoice_id,
              `إلغاء فاتورة أجور الطحنة ${op.operation_number} (${row.invoice_number}): ${reason}`,
              net < 0 ? String(Math.abs(net)) : "0",
              net > 0 ? String(net) : "0",
              `MOPINV-REV-${row.sales_invoice_id}`,
            ],
          );
          await this.salesRepo.recalculateCustomerBalance(tx, op.customer_id);
        }
      }
      await this.salesRepo.deleteSalesPaymentSplits(tx, row.sales_invoice_id);
      await tx.query(
        `UPDATE public.sales_invoices
            SET status = 'cancelled',
                note = concat_ws(' — ', note, $2::text),
                updated_at = now()
          WHERE id = $1::uuid`,
        [row.sales_invoice_id, `ملغاة بعكس الطحنة ${op.operation_number}: ${reason}`],
      );
    }
    await tx.query(
      "UPDATE public.milling_operation_invoices SET reversed_at = now() WHERE id = $1::uuid",
      [row.id],
    );
    return { invoiceNumber: row.invoice_number ?? null, reversedEntryIds };
  }

  async custodyMillingMulti(
    session: ServerSession,
    input: CustodyMillingMultiDto,
  ): Promise<{
    ok: boolean;
    referenceNumber: string;
    dieselCost: number;
    laborCost: number;
    invoiceId: string | null;
    invoiceNumber: string | null;
    feeQuantity: number;
    prepaidApplied: number;
    total: number;
    paid: number;
    advanceApplied: number;
    remaining: number;
    packagingTotal?: number;
    inKindApplied?: number;
  }> {
    await this.ensureFeeStageSchema();
    return this.txRunner
      .withTransaction(async (tx) => {
        await this.assertMillingRole(session, tx);

        // منع التكرار أولاً: نفس مفتاح الطلب يعيد العملية القائمة (حتى وسط سباق).
        const existing = await this.findOperationByIdempotencyKey(tx, input.requestId);
        if (existing) {
          return {
            ok: true,
            referenceNumber: existing.referenceNumber,
            dieselCost: existing.dieselCost,
            laborCost: existing.laborCost,
            invoiceId: existing.invoiceId,
            invoiceNumber: existing.invoiceNumber,
            feeQuantity: existing.feeQuantity,
            prepaidApplied: existing.prepaidApplied,
            total: existing.total,
            paid: existing.paid,
            advanceApplied: 0,
            remaining: round2(existing.total - existing.paid),
          };
        }
        const stage = await this.millingFeeStage(tx);

        // مواد التعبئة ومقايضة الأكياس: تتحقق قبل أي ترحيل.
        const packaging = normalizePackagingLines(input.packaging);
        const bagExchange = input.bagExchange ?? null;
        const billedPackagingTotal = packagingBilledTotal(packaging);
        if (packaging.length > 0 || bagExchange) {
          await assertPackagingSchema(tx);
          if (stage !== "milling" && (billedPackagingTotal > 0 || bagExchange)) {
            throw new BusinessRuleError(
              "فوترة مواد التعبئة ومقايضة الأكياس متاحة فقط عندما تُحسب أجور الطحن عند الطحن — اجعل المواد «ضمن الخدمة»",
            );
          }
        }

        // اجمع السطور المكررة للصنف نفسه قبل فحص الرصيد، مع الاحتفاظ بكل سطر في دفتر الحركة.
        const requestedByGrain = new Map<string, { bags: number; kg: number }>();
        for (const grain of input.grains) {
          const requested = requestedByGrain.get(grain.itemId) ?? { bags: 0, kg: 0 };
          requested.bags += grain.bags;
          requested.kg += grain.kg;
          requestedByGrain.set(grain.itemId, requested);
        }
        for (const [itemId, requested] of requestedByGrain) {
          const balance = await this.custodyRepo.lockCustodyBalance(
            tx,
            input.customerId,
            input.warehouseId,
            itemId,
          );
          if (balance.kg < requested.kg || (requested.bags > 0 && balance.bags < requested.bags)) {
            throw new BusinessRuleError(
              `رصيد أمانات الحبوب غير كافٍ للطحن: المتاح (${balance.kg} كجم / ${balance.bags} كيس)، المطلوب (${requested.kg} كجم / ${requested.bags} كيس)`,
            );
          }
        }

        const referenceNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
        const operationId = randomUUID();
        if (input.requestId) await this.assertOperationRequestFresh(tx, input.requestId);
        const operationCosts = await this.postMillingOperationCosts(session, tx, {
          operationId,
          operationNumber: referenceNumber,
          requestId: input.requestId ?? null,
          entryDate: input.documentDate ?? null,
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          dieselProductId: input.dieselProductId,
          dieselQuantity: input.dieselQuantity,
          directLaborCost: input.directLaborCost,
        });
        // يُسجَّل مفتاح التكرار بعد إنشاء سجل milling_operation_costs لأن
        // milling_operation_requests.operation_id مفتاح أجنبي فوري إليه؛ تسجيله قبله
        // كان يُفشل كل عملية طحن بخطأ «مرجع غير صالح» (409). أي تكرار يُرجع المعاملة كاملة.
        if (input.requestId) {
          await this.registerOperationRequest(tx, input.requestId, operationId);
        }

        // مواد التعبئة ضمن الخدمة: صرف من المخزون + تكلفة خدمة طحن 5354.
        if (packaging.some((l) => l.billing === "INCLUDED")) {
          const included = await postIncludedPackaging(this.packagingDeps(), tx, session, {
            operationId,
            operationNumber: referenceNumber,
            warehouseId: input.warehouseId,
            lines: packaging,
            entryDate: input.documentDate ?? null,
          });
          await insertPackagingRows(tx, session, {
            operationId,
            operationNumber: referenceNumber,
            customerId: input.customerId,
            warehouseId: input.warehouseId,
            lines: included,
          });
        }

        // أجور الطحن: يُستهلك المدفوع مسبقاً أولاً (قبل صرف الحبوب)، ثم يُفوتر الباقي.
        const basis = input.fee?.billingBasis ?? "PER_KG";
        const { milledQty, prepaidApplied } = await this.consumePrepaidForMilling(tx, session, {
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          // يثبت التحويل نوع أسطر DTO الاختيارية قبل تمريرها إلى خدمة الاستهلاك.
          grains: input.grains.map((grain) => ({
            itemId: grain.itemId!,
            bags: Number(grain.bags ?? 0),
            kg: Number(grain.kg ?? 0),
          })),
          basis,
          operationId,
          reference: referenceNumber,
        });
        let feeResult = {
          invoiceId: null as string | null,
          invoiceNumber: null as string | null,
          feeQuantity: 0,
          total: 0,
          paid: 0,
          advanceApplied: 0,
          remaining: 0,
          packagingTotal: 0,
          inKindApplied: 0,
        };
        if (stage === "milling") {
          const billable = round3(Math.max(0, milledQty - prepaidApplied));
          if ((billable > 0 || billedPackagingTotal > 0 || bagExchange) && !input.fee) {
            throw new BusinessRuleError(
              "أجور الطحن مطلوبة: أدخل الأجر لكل وحدة وطريقة الدفع قبل حفظ عملية الطحن",
            );
          }
          if (input.fee) {
            feeResult = await this.issueMillingOperationInvoice(tx, session, {
              operationId,
              operationNumber: referenceNumber,
              customerId: input.customerId,
              warehouseId: input.warehouseId,
              fee: input.fee,
              milledQty,
              prepaidApplied,
              notes: input.notes,
              documentDate: input.documentDate ?? null,
              packaging,
              bagExchange,
            });
          }
        }

        let firstMillingLineId: string | null = null;
        for (const g of input.grains) {
          const lineId = await this.custodyRepo.insertCustodyMovement(tx, {
            customerId: input.customerId,
            warehouseId: input.warehouseId,
            itemId: g.itemId,
            movementType: "MILLING_INPUT",
            bags: g.bags,
            kg: g.kg,
            referenceNumber,
            notes: `صرف حبوب للطحن — ${input.notes ?? ""}`,
            createdBy: session.userId,
            createdAt: input.documentDate ?? null,
          });
          firstMillingLineId ??= lineId;
        }
        for (const o of input.outputs) {
          await this.custodyRepo.insertCustodyMovement(tx, {
            customerId: input.customerId,
            warehouseId: input.warehouseId,
            itemId: o.itemId,
            movementType: "OUTPUT",
            bags: o.bags,
            kg: o.kg,
            referenceNumber,
            notes: `ناتج طحن — ${input.notes ?? ""}`,
            createdBy: session.userId,
            createdAt: input.documentDate ?? null,
          });
        }
        // ربط فاتورة الأجور بحركة الطحن ليظهر مبلغها في كشف أمانات العميل.
        if (feeResult.invoiceId && firstMillingLineId) {
          await tx.query(
            "UPDATE public.custody_ledger SET service_invoice_id = $2::uuid WHERE id = $1::uuid",
            [firstMillingLineId, feeResult.invoiceId],
          );
        }
        return { ok: true, referenceNumber, ...operationCosts, prepaidApplied, ...feeResult };
      })
      .then((res) => {
        this.cacheService.delete("catalog:customers");
        return res;
      });
  }

  /**
   * B1: تسليم متعدد الأصناف من مستند (إذن صرف معتمد) — كل سطر يُحاجب برصيده.
   */
  async custodyDeliveryMulti(
    session: ServerSession,
    input: CustodyDeliveryMultiDto,
  ): Promise<{ ok: boolean; deliveryNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const doc = await this.custodyDocRepo.getDocumentForUpdate(tx, input.documentId);
      if (!doc) throw new NotFoundError("مستند الطحن غير موجود");
      if (doc.status !== "RECEIVED" && doc.status !== "PROCESSED") {
        throw new BusinessRuleError(
          `التسليم مسموح فقط من مستند استلام/معالجة — الحالة الحالية: ${doc.status}`,
        );
      }
      const grouped = new Map<string, { itemId: string; bags: number; kg: number }>();
      for (const line of input.lines) {
        const current = grouped.get(line.itemId) ?? { itemId: line.itemId, bags: 0, kg: 0 };
        current.bags += line.bags;
        current.kg += line.kg;
        grouped.set(line.itemId, current);
      }
      const deliveryLines = [...grouped.values()].sort((a, b) => a.itemId.localeCompare(b.itemId));

      const customerId = doc.customer_id;
      const rules = await this.resolveCustodyDeliveryRules(
        tx,
        deliveryLines.map((line) => line.itemId),
      );
      for (const line of deliveryLines) {
        const allowsNegative = rules.get(line.itemId.toLowerCase())?.allowsNegative === true;
        const balance = await this.custodyRepo.lockCustodyBalance(
          tx,
          customerId,
          doc.warehouse_id,
          line.itemId,
        );
        if (
          !allowsNegative &&
          (balance.kg < line.kg || (line.bags > 0 && balance.bags < line.bags))
        ) {
          throw new BusinessRuleError(
            `رصيد الأمانات المتاح للتسليم غير كافٍ لأحد الأصناف: المتاح (${balance.kg} كجم / ${balance.bags} كيس)، المطلوب (${line.kg} كجم / ${line.bags} كيس)`,
          );
        }
      }

      const deliveryNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      for (const line of deliveryLines) {
        await this.custodyRepo.insertCustodyMovement(tx, {
          customerId,
          warehouseId: doc.warehouse_id,
          itemId: line.itemId,
          movementType: "DELIVERY",
          bags: line.bags,
          kg: line.kg,
          referenceNumber: deliveryNumber,
          notes: input.notes ?? `تسليم من مستند ${doc.document_number}`,
          createdBy: session.userId,
          millingDocumentId: input.documentId,
        });
      }

      // إغلاق المستند بعد التسليم
      await this.custodyDocRepo.updateDocumentStatus(tx, input.documentId, "DELIVERED");
      return { ok: true, deliveryNumber };
    });
  }

  /**
   * B1: تعديل أمانة (ADJUSTMENT) بإشارة صريحة — الفرق موجب = دخول، سالب = خروج.
   * السبب إلزامي (عقد القاعدة: adjustment_reason_required للـ stock، ونفس السياسة هنا).
   */
  async custodyAdjustment(
    session: ServerSession,
    input: CustodyAdjustmentDto,
  ): Promise<{ ok: boolean; entryId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);
      if (input.bagsDelta === 0 && input.kgDelta === 0) {
        throw new BusinessRuleError("التعديل يحتاج فرقاً غير صفري في الأكياس أو الكجم");
      }

      // للتعديل السالب: تحقق أن الرصيد يغطيه
      if (input.kgDelta < 0 || input.bagsDelta < 0) {
        const balance = await this.custodyRepo.lockCustodyBalance(
          tx,
          input.customerId,
          input.warehouseId,
          input.itemId,
        );
        if (
          (input.kgDelta < 0 && balance.kg < -input.kgDelta) ||
          (input.bagsDelta < 0 && balance.bags < -input.bagsDelta)
        ) {
          throw new BusinessRuleError(
            `الرصيد لا يكفي لخصم التسوية: المتاح (${balance.kg} كجم / ${balance.bags} كيس)، المطلوب (${Math.abs(input.kgDelta)} كجم / ${Math.abs(input.bagsDelta)} كيس)`,
          );
        }
      }

      const receiptNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const entryId = await this.custodyDocRepo.insertAdjustment(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        bagsDelta: input.bagsDelta,
        kgDelta: input.kgDelta,
        reason: input.reason.trim(),
        referenceNumber: receiptNumber,
        createdBy: session.userId,
      });
      return { ok: true, entryId };
    });
  }

  /**
   * B1: معالجة مستند خدمة مطحنة — صرف الحبوب + دخول النواتج ثم إغلاق المستند كمعالج.
   */
  async processMillingDocument(
    session: ServerSession,
    input: MillingDocumentProcessDto,
  ): Promise<{ ok: boolean; referenceNumber: string; dieselCost: number; laborCost: number }> {
    await this.ensureFeeStageSchema();
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const existing = await this.findOperationByIdempotencyKey(tx, input.requestId);
      if (existing) {
        return {
          ok: true,
          referenceNumber: existing.referenceNumber,
          dieselCost: existing.dieselCost,
          laborCost: existing.laborCost,
        };
      }

      const doc = await this.custodyDocRepo.getDocumentForUpdate(tx, input.documentId);
      if (!doc) throw new NotFoundError("مستند الطحن غير موجود");
      if (doc.status !== "RECEIVED") {
        throw new BusinessRuleError(
          `المعالجة مسموحة فقط لاستلام معتمد — الحالة الحالية: ${doc.status}`,
        );
      }

      // حاجب رصيد الحبوب المستلمة
      const balance = await this.custodyRepo.lockCustodyBalance(
        tx,
        doc.customer_id,
        doc.warehouse_id,
        input.grainItemId,
      );
      if (balance.kg < input.kgOut || balance.bags < input.bagsOut) {
        // الحبوب تُصرف للطحن: الفاقد يُخصم من الأكياس/الوزن
        throw new BusinessRuleError(
          `رصيد الحبوب المستلمة غير كافٍ للمعالجة: المتاح (${balance.kg} كجم / ${balance.bags} كيس)، المطلوب (${input.kgOut} كجم / ${input.bagsOut} كيس)`,
        );
      }

      const referenceNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      const operationId = randomUUID();
      if (input.requestId) await this.assertOperationRequestFresh(tx, input.requestId);
      const operationCosts = await this.postMillingOperationCosts(session, tx, {
        operationId,
        operationNumber: referenceNumber,
        millingDocumentId: doc.id,
        requestId: input.requestId ?? null,
        customerId: doc.customer_id,
        warehouseId: doc.warehouse_id,
        dieselProductId: input.dieselProductId,
        dieselQuantity: input.dieselQuantity,
        directLaborCost: input.directLaborCost,
      });
      // يُسجَّل مفتاح التكرار بعد إنشاء سجل milling_operation_costs لأن
      // milling_operation_requests.operation_id مفتاح أجنبي فوري إليه؛ تسجيله قبله
      // كان يُفشل كل عملية طحن بخطأ «مرجع غير صالح» (409). أي تكرار يُرجع المعاملة كاملة.
      if (input.requestId) {
        await this.registerOperationRequest(tx, input.requestId, operationId);
      }
      await this.consumePrepaidOrRequireMillingScreen(tx, session, {
        customerId: doc.customer_id,
        warehouseId: doc.warehouse_id,
        grains: [{ itemId: input.grainItemId, bags: input.bagsOut, kg: input.kgOut }],
        operationId,
        reference: referenceNumber,
      });
      // صرف الحبوب للطحن
      await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: doc.customer_id,
        warehouseId: doc.warehouse_id,
        itemId: input.grainItemId,
        movementType: "MILLING_INPUT",
        bags: input.bagsOut,
        kg: input.kgOut,
        referenceNumber,
        notes: `معالجة مستند ${doc.document_number} — ${input.notes ?? ""}`,
        createdBy: session.userId,
      });
      // دخول النواتج
      for (const o of input.outputs) {
        await this.custodyRepo.insertCustodyMovement(tx, {
          customerId: doc.customer_id,
          warehouseId: doc.warehouse_id,
          itemId: o.itemId,
          movementType: "OUTPUT",
          bags: o.bags,
          kg: o.kg,
          referenceNumber,
          notes: `ناتج معالجة مستند ${doc.document_number} — ${input.notes ?? ""}`,
          createdBy: session.userId,
        });
      }

      await this.custodyDocRepo.updateDocumentStatus(tx, input.documentId, "PROCESSED");
      return { ok: true, referenceNumber, ...operationCosts };
    });
  }

  /**
   * B1: ربط مستند أمانة بفاتورة مبيعات رسمية (فاتورة خدمة الطحن)
   * يحدّث صفوف الدفتر المرتبطة بالمستند بـ service_invoice_id/unit_price/amount
   * (عقد القاعدة custody_ledger_invoice_only_money_check يطالب بذلك).
   */
  async linkCustodyInvoice(
    session: ServerSession,
    input: CustodyLinkInvoiceDto,
  ): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const doc = await this.custodyDocRepo.getDocumentForUpdate(tx, input.documentId);
      if (!doc) throw new NotFoundError("مستند الطحن غير موجود");
      if (doc.sales_invoice_id) {
        throw new BusinessRuleError(`المستند مرتبط بالفعل بفاتورة رقم ${doc.sales_invoice_id}`);
      }

      await this.custodyDocRepo.linkInvoice(tx, {
        documentId: input.documentId,
        invoiceId: input.invoiceId,
      });
      return { ok: true };
    });
  }

  /* ── فاتورة أجور الطحن: منطق مشترك بين الاستلام (المسار القديم) والطحن ── */

  /**
   * يتحقق أن ترحيل «أجور الطحن في مرحلة الطحن» مطبّق فعلاً على القاعدة
   * (sales_invoice_id يقبل NULL، وجداول الأجور المسبقة موجودة). بدونه يفشل حفظ سند
   * الاستلام العيني بخطأ قيد NOT NULL غامض ولا تُسجَّل الحبوب في الأمانة؛ لذا نُظهر
   * للمستخدم سبباً واضحاً واسم الترحيل المطلوب بدل «خطأ غير متوقع».
   */
  private async assertMillingFeeStageSchema(tx: any): Promise<void> {
    const { rows } = await tx.query(
      `SELECT
         (SELECT is_nullable FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'milling_service_documents'
             AND column_name = 'sales_invoice_id') AS invoice_nullable,
         to_regclass('public.milling_fee_prepaid_ledger') IS NOT NULL AS has_prepaid,
         to_regclass('public.milling_operation_invoices') IS NOT NULL AS has_op_invoices`,
    );
    const r = rows[0] ?? {};
    if (r.invoice_nullable !== "YES" || !r.has_prepaid || !r.has_op_invoices) {
      throw new BusinessRuleError(
        "قاعدة البيانات غير محدّثة: لم يُطبَّق ترحيل «أجور الطحن في مرحلة الطحن». " +
          "طبّق الترحيل 20261231000025_repair_milling_fee_stage_schema.sql ثم أعد المحاولة.",
      );
    }
  }

  /** مرحلة إصدار فاتورة الأجور: 'milling' (افتراضي) أو 'intake' (السلوك القديم). */
  private async millingFeeStage(tx: any): Promise<"intake" | "milling"> {
    const { rows } = await tx.query(
      `SELECT to_jsonb(cs) ->> 'milling_fee_stage' AS stage
         FROM public.company_settings cs
        WHERE id = 1
        LIMIT 1`,
    );
    return rows[0]?.stage === "intake" ? "intake" : "milling";
  }

  /**
   * حساب التسوية (الإجمالي، الخصم، المدفوع، الرصيد الدائن، الآجل، حد الائتمان).
   * منقول حرفياً من createServiceDocument دون أي تغيير في المعادلات.
   */
  private async prepareFeeSettlement(
    tx: any,
    input: MillingFeeInvoiceInput,
    opts: { balanceBeforeEdit?: number | null } = {},
  ) {
    const serviceGross = round2(input.serviceTotal ?? 0);
    const packagingTotal = packagingBilledTotal(input.packaging ?? []);
    const gross = round2(serviceGross + packagingTotal);
    const discount = round2(input.discount ?? 0);
    if (discount > serviceGross) {
      throw new BusinessRuleError("الخصم يُطبَّق على أجور الخدمة فقط ولا يتجاوزها");
    }
    // الإجمالي قبل المقايضة = أجور الخدمة + التعبئة المفوترة − الخصم (= الإيراد المرحَّل).
    const totalBeforeInKind = round2(Math.max(0, gross - discount));
    // مقايضة أكياس العميل تُخصم من إجمالي الفاتورة نفسه: ليست نقداً مقبوضاً ولا تدخل
    // «المدفوع» ولا قنوات الدفع. الفاتورة الآجلة تبقى آجلة بصافيها بعد المقايضة.
    const inKindApplied = bagExchangeValue(input.bagExchange);
    if (inKindApplied > totalBeforeInKind + 0.004) {
      throw new BusinessRuleError(
        `قيمة أكياس العميل (${inKindApplied}) تتجاوز إجمالي الفاتورة (${totalBeforeInKind}) — خفّض العدد أو قيمة الكيس`,
      );
    }
    const total = round2(Math.max(0, totalBeforeInKind - inKindApplied));
    const cashable = total;
    // `paid` هنا هو النقد المحصَّل فعلياً فقط. الرصيد الدائن المسبق للعميل يُطبَّق
    // أدناه على الخادم — نفس عقد فاتورة المبيعات (SalesService.createSale).
    const paid = round2(Math.min(cashable, Math.max(0, input.paid ?? 0)));
    const remaining = round2(cashable - paid);

    if (input.paymentMethod === "credit" && paid > 0) {
      throw new BusinessRuleError(
        "فاتورة أجور بائتمان لا تقبل مبلغًا مدفوعًا — اترك المبلغ صفرًا أو اختر وسيلة دفع فعلية",
      );
    }

    // فصل تعليمات الرصيد/الآجل عن قنوات التحصيل الفعلية.
    const partitioned =
      input.paymentMethod === "split" ? partitionSplitPayment(input.paymentSplits, paid) : null;
    if (partitioned && "error" in partitioned) throw new BusinessRuleError(partitioned.error);
    const splitSettlement = partitioned && "value" in partitioned ? partitioned.value : null;
    const splits = splitSettlement?.tenders ?? [];
    if (remaining > 0 && !input.customerId) {
      throw new BusinessRuleError("يجب تحديد عميل للمتبقي الآجل");
    }

    let advanceApplied = 0;
    let effectivePaid = paid;
    let finalRemaining = remaining;
    if (remaining > 0 || splitSettlement?.hasExplicitAllocation) {
      await this.salesRepo.customerBalanceLock(tx, input.customerId);
      const currentBalance = await this.salesRepo.getCustomerBalance(tx, input.customerId);
      const settled = settleAdvanceAndDeferred({
        total: cashable,
        cashPaid: paid,
        currentBalance,
        customerCreditRequested: splitSettlement?.customerCreditRequested,
        deferredAllocated: splitSettlement?.deferredAllocated,
        hasExplicitAllocation: splitSettlement?.hasExplicitAllocation,
      });
      if ("error" in settled) throw new BusinessRuleError(settled.error);
      advanceApplied = settled.value.advanceApplied;
      effectivePaid = settled.value.effectivePaid;
      finalRemaining = settled.value.finalRemaining;
      if (finalRemaining > 0) {
        const { allowed, creditLimit, projectedBalance } =
          await this.salesRepo.customerCreditLimitAllows(
            tx,
            input.customerId,
            settled.value.ledgerImpact,
            opts.balanceBeforeEdit != null
              ? { balanceBeforeEdit: opts.balanceBeforeEdit }
              : undefined,
          );
        if (!allowed) {
          throw new BusinessRuleError(
            `تجاوز حد الائتمان بعد تسوية رصيد العميل: الرصيد بعد العملية (${projectedBalance}) يتجاوز الحد (${creditLimit})`,
          );
        }
      }
    }
    const invoiceNote =
      [
        input.notes?.trim() || null,
        advanceApplied > 0 ? `[تسوية تلقائية من الرصيد الدائن: ${advanceApplied}]` : null,
        inKindApplied > 0 ? `[تسوية عينية بأكياس العميل: ${inKindApplied}]` : null,
      ]
        .filter(Boolean)
        .join(" — ") || null;

    return {
      gross,
      serviceGross,
      packagingTotal,
      inKindApplied,
      discount,
      totalBeforeInKind,
      total,
      paid,
      remaining,
      splits,
      advanceApplied,
      effectivePaid,
      finalRemaining,
      /** المسدد فعلياً (نقد + رصيد دائن) كما يُحفظ في paid — المقايضة خارجه لأنها خُصمت من الإجمالي. */
      totalSettled: effectivePaid,
      invoiceNote,
    };
  }

  /** إدراج فاتورة المبيعات وبند الخدمة وتطبيق الرصيد الدائن عليها. */
  private async insertFeeInvoice(
    tx: any,
    session: ServerSession,
    input: MillingFeeInvoiceInput,
    s: Awaited<ReturnType<MillingService["prepareFeeSettlement"]>>,
  ): Promise<{ invoiceId: string; invoiceNumber: string }> {
    const resolvedMethod = await resolveWritablePaymentMethod(
      tx,
      input.paymentMethod === "split" ? "split" : (input.paymentMethodId ?? input.paymentMethod),
      "sales",
    );
    const invoiceId = await this.salesRepo.insertSalesInvoice(tx, {
      invoiceNumber: await this.salesRepo.nextInvoiceNumber(tx),
      customerId: input.customerId,
      warehouseId: input.warehouseId,
      paymentMethod: resolvedMethod,
      cashboxId: input.cashboxId ?? null,
      bankAccountId: input.bankAccountId ?? null,
      paymentMethodId: input.paymentMethodId ?? null,
      paymentReference: input.paymentReference ?? null,
      subtotal: s.gross,
      tax: 0,
      discount: s.discount,
      total: s.total,
      paid: s.paid,
      status: "confirmed",
      note: s.invoiceNote,
      createdBy: session.userId,
      saleDate: input.documentDate ?? null,
    });
    const invoiceNumber = await this.salesRepo.getInvoiceNumber(tx, invoiceId);

    // يُطبَّق بعد الإدراج حتى لا يرفض مُشغّل الفاتورة الآجلة المدفوع عند الإدراج.
    if (s.advanceApplied > 0) {
      await this.salesRepo.applyAdvanceToSalesInvoice(tx, invoiceId, s.advanceApplied);
    }
    // المقايضة: قيمة مخصومة من الإجمالي (للعرض والطباعة والتقارير) — لا تمس paid.
    if (s.inKindApplied > 0) {
      await setInvoiceInKind(tx, invoiceId, s.inKindApplied);
    }

    if (s.serviceGross > 0) {
      await this.salesRepo.insertSalesInvoiceItem(tx, {
        invoiceId,
        productId: input.serviceItemId,
        quantity: input.feeQuantity ?? 0,
        unitPrice: roundUnit9(
          (input.feeQuantity ?? 0) > 0 ? s.serviceGross / input.feeQuantity : s.serviceGross,
        ),
        taxRate: 0,
        taxAmount: 0,
        total: s.serviceGross,
        lineType: "SERVICE",
        stockEffect: "NONE",
      });
    }
    for (const l of (input.packaging ?? []).filter((x) => x.billing === "BILLED")) {
      const resolved = await this.salesRepo.resolveSaleLine(tx, {
        productId: l.productId,
        quantity: l.quantity,
      });
      await this.salesRepo.insertSalesInvoiceItem(tx, {
        invoiceId,
        productId: l.productId,
        quantity: l.quantity,
        unitPrice: roundUnit9(Number(l.unitPrice ?? 0)),
        taxRate: 0,
        taxAmount: 0,
        total: round2(l.quantity * Number(l.unitPrice ?? 0)),
        lineType: resolved?.lineType ?? "STOCKED_GOOD",
        stockEffect: "STOCK_ISSUE",
        description: "مواد تعبئة — طحن",
      });
    }
    return { invoiceId, invoiceNumber };
  }

  /** دفتر العميل للمتبقي + القيد المحاسبي + سطور الدفع المجزأ. */
  private async postFeeInvoiceEffects(
    tx: any,
    session: ServerSession,
    input: MillingFeeInvoiceInput,
    s: Awaited<ReturnType<MillingService["prepareFeeSettlement"]>>,
    ref: {
      invoiceId: string;
      invoiceNumber: string;
      referenceNumber: string;
      journalSourceType: string;
      journalSourceId: string;
      /** سطور التعبئة المرحّلة مخزنياً (المفوترة + أكياس العميل) لإدراجها في قيد الفاتورة. */
      packagingPosted?: PackagingPostedLine[];
    },
  ): Promise<void> {
    const { discount, paid, remaining, splits, advanceApplied } = s;
    const serviceGross = s.serviceGross;
    const { invoiceId, invoiceNumber, referenceNumber: documentNumber } = ref;
    // 4. دفتر العميل للمتبقي + القيد المحاسبي
    // يُسجَّل المتبقي كاملاً قبل خصم الرصيد الدائن (الرصيد الدائن مسجَّل مسبقاً كدائن في
    // دفتر العميل وفي 1211)، فيتقاصّ الطرفان داخل الحساب نفسه دون نقد وهمي.
    if (remaining > 0) {
      await this.salesRepo.insertCustomerLedgerEntry(tx, {
        customerId: input.customerId,
        entryType: "INVOICE",
        amount: remaining,
        referenceId: invoiceId,
        referenceType: "sales_invoice",
        notes:
          advanceApplied > 0
            ? `فاتورة خدمة مطحنة رقم: ${invoiceNumber} (مُسوّاة من رصيد دائن: ${advanceApplied})`
            : `فاتورة خدمة مطحنة آجلة رقم: ${invoiceNumber}`,
        createdAt: input.documentDate ?? null,
      });
      await this.salesRepo.recalculateCustomerBalance(tx, input.customerId);
    }

    const lines: Array<{
      account_code: string;
      debit?: number;
      credit?: number;
      memo?: string | null;
    }> = [];
    if (paid > 0) {
      if (input.paymentMethod === "split") {
        for (const s of splits) {
          const splitAccount = await this.salesRepo.resolveVesselAccountCode(tx, {
            paymentMethodId: s.paymentMethodId ?? s.payment_method_id ?? s.method,
            cashboxId: s.cashboxId,
            bankAccountId: s.bankAccountId,
          });
          lines.push({
            account_code: splitAccount,
            debit: Number(s.amount),
            memo: `تحصيل مجزأ — أجور طحن ${documentNumber}`,
          });
        }
      } else {
        const cashAccount = await this.salesRepo.resolveVesselAccountCode(tx, {
          paymentMethodId: input.paymentMethodId ?? input.paymentMethod,
          cashboxId: input.cashboxId,
          bankAccountId: input.bankAccountId,
        });
        lines.push({
          account_code: cashAccount,
          debit: paid,
          memo: `تحصيل أجور طحن ${documentNumber}`,
        });
      }
    }
    if (remaining > 0) {
      lines.push({
        account_code: "1211",
        debit: remaining,
        memo: `ذمم عميل — أجور طحن ${documentNumber}`,
      });
    }
    // أكياس العميل: مدين مخزون الصنف بقيمة التسوية العينية (بدل نقد/ذمة).
    const posted = ref.packagingPosted ?? [];
    for (const x of posted.filter((l) => l.billing === "EXCHANGE" && l.lineTotal > 0)) {
      lines.push({
        account_code: x.inventoryAccountCode,
        debit: round2(Math.min(x.lineTotal, s.inKindApplied)),
        memo: `أكياس مستلمة من العميل (${x.quantity} × ${x.productName}) — تسوية عينية ${documentNumber}`,
      });
    }
    const netRevenue = round2(Math.max(0, serviceGross - discount));
    if (netRevenue > 0) {
      lines.push({
        account_code: "4311",
        credit: netRevenue,
        memo:
          discount > 0
            ? `إيراد خدمة طحن صافي (بعد خصم ${discount.toFixed(2)}) — ${documentNumber}`
            : `إيراد خدمة طحن ${documentNumber}`,
      });
    }
    // مواد التعبئة المفوترة: إيراد بضاعة 4111 + تكلفة بضاعة مباعة بتكلفتها الفعلية.
    const billed = posted.filter((l) => l.billing === "BILLED");
    const packagingRevenue = round2(billed.reduce((a, l) => a + l.lineTotal, 0));
    if (packagingRevenue > 0) {
      lines.push({
        account_code: "4111",
        credit: packagingRevenue,
        memo: `إيراد مواد تعبئة — ${documentNumber}`,
      });
    }
    const cogsByAccount = new Map<string, number>();
    for (const l of billed) {
      cogsByAccount.set(
        l.inventoryAccountCode,
        round2((cogsByAccount.get(l.inventoryAccountCode) ?? 0) + l.totalCost),
      );
    }
    for (const [code, cost] of cogsByAccount) {
      if (!(cost > 0)) continue;
      lines.push({
        account_code: "5111",
        debit: cost,
        memo: `تكلفة بضاعة مباعة — مواد تعبئة ${documentNumber}`,
      });
      lines.push({
        account_code: code,
        credit: cost,
        memo: `صرف مخزون بضاعة مباعة — مواد تعبئة ${documentNumber}`,
      });
    }
    if (lines.length >= 2) {
      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `فاتورة خدمة مطحنة ${documentNumber}`,
        entryDate: input.documentDate ?? undefined,
        sourceType: ref.journalSourceType,
        sourceId: ref.journalSourceId,
        isSystem: true,
        lines,
      });
    }

    // 5. الدفع المجزأ: سطور customer_payment_splits
    if (input.paymentMethod === "split") {
      for (const s of splits) {
        const method = await resolveWritablePaymentMethod(
          tx,
          s.paymentMethodId ?? s.payment_method_id ?? s.method,
          "customer_collection",
        );
        assertNotCreditTender(method, "قسط الدفع المجزأ");
        await this.salesRepo.insertCustomerPaymentSplit(tx, {
          customerId: input.customerId,
          invoiceId,
          paymentMethod: method,
          paymentMethodId: s.paymentMethodId ?? s.payment_method_id ?? null,
          cashboxId: s.cashboxId ?? null,
          bankAccountId: s.bankAccountId ?? null,
          amount: Number(s.amount),
          reference: s.reference ?? null,
          createdBy: session.userId,
        });
      }
    }
  }

  /** صف في دفتر «الكمية المدفوعة الأجور مسبقاً» (موجب = إضافة، سالب = استهلاك). */
  private async insertPrepaidRow(
    tx: any,
    session: ServerSession,
    row: {
      customerId: string;
      warehouseId: string;
      itemId: string;
      bags: number;
      kg: number;
      sourceType: "intake_invoiced" | "milling_consumed" | "milling_reversed" | "intake_edit";
      sourceId: string | null;
      reference: string | null;
    },
  ): Promise<void> {
    if (Math.abs(Number(row.bags) || 0) < 0.0005 && Math.abs(Number(row.kg) || 0) < 0.0005) return;
    await tx.query(
      `INSERT INTO public.milling_fee_prepaid_ledger
         (customer_id, warehouse_id, item_id, bags, kg, source_type, source_id, reference, created_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::numeric, $5::numeric, $6, $7::uuid, $8, $9::uuid)`,
      [
        row.customerId,
        row.warehouseId,
        row.itemId,
        String(round3(row.bags)),
        String(round3(row.kg)),
        row.sourceType,
        row.sourceId,
        row.reference,
        session.userId,
      ],
    );
  }

  /** سند استلام عيني فقط: لا فاتورة ولا قيد ولا ذمة ولا دفع. */
  private async createReceiptOnlyDocument(
    tx: any,
    session: ServerSession,
    input: MillingServiceDocumentDto,
  ) {
    if (
      round2(input.serviceTotal ?? 0) > 0 ||
      round2(input.paid ?? 0) > 0 ||
      round2(input.discount ?? 0) > 0 ||
      (input.paymentSplits?.length ?? 0) > 0
    ) {
      throw new BusinessRuleError(
        "أجور الطحن والدفع تُسجَّل الآن في شاشة طحن الحبوب — سند الاستلام يسجّل العميل والكمية فقط",
      );
    }
    await this.assertMillingFeeStageSchema(tx);
    const { documentId, documentNumber } = await this.custodyDocRepo.insertServiceDocument(tx, {
      customerId: input.customerId,
      warehouseId: input.warehouseId,
      billingBasis: input.billingBasis,
      feePerUnit: 0,
      feeQuantity: 0,
      invoiceId: null,
      status: "RECEIVED",
      createdBy: session.userId,
      receivedAt: input.documentDate ?? null,
    });
    const receiptNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
    for (const g of input.grains) {
      await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: g.itemId,
        movementType: "INTAKE",
        bags: g.bags,
        kg: g.kg,
        referenceNumber: receiptNumber,
        notes: [`استلام بموجب مستند ${documentNumber}`, input.notes?.trim() || null]
          .filter(Boolean)
          .join(" — "),
        createdBy: session.userId,
        createdAt: input.documentDate ?? null,
      });
    }
    await this.custodyDocRepo.linkMovementsToDocument(tx, {
      documentId,
      docNumber: receiptNumber,
    });
    return {
      ok: true,
      documentId,
      documentNumber,
      invoiceId: null,
      invoiceNumber: null,
      total: 0,
      paid: 0,
      advanceApplied: 0,
      remaining: 0,
    };
  }

  /** تعديل سند استلام عيني (بلا فاتورة): الحبوب والعميل والمستودع والتاريخ فقط. */
  private async updateReceiptOnlyIntake(
    tx: any,
    session: ServerSession,
    documentId: string,
    doc: NonNullable<Awaited<ReturnType<CustodyDocumentRepository["lockMillingIntakeForEdit"]>>>,
    input: UpdateMillingIntakeDto,
  ) {
    const editability = await this.custodyDocRepo.evaluateMillingIntakeEditability(
      tx,
      documentId,
      doc,
      null,
    );
    if (editability.editMode === "blocked") {
      throw new BusinessRuleError(editability.blockers[0] ?? "لا يمكن تعديل هذا السند");
    }
    if (editability.editMode === "fee_only") {
      throw new BusinessRuleError(
        editability.custodyLockedReasons[0] ??
          "تم طحن أو تسليم حبوب هذا السند — لا يمكن تعديل الكميات",
      );
    }
    const originalDate = (doc.received_at || "").slice(0, 10);
    const targetDate = input.documentDate ? input.documentDate.slice(0, 10) : originalDate;
    const dateChanged = Boolean(targetDate && targetDate !== originalDate);
    const currentRevision = Number(doc.revision_count ?? 1);
    const nextRevision = currentRevision + 1;
    const editReason = input.editReason.trim();

    const oldGrains = await this.custodyDocRepo.getMillingIntakeCustodyLines(tx, documentId);
    const oldByItem = new Map<string, { bags: number; kg: number }>();
    for (const og of oldGrains) {
      const cur = oldByItem.get(og.item_id) ?? { bags: 0, kg: 0 };
      cur.bags += Number(og.bags_in || 0);
      cur.kg += Number(og.kg_in || 0);
      oldByItem.set(og.item_id, cur);
    }
    const newByItem = new Map<string, { bags: number; kg: number }>();
    for (const ng of input.grains) {
      const cur = newByItem.get(ng.itemId) ?? { bags: 0, kg: 0 };
      cur.bags += Number(ng.bags || 0);
      cur.kg += Number(ng.kg || 0);
      newByItem.set(ng.itemId, cur);
    }
    for (const [itemId, oldQty] of oldByItem.entries()) {
      const bal = await this.custodyRepo.lockCustodyBalance(
        tx,
        doc.customer_id,
        doc.warehouse_id,
        itemId,
      );
      const addBack =
        input.customerId === doc.customer_id && input.warehouseId === doc.warehouse_id
          ? (newByItem.get(itemId) ?? { bags: 0, kg: 0 })
          : { bags: 0, kg: 0 };
      if (
        bal.kg - oldQty.kg + addBack.kg < -0.0005 ||
        bal.bags - oldQty.bags + addBack.bags < -0.0005
      ) {
        throw new BusinessRuleError(
          "لا يمكن تقليل الكمية أو تغيير العميل لأن جزءاً من أمانة هذا الصنف قد تم صرفه أو تسليمه بالفعل",
        );
      }
    }

    const summarize = (rows: Array<{ bags_in: string; kg_in: string }>) => ({
      bags: rows.reduce((a, g) => a + Number(g.bags_in || 0), 0),
      kg: rows.reduce((a, g) => a + Number(g.kg_in || 0), 0),
    });
    const beforeSnapshot = {
      document: doc,
      invoice: null,
      editMode: "full",
      summary: { ...summarize(oldGrains), total: 0, paid: 0, discount: 0 },
      items: oldGrains.map((g) => ({
        item_id: g.item_id,
        product_name_ar: g.item_name,
        bags: Number(g.bags_in || 0),
        kg: Number(g.kg_in || 0),
        quantity: Number(g.bags_in || 0) || Number(g.kg_in || 0),
      })),
    };

    const custodyDocNumber =
      oldGrains[0]?.doc_number || (await this.custodyRepo.nextCustodyReceiptNumber(tx));
    await this.custodyDocRepo.deleteMillingIntakeCustodyLines(tx, documentId);
    const receivedAt = dateChanged ? targetDate : doc.received_at;
    await this.custodyDocRepo.updateMillingServiceDocumentHeader(tx, {
      documentId,
      customerId: input.customerId,
      warehouseId: input.warehouseId,
      billingBasis: input.billingBasis,
      feePerUnit: 0,
      feeQuantity: 0,
      receivedAt,
      revisionCount: nextRevision,
      editedBy: session.userId,
      editReason,
    });
    for (const g of input.grains) {
      await this.custodyRepo.insertCustodyMovement(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: g.itemId,
        movementType: "INTAKE",
        bags: g.bags,
        kg: g.kg,
        referenceNumber: custodyDocNumber,
        notes: `استلام بموجب مستند ${doc.document_number} (v${nextRevision})`,
        createdBy: session.userId,
        millingDocumentId: documentId,
        createdAt: receivedAt,
        revisionCount: nextRevision,
        editedBy: session.userId,
        editReason,
      });
    }

    const [newDoc, newGrains] = await Promise.all([
      this.custodyDocRepo.lockMillingIntakeForEdit(tx, documentId),
      this.custodyDocRepo.getMillingIntakeCustodyLines(tx, documentId),
    ]);
    await this.custodyDocRepo.insertMillingRevision(tx, {
      documentType: "milling_intake",
      documentId,
      documentNumber: doc.document_number,
      revisionNumber: nextRevision,
      editReason,
      editedBy: session.userId,
      beforeSnapshot,
      afterSnapshot: {
        document: newDoc,
        invoice: null,
        summary: { ...summarize(newGrains), total: 0, paid: 0, discount: 0 },
        items: newGrains.map((g) => ({
          item_id: g.item_id,
          product_name_ar: g.item_name,
          bags: Number(g.bags_in || 0),
          kg: Number(g.kg_in || 0),
          quantity: Number(g.bags_in || 0) || Number(g.kg_in || 0),
        })),
      },
      reversedJournalEntryId: null,
      newJournalEntryId: null,
    });
    await tx.query(
      `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
       VALUES ($1::uuid, 'milling.intake.edited', 'milling_service_document', $2::uuid, $3::jsonb)`,
      [
        session.userId,
        documentId,
        JSON.stringify({
          documentNumber: doc.document_number,
          revisionNumber: nextRevision,
          editReason,
          receiptOnly: true,
          previous: summarize(oldGrains),
          next: summarize(newGrains),
        }),
      ],
    );
    return {
      ok: true,
      documentId,
      documentNumber: doc.document_number,
      invoiceId: null,
      invoiceNumber: null,
      revisionNumber: nextRevision,
      total: 0,
      paid: 0,
      advanceApplied: 0,
      remaining: 0,
      reversedJournalEntryId: null,
      newJournalEntryId: null,
    };
  }

  /**
   * B1: فاتورة خدمة مطحنة كاملة — الاستلام + فاتورة المبيعات + دفتر العميل
   * في معاملة واحدة. بعد نقل الأجور إلى الطحن يصبح السند عينياً فقط.
   */
  async createServiceDocument(
    session: ServerSession,
    input: MillingServiceDocumentDto,
  ): Promise<{
    ok: boolean;
    documentId: string;
    documentNumber: string;
    invoiceId: string | null;
    invoiceNumber: string | null;
    total: number;
    paid: number;
    advanceApplied: number;
    remaining: number;
  }> {
    await this.ensureFeeStageSchema();
    return this.txRunner
      .withTransaction(async (tx) => {
        await this.assertMillingRole(session, tx);

        // بعد نقل الأجور إلى الطحن: سند الاستلام عيني فقط (عميل + مستودع + حبوب).
        if ((await this.millingFeeStage(tx)) === "milling") {
          return this.createReceiptOnlyDocument(tx, session, input);
        }
        if (!input.serviceItemId) {
          throw new BusinessRuleError("معرف صنف خدمة الطحن مطلوب");
        }
        // يثبت الحقول المطلوبة للفوترة بعد تحقق مسار الخدمة، لأن DTO يسمح بها
        // اختيارياً في مرحلة الاستلام العيني.
        const feeInput: MillingFeeInvoiceInput = {
          customerId: input.customerId!,
          warehouseId: input.warehouseId!,
          serviceItemId: input.serviceItemId,
          serviceTotal: Number(input.serviceTotal ?? 0),
          discount: Number(input.discount ?? 0),
          paymentMethod: input.paymentMethod!,
          cashboxId: input.cashboxId ?? null,
          bankAccountId: input.bankAccountId ?? null,
          paymentMethodId: input.paymentMethodId ?? null,
          paymentReference: input.paymentReference ?? null,
          paid: Number(input.paid ?? 0),
          paymentSplits: input.paymentSplits ?? null,
          notes: input.notes ?? null,
          feeQuantity: Number(input.feeQuantity ?? 0),
          documentDate: input.documentDate ?? null,
        };

        const settlement = await this.prepareFeeSettlement(tx, feeInput);
        const { gross, total, advanceApplied, effectivePaid, finalRemaining } = settlement;

        // 1. فاتورة المبيعات لخدمة الطحن (تُنشأ أولاً — المستند يرتبط بها)
        const { invoiceId, invoiceNumber } = await this.insertFeeInvoice(
          tx,
          session,
          feeInput,
          settlement,
        );

        // 2. إنشاء مستند خدمة مطحنة مرتبط بالفاتورة
        const { documentId, documentNumber } = await this.custodyDocRepo.insertServiceDocument(tx, {
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          billingBasis: input.billingBasis,
          feePerUnit: roundUnit9((input.feeQuantity ?? 0) > 0 ? gross / input.feeQuantity : gross),
          feeQuantity: input.feeQuantity ?? 0,
          invoiceId,
          status: "RECEIVED",
          createdBy: session.userId,
          receivedAt: input.documentDate ?? null,
        });

        // 3. سطور استلام الحبوب في دفتر الأمانات مرتبطة بالمستند
        const receiptNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
        for (const g of input.grains) {
          await this.custodyRepo.insertCustodyMovement(tx, {
            customerId: input.customerId,
            warehouseId: input.warehouseId,
            itemId: g.itemId,
            movementType: "INTAKE",
            bags: g.bags,
            kg: g.kg,
            referenceNumber: receiptNumber,
            notes: `استلام بموجب مستند ${documentNumber}`,
            createdBy: session.userId,
            createdAt: input.documentDate ?? null,
          });
        }
        await this.custodyDocRepo.linkMovementsToDocument(tx, {
          documentId,
          docNumber: receiptNumber,
        });
        // المسار القديم: أجور هذه الكمية مدفوعة الآن، فتُضاف لرصيد «المدفوع مسبقاً»
        // حتى لا تُفوتر مرة ثانية إذا أُعيد المفتاح إلى مرحلة الطحن.
        for (const g of input.grains) {
          await this.insertPrepaidRow(tx, session, {
            customerId: input.customerId,
            warehouseId: input.warehouseId,
            itemId: g.itemId,
            bags: g.bags,
            kg: g.kg,
            sourceType: "intake_invoiced",
            sourceId: documentId,
            reference: documentNumber,
          });
        }

        // 4+5. دفتر العميل للمتبقي + القيد المحاسبي + الدفع المجزأ
        await this.postFeeInvoiceEffects(tx, session, feeInput, settlement, {
          invoiceId,
          invoiceNumber,
          referenceNumber: documentNumber,
          journalSourceType: "milling_service_document",
          journalSourceId: documentId,
        });

        return {
          ok: true,
          documentId,
          documentNumber,
          invoiceId,
          invoiceNumber,
          total,
          paid: effectivePaid,
          advanceApplied,
          remaining: finalRemaining,
        };
      })
      .then((res) => {
        this.cacheService.delete("catalog:customers");
        return res;
      });
  }

  /* ── التعديل الذري وسجل المراجعات لسندات المطحنة (استلام + تسليم) ── */

  async getIntakeEditContext(session: ServerSession, documentId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingEditRole(session, tx);

      const doc = await this.custodyDocRepo.lockMillingIntakeForEdit(tx, documentId);
      if (!doc) throw new NotFoundError("milling_service_document", documentId);

      const invoice = doc.sales_invoice_id
        ? await this.salesRepo.lockSalesInvoiceForEdit(tx, doc.sales_invoice_id)
        : null;

      const [grains, invoiceItems, paymentSplits, editability, invoiceNetLedgerDebit, revisions] =
        await Promise.all([
          this.custodyDocRepo.getMillingIntakeCustodyLines(tx, documentId),
          doc.sales_invoice_id
            ? this.salesRepo.getSalesInvoiceItemsSnapshot(tx, doc.sales_invoice_id)
            : Promise.resolve([]),
          doc.sales_invoice_id
            ? this.salesRepo.getSalesPaymentSplitsSnapshot(tx, doc.sales_invoice_id)
            : Promise.resolve([]),
          this.custodyDocRepo.evaluateMillingIntakeEditability(tx, documentId, doc, invoice),
          invoice?.id
            ? this.custodyDocRepo.getInvoiceNetCustomerLedgerDebit(tx, invoice.id, doc.customer_id)
            : Promise.resolve(0),
          this.custodyDocRepo.getMillingRevisions(tx, "milling_intake", documentId),
        ]);

      return {
        document: doc,
        invoice,
        grains,
        invoiceItems,
        paymentSplits,
        editMode: editability.editMode,
        blockers: editability.blockers,
        custodyLockedReasons: editability.custodyLockedReasons,
        invoiceNetLedgerDebit,
        revisions,
      };
    });
  }

  async getIntakeRevisions(session: ServerSession, documentId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingViewRole(session, tx);
      return this.custodyDocRepo.getMillingRevisions(tx, "milling_intake", documentId);
    });
  }

  async updateIntake(
    session: ServerSession,
    documentId: string,
    input: UpdateMillingIntakeDto,
  ): Promise<{
    ok: boolean;
    documentId: string;
    documentNumber: string;
    invoiceId: string | null;
    invoiceNumber: string | null;
    revisionNumber: number;
    total: number;
    paid: number;
    advanceApplied: number;
    remaining: number;
    reversedJournalEntryId: string | null;
    newJournalEntryId: string | null;
  }> {
    await this.ensureFeeStageSchema();
    return this.txRunner
      .withTransaction(async (tx) => {
        await this.assertMillingEditRole(session, tx);

        if (!input.grains || input.grains.length === 0) {
          throw new ValidationError("يجب أن يحتوي سند الاستلام على صنف حبوب واحد على الأقل");
        }

        const doc = await this.custodyDocRepo.lockMillingIntakeForEdit(tx, documentId);
        if (!doc) throw new NotFoundError("milling_service_document", documentId);

        const currentRevision = Number(doc.revision_count ?? 1);
        if (input.expectedRevision != null && input.expectedRevision !== currentRevision) {
          throw new BusinessRuleError(
            `تم تعديل هذا السند مسبقاً من مستخدم آخر (النسخة الحالية ${currentRevision}). أعد فتح السند قبل الحفظ.`,
          );
        }

        // سند استلام عيني (بعد نقل الأجور إلى الطحن): تعديل الكميات فقط.
        if (!doc.sales_invoice_id) {
          return this.updateReceiptOnlyIntake(tx, session, documentId, doc, input);
        }
        const invoice = await this.salesRepo.lockSalesInvoiceForEdit(tx, doc.sales_invoice_id);
        if (!invoice) {
          throw new BusinessRuleError("لا توجد فاتورة أجور مرتبطة بهذا السند");
        }
        if (!input.serviceItemId) {
          throw new BusinessRuleError("معرف صنف خدمة الطحن مطلوب لتعديل سند مفوتر");
        }
        const serviceItemId = input.serviceItemId;

        const editability = await this.custodyDocRepo.evaluateMillingIntakeEditability(
          tx,
          documentId,
          doc,
          invoice,
        );
        if (editability.editMode === "blocked") {
          throw new BusinessRuleError(editability.blockers[0] ?? "لا يمكن تعديل هذا السند");
        }
        const isFeeOnly = editability.editMode === "fee_only";

        const originalDate = (invoice.sale_date || doc.received_at || "").slice(0, 10);
        const targetDate = input.documentDate ? input.documentDate.slice(0, 10) : originalDate;
        const dateChanged = Boolean(targetDate && targetDate !== originalDate);
        await this.accountingService.assertPeriodOpen(tx, originalDate);
        await this.accountingService.assertPeriodOpen(tx, targetDate);

        const gross = round2(input.serviceTotal ?? 0);
        const discount = round2(input.discount ?? 0);
        if (discount > 0 && discount >= gross) {
          throw new BusinessRuleError("الخصم يجب أن يكون أقل من قيمة الأجور");
        }
        const total = round2(Math.max(0, gross - discount));
        const cashPaid = round2(Math.min(total, Math.max(0, input.paid ?? 0)));
        const remainingBeforeCredit = round2(total - cashPaid);

        if (input.paymentMethod === "credit" && cashPaid > 0) {
          throw new BusinessRuleError(
            "فاتورة أجور بائتمان لا تقبل مبلغًا مدفوعًا — اترك المبلغ صفرًا أو اختر وسيلة دفع فعلية",
          );
        }

        const partitioned =
          input.paymentMethod === "split"
            ? partitionSplitPayment(input.paymentSplits, cashPaid)
            : null;
        if (partitioned && "error" in partitioned) throw new BusinessRuleError(partitioned.error);
        const splitSettlement = partitioned && "value" in partitioned ? partitioned.value : null;
        const splits = splitSettlement?.tenders ?? [];

        // لقطة الحالة الأصلية قبل التعديل
        const [oldGrains, oldInvoiceItems, oldSplits] = await Promise.all([
          this.custodyDocRepo.getMillingIntakeCustodyLines(tx, documentId),
          this.salesRepo.getSalesInvoiceItemsSnapshot(tx, invoice.id),
          this.salesRepo.getSalesPaymentSplitsSnapshot(tx, invoice.id),
        ]);

        const oldByItem = new Map<string, { bags: number; kg: number }>();
        for (const og of oldGrains) {
          const cur = oldByItem.get(og.item_id) ?? { bags: 0, kg: 0 };
          cur.bags += Number(og.bags_in || 0);
          cur.kg += Number(og.kg_in || 0);
          oldByItem.set(og.item_id, cur);
        }
        const newByItem = new Map<string, { bags: number; kg: number }>();
        for (const ng of input.grains) {
          const cur = newByItem.get(ng.itemId) ?? { bags: 0, kg: 0 };
          cur.bags += Number(ng.bags || 0);
          cur.kg += Number(ng.kg || 0);
          newByItem.set(ng.itemId, cur);
        }

        if (isFeeOnly) {
          if (input.customerId !== doc.customer_id) {
            throw new BusinessRuleError(
              "تم طحن أو تسليم الحبوب بالفعل — لا يمكن تغيير العميل في وضع تعديل الأجور فقط",
            );
          }
          if (input.warehouseId !== doc.warehouse_id) {
            throw new BusinessRuleError(
              "تم طحن أو تسليم الحبوب بالفعل — لا يمكن تغيير المستودع في وضع تعديل الأجور فقط",
            );
          }
          if (oldByItem.size !== newByItem.size) {
            throw new BusinessRuleError(
              "تم طحن أو تسليم الحبوب بالفعل — لا يمكن تعديل أصناف أو كميات الحبوب المستلمة",
            );
          }
          for (const [itemId, oldQty] of oldByItem.entries()) {
            const newQty = newByItem.get(itemId);
            if (
              !newQty ||
              Math.abs(oldQty.bags - newQty.bags) > 0.0005 ||
              Math.abs(oldQty.kg - newQty.kg) > 0.0005
            ) {
              throw new BusinessRuleError(
                "تم طحن أو تسليم الحبوب بالفعل — لا يمكن تعديل أصناف أو كميات الحبوب المستلمة",
              );
            }
          }
        } else {
          // حماية رصيد الأمانة: تأكد أن عكس الكميات القديمة (عند تغيير العميل أو خفض الكمية) لن يكسر رصيد العميل
          for (const [itemId, oldQty] of oldByItem.entries()) {
            const bal = await this.custodyRepo.lockCustodyBalance(
              tx,
              doc.customer_id,
              doc.warehouse_id,
              itemId,
            );
            const addBack =
              input.customerId === doc.customer_id && input.warehouseId === doc.warehouse_id
                ? (newByItem.get(itemId) ?? { bags: 0, kg: 0 })
                : { bags: 0, kg: 0 };
            const projectedKg = bal.kg - oldQty.kg + addBack.kg;
            const projectedBags = bal.bags - oldQty.bags + addBack.bags;
            if (projectedKg < -0.0005 || projectedBags < -0.0005) {
              throw new BusinessRuleError(
                `لا يمكن تقليل الكمية أو تغيير العميل لأن جزءاً من أمانة هذا الصنف قد تم صرفه أو تسليمه بالفعل`,
              );
            }
          }
        }

        const oldIntakeBags = oldGrains.reduce((s, g) => s + Number(g.bags_in || 0), 0);
        const oldIntakeKg = oldGrains.reduce((s, g) => s + Number(g.kg_in || 0), 0);

        const beforeSnapshot = {
          document: doc,
          invoice,
          editMode: editability.editMode,
          summary: {
            bags: oldIntakeBags,
            kg: oldIntakeKg,
            total: Number(invoice.total ?? 0),
            paid: Number(invoice.paid ?? 0),
            discount: Number(invoice.discount ?? 0),
          },
          items: oldGrains.map((g) => ({
            item_id: g.item_id,
            product_name_ar: g.item_name,
            bags: Number(g.bags_in || 0),
            kg: Number(g.kg_in || 0),
            quantity: Number(g.bags_in || 0) || Number(g.kg_in || 0),
          })),
          invoiceItems: oldInvoiceItems,
          paymentSplits: oldSplits,
        };

        const nextRevision = currentRevision + 1;
        const editReason = input.editReason.trim();

        // ١. عكس القيد المحاسبي النشط (على مستوى مستند المطحنة أو فاتورة المبيعات المربوطة)
        const [millingActiveEntry, invoiceActiveEntry] = await Promise.all([
          this.accountingService.findActiveEntryBySource(
            tx,
            "milling_service_document",
            documentId,
          ),
          this.accountingService.findActiveEntryBySource(tx, "sales_invoice", invoice.id),
        ]);
        const entriesToReverse = [millingActiveEntry, invoiceActiveEntry].filter(
          (entry, idx, arr): entry is NonNullable<typeof entry> =>
            Boolean(entry) && arr.findIndex((e) => e?.id === entry?.id) === idx,
        );
        let reversedJournalEntryId: string | null = null;
        for (const entry of entriesToReverse) {
          await this.accountingService.assertPeriodOpen(tx, entry.entryDate);
          const rev = await this.accountingService.reverseJournalEntryInner(tx, session, {
            entryId: entry.id,
            reason: `تعديل سند استلام مطحنة ${doc.document_number} (مراجعة ${nextRevision}): ${editReason}`,
            reversalDate: entry.entryDate,
          });
          reversedJournalEntryId = rev.reversalId;
        }

        // رصيد العميل قبل عكس الفاتورة: مرجع قاعدة «التعديل لا يزيد المديونية» لحد الائتمان.
        let balanceBeforeEdit: number | null = null;
        if (doc.customer_id) {
          await this.salesRepo.customerBalanceLock(tx, doc.customer_id);
          balanceBeforeEdit = await this.salesRepo.getCustomerBalance(tx, doc.customer_id);
        }

        // ٢. عكس أثر دفتر العميل وحذف بنود الفاتورة وتقسيمات الدفع (وحذف سطور الأمانة فقط في التعديل الكامل)
        await this.salesRepo.reverseSalesCustomerLedger(
          tx,
          invoice.id,
          doc.customer_id,
          invoice.invoice_number,
          nextRevision,
          editReason,
        );
        await this.salesRepo.deleteSalesPaymentSplits(tx, invoice.id);
        await this.salesRepo.restoreSalesBatchesAndDeleteItems(tx, invoice.id);

        const custodyDocNumber =
          oldGrains[0]?.doc_number || (await this.custodyRepo.nextCustodyReceiptNumber(tx));
        if (!isFeeOnly) {
          await this.custodyDocRepo.deleteMillingIntakeCustodyLines(tx, documentId);
        }

        // ٣. فحص العميل الجديد على صافي الأثر بعد تسوية الرصيد الدائن.
        let advanceApplied = 0;
        let effectivePaid = cashPaid;
        let finalRemaining = remainingBeforeCredit;

        if (remainingBeforeCredit > 0 || splitSettlement?.hasExplicitAllocation) {
          await this.salesRepo.customerBalanceLock(tx, input.customerId);
          const currentBalance = await this.salesRepo.getCustomerBalance(tx, input.customerId);
          const settled = settleAdvanceAndDeferred({
            total,
            cashPaid,
            currentBalance,
            customerCreditRequested: splitSettlement?.customerCreditRequested,
            deferredAllocated: splitSettlement?.deferredAllocated,
            hasExplicitAllocation: splitSettlement?.hasExplicitAllocation,
          });
          if ("error" in settled) throw new BusinessRuleError(settled.error);
          advanceApplied = settled.value.advanceApplied;
          effectivePaid = settled.value.effectivePaid;
          finalRemaining = settled.value.finalRemaining;
          if (finalRemaining > 0) {
            const { allowed, creditLimit, projectedBalance } =
              await this.salesRepo.customerCreditLimitAllows(
                tx,
                input.customerId,
                settled.value.ledgerImpact,
                {
                  balanceBeforeEdit:
                    input.customerId === doc.customer_id ? balanceBeforeEdit : null,
                },
              );
            if (!allowed) {
              throw new BusinessRuleError(
                `تجاوز حد الائتمان بعد تسوية رصيد العميل: الرصيد بعد التعديل (${projectedBalance}) يتجاوز الحد (${creditLimit})`,
              );
            }
          }
        }

        const cleanUserNote = input.notes
          ?.replace(/\s*—?\s*\[تسوية تلقائية من الرصيد الدائن:[^\]]+\]/g, "")
          .trim();
        const invoiceNote =
          [
            cleanUserNote || null,
            advanceApplied > 0 ? `[تسوية تلقائية من الرصيد الدائن: ${advanceApplied}]` : null,
          ]
            .filter(Boolean)
            .join(" — ") || null;

        const resolvedMethod = await resolveWritablePaymentMethod(
          tx,
          input.paymentMethod === "split"
            ? "split"
            : (input.paymentMethodId ?? input.paymentMethod),
          "sales",
        );

        // ٤. تحديث رأس فاتورة الأجور ورأس مستند المطحنة
        const preservedInvoiceCreatedAt = dateChanged ? targetDate : invoice.created_at;
        const preservedDocReceivedAt = dateChanged ? targetDate : doc.received_at;

        await this.salesRepo.updateSalesInvoiceHeader(tx, {
          invoiceId: invoice.id,
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          paymentMethod: resolvedMethod,
          cashboxId: input.cashboxId ?? null,
          bankAccountId: input.bankAccountId ?? null,
          paymentMethodId: input.paymentMethodId ?? null,
          paymentReference: input.paymentReference ?? null,
          subtotal: gross,
          tax: 0,
          discount,
          total,
          paid: cashPaid,
          advanceApplied,
          note: invoiceNote,
          saleDate: preservedInvoiceCreatedAt,
          revisionCount: nextRevision,
          editedBy: session.userId,
          editReason,
        });

        const billedQuantity =
          input.feeQuantity > 0
            ? input.feeQuantity
            : input.billingBasis === "PER_BAG"
              ? // الأجر بالكيس = أجر كيس 50 كجم: لا تُجمع الأكياس الخام (كيس 10 كجم = خُمس كيس).
                await (async () => {
                  const ids = input.grains.map((g) => g.itemId).filter(Boolean);
                  const packKg = new Map<string, number | null>();
                  if (ids.length > 0) {
                    const { rows: prods } = await tx.query(
                      `SELECT id::text, package_weight_kg::text AS package_weight_kg, name_ar, name
                         FROM public.products WHERE id = ANY($1::uuid[])`,
                      [ids],
                    );
                    for (const p of prods as Array<{
                      id: string;
                      package_weight_kg: string | null;
                      name_ar: string | null;
                      name: string | null;
                    }>) {
                      packKg.set(p.id.toLowerCase(), packKgOfProduct(p));
                    }
                  }
                  return round3(
                    input.grains.reduce(
                      (s, g) =>
                        s +
                        equivalentFeeBags(
                          Number(g.bags || 0),
                          packKg.get(String(g.itemId).toLowerCase()) ?? null,
                        ),
                      0,
                    ),
                  );
                })()
              : input.grains.reduce((s, g) => s + Number(g.kg || 0), 0);
        const feePerUnit =
          billedQuantity > 0 ? Math.round((gross / billedQuantity) * 10000) / 10000 : round2(gross);

        await this.salesRepo.insertSalesInvoiceItem(tx, {
          invoiceId: invoice.id,
          productId: serviceItemId,
          quantity: billedQuantity,
          unitPrice: feePerUnit,
          taxRate: 0,
          taxAmount: 0,
          total: gross,
          lineType: "SERVICE",
          stockEffect: "NONE",
        });

        await this.custodyDocRepo.updateMillingServiceDocumentHeader(tx, {
          documentId,
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          billingBasis: input.billingBasis,
          feePerUnit,
          feeQuantity: billedQuantity,
          receivedAt: preservedDocReceivedAt,
          revisionCount: nextRevision,
          editedBy: session.userId,
          editReason,
        });

        // ٥. إعادة إدراج سطور الحبوب في دفتر الأمانات (في التعديل الكامل فقط؛ في fee_only تبقى سطور الأمانة كما هي)
        if (!isFeeOnly) {
          // رصيد «المدفوع مسبقاً» يتبع كمية السند المفوتر: عكس القديم وإضافة الجديد.
          for (const [itemId, q] of oldByItem.entries()) {
            await this.insertPrepaidRow(tx, session, {
              customerId: doc.customer_id,
              warehouseId: doc.warehouse_id,
              itemId,
              bags: -q.bags,
              kg: -q.kg,
              sourceType: "intake_edit",
              sourceId: documentId,
              reference: `${doc.document_number} v${nextRevision}`,
            });
          }
          for (const [itemId, q] of newByItem.entries()) {
            await this.insertPrepaidRow(tx, session, {
              customerId: input.customerId,
              warehouseId: input.warehouseId,
              itemId,
              bags: q.bags,
              kg: q.kg,
              sourceType: "intake_edit",
              sourceId: documentId,
              reference: `${doc.document_number} v${nextRevision}`,
            });
          }
          for (const g of input.grains) {
            await this.custodyRepo.insertCustodyMovement(tx, {
              customerId: input.customerId,
              warehouseId: input.warehouseId,
              itemId: g.itemId,
              movementType: "INTAKE",
              bags: g.bags,
              kg: g.kg,
              referenceNumber: custodyDocNumber,
              notes: `استلام بموجب مستند ${doc.document_number} (v${nextRevision})`,
              createdBy: session.userId,
              millingDocumentId: documentId,
              createdAt: preservedDocReceivedAt,
              revisionCount: nextRevision,
              editedBy: session.userId,
              editReason,
            });
          }
        }

        // ٦. ترحيل أثر دفتر العميل وتقسيمات الدفع الجديدة
        if (remainingBeforeCredit > 0) {
          await this.salesRepo.insertCustomerLedgerEntry(tx, {
            customerId: input.customerId,
            entryType: "INVOICE",
            amount: remainingBeforeCredit,
            referenceId: invoice.id,
            referenceType: "sales_invoice",
            notes:
              advanceApplied > 0
                ? `فاتورة خدمة مطحنة معدّلة (v${nextRevision}): ${invoice.invoice_number} (مُسوّاة من رصيد دائن: ${advanceApplied})`
                : `فاتورة خدمة مطحنة آجلة معدّلة (v${nextRevision}): ${invoice.invoice_number}`,
            createdAt: preservedInvoiceCreatedAt,
          });
          await this.salesRepo.recalculateCustomerBalance(tx, input.customerId);
        }

        if (input.paymentMethod === "split") {
          for (const s of splits) {
            const method = await resolveWritablePaymentMethod(
              tx,
              s.paymentMethodId ?? s.payment_method_id ?? s.method,
              "customer_collection",
            );
            assertNotCreditTender(method, "قسط الدفع المجزأ");
            await this.salesRepo.insertCustomerPaymentSplit(tx, {
              customerId: input.customerId,
              invoiceId: invoice.id,
              paymentMethod: method,
              paymentMethodId: s.paymentMethodId ?? s.payment_method_id ?? null,
              cashboxId: s.cashboxId ?? null,
              bankAccountId: s.bankAccountId ?? null,
              amount: Number(s.amount),
              reference: s.reference ?? null,
              createdBy: session.userId,
            });
          }
        }

        // ٧. إنشاء القيد المحاسبي الجديد المتوازن
        const journalLines: Array<{
          account_code: string;
          debit?: number;
          credit?: number;
          memo?: string | null;
        }> = [];
        if (cashPaid > 0) {
          if (input.paymentMethod === "split") {
            for (const s of splits) {
              const splitAccount = await this.salesRepo.resolveVesselAccountCode(tx, {
                paymentMethodId: s.paymentMethodId ?? s.payment_method_id ?? s.method,
                cashboxId: s.cashboxId,
                bankAccountId: s.bankAccountId,
              });
              journalLines.push({
                account_code: splitAccount,
                debit: Number(s.amount),
                memo: `تحصيل مجزأ — أجور طحن معدّلة ${doc.document_number} (v${nextRevision})`,
              });
            }
          } else {
            const cashAccount = await this.salesRepo.resolveVesselAccountCode(tx, {
              paymentMethodId: input.paymentMethodId ?? input.paymentMethod,
              bankAccountId: input.bankAccountId,
              cashboxId: input.cashboxId,
            });
            journalLines.push({
              account_code: cashAccount,
              debit: cashPaid,
              memo: `تحصيل أجور طحن معدّلة ${doc.document_number} (v${nextRevision})`,
            });
          }
        }
        if (remainingBeforeCredit > 0) {
          journalLines.push({
            account_code: "1211",
            debit: remainingBeforeCredit,
            memo: `ذمم عميل — أجور طحن معدّلة ${doc.document_number} (v${nextRevision})`,
          });
        }
        const netRevenue = round2(Math.max(0, gross - discount));
        if (netRevenue > 0) {
          journalLines.push({
            account_code: "4311",
            credit: netRevenue,
            memo:
              discount > 0
                ? `إيراد خدمة طحن صافي (بعد خصم ${discount.toFixed(2)}) — ${doc.document_number} (v${nextRevision})`
                : `إيراد خدمة طحن معدّلة ${doc.document_number} (v${nextRevision})`,
          });
        }

        let newJournalEntryId: string | null = null;
        if (journalLines.length >= 2) {
          const je = await this.accountingService.createJournalEntryInner(tx, session, {
            memo: `فاتورة خدمة مطحنة معدّلة ${doc.document_number} (v${nextRevision})`,
            entryDate: targetDate,
            sourceType: "milling_service_document",
            sourceId: documentId,
            isSystem: true,
            lines: journalLines,
          });
          newJournalEntryId = je.entryId;
        }

        // ٨. حفظ لقطة المراجعة والتدقيق
        const [newDoc, newInvoice, newGrains, newInvoiceItems, newSplits] = await Promise.all([
          this.custodyDocRepo.lockMillingIntakeForEdit(tx, documentId),
          this.salesRepo.lockSalesInvoiceForEdit(tx, invoice.id),
          this.custodyDocRepo.getMillingIntakeCustodyLines(tx, documentId),
          this.salesRepo.getSalesInvoiceItemsSnapshot(tx, invoice.id),
          this.salesRepo.getSalesPaymentSplitsSnapshot(tx, invoice.id),
        ]);

        const newIntakeBags = newGrains.reduce((s, g) => s + Number(g.bags_in || 0), 0);
        const newIntakeKg = newGrains.reduce((s, g) => s + Number(g.kg_in || 0), 0);

        const afterSnapshot = {
          document: newDoc,
          invoice: newInvoice,
          summary: {
            bags: newIntakeBags,
            kg: newIntakeKg,
            total,
            paid: effectivePaid,
            discount,
          },
          items: newGrains.map((g) => ({
            item_id: g.item_id,
            product_name_ar: g.item_name,
            bags: Number(g.bags_in || 0),
            kg: Number(g.kg_in || 0),
            quantity: Number(g.bags_in || 0) || Number(g.kg_in || 0),
          })),
          invoiceItems: newInvoiceItems,
          paymentSplits: newSplits,
        };

        await this.custodyDocRepo.insertMillingRevision(tx, {
          documentType: "milling_intake",
          documentId,
          documentNumber: doc.document_number,
          revisionNumber: nextRevision,
          editReason,
          editedBy: session.userId,
          beforeSnapshot,
          afterSnapshot,
          reversedJournalEntryId,
          newJournalEntryId,
        });

        await tx.query(
          `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'milling.intake.edited', 'milling_service_document', $2::uuid, $3::jsonb)`,
          [
            session.userId,
            documentId,
            JSON.stringify({
              documentNumber: doc.document_number,
              invoiceNumber: invoice.invoice_number,
              revisionNumber: nextRevision,
              editReason,
              previousTotal: Number(invoice.total ?? 0),
              newTotal: total,
              previousBags: oldIntakeBags,
              newBags: newIntakeBags,
              previousKg: oldIntakeKg,
              newKg: newIntakeKg,
              reversedJournalEntryId,
              newJournalEntryId,
            }),
          ],
        );

        return {
          ok: true,
          documentId,
          documentNumber: doc.document_number,
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoice_number,
          revisionNumber: nextRevision,
          total,
          paid: effectivePaid,
          advanceApplied,
          remaining: finalRemaining,
          reversedJournalEntryId,
          newJournalEntryId,
        };
      })
      .then((res) => {
        this.cacheService.delete("catalog:customers");
        return res;
      });
  }

  async getDeliveryEditContext(session: ServerSession, idOrDocNumber: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingEditRole(session, tx);

      const voucher = await this.custodyDocRepo.resolveDeliveryVoucherForEdit(tx, idOrDocNumber);
      if (!voucher) throw new NotFoundError("milling_delivery_voucher", idOrDocNumber);

      const [blockers, revisions] = await Promise.all([
        this.custodyDocRepo.checkMillingDeliveryBlockers(tx, voucher),
        this.custodyDocRepo.getMillingRevisions(tx, "milling_delivery", voucher.stableId),
      ]);

      return {
        voucher: {
          id: voucher.stableId,
          document_number: voucher.docNumber,
          customer_id: voucher.customerId,
          customer_name: voucher.customerName,
          warehouse_id: voucher.warehouseId,
          warehouse_name: voucher.warehouseName,
          milling_document_id: voucher.millingDocumentId,
          created_at: voucher.createdAt,
          notes: voucher.notes,
          revision_count: voucher.revisionCount,
          last_edited_at: voucher.lastEditedAt,
          last_edit_reason: voucher.lastEditReason,
        },
        lines: voucher.rows.map((r) => ({
          id: r.id,
          item_id: r.item_id,
          item_name: r.item_name,
          item_sku: r.item_sku,
          item_class: r.item_class,
          bags: Number(r.bags_out || 0),
          kg: Number(r.kg_out || 0),
          notes: r.notes,
        })),
        blockers,
        revisions,
      };
    });
  }

  async getDeliveryRevisions(session: ServerSession, idOrDocNumber: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingViewRole(session, tx);
      return this.custodyDocRepo.getMillingRevisions(tx, "milling_delivery", idOrDocNumber);
    });
  }

  async updateDelivery(
    session: ServerSession,
    idOrDocNumber: string,
    input: UpdateMillingDeliveryDto,
  ): Promise<{
    ok: boolean;
    documentId: string;
    deliveryNumber: string;
    revisionNumber: number;
    totalBags: number;
    totalKg: number;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingEditRole(session, tx);

      if (!input.lines || input.lines.length === 0) {
        throw new ValidationError("يجب أن يحتوي سند التسليم على بند واحد على الأقل");
      }

      const voucher = await this.custodyDocRepo.resolveDeliveryVoucherForEdit(tx, idOrDocNumber);
      if (!voucher) throw new NotFoundError("milling_delivery_voucher", idOrDocNumber);

      if (input.expectedRevision != null && input.expectedRevision !== voucher.revisionCount) {
        throw new BusinessRuleError(
          `تم تعديل سند التسليم مسبقاً من مستخدم آخر (النسخة الحالية ${voucher.revisionCount}). أعد فتح السند قبل الحفظ.`,
        );
      }

      const blockers = await this.custodyDocRepo.checkMillingDeliveryBlockers(tx, voucher);
      if (blockers.length > 0) {
        throw new BusinessRuleError(blockers[0]);
      }

      if (voucher.millingDocumentId && input.customerId !== voucher.customerId) {
        throw new BusinessRuleError("لا يمكن تغيير العميل في سند تسليم مرتبط بمستند خدمة مطحنة");
      }

      const originalDate = (voucher.createdAt || "").slice(0, 10);
      const targetDate = input.documentDate ? input.documentDate.slice(0, 10) : originalDate;
      await this.accountingService.assertPeriodOpen(tx, originalDate);
      await this.accountingService.assertPeriodOpen(tx, targetDate);

      // تجميع السطور حسب الصنف لتفادي التكرار داخل السند نفسه
      const groupedLines = new Map<string, { itemId: string; bags: number; kg: number }>();
      for (const line of input.lines) {
        const existing = groupedLines.get(line.itemId);
        if (existing) {
          existing.bags += line.bags;
          existing.kg += line.kg;
        } else {
          groupedLines.set(line.itemId, {
            itemId: line.itemId,
            bags: Number(line.bags || 0),
            kg: Number(line.kg || 0),
          });
        }
      }
      const deliveryLines = [...groupedLines.values()].sort((a, b) =>
        a.itemId.localeCompare(b.itemId),
      );

      const rules = await this.resolveCustodyDeliveryRules(
        tx,
        deliveryLines.map((line) => line.itemId),
      );

      // احتساب الكميات القديمة لهذا السند كي تُستعاد افتراضياً عند التحقق من الرصيد المتاح
      const oldDeliveredByItem = new Map<string, { bags: number; kg: number }>();
      for (const row of voucher.rows) {
        const cur = oldDeliveredByItem.get(row.item_id) ?? { bags: 0, kg: 0 };
        cur.bags += Number(row.bags_out || 0);
        cur.kg += Number(row.kg_out || 0);
        oldDeliveredByItem.set(row.item_id, cur);
      }

      for (const line of deliveryLines) {
        if (rules.get(line.itemId.toLowerCase())?.allowsNegative === true) continue;
        const bal = await this.custodyRepo.lockCustodyBalance(
          tx,
          input.customerId,
          input.warehouseId,
          line.itemId,
        );
        const reclaimed =
          input.customerId === voucher.customerId && input.warehouseId === voucher.warehouseId
            ? (oldDeliveredByItem.get(line.itemId) ?? { bags: 0, kg: 0 })
            : { bags: 0, kg: 0 };
        const effectiveKg = bal.kg + reclaimed.kg;
        const effectiveBags = bal.bags + reclaimed.bags;
        if (
          effectiveKg + 0.0005 < line.kg ||
          (line.bags > 0 && effectiveBags + 0.0005 < line.bags)
        ) {
          throw new BusinessRuleError(
            `رصيد الأمانات المتاح للتسليم غير كافٍ لأحد الأصناف: المتاح بعد استرداد السند (${effectiveKg} كجم / ${effectiveBags} كيس)، المطلوب (${line.kg} كجم / ${line.bags} كيس)`,
          );
        }
      }

      const oldBags = voucher.rows.reduce((s, r) => s + Number(r.bags_out || 0), 0);
      const oldKg = voucher.rows.reduce((s, r) => s + Number(r.kg_out || 0), 0);

      const beforeSnapshot = {
        voucher: {
          id: voucher.stableId,
          document_number: voucher.docNumber,
          customer_id: voucher.customerId,
          customer_name: voucher.customerName,
          warehouse_id: voucher.warehouseId,
          warehouse_name: voucher.warehouseName,
          created_at: voucher.createdAt,
          notes: voucher.notes,
        },
        summary: {
          bags: oldBags,
          kg: oldKg,
        },
        items: voucher.rows.map((r) => ({
          item_id: r.item_id,
          product_name_ar: r.item_name,
          bags: Number(r.bags_out || 0),
          kg: Number(r.kg_out || 0),
          quantity: Number(r.bags_out || 0) || Number(r.kg_out || 0),
        })),
      };

      const nextRevision = voucher.revisionCount + 1;
      const editReason = input.editReason.trim();

      // حذف السطور القديمة وإعادة إدراج السطور الجديدة مع الحفاظ على رقم السند والمعرف المستقر لأول سطر
      await this.custodyDocRepo.deleteMillingDeliveryLinesByVoucher(tx, {
        docNumber: voucher.rows[0].doc_number,
        stableId: voucher.stableId,
      });

      const preservedDeliveryTimestamp =
        targetDate === originalDate ? voucher.createdAt : targetDate;

      for (let i = 0; i < deliveryLines.length; i++) {
        const line = deliveryLines[i];
        await this.custodyRepo.insertCustodyMovement(tx, {
          id: i === 0 ? voucher.stableId : undefined,
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          itemId: line.itemId,
          movementType: "DELIVERY",
          bags: line.bags,
          kg: line.kg,
          referenceNumber: voucher.docNumber,
          notes: input.notes?.trim() || null,
          createdBy: session.userId,
          millingDocumentId: voucher.millingDocumentId,
          createdAt: preservedDeliveryTimestamp,
          revisionCount: nextRevision,
          editedBy: session.userId,
          editReason,
        });
      }

      const updatedVoucher = await this.custodyDocRepo.resolveDeliveryVoucherForEdit(
        tx,
        voucher.stableId,
      );
      const newBags = deliveryLines.reduce((s, l) => s + l.bags, 0);
      const newKg = deliveryLines.reduce((s, l) => s + l.kg, 0);

      const afterSnapshot = {
        voucher: {
          id: voucher.stableId,
          document_number: voucher.docNumber,
          customer_id: input.customerId,
          customer_name: updatedVoucher?.customerName ?? null,
          warehouse_id: input.warehouseId,
          warehouse_name: updatedVoucher?.warehouseName ?? null,
          created_at: updatedVoucher?.createdAt ?? targetDate,
          notes: input.notes?.trim() || null,
        },
        summary: {
          bags: newBags,
          kg: newKg,
        },
        items: (updatedVoucher?.rows ?? []).map((r) => ({
          item_id: r.item_id,
          product_name_ar: r.item_name,
          bags: Number(r.bags_out || 0),
          kg: Number(r.kg_out || 0),
          quantity: Number(r.bags_out || 0) || Number(r.kg_out || 0),
        })),
      };

      await this.custodyDocRepo.insertMillingRevision(tx, {
        documentType: "milling_delivery",
        documentId: voucher.stableId,
        documentNumber: voucher.docNumber,
        revisionNumber: nextRevision,
        editReason,
        editedBy: session.userId,
        beforeSnapshot,
        afterSnapshot,
        reversedJournalEntryId: null,
        newJournalEntryId: null,
      });

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, 'milling.delivery.edited', 'custody_ledger', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          voucher.stableId,
          JSON.stringify({
            documentNumber: voucher.docNumber,
            revisionNumber: nextRevision,
            editReason,
            previousBags: oldBags,
            newBags,
            previousKg: oldKg,
            newKg,
          }),
        ],
      );

      return {
        ok: true,
        documentId: voucher.stableId,
        deliveryNumber: voucher.docNumber,
        revisionNumber: nextRevision,
        totalBags: newBags,
        totalKg: newKg,
      };
    });
  }
}

/**
 * يسجّل قيمة مقايضة أكياس العميل على فاتورة الأجور. الإجمالي محفوظ أصلاً صافياً بعد
 * المقايضة؛ هنا نحفظ قيمتها للعرض ونصحّح حالة السداد: فاتورة صافيها صفر لأن الأكياس
 * غطّتها كاملة «مسددة» لا «غير مسددة».
 */
async function setInvoiceInKind(tx: any, invoiceId: string, inKind: number): Promise<void> {
  await tx.query(
    `UPDATE public.sales_invoices
        SET in_kind_applied = round($2::numeric, 2),
            payment_status = CASE
              WHEN coalesce(total, 0) <= 0.005 AND $2::numeric > 0 THEN 'paid'::public.payment_status
              ELSE public.derive_payment_status(paid, total)
            END,
            updated_at = now()
      WHERE id = $1::uuid`,
    [invoiceId, String(round2(Math.max(0, inKind)))],
  );
}
