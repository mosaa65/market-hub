import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "@/core/database/transaction-runner";
import { ServerSession } from "@/core/auth/session-context";
import { AuthorizationError, BusinessRuleError, ValidationError } from "@/core/errors/domain-error";
import { IdentityRepository } from "@/modules/identity/infrastructure/identity.repository";
import { StockEngine } from "@/modules/stock/domain/stock-engine";
import { AccountingService } from "@/modules/accounting/services/accounting.service";
import { CacheService } from "@/core/cache/cache.service";
import { SalesRepository, round2 } from "../infrastructure/sales.repository";
import { CreateSaleDto, CreateSalesReturnDto, AdjustLoyaltyDto } from "../dto/sales.dto";

@Injectable()
export class SalesService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly salesRepo: SalesRepository,
    private readonly stockEngine: StockEngine,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
    private readonly cacheService: CacheService,
  ) {}

  private async assertSalesRole(session: ServerSession, tx: any): Promise<void> {
    const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
    const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
    const isCashier = await this.identityRepo.hasRole(tx, session.userId, "cashier");
    if (!isOwner && !isManager && !isCashier) {
      throw new AuthorizationError("غير مصرح لك بإنشاء فواتير المبيعات");
    }
  }

  /**
   * إنشاء فاتورة بيع ذرية متكاملة
   */
  async createSale(
    session: ServerSession,
    input: CreateSaleDto,
  ): Promise<{
    invoiceId: string;
    invoiceNumber: string;
    total: number;
    paid: number;
    remaining: number;
  }> {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.assertSalesRole(session, tx);

      if (!input.items || input.items.length === 0) {
        throw new ValidationError("يجب أن تحتوي الفاتورة على سطر واحد على الأقل");
      }

      // حساب الإجماليات
      let subtotal = 0;
      let totalTax = 0;
      const processedLines = input.items.map((item) => {
        const lineSubtotal = round2(item.quantity * item.unitPrice);
        const taxRate = item.taxRate ?? 0;
        const lineTax = round2(lineSubtotal * (taxRate / 100));
        const lineTotal = round2(lineSubtotal + lineTax);

        subtotal = round2(subtotal + lineSubtotal);
        totalTax = round2(totalTax + lineTax);

        return {
          ...item,
          taxRate,
          taxAmount: lineTax,
          total: lineTotal,
        };
      });

      const discount = round2(input.discount ?? 0);
      const total = round2(Math.max(0, subtotal + totalTax - discount));
      const paid = round2(Math.min(total, Math.max(0, input.paid ?? total)));
      const remaining = round2(total - paid);

      // فحص حد الائتمان إذا كان هناك متبقٍ آجل
      if (remaining > 0) {
        if (!input.customerId) {
          throw new BusinessRuleError("يجب تحديد عميل للفواتير الآجلة أو التي تحوي متبقياً");
        }
        await this.salesRepo.customerBalanceLock(tx, input.customerId);
        const { allowed, currentBalance, creditLimit } =
          await this.salesRepo.customerCreditLimitAllows(tx, input.customerId, remaining);
        if (!allowed) {
          throw new BusinessRuleError(
            `تجاوز حد الائتمان للعميل: الرصيد الحالي (${currentBalance}) + المتبقي (${remaining}) يتجاوز الحد (${creditLimit})`,
          );
        }
      }

      const invoiceNumber = await this.salesRepo.nextInvoiceNumber(tx);
      const invoiceId = await this.salesRepo.insertSalesInvoice(tx, {
        invoiceNumber,
        customerId: input.customerId ?? null,
        warehouseId: input.warehouseId,
        paymentMethod: input.paymentMethod,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        paymentMethodId: input.paymentMethodId ?? null,
        subtotal,
        tax: totalTax,
        discount,
        total,
        paid,
        status: "confirmed",
        note: input.note ?? null,
        createdBy: session.userId,
        saleDate: input.saleDate ?? null,
      });

      // إدراج السطور وخصم المخزون
      for (const line of processedLines) {
        await this.salesRepo.insertSalesInvoiceItem(tx, {
          invoiceId,
          productId: line.productId ?? null,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          taxRate: line.taxRate,
          taxAmount: line.taxAmount,
          total: line.total,
          batchId: line.batchId ?? null,
          batchNumber: line.batchNumber ?? null,
          uomId: line.uomId ?? null,
        });

        // خصم المخزون للأصناف المخزنية
        if (line.productId && !line.isService) {
          await this.stockEngine.postStockDelta(tx, {
            productId: line.productId,
            warehouseId: input.warehouseId,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: -line.quantity,
            unitCost: null,
            movementKind: "ISSUE",
            sourceType: "sales_invoice",
            sourceId: invoiceId,
            note: `فاتورة بيع رقم: ${invoiceNumber}`,
            actorId: session.userId,
            movementTypeLegacy: "sale",
          });
        }
      }

      // تسجيل حركة دفتر العميل للمتبقي إن وجد
      if (input.customerId && remaining > 0) {
        await this.salesRepo.insertCustomerLedgerEntry(tx, {
          customerId: input.customerId,
          entryType: "INVOICE",
          amount: remaining,
          referenceId: invoiceId,
          notes: `فاتورة بيع آجل رقم: ${invoiceNumber}`,
          createdAt: input.saleDate ?? null,
        });
        await this.salesRepo.recalculateCustomerBalance(tx, input.customerId);
        this.cacheService.delete("catalog:customers");
      }

      // تسجيل المدفوعات المجزأة إن وُجدت
      if (input.paymentSplits && input.paymentSplits.length > 0 && input.customerId) {
        for (const split of input.paymentSplits) {
          await this.salesRepo.insertCustomerPaymentSplit(tx, {
            customerId: input.customerId,
            invoiceId,
            paymentMethod: split.method,
            paymentMethodId: split.paymentMethodId ?? null,
            cashboxId: split.cashboxId ?? null,
            bankAccountId: split.bankAccountId ?? null,
            amount: split.amount,
            reference: split.reference ?? null,
            createdBy: session.userId,
          });
        }
      }

      // القيد المحاسبي المتوازن لمبيعات الفاتورة
      const journalLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string | null;
      }> = [];
      // 1. الطرف المدين: النقدية أو الذمم
      if (paid > 0) {
        journalLines.push({
          account_code: "1101",
          debit: paid,
          memo: `تحصيل فاتورة مبيعات ${invoiceNumber}`,
        });
      }
      if (remaining > 0) {
        journalLines.push({
          account_code: "1211",
          debit: remaining,
          memo: `ذمم عملاء — فاتورة ${invoiceNumber}`,
        });
      }
      // 2. الطرف الدائن: إيرادات المبيعات وضريبة القيمة المضافة
      if (subtotal > 0) {
        journalLines.push({
          account_code: "4111",
          credit: subtotal,
          memo: `إيراد مبيعات فاتورة ${invoiceNumber}`,
        });
      }
      if (totalTax > 0) {
        journalLines.push({
          account_code: "2311",
          credit: totalTax,
          memo: `ضريبة القيمة المضافة لمبيعات ${invoiceNumber}`,
        });
      }

      if (journalLines.length >= 2) {
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `فاتورة بيع ${invoiceNumber}`,
          entryDate: input.saleDate ?? null,
          sourceType: "sales_invoice",
          sourceId: invoiceId,
          isSystem: true,
          lines: journalLines,
        });
      }

      return {
        invoiceId,
        invoiceNumber,
        total,
        paid,
        remaining,
      };
    });
  }

  /**
   * إنشاء مرتجع مبيعات ذري
   */
  async createSalesReturn(
    session: ServerSession,
    input: CreateSalesReturnDto,
  ): Promise<{ returnId: string; returnNumber: string; total: number }> {
    return this.txRunner.withTransaction({ userId: session.userId }, async (tx) => {
      await this.assertSalesRole(session, tx);

      let total = 0;
      for (const item of input.items) {
        const itemPrice = item.unitPrice ?? 0;
        total = round2(total + item.quantity * itemPrice);
      }

      const returnNumber = await this.salesRepo.nextSalesReturnNumber(tx);
      const isCredit = input.refundMethod === "credit";
      const refundAmount = isCredit ? 0 : total;
      const creditAmount = isCredit ? total : 0;

      const returnId = await this.salesRepo.insertSalesReturn(tx, {
        returnNumber,
        invoiceId: input.invoiceId ?? null,
        customerId: input.customerId ?? null,
        warehouseId: input.warehouseId,
        refundMethod: input.refundMethod,
        total,
        refundAmount,
        creditAmount,
        note: input.note ?? null,
        createdBy: session.userId,
        returnDate: input.returnDate ?? null,
      });

      for (const item of input.items) {
        await this.salesRepo.insertSalesReturnItem(tx, {
          returnId,
          invoiceItemId: item.invoiceItemId ?? null,
          productId: item.productId,
          quantity: item.quantity,
          unitPrice: item.unitPrice ?? 0,
          total: round2(item.quantity * (item.unitPrice ?? 0)),
          uomId: item.uomId ?? null,
        });

        // إعادة المخزون إلى المستودع
        await this.stockEngine.postStockDelta(tx, {
          productId: item.productId,
          warehouseId: input.warehouseId,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: item.quantity,
          unitCost: item.unitPrice ?? null,
          movementKind: "RECEIPT",
          sourceType: "sales_return",
          sourceId: returnId,
          note: `مرتجع مبيعات رقم: ${returnNumber}`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }

      // تعديل رصيد العميل إذا كان استرداداً دائناً
      if (input.customerId && isCredit && creditAmount > 0) {
        await this.salesRepo.insertCustomerLedgerEntry(tx, {
          customerId: input.customerId,
          entryType: "PAYMENT",
          amount: creditAmount,
          referenceId: returnId,
          notes: `رصيد دائن من مرتجع مبيعات ${returnNumber}`,
          createdAt: input.returnDate ?? null,
        });
        await this.salesRepo.recalculateCustomerBalance(tx, input.customerId);
        this.cacheService.delete("catalog:customers");
      }

      return { returnId, returnNumber, total };
    });
  }

  /**
   * تعديل وتحديث نقاط الولاء للعميل
   */
  async adjustLoyalty(
    session: ServerSession,
    input: AdjustLoyaltyDto,
  ): Promise<{ transactionId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertSalesRole(session, tx);

      const signedPoints =
        input.kind === "redeem" ? -Math.abs(input.points) : Math.abs(input.points);
      const transactionId = await this.salesRepo.insertLoyaltyTransaction(
        tx,
        input.customerId,
        signedPoints,
        input.kind,
        input.note ?? null,
        session.userId,
      );

      await this.salesRepo.applyLoyaltyPoints(tx, input.customerId, signedPoints);
      return { transactionId };
    });
  }
}
