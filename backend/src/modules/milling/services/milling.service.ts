import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
} from "../../../core/errors/domain-error";
import {
  resolveWritablePaymentMethod,
  assertNotCreditTender,
} from "../../../core/database/payment-method-resolver";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { SalesRepository, round2 } from "../../sales/infrastructure/sales.repository";
import { CustodyRepository, CustodyDocumentRepository } from "../infrastructure/custody.repository";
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
} from "../dto/milling.dto";

@Injectable()
export class MillingService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly custodyRepo: CustodyRepository,
    private readonly custodyDocRepo: CustodyDocumentRepository,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
    private readonly salesRepo: SalesRepository,
  ) {}

  private async assertMillingRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "warehouse", "cashier"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بإدارة أمانات وعمليات الطحن");
  }

  async custodyIntake(
    session: ServerSession,
    input: CustodyIntakeDto,
  ): Promise<{ entryId: string; receiptNumber: string }> {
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

  async custodyMilling(
    session: ServerSession,
    input: CustodyMillingDto,
  ): Promise<{ ok: boolean; referenceNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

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

      return { ok: true, referenceNumber };
    });
  }

  async custodyDelivery(
    session: ServerSession,
    input: CustodyDeliveryDto,
  ): Promise<{ entryId: string; deliveryNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const currentBalance = await this.custodyRepo.lockCustodyBalance(
        tx,
        input.customerId,
        input.warehouseId,
        input.itemId,
      );

      const allowsNegative = await this.custodyRepo.companyAllowsNegativeCustodyDelivery(tx);

      // B6: الحاجب بالوزن والأكياس معًا — يفشل إن لم يكن كلاهما كافياً، إلا عند تفعيل التسليم السالب.
      if (!allowsNegative && (currentBalance.kg < input.kg || (input.bags > 0 && currentBalance.bags < input.bags))) {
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

      for (const line of deliveryLines) {
        const currentBalance = await this.custodyRepo.lockCustodyBalance(
          tx,
          input.customerId,
          input.warehouseId,
          line.itemId,
        );
        const allowsNegative = await this.custodyRepo.companyAllowsNegativeCustodyDelivery(tx);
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
   */
  async custodyMillingMulti(
    session: ServerSession,
    input: CustodyMillingMultiDto,
  ): Promise<{ ok: boolean; referenceNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      // حاجب مسبق لكل صنف حبوب قبل أي إدراج (ذرّية كاملة)
      for (const g of input.grains) {
        const balance = await this.custodyRepo.lockCustodyBalance(
          tx,
          input.customerId,
          input.warehouseId,
          g.itemId,
        );
        if (balance.kg < g.kg || (g.bags > 0 && balance.bags < g.bags)) {
          throw new BusinessRuleError(
            `رصيد أمانات الحبوب غير كافٍ للطحن: المتاح (${balance.kg} كجم / ${balance.bags} كيس)، المطلوب (${g.kg} كجم / ${g.bags} كيس)`,
          );
        }
      }

      const referenceNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      for (const g of input.grains) {
        await this.custodyRepo.insertCustodyMovement(tx, {
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          itemId: g.itemId,
          movementType: "MILLING_INPUT",
          bags: g.bags,
          kg: g.kg,
          referenceNumber,
          notes: `صرف حبوب للطحن — ${input.notes ?? ""}`,
          createdBy: session.userId,
        });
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
        });
      }
      return { ok: true, referenceNumber };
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
      // جميع السطور على نفس العميل — تحقق قبل أي إدراج
      if (input.lines.some((l) => false)) {
        // غير مطلوب حالياً: المستند يحدد العميل
      }

      const customerId = doc.customer_id;
      const allowsNegative = await this.custodyRepo.companyAllowsNegativeCustodyDelivery(tx);
      for (const line of input.lines) {
        const balance = await this.custodyRepo.lockCustodyBalance(
          tx,
          customerId,
          doc.warehouse_id,
          line.itemId,
        );
        if (!allowsNegative && (balance.kg < line.kg || (line.bags > 0 && balance.bags < line.bags))) {
          throw new BusinessRuleError(
            `رصيد الأمانات المتاح للتسليم غير كافٍ لأحد الأصناف: المتاح (${balance.kg} كجم / ${balance.bags} كيس)، المطلوب (${line.kg} كجم / ${line.bags} كيس)`,
          );
        }
      }

      const deliveryNumber = await this.custodyRepo.nextCustodyReceiptNumber(tx);
      for (const line of input.lines) {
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
        if (balance.kg < Math.abs(input.kgDelta) || balance.bags < Math.abs(input.bagsDelta)) {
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
  ): Promise<{ ok: boolean; referenceNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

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
      return { ok: true, referenceNumber };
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

  /**
   * B1: فاتورة خدمة مطحنة كاملة — الاستلام + فاتورة المبيعات + دفتر العميل
   * في معاملة واحدة (النقطة اللي كانت جسرًا وهمياً يعرض نجاح بلا أثر).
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
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertMillingRole(session, tx);

      const gross = round2(input.serviceTotal ?? 0);
      const discount = round2(input.discount ?? 0);
      const total = round2(Math.max(0, gross - discount));
      // `paid` هنا هو النقد المحصَّل فعلياً فقط. الرصيد الدائن المسبق للعميل يُطبَّق
      // أدناه على الخادم — نفس عقد فاتورة المبيعات (SalesService.createSale).
      const paid = round2(Math.min(total, Math.max(0, input.paid ?? 0)));
      const remaining = round2(total - paid);

      if (input.paymentMethod === "credit" && paid > 0) {
        throw new BusinessRuleError(
          "فاتورة أجور بائتمان لا تقبل مبلغًا مدفوعًا — اترك المبلغ صفرًا أو اختر وسيلة دفع فعلية",
        );
      }

      // فحص الدفع المجزأ مبكراً (عقد القاعدة)
      const splits = (input.paymentSplits ?? []).filter((s) => Number(s.amount) > 0);
      if (input.paymentMethod === "split") {
        if (splits.length < 2) throw new BusinessRuleError("الدفع المجزأ يتطلب وسيطين على الأقل");
        const splitsTotal = round2(splits.reduce((a, s) => a + Number(s.amount), 0));
        if (splitsTotal !== paid) {
          throw new BusinessRuleError(
            `مجموع الأقساط (${splitsTotal.toFixed(2)}) لا يطابق المدفوع (${paid.toFixed(2)})`,
          );
        }
      }
      if (remaining > 0 && !input.customerId) {
        throw new BusinessRuleError("يجب تحديد عميل للمتبقي الآجل");
      }

      // تسوية الرصيد الدائن المسبق للعميل تلقائياً عند البيع بالآجل + فحص حد الائتمان.
      let advanceApplied = 0;
      if (remaining > 0) {
        await this.salesRepo.customerBalanceLock(tx, input.customerId);
        const { allowed, currentBalance, creditLimit } =
          await this.salesRepo.customerCreditLimitAllows(tx, input.customerId, remaining);
        if (!allowed) {
          throw new BusinessRuleError(
            `تجاوز حد الائتمان للعميل: الرصيد الحالي (${currentBalance}) + المتبقي (${remaining}) يتجاوز الحد (${creditLimit})`,
          );
        }
        if (currentBalance < 0) {
          advanceApplied = round2(Math.min(round2(-currentBalance), remaining));
        }
      }
      const effectivePaid = round2(paid + advanceApplied);
      const finalRemaining = round2(total - effectivePaid);
      const invoiceNote =
        [
          input.notes?.trim() || null,
          advanceApplied > 0 ? `[تسوية تلقائية من الرصيد الدائن: ${advanceApplied}]` : null,
        ]
          .filter(Boolean)
          .join(" — ") || null;

      // 1. فاتورة المبيعات لخدمة الطحن (تُنشأ أولاً — sales_invoice_id NOT NULL في المستند)
      const resolvedMethod = await resolveWritablePaymentMethod(
        tx,
        input.paymentMethodId ?? input.paymentMethod,
        "sales",
      );
      const invoiceId = await this.salesRepo.insertSalesInvoice(tx, {
        invoiceNumber: await this.salesRepo.nextInvoiceNumber(tx),
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        paymentMethod: resolvedMethod,
        cashboxId: null,
        bankAccountId: null,
        paymentMethodId: input.paymentMethodId ?? null,
        subtotal: gross,
        tax: 0,
        discount,
        total,
        paid,
        status: "confirmed",
        note: invoiceNote,
        createdBy: session.userId,
        saleDate: null,
      });
      const invoiceNumber = await this.salesRepo.getInvoiceNumber(tx, invoiceId);

      // يُطبَّق بعد الإدراج حتى لا يرفض مُشغّل الفاتورة الآجلة المدفوع عند الإدراج.
      if (advanceApplied > 0) {
        await this.salesRepo.applyAdvanceToSalesInvoice(tx, invoiceId, advanceApplied);
      }

      await this.salesRepo.insertSalesInvoiceItem(tx, {
        invoiceId,
        productId: input.serviceItemId,
        quantity: input.feeQuantity ?? 0,
        unitPrice: round2((input.feeQuantity ?? 0) > 0 ? gross / input.feeQuantity : gross),
        taxRate: 0,
        taxAmount: 0,
        total: gross,
        lineType: "SERVICE",
        stockEffect: "NONE",
      });

      // 2. إنشاء مستند خدمة مطحنة مرتبط بالفاتورة
      const { documentId, documentNumber } = await this.custodyDocRepo.insertServiceDocument(tx, {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        billingBasis: input.billingBasis,
        feePerUnit: round2((input.feeQuantity ?? 0) > 0 ? gross / input.feeQuantity : gross),
        feeQuantity: input.feeQuantity ?? 0,
        invoiceId,
        status: "RECEIVED",
        createdBy: session.userId,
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
        });
      }
      await this.custodyDocRepo.linkMovementsToDocument(tx, {
        documentId,
        docNumber: receiptNumber,
      });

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
        const cashAccount = await this.salesRepo.resolveVesselAccountCode(tx, {
          paymentMethodId: input.paymentMethodId ?? input.paymentMethod,
        });
        lines.push({
          account_code: cashAccount,
          debit: paid,
          memo: `تحصيل أجور طحن ${documentNumber}`,
        });
      }
      if (remaining > 0) {
        lines.push({
          account_code: "1211",
          debit: remaining,
          memo: `ذمم عميل — أجور طحن ${documentNumber}`,
        });
      }
      const netRevenue = round2(Math.max(0, gross - discount));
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
      if (lines.length >= 2) {
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `فاتورة خدمة مطحنة ${documentNumber}`,
          sourceType: "milling_service_document",
          sourceId: documentId,
          isSystem: true,
          lines,
        });
      }

      // 5. الدفع المجزأ: سطور customer_payment_splits
      if (input.paymentMethod === "split" && splits.length >= 2) {
        for (const s of splits) {
          const method = await resolveWritablePaymentMethod(
            tx,
            s.payment_method_id ?? s.method,
            "customer_collection",
          );
          assertNotCreditTender(method, "قسط الدفع المجزأ");
          await this.salesRepo.insertCustomerPaymentSplit(tx, {
            customerId: input.customerId,
            invoiceId,
            paymentMethod: method,
            paymentMethodId: s.payment_method_id ?? null,
            cashboxId: null,
            bankAccountId: null,
            amount: Number(s.amount),
            reference: s.reference ?? null,
            createdBy: session.userId,
          });
        }
      }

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
    });
  }
}
