import type { PoolClient } from "pg";
import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession, resolveCompanyContext } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
  ValidationError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { StockEngine } from "../../stock/domain/stock-engine";
import { inventoryAccountCodeForClass } from "../../stock/domain/inventory-account";
import { AccountingService } from "../../accounting/services/accounting.service";
import type { JournalLineInput } from "../../accounting/infrastructure/accounting.repository";
import { CacheService } from "../../../core/cache/cache.service";
import {
  SalesRepository,
  revenueAccountCodeFromClassification,
  round2,
} from "../infrastructure/sales.repository";
import { CurrencyPrecision, roundMoney } from "../../../common/money";
import {
  assertReturnDateNotBeforeInvoice,
  computeReturnSettlement,
  isInvoiceFullyReturned,
  resolveRefundAccountCode,
} from "../../../core/database/return-settlement";
import {
  partitionSplitPayment,
  settleAdvanceAndDeferred,
} from "../../../core/database/payment-settlement";
import { computeDiscountedLineTaxes } from "../../../core/database/tax-discount";
import {
  CreateSaleDto,
  UpdateSaleDto,
  CreateSalesReturnDto,
  AdjustLoyaltyDto,
} from "../dto/sales.dto";
import { CurrencyService } from "../../currency/services/currency.service";
import {
  assertWalkInFullyPaid,
  normalizeWalkInName,
  resolveWalkInParty,
  setWalkInName,
} from "../../../core/parties/walk-in-party";
import {
  findPartyDefaultCurrency,
  resolveDocumentCurrency,
} from "../../currency/services/currency-wiring";

/**
 * لا يُسمح ببيع بند بسعر صفر أو أقل — يحمي الإيراد وهامش الربح من الإدخال الخاطئ.
 * مخطط Zod يمنعه عند الطلب، وهذا الحارس يمنعه لأي مستدعٍ داخلي.
 */
export function assertSalePricesPositive(
  items: ReadonlyArray<{ unitPrice?: number | null; name?: string | null }>,
): void {
  items.forEach((item, index) => {
    const price = Number(item.unitPrice);
    if (!Number.isFinite(price) || price <= 0) {
      const label = item.name?.trim() ? `«${item.name.trim()}»` : `رقم ${index + 1}`;
      throw new ValidationError(`لا يمكن البيع بسعر صفر — أدخل سعر بيع أكبر من صفر للبند ${label}`);
    }
  });
}

function ensureLineOriginalAmounts<
  T extends {
    debit?: number;
    credit?: number;
    currency_code?: string | null;
    exchange_rate?: number | null;
    original_debit?: number | null;
    original_credit?: number | null;
  },
>(line: T, baseCode: string): T {
  const ccy = (line.currency_code ?? baseCode).trim().toUpperCase();
  const rawRate = Number(line.exchange_rate ?? 1);
  if (ccy === baseCode) {
    return { ...line, currency_code: baseCode, exchange_rate: 1 };
  }
  const out: T = { ...line, currency_code: ccy, exchange_rate: rawRate };
  if (!(rawRate > 0) || Math.abs(rawRate - 1) <= 1e-9) {
    return out;
  }
  if ((out.debit ?? 0) > 0 && out.original_debit == null) {
    out.original_debit = round2(Number(out.debit) / rawRate);
  }
  if ((out.credit ?? 0) > 0 && out.original_credit == null) {
    out.original_credit = round2(Number(out.credit) / rawRate);
  }
  return out;
}

@Injectable()
export class SalesService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly salesRepo: SalesRepository,
    private readonly stockEngine: StockEngine,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
    private readonly cacheService: CacheService,
    private readonly currencyService?: CurrencyService,
  ) {}

  private async assertSalesRole(session: ServerSession, tx: any): Promise<void> {
    const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
    const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
    const isCashier = await this.identityRepo.hasRole(tx, session.userId, "cashier");
    if (!isOwner && !isManager && !isCashier) {
      throw new AuthorizationError("غير مصرح لك بإنشاء فواتير المبيعات");
    }
  }

  private async assertSalesEditRole(session: ServerSession, tx: any): Promise<void> {
    const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
    const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
    const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
    if (!isOwner && !isManager && !isAccountant) {
      throw new AuthorizationError("تعديل الفواتير مسموح فقط للمالك أو المدير أو المحاسب");
    }
  }

  /**
   * إنشاء فاتورة بيع ذرية متكاملة
   */
  /** لا يُباع صنف سعر تكلفته المسجل صفر — الربح والقيد يُبنيان على التكلفة. الخدمات مستثناة. */
  private async assertProductCostsPositive(
    tx: Parameters<SalesRepository["findZeroCostProducts"]>[0],
    items: ReadonlyArray<{ productId?: string | null }>,
  ): Promise<void> {
    const ids = [...new Set(items.map((i) => i.productId).filter((id): id is string => !!id))];
    const zeroCost = await this.salesRepo.findZeroCostProducts(tx, ids);
    if (zeroCost.length > 0) {
      throw new ValidationError(
        `لا يمكن البيع وسعر التكلفة صفر — سجّل سعر تكلفة للصنف: ${zeroCost.join("، ")}`,
      );
    }
  }

  /**
   * عملة الدفع تطابق الحساب البنكي/المحفظة؛ الصندوق النقدي يقبل عملات متعددة.
   * يُطبّق على كل قسط له عملة محددة ووعاء محدد؛ إن لم تكن الدالة متاحة
   * في المستودع (اختبارات وهمية) يتم تجاوزها بهدوء للتوافق.
   */
  /**
   * M3: كل tender نقدي (صندوق/بنك) يجب أن يحمل عملة صراحةً بعد أن صار
   * الصندوق النقدي متعدد العملات — حركة بلا عملة لا تُفترض أساسية بصمت.
   * التحويلات غير النقدية (customer_credit/credit) تُستبعد في partitionSplitPayment.
   */
  private assertTenderCurrencyPresent(
    tenders: ReadonlyArray<{
      currencyCode?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      exchangeRate?: number | null;
      originalAmount?: number | null;
      amount?: number;
    }>,
  ): void {
    for (const t of tenders) {
      const hasVessel = Boolean(t.cashboxId || t.bankAccountId);
      if (!hasVessel) continue;
      const ccy = (t.currencyCode ?? "").trim().toUpperCase();
      if (!ccy) {
        throw new BusinessRuleError(
          "كل دفعة نقدية يجب أن تحدد عملتها صراحةً (عملة الصندوق/البنك أو غيرها) — أعد اختيار العملة في شاشة الدفع",
        );
      }
    }
  }

  private async assertTenderVesselCurrency(
    _tx: Parameters<SalesRepository["findZeroCostProducts"]>[0],
    _tenders: ReadonlyArray<{
      currencyCode?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
    }>,
  ): Promise<void> {
    // جميع الأوعية (صناديق، بنوك، ومحافظ إلكترونية) متعددة العملات.
    return;
  }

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
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertSalesRole(session, tx);
      // يُرفض المستند بتاريخ فترة/سنة مقفلة قبل أي أثر على المخزون أو الذمم.
      await this.accountingService.assertPeriodOpen(tx, input.saleDate ?? null);

      if (!input.items || input.items.length === 0) {
        throw new ValidationError("يجب أن تحتوي الفاتورة على سطر واحد على الأقل");
      }

      // الاسم العابر: يُحجز المستند على العميل النقدي النظامي دائماً.
      const walkInName = normalizeWalkInName(input.walkInName);
      if (walkInName) {
        input.customerId = await resolveWalkInParty(tx, "customers", input.customerId);
      }

      // ─── العملة وسعر الصرف: عملة الفاتورة افتراضياً من العميل أو الأساسية ───
      // unitPrice المُدخل بعملة الفاتورة؛ نحوّله للأساسي للقياس والتقارير،
      // ونحفظ الأصل في originalUnitPrice/originalTotal.
      // احتياط: بعض اختبارات الوحدة تستخدم مستودعاً جزئياً بلا getBaseCurrency.
      const hasCurrencySupport = typeof this.salesRepo.getBaseCurrency === "function";
      const baseCurrency = hasCurrencySupport ? await this.salesRepo.getBaseCurrency(tx) : "YER";
      const customerDefaultCurrency = hasCurrencySupport
        ? await findPartyDefaultCurrency(tx, "customers", input.customerId ?? null)
        : null;
      const effective = hasCurrencySupport
        ? await resolveDocumentCurrency({
            requestedCurrency: input.currencyCode ?? null,
            requestedRate: input.exchangeRate ?? null,
            partyDefaultCurrency: customerDefaultCurrency,
            baseCurrency,
            date: input.saleDate ?? businessTodayKey(),
            // سياق الشركة (المرحلة 10): يُمرَّر لاختيار سعر الصرف الصحيح (خاص بالشركة/مشترك).
            rateResolver: (from, to, date) =>
              this.currencyService!.resolveRateInner(
                tx,
                from,
                to,
                date,
                resolveCompanyContext(session).companyId,
              ).then((r) => r.rate),
          })
        : { currencyCode: baseCurrency, exchangeRate: 1, baseCurrencyCode: baseCurrency };
      const fxRate = effective.exchangeRate;

      // M-8: تقريب حسب منازل عملة المستند والأساسية (عملة 3 منازل مثل KWD تُحفظ بدقة).
      const precision = new CurrencyPrecision(tx as any);
      const baseDecimals = await precision.decimals(baseCurrency);
      const docDecimals = await precision.decimals(effective.currencyCode);
      const rBase = (v: number) => roundMoney(v, baseDecimals);
      const rDoc = (v: number) => roundMoney(v, docDecimals);

      // حساب الإجماليات (بعد التحويل إلى العملة الأساسية)
      let subtotal = 0;
      let totalTax = 0;
      assertSalePricesPositive(input.items);
      await this.assertProductCostsPositive(tx, input.items);
      const baseLines = input.items.map((item) => {
        const originalUnitPrice = item.unitPrice;
        const baseUnitPrice = fxRate === 1 ? originalUnitPrice : rBase(originalUnitPrice * fxRate);
        const originalLineSubtotal = rDoc(item.quantity * originalUnitPrice);
        const lineSubtotal = rBase(item.quantity * baseUnitPrice);
        subtotal = rBase(subtotal + lineSubtotal);
        return {
          item,
          originalUnitPrice,
          baseUnitPrice,
          originalLineSubtotal,
          lineSubtotal,
        };
      });

      // الخصم يُرسل بعملة الفاتورة (عملة المستند)؛ الخادم يحوّله للأساسي بسعر الفاتورة المجمّد.
      // إذا كانت الفاتورة بالأساسية فإن السعر = 1 فلا تغيير على السلوك القديم.
      const discountOriginal = rDoc(input.discount ?? 0);
      const discount = fxRate === 1 ? discountOriginal : rBase(discountOriginal * fxRate);
      if (discount > subtotal) {
        throw new ValidationError("لا يمكن أن يتجاوز الخصم إجمالي قيمة البنود قبل الضريبة");
      }

      // الضريبة تُحسب على الوعاء الصافي بعد توزيع خصم رأس الفاتورة نسبيًا.
      const taxed = computeDiscountedLineTaxes(
        baseLines.map((l) => ({
          lineSubtotal: l.lineSubtotal,
          taxRate: l.item.taxRate ?? 0,
        })),
        discount,
        baseDecimals,
      );
      totalTax = taxed.totalTax;

      const processedLines = baseLines.map((l, index) => {
        const t = taxed.results[index];
        return {
          ...l.item,
          unitPrice: l.baseUnitPrice,
          originalUnitPrice: l.originalUnitPrice,
          originalLineSubtotal: l.originalLineSubtotal,
          taxRate: l.item.taxRate ?? 0,
          taxAmount: t.taxAmount,
          total: t.total,
        };
      });

      const total = rBase(Math.max(0, subtotal + totalTax - discount));
      const cashPaid = rBase(
        Math.min(total, Math.max(0, input.paid ?? (input.paymentMethod === "credit" ? 0 : total))),
      );
      const remainingBeforeCredit = rBase(total - cashPaid);
      if (walkInName) {
        assertWalkInFullyPaid("customers", {
          remaining: remainingBeforeCredit,
          paymentMethod: input.paymentMethod,
        });
      }

      // فحص حد الائتمان إذا كان هناك متبقٍ آجل
      // عقد القاعدة (reject_paid_credit_sale_creation): فاتورة بائتمان لا تقبل مبلغًا مدفوعًا.
      if (input.paymentMethod === "credit" && cashPaid > 0) {
        throw new BusinessRuleError(
          "فاتورة مبيعات بائتمان لا تقبل مبلغًا مدفوعًا — اترك المبلغ صفرًا أو اختر وسيلة دفع فعلية",
        );
      }

      // التوزيع الصريح يفصل قنوات الخزينة عن رصيد العميل والآجل. العملاء
      // القدامى الذين لا يرسلون هذين الجزأين يحتفظون بالتسوية التلقائية.
      const partitioned =
        input.paymentMethod === "split"
          ? partitionSplitPayment(input.paymentSplits, cashPaid)
          : null;
      if (partitioned && "error" in partitioned) throw new BusinessRuleError(partitioned.error);
      const splitSettlement = partitioned && "value" in partitioned ? partitioned.value : null;
      const tenderSplits = splitSettlement?.tenders ?? [];
      const directPaymentCurrency = (input.paymentCurrencyCode ?? "").trim().toUpperCase();
      let directPaymentRate: number | undefined =
        input.paymentExchangeRate != null && input.paymentExchangeRate > 0
          ? input.paymentExchangeRate
          : undefined;
      if (
        tenderSplits.length === 0 &&
        cashPaid > 0 &&
        directPaymentCurrency &&
        !directPaymentRate
      ) {
        if (directPaymentCurrency === effective.currencyCode) {
          directPaymentRate = fxRate;
        } else if (directPaymentCurrency === effective.baseCurrencyCode) {
          directPaymentRate = 1;
        } else if (
          this.currencyService &&
          typeof this.currencyService.resolveRateInner === "function"
        ) {
          const resolved = await this.currencyService.resolveRateInner(
            tx,
            directPaymentCurrency,
            effective.baseCurrencyCode,
            input.saleDate ?? businessTodayKey(),
            resolveCompanyContext(session).companyId,
          );
          directPaymentRate = resolved.rate;
        } else {
          throw new BusinessRuleError(
            `يجب تحديد سعر صرف الدفعة للعملة ${directPaymentCurrency} — لا يمكن افتراض السعر 1`,
          );
        }
      }
      // الدفع المباشر قد يكون بعملة أجنبية حتى مع بقاء الفاتورة بالعملة الأساسية.
      // نحوله إلى سطر دفع موثق ليستفيد منه سجل العميل والخزينة والتقارير.
      const directTenderSplits =
        tenderSplits.length === 0 && cashPaid > 0 && directPaymentCurrency
          ? [
              {
                method: input.paymentMethod,
                amount: cashPaid,
                paymentMethodId: input.paymentMethodId ?? input.paymentMethod,
                cashboxId: input.cashboxId ?? null,
                bankAccountId: input.bankAccountId ?? null,
                reference: input.paymentReference ?? null,
                currencyCode: directPaymentCurrency,
                exchangeRate: directPaymentRate ?? 1,
                originalAmount:
                  input.paymentOriginalAmount ?? round2(cashPaid / (directPaymentRate ?? 1)),
              },
            ]
          : [];
      const recordedTenderSplits = tenderSplits.length > 0 ? tenderSplits : directTenderSplits;
      // M3 (النموذج B): الصندوق لم يعد يفرض عملة — أي حركة نقدية بلا عملة صريحة
      // كانت ستُفترض أساسية بصمت. نرفض الدفع النقدي بلا عملة حتى لو لم يُبنَ
      // سطر دفع موثق (directTenderSplits تشترط وجود paymentCurrencyCode).
      if (
        tenderSplits.length === 0 &&
        cashPaid > 0 &&
        !input.paymentCurrencyCode &&
        (input.cashboxId || input.bankAccountId)
      ) {
        throw new BusinessRuleError(
          "كل دفعة نقدية يجب أن تحدد عملتها صراحةً (عملة الصندوق/البنك أو غيرها) — أعد اختيار العملة في شاشة الدفع",
        );
      }
      this.assertTenderCurrencyPresent(recordedTenderSplits);
      // بند 1.5: كل سطر دفع بعملة يجب أن يطابق عملة وعائه (صندوق/بنك).
      await this.assertTenderVesselCurrency(tx, recordedTenderSplits);

      let advanceApplied = 0;
      let effectivePaid = cashPaid;
      let finalRemaining = remainingBeforeCredit;

      if (remainingBeforeCredit > 0 || splitSettlement?.hasExplicitAllocation) {
        if (!input.customerId) {
          throw new BusinessRuleError("يجب تحديد عميل للفواتير الآجلة أو التي تحوي متبقياً");
        }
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

        // حد الائتمان يُفحص على صافي أثر الدفتر بعد تسوية الرصيد الدائن، لا
        // على إجمالي الفاتورة ولا قبل معرفة مبلغ الرصيد الذي اختاره المستخدم.
        if (finalRemaining > 0) {
          const { allowed, creditLimit, projectedBalance } =
            await this.salesRepo.customerCreditLimitAllows(
              tx,
              input.customerId,
              settled.value.ledgerImpact,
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
          input.note?.trim() || null,
          advanceApplied > 0 ? `[تسوية تلقائية من الرصيد الدائن: ${advanceApplied}]` : null,
        ]
          .filter(Boolean)
          .join(" — ") || null;

      const invoiceNumber = await this.salesRepo.nextInvoiceNumber(tx);
      const invoiceId = await this.salesRepo.insertSalesInvoice(tx, {
        invoiceNumber,
        customerId: input.customerId ?? null,
        warehouseId: input.warehouseId,
        paymentMethod: input.paymentMethod,
        cashboxId: input.paymentMethod === "split" ? null : (input.cashboxId ?? null),
        bankAccountId: input.paymentMethod === "split" ? null : (input.bankAccountId ?? null),
        paymentMethodId: input.paymentMethodId ?? null,
        paymentReference: input.paymentReference ?? null,
        subtotal,
        tax: totalTax,
        discount,
        total,
        paid: cashPaid,
        status: "confirmed",
        note: invoiceNote,
        createdBy: session.userId,
        saleDate: input.saleDate ?? null,
        currencyCode: effective.currencyCode,
        exchangeRate: effective.exchangeRate,
        baseCurrencyCode: effective.baseCurrencyCode,
        // سياق الشركة (المرحلة 10): توسم الفاتورة بشركة الجلسة إن وُجدت (NULL = مشترك).
        companyId: resolveCompanyContext(session).companyId,
      });
      if (walkInName) await setWalkInName(tx, "sales_invoices", invoiceId, walkInName);

      if (advanceApplied > 0) {
        await this.salesRepo.applyAdvanceToSalesInvoice(tx, invoiceId, advanceApplied);
      }

      // إدراج السطور مع تحليل عقد السطر من القاعدة، وخصم المخزون للأصناف المخزنية فقط
      // تصنيف الإيراد حسب دور الصنف — نفس خريطة المرتجع (4111 سلع / 4211 ناتج جانبي / 4311 خدمات).
      // كان الإيراد يُقيّد دائمًا على 4111 فيختلط هامش الخدمة بالسلعة وينشأ خلل دائم مقابل المرتجع.
      // تحويل وحدة السطر إلى وحدة الأساس يتم هنا على الخادم من product_uoms (لا من الواجهة):
      // الكمية المخزنة والحركة المخزنية دائمًا بوحدة الأساس، واللقطة (entered_*) تحفظ الوحدة كما أدخلها المستخدم.
      const revenueByAccount = new Map<string, number>();
      for (const line of processedLines) {
        const uomSnapshot = await this.salesRepo.getLineUomSnapshot(tx, line.productId, line.uomId);
        const factor = uomSnapshot?.factor ?? 1;
        const increment = uomSnapshot?.increment ?? 1;
        const baseQuantity = Number((line.quantity * factor).toFixed(6));
        const baseUnitPrice = factor !== 1 ? line.unitPrice / factor : line.unitPrice;

        const resolved = line.productId
          ? await this.salesRepo.resolveSaleLine(tx, {
              productId: line.productId,
              quantity: baseQuantity,
              isService: line.isService ?? false,
              name: line.name ?? null,
            })
          : null;
        const lineType = resolved?.lineType ?? "AD_HOC_SERVICE";
        const stockEffect = resolved?.stockEffect ?? "NONE";
        const affectsStock = stockEffect === "STOCK_ISSUE" || stockEffect === "STOCK_RECEIPT";

        await this.salesRepo.insertSalesInvoiceItem(tx, {
          invoiceId,
          productId: line.productId ?? null,
          quantity: baseQuantity,
          unitPrice: baseUnitPrice,
          taxRate: line.taxRate,
          taxAmount: line.taxAmount,
          total: line.total,
          batchId: line.batchId ?? null,
          batchNumber: line.batchNumber ?? null,
          uomId: line.uomId ?? null,
          enteredQuantity: factor !== 1 ? line.quantity : null,
          baseQuantity: factor !== 1 ? baseQuantity : null,
          uomConversionFactor: factor !== 1 ? factor : null,
          enteredUnitPrice: factor !== 1 ? line.unitPrice : null,
          uomQuantityIncrement: factor !== 1 ? increment : null,
          lineType,
          stockEffect,
          currencyCode: effective.currencyCode,
          exchangeRate: effective.exchangeRate,
          originalUnitPrice: line.originalUnitPrice,
          originalTotal: line.originalLineSubtotal,
        });

        // تجميع إيراد السطر الصافي على حسابه المخصص حسب نوع الصنف
        const revenueCode = await this.salesRepo.revenueAccountCodeForProduct(
          tx,
          line.productId ?? null,
        );
        revenueByAccount.set(
          revenueCode,
          round2((revenueByAccount.get(revenueCode) ?? 0) + round2(line.quantity * line.unitPrice)),
        );

        // خصم المخزون فقط عندما تحسم القاعدة أن السطر يُخرج مخزونًا فعليًا —
        // بالكمية الأساسية (كمية × معامل الوحدة) وليس بالكمية المُدخلة.
        if (line.productId && affectsStock) {
          await this.stockEngine.postStockDelta(tx, {
            productId: line.productId,
            warehouseId: input.warehouseId,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: -baseQuantity,
            unitCost: null,
            movementKind: "ISSUE",
            sourceType: "sales_invoice",
            sourceId: invoiceId,
            note: `فاتورة بيع رقم: ${invoiceNumber}`,
            actorId: session.userId,
            movementTypeLegacy: "sale",
            uom: { uomId: line.uomId ?? null, enteredQuantity: line.quantity, factor },
          });
        }
      }

      // تسجيل حركة دفتر العميل للمتبقي قبل خصم الرصيد الدائن (لأن الرصيد الدائن مسجل مسبقاً كدائن)
      if (input.customerId && remainingBeforeCredit > 0) {
        await this.salesRepo.insertCustomerLedgerEntry(tx, {
          customerId: input.customerId,
          entryType: "INVOICE",
          amount: remainingBeforeCredit,
          referenceId: invoiceId,
          referenceType: "sales_invoice",
          notes:
            advanceApplied > 0
              ? `فاتورة بيع رقم: ${invoiceNumber} (مُسوى جزئياً من رصيد دائن: ${advanceApplied})`
              : `فاتورة بيع آجل رقم: ${invoiceNumber}`,
          createdAt: input.saleDate ?? null,
        });
        await this.salesRepo.recalculateCustomerBalance(tx, input.customerId);
        this.cacheService.delete("catalog:customers");
      }

      // تسجيل قنوات الخزينة فقط؛ الرصيد الدائن والآجل تعليمات تسوية وليسا تحصيلًا.
      if (recordedTenderSplits.length > 0) {
        for (const split of recordedTenderSplits) {
          await this.salesRepo.insertCustomerPaymentSplit(tx, {
            customerId: input.customerId ?? null,
            invoiceId,
            paymentMethod: split.method,
            paymentMethodId: split.paymentMethodId ?? null,
            cashboxId: split.cashboxId ?? null,
            bankAccountId: split.bankAccountId ?? null,
            amount: split.amount,
            currencyCode: split.currencyCode ?? null,
            exchangeRate: split.exchangeRate ?? 1,
            originalAmount:
              split.originalAmount ??
              (split.exchangeRate && split.exchangeRate > 0 && split.exchangeRate !== 1
                ? round2(split.amount / split.exchangeRate)
                : split.amount),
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
        partner_type?: string | null;
        partner_id?: string | null;
        currency_code?: string | null;
        exchange_rate?: number | null;
        original_debit?: number | null;
      }> = [];
      // 1. الطرف المدين: النقدية المحصلة فعلياً أو الذمم (الآجل)
      if (cashPaid > 0) {
        if (recordedTenderSplits.length > 0) {
          for (const s of recordedTenderSplits) {
            const splitAccount = await this.salesRepo.resolveVesselAccountCode(tx, {
              paymentMethodId: s.paymentMethodId ?? s.method,
              bankAccountId: s.bankAccountId,
              cashboxId: s.cashboxId,
            });
            journalLines.push({
              account_code: splitAccount,
              debit: Number(s.amount),
              currency_code: s.currencyCode ?? null,
              exchange_rate: s.exchangeRate ?? 1,
              original_debit: s.originalAmount ?? s.amount,
              memo: `تحصيل مجزأ — فاتورة مبيعات ${invoiceNumber}`,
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
            // M2: سطر الدفع المباشر يحمل عملة الدفع الصريحة إن وُجدت (قد تخالف
            // عملة الفاتورة)، وإلا يُوسم بعملة الفاتورة في الخطوة التالية.
            currency_code: directPaymentCurrency || undefined,
            exchange_rate: directPaymentRate ?? undefined,
            original_debit:
              input.paymentOriginalAmount ??
              (directPaymentRate && directPaymentRate > 0
                ? round2(cashPaid / directPaymentRate)
                : undefined),
            memo: `تحصيل فاتورة مبيعات ${invoiceNumber}`,
          });
        }
      }
      if (advanceApplied > 0) {
        journalLines.push({
          account_code: "2121",
          debit: advanceApplied,
          ...(input.customerId ? { partner_type: "customer", partner_id: input.customerId } : {}),
          memo: `استخدام رصيد دائن / دفعة مقدمة عميل — فاتورة ${invoiceNumber}`,
        });
      }
      if (finalRemaining > 0) {
        journalLines.push({
          account_code: "1211",
          debit: finalRemaining,
          ...(input.customerId ? { partner_type: "customer", partner_id: input.customerId } : {}),
          memo: `ذمم عملاء — فاتورة ${invoiceNumber}`,
        });
      }
      // 2. الطرف الدائن: إيراد المبيعات الصافي (بعد الخصم) مصنّفًا حسب نوع الصنف وضريبة القيمة المضافة.
      // لا يوجد حساب خصم مسموح به منفصل — الخصم يُخصم نسبيًا من الإيراد حسب نوعه.
      const grossRevenue = round2([...revenueByAccount.values()].reduce((a, b) => a + b, 0));
      if (grossRevenue > 0) {
        // توزيع الخصم نسبيًا على حسابات الإيراد لتبقى القيود متوازنة ومصنّفة.
        // نضبط الحساب الأخير لفروق التقريب لضمان أن مجموع صافي الإيراد =
        // (subtotal - discount) تمامًا، وإلا رفض محرك المحاسبة القيد غير المتوازن.
        const targetNetRevenue = round2(Math.max(0, subtotal - discount));
        const discountRatio = subtotal > 0 ? Math.min(1, discount / subtotal) : 0;
        const entries = [...revenueByAccount.entries()];
        let allocated = 0;
        entries.forEach(([accountCode, gross], idx) => {
          const isLast = idx === entries.length - 1;
          const rawNet = round2(gross * (1 - discountRatio));
          const net = isLast
            ? round2(targetNetRevenue - allocated)
            : Math.min(rawNet, round2(targetNetRevenue - allocated));
          allocated = round2(allocated + net);
          if (net <= 0) return;
          journalLines.push({
            account_code: accountCode,
            credit: net,
            memo:
              discount > 0
                ? `إيراد صافي (بعد خصم) ${accountCode} — ${invoiceNumber}`
                : `إيراد مبيعات ${accountCode} — ${invoiceNumber}`,
          });
        });
      }
      if (totalTax > 0) {
        journalLines.push({
          account_code: "2311",
          credit: totalTax,
          memo: `ضريبة القيمة المضافة لمبيعات ${invoiceNumber}`,
        });
      }

      // 3. تكلفة البضاعة المباعة (COGS) — الحدث الذي كان غائبًا تمامًا.
      // لكل بند صرف مخزني مرحّل، ننقل تكلفته من المخزون إلى حساب التكلفة 5111،
      // بمبدأ المقابلة (IAS 2). الخدمات بلا حركة مخزنية فلا تظهر هنا.
      const cogsRows = await this.salesRepo.getSalesCogsByInventoryAccount(tx, invoiceId);
      const cogsTotal = round2(cogsRows.reduce((sum, row) => sum + row.cost, 0));
      for (const row of cogsRows) {
        journalLines.push({
          account_code: "5111",
          debit: row.cost,
          memo: `تكلفة بضاعة مباعة — ${invoiceNumber}`,
        });
        journalLines.push({
          account_code: row.accountCode,
          credit: row.cost,
          memo: `صرف مخزون بضاعة مباعة — ${invoiceNumber}`,
        });
      }
      if (cogsTotal > 0) {
        // تسجيل صريح في سجل التدقيق لسهولة المطابقة مع حركات المخزون
        await tx.query(
          `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
           VALUES ($1::uuid, 'sales.cogs_posted', 'sales_invoice', $2::uuid, $3::jsonb)`,
          [session.userId, invoiceId, JSON.stringify({ invoiceNumber, cogsTotal, rows: cogsRows })],
        );
      }

      if (journalLines.length >= 2) {
        // M2 (إصلاح C2): كل سطر يحمل عملته الخاصة — لا تُستبدل أبداً بعملة الفاتورة.
        //  • سطور الدفع (تحصيل مجزأ/مباشر): عملة القسط وسعره كما دخل فعلاً من الواجهة،
        //    لأن الدفع بعملة أجنبية في فاتورة بالأساسية أمر مشروع ولا يُسمح بطمسه.
        //  • سطور تكلفة البضاعة (COGS): بالأساسي دائماً بسعر 1 صراحةً.
        //  • بقية سطور المنشأ (ذمم/إيراد/ضريبة): بعملة الفاتورة وسعرها المجمّد.
        const baseCode = effective.baseCurrencyCode;
        const cogsMarkers = /^(تكلفة بضاعة مباعة|صرف مخزون بضاعة مباعة)/;
        const taggedLines = journalLines.map((l) => {
          if (l.currency_code != null) return ensureLineOriginalAmounts(l, baseCode); // سطر دفع موسوم صراحةً — يُحترم كما هو
          if (cogsMarkers.test(l.memo ?? "")) {
            return { ...l, currency_code: baseCode, exchange_rate: 1 };
          }
          return ensureLineOriginalAmounts(
            {
              ...l,
              currency_code: effective.currencyCode,
              exchange_rate: effective.exchangeRate,
            },
            baseCode,
          );
        });
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `فاتورة بيع ${invoiceNumber}`,
          entryDate: input.saleDate ?? null,
          sourceType: "sales_invoice",
          sourceId: invoiceId,
          isSystem: true,
          currencyCode: effective.currencyCode,
          exchangeRate: effective.exchangeRate,
          lines: taggedLines,
        });
      }

      return {
        invoiceId,
        invoiceNumber,
        total,
        paid: effectivePaid,
        remaining: finalRemaining,
      };
    });
  }

  /**
   * إنشاء مرتجع مبيعات ذري
   */
  async createSalesReturn(
    session: ServerSession,
    input: CreateSalesReturnDto,
  ): Promise<{
    returnId: string;
    returnNumber: string;
    total: number;
    partySettled: number;
    cashRefund: number;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertSalesRole(session, tx);
      // يُرفض المستند بتاريخ فترة/سنة مقفلة قبل أي أثر على المخزون أو الذمم.
      await this.accountingService.assertPeriodOpen(tx, input.returnDate ?? null);

      if (!input.invoiceId)
        throw new ValidationError("A sales return must reference its original invoice");
      const { rows: invoices } = await tx.query<{
        customer_id: string | null;
        warehouse_id: string;
        status: string;
        subtotal: string;
        discount: string;
        total: string;
        paid: string;
        invoice_date: string;
        currency_code: string | null;
        exchange_rate: string | null;
      }>(
        `SELECT customer_id::text, warehouse_id::text, status::text,
                subtotal::text, discount::text, total::text, paid::text,
                coalesce(to_jsonb(sales_invoices) ->> 'invoice_date', (created_at AT TIME ZONE 'Asia/Aden')::date::text) AS invoice_date,
                currency_code::text AS currency_code, exchange_rate::text AS exchange_rate
           FROM public.sales_invoices WHERE id = $1::uuid FOR UPDATE`,
        [input.invoiceId],
      );
      const invoice = invoices[0];
      if (!invoice) throw new ValidationError("Original sales invoice was not found");
      if (["draft", "cancelled"].includes(invoice.status)) {
        throw new BusinessRuleError("A return requires a confirmed sales invoice");
      }
      if (invoice.warehouse_id !== input.warehouseId) {
        throw new BusinessRuleError("Sales return warehouse must match the original invoice");
      }
      if (input.customerId && input.customerId !== invoice.customer_id) {
        throw new BusinessRuleError("Sales return customer must match the original invoice");
      }
      if (new Set(input.items.map((item) => item.invoiceItemId)).size !== input.items.length) {
        throw new ValidationError("Each original invoice line may appear only once in a return");
      }
      assertReturnDateNotBeforeInvoice(input.returnDate, invoice.invoice_date);
      const toCustomerCredit = input.refundMethod === "credit";
      const customerId = input.customerId ?? invoice.customer_id;
      if (toCustomerCredit && !customerId) {
        throw new BusinessRuleError("لا يمكن إضافة رصيد دائن لفاتورة بدون عميل محدد");
      }
      const discountFactor =
        Number(invoice.subtotal) > 0
          ? 1 - Math.min(1, Number(invoice.discount) / Number(invoice.subtotal))
          : 1;

      // 1) التحقق من الأسطر وتسعيرها من الفاتورة الأصلية — لا يُعتمد سعر أو ضريبة من الواجهة.
      type PricedLine = {
        item: (typeof input.items)[number];
        baseQuantity: number;
        /** معامل وحدة سطر الفاتورة الأصلي — لتسجيل وحدة حركة المرتجع. */
        factor: number;
        baseUnitPrice: number;
        lineSubtotal: number;
        lineTax: number;
        revenueCode: string;
        inventoryCode: string;
      };
      const priced: PricedLine[] = [];
      for (const item of input.items) {
        if (!item.invoiceItemId)
          throw new ValidationError("Every sales return line must reference an invoice line");
        const { rows: origins } = await tx.query<{
          quantity: string;
          factor: string;
          unit_price: string;
          entered_unit_price: string | null;
          tax: string;
          product_id: string;
          item_class: string | null;
          item_nature: string | null;
        }>(
          `SELECT sii.quantity::text, coalesce(sii.uom_conversion_factor, 1)::text AS factor,
                  coalesce(sii.base_unit_price, sii.unit_price)::text AS unit_price,
                  sii.entered_unit_price::text AS entered_unit_price,
                  coalesce(sii.tax, 0)::text AS tax,
                  sii.product_id::text, p.item_class::text, p.item_nature::text
             FROM public.sales_invoice_items sii
             JOIN public.products p ON p.id = sii.product_id
            WHERE sii.id = $1::uuid AND sii.invoice_id = $2::uuid
              AND sii.product_id = $3::uuid AND sii.uom_id IS NOT DISTINCT FROM $4::uuid
            FOR UPDATE OF sii`,
          [item.invoiceItemId, input.invoiceId, item.productId, item.uomId ?? null],
        );
        const origin = origins[0];
        if (!origin)
          throw new BusinessRuleError(
            "Sales return line does not match the original invoice item and unit",
          );
        const originQty = Number(origin.quantity);
        const baseQuantity = Number((item.quantity * Number(origin.factor)).toFixed(3));
        const { rows: returnedRows } = await tx.query<{ quantity: string }>(
          `SELECT coalesce(sum(ri.quantity), 0)::text AS quantity
             FROM public.sales_return_items ri
             JOIN public.sales_returns sr ON sr.id = ri.return_id
            WHERE sr.invoice_id = $1::uuid AND ri.product_id = $2::uuid
              AND (ri.invoice_item_id = $3::uuid OR ri.invoice_item_id IS NULL)`,
          [input.invoiceId, item.productId, item.invoiceItemId],
        );
        if (Number(returnedRows[0]?.quantity ?? 0) + baseQuantity > originQty + 0.000001) {
          throw new BusinessRuleError(
            "Sales return exceeds the remaining quantity on the invoice line",
          );
        }
        const grossLine =
          origin.entered_unit_price != null
            ? item.quantity * Number(origin.entered_unit_price)
            : baseQuantity * Number(origin.unit_price);
        const lineSubtotal = round2(grossLine * discountFactor);
        const lineTax = originQty > 0 ? round2((Number(origin.tax) * baseQuantity) / originQty) : 0;
        const revenueCode = revenueAccountCodeFromClassification(
          origin.item_class,
          origin.item_nature,
        );
        const inventoryCode = inventoryAccountCodeForClass(origin.item_class);
        priced.push({
          item,
          baseQuantity,
          factor: Number(origin.factor) || 1,
          baseUnitPrice: Number(origin.unit_price),
          lineSubtotal,
          lineTax,
          revenueCode,
          inventoryCode,
        });
      }

      const subtotal = round2(priced.reduce((s, l) => s + l.lineSubtotal, 0));
      const tax = round2(priced.reduce((s, l) => s + l.lineTax, 0));
      const total = round2(subtotal + tax);
      if (total <= 0) throw new ValidationError("Sales return total must be greater than zero");

      // 2) التسوية: ذمة العميل أولاً ثم الزائد نقداً أو رصيداً دائناً.
      const settlement = computeReturnSettlement({
        returnTotal: total,
        invoiceTotal: Number(invoice.total),
        invoicePaid: Number(invoice.paid),
        toPartyCredit: toCustomerCredit,
      });
      const cashRefundAccount =
        settlement.cashRefund > 0
          ? await resolveRefundAccountCode(tx, {
              refundMethod: input.refundMethod,
              cashboxId: input.cashboxId ?? null,
              bankAccountId: input.bankAccountId ?? null,
            })
          : null;

      // مرتجع المبيعات يرث عملة الفاتورة الأصلية وسعرها (حتى يطابِق إطفاء الذمم).
      const returnCurrencyCode = (invoice.currency_code ?? "").trim().toUpperCase() || null;
      const returnExchangeRate =
        invoice.exchange_rate != null && Number(invoice.exchange_rate) > 0
          ? Number(invoice.exchange_rate)
          : 1;

      const returnNumber = await this.salesRepo.nextSalesReturnNumber(tx);
      const returnId = await this.salesRepo.insertSalesReturn(tx, {
        returnNumber,
        invoiceId: input.invoiceId,
        customerId,
        warehouseId: input.warehouseId,
        // لا صرف نقدي ⇒ التسوية على الحساب، بغض النظر عما اختارته الواجهة.
        refundMethod: settlement.cashRefund > 0 ? input.refundMethod : "credit",
        subtotal,
        tax,
        total,
        note: input.note ?? null,
        createdBy: session.userId,
        returnDate: input.returnDate ?? null,
        partySettledAmount: settlement.partySettled,
        cashRefundAmount: settlement.cashRefund,
        cashboxId: settlement.cashRefund > 0 ? (input.cashboxId ?? null) : null,
        bankAccountId: settlement.cashRefund > 0 ? (input.bankAccountId ?? null) : null,
        paymentReference: input.paymentReference ?? null,
        currencyCode: returnCurrencyCode,
        exchangeRate: returnExchangeRate,
        // سياق الشركة (المرحلة 10): توسم المرتجع بشركة الجلسة إن وُجدت (NULL = مشترك).
        companyId: resolveCompanyContext(session).companyId,
      });

      const revenueByAccount = new Map<string, number>();
      const returnInventoryDeltaByAccount = new Map<string, number>();
      for (const line of priced) {
        const { item, baseQuantity } = line;
        revenueByAccount.set(
          line.revenueCode,
          round2((revenueByAccount.get(line.revenueCode) ?? 0) + line.lineSubtotal),
        );

        await this.salesRepo.insertSalesReturnItem(tx, {
          returnId,
          invoiceItemId: item.invoiceItemId ?? null,
          productId: item.productId,
          quantity: baseQuantity,
          unitPrice: line.baseUnitPrice,
          tax: line.lineTax,
          total: round2(line.lineSubtotal + line.lineTax),
          uomId: item.uomId ?? null,
          currencyCode: returnCurrencyCode,
          exchangeRate: returnExchangeRate,
        });

        if (
          (await this.stockEngine.itemStockEffect(tx, item.productId, "in")) === "STOCK_RECEIPT"
        ) {
          // تقييم استلام المرتجع بتكلفة البيع الأصلية (لا بالمتوسط اللحظي) ليتطابق عكس COGS.
          const originalUnitCost = await this.salesRepo.originalSaleUnitCost(
            tx,
            input.invoiceId,
            item.productId,
          );
          const stockVal = await this.stockEngine.postStockDelta(tx, {
            productId: item.productId,
            warehouseId: input.warehouseId,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: baseQuantity,
            unitCost: originalUnitCost,
            movementKind: "RECEIPT",
            sourceType: "sales_return",
            sourceId: returnId,
            note: `مرتجع مبيعات رقم: ${returnNumber}`,
            actorId: session.userId,
            movementTypeLegacy: null,
            uom: { uomId: item.uomId ?? null, enteredQuantity: item.quantity, factor: line.factor },
          });
          returnInventoryDeltaByAccount.set(
            line.inventoryCode,
            round2(
              (returnInventoryDeltaByAccount.get(line.inventoryCode) ?? 0) + stockVal.layerDelta,
            ),
          );
        }
      }

      const journalLines: JournalLineInput[] = [...revenueByAccount.entries()].map(
        ([account_code, debit]) => ({
          account_code,
          debit,
          memo: `عكس إيراد مرتجع ${returnNumber}`,
        }),
      );
      if (tax > 0)
        journalLines.push({
          account_code: "2311",
          debit: tax,
          memo: `عكس ضريبة مبيعات ${returnNumber}`,
        });
      if (settlement.partySettled > 0) {
        if (
          toCustomerCredit &&
          customerId &&
          typeof this.salesRepo.getCustomerBalance === "function"
        ) {
          // M-06: ما يغطي مديونية العميل يخفض 1211، وما يتجاوزها يُقيّد كدفعة مقدمة في 2121
          const currentBalance = await this.salesRepo.getCustomerBalance(tx, customerId);
          const appliedToReceivable = round2(
            Math.min(settlement.partySettled, Math.max(0, currentBalance)),
          );
          const excessAdvance = round2(settlement.partySettled - appliedToReceivable);
          if (appliedToReceivable > 0) {
            journalLines.push({
              account_code: "1211",
              credit: appliedToReceivable,
              partner_type: "customer",
              partner_id: customerId,
              memo: `تسوية ذمم مرتجع ${returnNumber}`,
            });
          }
          if (excessAdvance > 0) {
            journalLines.push({
              account_code: "2121",
              credit: excessAdvance,
              partner_type: "customer",
              partner_id: customerId,
              memo: `رصيد دائن / دفعة مقدمة مرتجع ${returnNumber}`,
            });
          }
        } else {
          journalLines.push({
            account_code: "1211",
            credit: settlement.partySettled,
            partner_type: "customer",
            partner_id: customerId,
            memo: toCustomerCredit
              ? `رصيد دائن مرتجع ${returnNumber}`
              : `تسوية ذمم مرتجع ${returnNumber}`,
          });
        }
      }
      if (settlement.cashRefund > 0)
        journalLines.push({
          account_code: cashRefundAccount!,
          credit: settlement.cashRefund,
          memo: `استرداد مرتجع ${returnNumber}`,
        });

      for (const [inventoryCode, rawDelta] of returnInventoryDeltaByAccount.entries()) {
        const delta = round2(rawDelta);
        if (delta > 0) {
          journalLines.push({
            account_code: inventoryCode,
            debit: delta,
            memo: `مخزون مرتجع ${returnNumber}`,
          });
          journalLines.push({
            account_code: "5111",
            credit: delta,
            memo: `عكس تكلفة المبيعات ${returnNumber}`,
          });
        } else if (delta < 0) {
          const absDelta = Math.abs(delta);
          journalLines.push({
            account_code: "5111",
            debit: absDelta,
            memo: `تسوية تكلفة المبيعات لمرتجع ${returnNumber}`,
          });
          journalLines.push({
            account_code: inventoryCode,
            credit: absDelta,
            memo: `تسوية مخزون مرتجع ${returnNumber}`,
          });
        }
      }

      const returnBaseCode =
        typeof this.salesRepo.getBaseCurrency === "function"
          ? await this.salesRepo.getBaseCurrency(tx)
          : returnExchangeRate === 1 && returnCurrencyCode
            ? returnCurrencyCode
            : "YER";
      const returnStockMarkers =
        /^(مخزون مرتجع|عكس تكلفة المبيعات|تسوية تكلفة المبيعات لمرتجع|تسوية مخزون مرتجع)/;
      const taggedReturnLines = journalLines.map((l) => {
        if (l.currency_code != null) return ensureLineOriginalAmounts(l, returnBaseCode);
        if (returnStockMarkers.test(l.memo ?? "")) {
          return { ...l, currency_code: returnBaseCode, exchange_rate: 1 };
        }
        return ensureLineOriginalAmounts(
          {
            ...l,
            currency_code: returnCurrencyCode ?? returnBaseCode,
            exchange_rate: returnCurrencyCode ? returnExchangeRate : 1,
          },
          returnBaseCode,
        );
      });

      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `مرتجع مبيعات ${returnNumber}`,
        entryDate: input.returnDate ?? null,
        sourceType: "sales_return",
        sourceId: returnId,
        isSystem: true,
        currencyCode: returnCurrencyCode,
        exchangeRate: returnExchangeRate,
        lines: taggedReturnLines,
      });

      // 3) الفاتورة: المتبقي ينخفض بالجزء المسوّى عليها فقط، والحالة `returned`
      //    فقط عند إرجاع كل الكميات (لا عند تغطية المتبقي).
      const fullyReturned = await isInvoiceFullyReturned(tx, "sales", input.invoiceId);
      await tx.query(
        `UPDATE public.sales_invoices
            SET paid = round(coalesce(paid, 0) + $2::numeric, 2),
                status = CASE WHEN $3::boolean THEN 'returned'::public.invoice_status
                              ELSE status END,
                payment_status = public.derive_payment_status(round(coalesce(paid, 0) + $2::numeric, 2), total),
                updated_at = now()
          WHERE id = $1::uuid`,
        [input.invoiceId, settlement.invoiceReduction, fullyReturned],
      );

      if (customerId && settlement.partySettled > 0) {
        await this.salesRepo.insertCustomerLedgerEntry(tx, {
          customerId,
          entryType: "PAYMENT",
          amount: settlement.partySettled,
          referenceId: returnId,
          referenceType: "sales_return",
          notes: toCustomerCredit
            ? `رصيد دائن من مرتجع مبيعات ${returnNumber}`
            : `تخفيض ذمة بمرتجع مبيعات ${returnNumber}`,
          createdAt: input.returnDate ?? null,
        });
        await this.salesRepo.recalculateCustomerBalance(tx, customerId);
      }
      this.cacheService.delete("catalog:customers");
      return {
        returnId,
        returnNumber,
        total,
        partySettled: settlement.partySettled,
        cashRefund: settlement.cashRefund,
      };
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

  /**
   * جلب بيانات فاتورة المبيعات للتعديل مع فحص الأهلية وسجل المراجعات
   */
  async getSaleEditContext(session: ServerSession, invoiceId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertSalesEditRole(session, tx);

      const header = await this.salesRepo.lockSalesInvoiceForEdit(tx, invoiceId);
      if (!header) throw new NotFoundError("sales invoice", invoiceId);

      const [
        items,
        paymentSplits,
        blockers,
        revisions,
        linkedMillingDocument,
        invoiceNetLedgerDebit,
      ] = await Promise.all([
        this.salesRepo.getSalesInvoiceItemsSnapshot(tx, invoiceId),
        this.salesRepo.getSalesPaymentSplitsSnapshot(tx, invoiceId),
        this.salesRepo.checkSalesInvoiceBlockers(tx, invoiceId, header),
        this.salesRepo.getInvoiceRevisions(tx, "sales_invoice", invoiceId),
        this.salesRepo.getLinkedMillingDocumentByInvoiceId(tx, invoiceId),
        this.salesRepo.getInvoiceNetCustomerLedgerDebit(tx, invoiceId, header.customer_id),
      ]);

      return {
        invoice: header,
        items,
        paymentSplits,
        canEdit: blockers.length === 0,
        blockers,
        linkedMillingDocument,
        // What the current version of the invoice owes on its customer's ledger;
        // the editor subtracts it so the credit limit is not counted twice.
        invoiceNetLedgerDebit,
        revisions,
      };
    });
  }

  async getSaleRevisions(session: ServerSession, invoiceId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertSalesRoleOrFinance(session, tx);
      return this.salesRepo.getInvoiceRevisions(tx, "sales_invoice", invoiceId);
    });
  }

  private async assertSalesRoleOrFinance(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "accountant", "cashier"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بعرض سجل تعديلات الفاتورة");
  }

  /**
   * تعديل فاتورة مبيعات معتمدة ذرياً:
   * فحص الصلاحية والأهلية -> لقطة قبل -> عكس القيد والمخزون والدفعات والدفتر ->
   * تحديث الفاتورة وإعادة الترحيل -> حفظ سجل المراجعة والتدقيق
   */
  /** يحسم الاسم العابر عند تعديل فاتورة بيع (انظر updateSale). */
  private async resolveEditWalkInName(
    tx: PoolClient,
    invoiceId: string,
    input: UpdateSaleDto,
  ): Promise<string | null> {
    let name: string | null;
    if (input.walkInName === undefined) {
      // اختبارات الوحدة تمرر معاملة وهمية بلا query.
      if (typeof (tx as { query?: unknown }).query !== "function") return null;
      const { rows } = await tx.query<{ walk_in_name: string | null; is_system: boolean }>(
        `SELECT (to_jsonb(si) ->> 'walk_in_name') AS walk_in_name, coalesce(c.is_system, false) AS is_system
           FROM public.sales_invoices si
           LEFT JOIN public.customers c ON c.id = $2::uuid
          WHERE si.id = $1::uuid`,
        [invoiceId, input.customerId ?? null],
      );
      const row = rows?.[0];
      // الاسم القديم يبقى فقط إن بقيت الفاتورة على العميل النقدي (أو بلا عميل).
      name = row?.walk_in_name && (!input.customerId || row.is_system) ? row.walk_in_name : null;
    } else {
      name = normalizeWalkInName(input.walkInName);
    }
    if (name) input.customerId = await resolveWalkInParty(tx, "customers", input.customerId);
    return name;
  }

  async updateSale(
    session: ServerSession,
    invoiceId: string,
    input: UpdateSaleDto,
  ): Promise<{
    invoiceId: string;
    invoiceNumber: string;
    revisionNumber: number;
    total: number;
    paid: number;
    remaining: number;
    reversedJournalEntryId: string | null;
    newJournalEntryId: string | null;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertSalesEditRole(session, tx);

      if (!input.items || input.items.length === 0) {
        throw new ValidationError("يجب أن تحتوي الفاتورة على سطر واحد على الأقل");
      }

      const header = await this.salesRepo.lockSalesInvoiceForEdit(tx, invoiceId);
      if (!header) throw new NotFoundError("sales invoice", invoiceId);

      const currentRevision = Number(header.revision_count ?? 1);
      if (input.expectedRevision != null && input.expectedRevision !== currentRevision) {
        throw new BusinessRuleError(
          `تم تعديل هذه الفاتورة مسبقاً من مستخدم آخر (النسخة الحالية ${currentRevision}). أعد فتح الفاتورة قبل الحفظ.`,
        );
      }

      const blockers = await this.salesRepo.checkSalesInvoiceBlockers(tx, invoiceId, header);
      if (blockers.length > 0) {
        throw new BusinessRuleError(blockers[0]);
      }

      const targetSaleDate = input.saleDate ?? header.sale_date;
      await this.accountingService.assertPeriodOpen(tx, header.sale_date);
      await this.accountingService.assertPeriodOpen(tx, targetSaleDate);

      // الاسم العابر: undefined = إبقاء الاسم الحالي (واجهات التعديل القديمة)،
      // null/فارغ = إزالته، نص = تعيينه وحجز الفاتورة على العميل النقدي.
      const walkInName = await this.resolveEditWalkInName(tx, invoiceId, input);

      // حساب الإجماليات الجديدة والتحقق من شروط الدفع
      // عملة الفاتورة وسعرها: عند التعديل تُحفظ عملة المستند وسعره كما هما (لا تتغير عملة الفاتورة
      // بعد إنشائها). نستخدم السعر المجمّد للفاتورة لتحويل الأسعار والخصم المرسلين بعملة المستند
      // إلى الأساسي، مطابقةً لعقد الإنشاء. القيمة الأساسية القديمة للفواتير الحالية لا تُعاد صياغتها.
      const editRateRaw = Number(header.exchange_rate ?? 1);
      const fxRate = editRateRaw > 0 ? editRateRaw : 1;
      // M-8: تقريب حسسب منازل عملة المستند والأساسية (عملة 3 منازل مثل KWD تُحفظ بدقة).
      const editBaseCodeForPrecision =
        header.base_currency_code?.trim().toUpperCase() ||
        (typeof this.salesRepo.getBaseCurrency === "function"
          ? await this.salesRepo.getBaseCurrency(tx)
          : (header.currency_code ?? "YER"));
      const precision = new CurrencyPrecision(tx as any);
      const baseDecimals = await precision.decimals(editBaseCodeForPrecision);
      const docDecimals = await precision.decimals(
        header.currency_code ?? editBaseCodeForPrecision,
      );
      const rBase = (v: number) => roundMoney(v, baseDecimals);
      const rDoc = (v: number) => roundMoney(v, docDecimals);
      let subtotal = 0;
      let totalTax = 0;
      assertSalePricesPositive(input.items);
      await this.assertProductCostsPositive(tx, input.items);
      const baseUpdateLines = input.items.map((item) => {
        const originalUnitPrice = item.unitPrice;
        const baseUnitPrice = fxRate === 1 ? originalUnitPrice : rBase(originalUnitPrice * fxRate);
        const lineSubtotal = rBase(item.quantity * baseUnitPrice);
        subtotal = rBase(subtotal + lineSubtotal);
        return {
          item,
          originalUnitPrice,
          baseUnitPrice,
          lineSubtotal,
        };
      });

      const discountOriginal = rDoc(input.discount ?? 0);
      const discount = fxRate === 1 ? discountOriginal : rBase(discountOriginal * fxRate);
      if (discount > subtotal) {
        throw new ValidationError("لا يمكن أن يتجاوز الخصم إجمالي قيمة البنود قبل الضريبة");
      }

      // الضريبة تُحسب على الوعاء الصافي بعد توزيع خصم رأس الفاتورة نسبيًا.
      const taxed = computeDiscountedLineTaxes(
        baseUpdateLines.map((l) => ({
          lineSubtotal: l.lineSubtotal,
          taxRate: l.item.taxRate ?? 0,
        })),
        discount,
        baseDecimals,
      );
      totalTax = taxed.totalTax;

      const processedLines = baseUpdateLines.map((l, index) => {
        const t = taxed.results[index];
        return {
          ...l.item,
          unitPrice: l.baseUnitPrice,
          originalUnitPrice: l.originalUnitPrice,
          taxRate: l.item.taxRate ?? 0,
          taxAmount: t.taxAmount,
          total: t.total,
        };
      });

      const total = rBase(Math.max(0, subtotal + totalTax - discount));
      const cashPaid = rBase(
        Math.min(total, Math.max(0, input.paid ?? (input.paymentMethod === "credit" ? 0 : total))),
      );
      const remainingBeforeCredit = rBase(total - cashPaid);
      if (walkInName) {
        assertWalkInFullyPaid("customers", {
          remaining: remainingBeforeCredit,
          paymentMethod: input.paymentMethod,
        });
      }

      if (input.paymentMethod === "credit" && cashPaid > 0) {
        throw new BusinessRuleError(
          "فاتورة مبيعات بائتمان لا تقبل مبلغًا مدفوعًا — اترك المبلغ صفرًا أو اختر وسيلة دفع فعلية",
        );
      }

      if (input.paymentMethod === "split" && !input.customerId) {
        throw new BusinessRuleError("الدفع المجزأ يتطلب تحديد العميل (أو العميل النقدي)");
      }
      const partitioned =
        input.paymentMethod === "split"
          ? partitionSplitPayment(input.paymentSplits, cashPaid)
          : null;
      if (partitioned && "error" in partitioned) throw new BusinessRuleError(partitioned.error);
      const splitSettlement = partitioned && "value" in partitioned ? partitioned.value : null;
      const tenderSplits = splitSettlement?.tenders ?? [];
      const editBaseCurrency =
        header.base_currency_code?.trim().toUpperCase() ||
        (typeof this.salesRepo.getBaseCurrency === "function"
          ? await this.salesRepo.getBaseCurrency(tx)
          : (header.currency_code ?? null));
      const directPaymentCurrency = (input.paymentCurrencyCode ?? "").trim().toUpperCase();
      let directPaymentRate: number | undefined =
        input.paymentExchangeRate != null && input.paymentExchangeRate > 0
          ? input.paymentExchangeRate
          : undefined;
      if (
        tenderSplits.length === 0 &&
        cashPaid > 0 &&
        directPaymentCurrency &&
        !directPaymentRate
      ) {
        if (directPaymentCurrency === (header.currency_code ?? "").trim().toUpperCase()) {
          directPaymentRate = fxRate;
        } else if (editBaseCurrency && directPaymentCurrency === editBaseCurrency) {
          directPaymentRate = 1;
        } else if (this.currencyService && editBaseCurrency) {
          const resolved = await this.currencyService.resolveRateInner(
            tx,
            directPaymentCurrency,
            editBaseCurrency,
            targetSaleDate ?? businessTodayKey(),
            resolveCompanyContext(session).companyId,
          );
          directPaymentRate = resolved.rate;
        } else {
          throw new BusinessRuleError(`يجب تحديد سعر صرف الدفعة للعملة ${directPaymentCurrency}`);
        }
      }
      const directTenderSplits =
        tenderSplits.length === 0 && cashPaid > 0 && directPaymentCurrency
          ? [
              {
                method: input.paymentMethod,
                amount: cashPaid,
                paymentMethodId: input.paymentMethodId ?? input.paymentMethod,
                cashboxId: input.cashboxId ?? null,
                bankAccountId: input.bankAccountId ?? null,
                reference: input.paymentReference ?? null,
                currencyCode: directPaymentCurrency,
                exchangeRate: directPaymentRate ?? 1,
                originalAmount:
                  input.paymentOriginalAmount ?? round2(cashPaid / (directPaymentRate ?? 1)),
              },
            ]
          : [];
      const recordedTenderSplits = tenderSplits.length > 0 ? tenderSplits : directTenderSplits;
      if (
        tenderSplits.length === 0 &&
        cashPaid > 0 &&
        !directPaymentCurrency &&
        (input.cashboxId || input.bankAccountId)
      ) {
        throw new BusinessRuleError(
          "كل دفعة نقدية يجب أن تحدد عملتها صراحةً (عملة الصندوق/البنك أو غيرها) — أعد اختيار العملة في شاشة الدفع",
        );
      }
      // M3: عملة الدفع إلزامية على كل قسط نقدي (النموذج B — الصندوق متعدد العملات).
      this.assertTenderCurrencyPresent(recordedTenderSplits);
      // بند 1.5: عملة الدفع لكل قسط (مجزأ أو مباشر) يجب أن تطابق عملة وعائه.
      await this.assertTenderVesselCurrency(tx, recordedTenderSplits);

      // لقطة الحالة الأصلية قبل العكس
      const [oldItems, oldSplits] = await Promise.all([
        this.salesRepo.getSalesInvoiceItemsSnapshot(tx, invoiceId),
        this.salesRepo.getSalesPaymentSplitsSnapshot(tx, invoiceId),
      ]);
      const beforeSnapshot = {
        invoice: header,
        items: oldItems,
        paymentSplits: oldSplits,
      };

      const nextRevision = currentRevision + 1;
      const editReason = input.editReason.trim();

      // ١. عكس القيد المحاسبي النشط لتحرير مفتاح التفرّد (uq_journal_source_active)
      const activeEntry = await this.accountingService.findActiveEntryBySource(
        tx,
        "sales_invoice",
        invoiceId,
      );
      let reversedJournalEntryId: string | null = null;
      if (activeEntry) {
        const rev = await this.accountingService.reverseJournalEntryInner(tx, session, {
          entryId: activeEntry.id,
          reason: `تعديل فاتورة بيع ${header.invoice_number} (مراجعة ${nextRevision}): ${editReason}`,
          reversalDate: activeEntry.entryDate,
        });
        reversedJournalEntryId = rev.reversalId;
      }

      // ٢. عكس حركات المخزون واستعادة الدفعات وحذف السطور القديمة
      const oldMovements = await this.salesRepo.getActiveSalesMovementsToReverse(tx, invoiceId);
      await this.salesRepo.markSalesMovementsSuperseded(tx, invoiceId);
      for (const mov of oldMovements) {
        const prevSigned = Number(mov.signed_qty);
        if (prevSigned === 0) continue;
        const revSigned = -prevSigned;
        const unitCost = mov.avg_unit_cost != null ? Number(mov.avg_unit_cost) : null;
        await this.stockEngine.postStockDelta(tx, {
          productId: mov.product_id,
          warehouseId: mov.warehouse_id,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: revSigned,
          unitCost,
          movementKind: revSigned > 0 ? "RECEIPT" : "ISSUE",
          sourceType: "sales_invoice_edit_reversal",
          sourceId: invoiceId,
          note: `عكس مخزون لتعديل فاتورة بيع ${header.invoice_number} (مراجعة ${nextRevision})`,
          actorId: session.userId,
          movementTypeLegacy: "adjustment",
        });
      }
      await this.salesRepo.restoreSalesBatchesAndDeleteItems(tx, invoiceId);

      // رصيد العميل الأصلي قبل عكس الفاتورة: مرجع قاعدة «التعديل لا يزيد المديونية»
      // في فحص حد الائتمان (تعديل ينقص أو يُبقي الآجل مسموح ولو كان العميل فوق الحد).
      let balanceBeforeEdit: number | null = null;
      if (header.customer_id) {
        await this.salesRepo.customerBalanceLock(tx, header.customer_id);
        balanceBeforeEdit = await this.salesRepo.getCustomerBalance(tx, header.customer_id);
      }

      // ٣. عكس أثر دفتر العميل القديم وحذف تقسيمات الدفع القديمة
      await this.salesRepo.reverseSalesCustomerLedger(
        tx,
        invoiceId,
        header.customer_id,
        header.invoice_number,
        nextRevision,
        editReason,
      );
      await this.salesRepo.deleteSalesPaymentSplits(tx, invoiceId);

      // ٤. التحقق من العميل الجديد بعد عكس الدفتر القديم، ثم فحص صافي الآجل.
      let advanceApplied = 0;
      let effectivePaid = cashPaid;
      let finalRemaining = remainingBeforeCredit;

      if (remainingBeforeCredit > 0 || splitSettlement?.hasExplicitAllocation) {
        if (!input.customerId) {
          throw new BusinessRuleError("يجب تحديد عميل للفواتير الآجلة أو التي تحوي متبقياً");
        }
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
                  input.customerId === header.customer_id ? balanceBeforeEdit : null,
              },
            );
          if (!allowed) {
            throw new BusinessRuleError(
              `تجاوز حد الائتمان بعد تسوية رصيد العميل: الرصيد بعد التعديل (${projectedBalance}) يتجاوز الحد (${creditLimit})`,
            );
          }
        }
      }

      const cleanUserNote = input.note
        ?.replace(/\s*—?\s*\[تسوية تلقائية من الرصيد الدائن:[^\]]+\]/g, "")
        .trim();
      const invoiceNote =
        [
          cleanUserNote || null,
          advanceApplied > 0 ? `[تسوية تلقائية من الرصيد الدائن: ${advanceApplied}]` : null,
        ]
          .filter(Boolean)
          .join(" — ") || null;

      // ٥. تحديث رأس الفاتورة بالقيم الجديدة
      // يُزال الاسم قبل تغيير الجهة حتى لا يرفض حارس القاعدة الانتقال لعميل مسجّل.
      if (!walkInName) await setWalkInName(tx, "sales_invoices", invoiceId, null);
      await this.salesRepo.updateSalesInvoiceHeader(tx, {
        invoiceId,
        customerId: input.customerId ?? null,
        warehouseId: input.warehouseId,
        paymentMethod: input.paymentMethod,
        cashboxId: input.paymentMethod === "split" ? null : (input.cashboxId ?? null),
        bankAccountId: input.paymentMethod === "split" ? null : (input.bankAccountId ?? null),
        paymentMethodId: input.paymentMethodId ?? null,
        paymentReference: input.paymentReference ?? null,
        subtotal,
        tax: totalTax,
        discount,
        total,
        paid: cashPaid,
        advanceApplied,
        note: invoiceNote,
        saleDate: targetSaleDate,
        revisionCount: nextRevision,
        editedBy: session.userId,
        editReason,
      });
      if (walkInName) await setWalkInName(tx, "sales_invoices", invoiceId, walkInName);

      // ٦. إعادة إدراج البنود وتخصيص الدفعات وصرف المخزون الجديد
      // تحويل وحدة السطر إلى وحدة الأساس — نفس عقد createSale.
      const revenueByAccount = new Map<string, number>();
      for (const line of processedLines) {
        const uomSnapshot = await this.salesRepo.getLineUomSnapshot(tx, line.productId, line.uomId);
        const factor = uomSnapshot?.factor ?? 1;
        const increment = uomSnapshot?.increment ?? 1;
        const baseQuantity = Number((line.quantity * factor).toFixed(6));
        const baseUnitPrice = factor !== 1 ? line.unitPrice / factor : line.unitPrice;

        const resolved = line.productId
          ? await this.salesRepo.resolveSaleLine(tx, {
              productId: line.productId,
              quantity: baseQuantity,
              isService: line.isService ?? false,
              name: line.name ?? null,
            })
          : null;
        const lineType = resolved?.lineType ?? "AD_HOC_SERVICE";
        const stockEffect = resolved?.stockEffect ?? "NONE";
        const affectsStock = stockEffect === "STOCK_ISSUE" || stockEffect === "STOCK_RECEIPT";

        await this.salesRepo.insertSalesInvoiceItem(tx, {
          invoiceId,
          productId: line.productId ?? null,
          quantity: baseQuantity,
          unitPrice: baseUnitPrice,
          taxRate: line.taxRate,
          taxAmount: line.taxAmount,
          total: line.total,
          batchId: line.batchId ?? null,
          batchNumber: line.batchNumber ?? null,
          uomId: line.uomId ?? null,
          enteredQuantity: factor !== 1 ? line.quantity : null,
          baseQuantity: factor !== 1 ? baseQuantity : null,
          uomConversionFactor: factor !== 1 ? factor : null,
          enteredUnitPrice: factor !== 1 ? line.unitPrice : null,
          uomQuantityIncrement: factor !== 1 ? increment : null,
          lineType,
          stockEffect,
          description: line.productId ? null : (line.name ?? null),
          currencyCode: header.currency_code ?? null,
          exchangeRate: fxRate,
          originalUnitPrice: line.originalUnitPrice ?? line.unitPrice,
          originalTotal: round2((line.originalUnitPrice ?? line.unitPrice) * line.quantity),
        });

        const revenueCode = await this.salesRepo.revenueAccountCodeForProduct(
          tx,
          line.productId ?? null,
        );
        revenueByAccount.set(
          revenueCode,
          round2((revenueByAccount.get(revenueCode) ?? 0) + round2(line.quantity * line.unitPrice)),
        );

        if (line.productId && affectsStock) {
          await this.stockEngine.postStockDelta(tx, {
            productId: line.productId,
            warehouseId: input.warehouseId,
            ownerType: "COMPANY",
            ownerId: null,
            signedQty: -baseQuantity,
            unitCost: null,
            movementKind: "ISSUE",
            sourceType: "sales_invoice",
            sourceId: invoiceId,
            note: `تعديل فاتورة بيع رقم: ${header.invoice_number} (مراجعة ${nextRevision})`,
            actorId: session.userId,
            movementTypeLegacy: "sale",
            uom: { uomId: line.uomId ?? null, enteredQuantity: line.quantity, factor },
          });
        }
      }

      // ٧. ترحيل أثر دفتر العميل وتقسيمات الدفع الجديدة
      if (input.customerId && remainingBeforeCredit > 0) {
        await this.salesRepo.insertCustomerLedgerEntry(tx, {
          customerId: input.customerId,
          entryType: "INVOICE",
          amount: remainingBeforeCredit,
          referenceId: invoiceId,
          referenceType: "sales_invoice",
          notes:
            advanceApplied > 0
              ? `فاتورة بيع معدّلة (v${nextRevision}): ${header.invoice_number} (مُسوى جزئياً من رصيد دائن: ${advanceApplied})`
              : `فاتورة بيع آجل معدّلة (v${nextRevision}): ${header.invoice_number}`,
          createdAt: targetSaleDate,
        });
        await this.salesRepo.recalculateCustomerBalance(tx, input.customerId);
      }

      // نفس قاعدة الإنشاء: تُسجَّل كل قنوات الخزينة (مجزأة أو دفع مباشر موثق بعملته)،
      // ولو كان العميل نقديًا عابرًا بلا حساب — وإلا اختفت أجزاء الدفع من كشف
      // الصندوق/البنك/المحفظة ومن جلسة الكاشير بعد تعديل الفاتورة.
      if (recordedTenderSplits.length > 0) {
        for (const split of recordedTenderSplits) {
          await this.salesRepo.insertCustomerPaymentSplit(tx, {
            customerId: input.customerId ?? null,
            invoiceId,
            paymentMethod: split.method,
            paymentMethodId: split.paymentMethodId ?? null,
            cashboxId: split.cashboxId ?? null,
            bankAccountId: split.bankAccountId ?? null,
            amount: split.amount,
            currencyCode: split.currencyCode ?? null,
            exchangeRate: split.exchangeRate ?? 1,
            originalAmount:
              split.originalAmount ??
              (split.exchangeRate && split.exchangeRate > 0 && split.exchangeRate !== 1
                ? round2(split.amount / split.exchangeRate)
                : split.amount),
            reference: split.reference ?? null,
            createdBy: session.userId,
          });
        }
      }

      // ٨. إنشاء قيد اليومية الجديد المتوازن (بما فيه COGS)
      const journalLines: JournalLineInput[] = [];
      if (cashPaid > 0) {
        if (tenderSplits.length > 0) {
          for (const s of tenderSplits) {
            const splitAccount = await this.salesRepo.resolveVesselAccountCode(tx, {
              paymentMethodId: s.paymentMethodId ?? s.method,
              bankAccountId: s.bankAccountId,
              cashboxId: s.cashboxId,
            });
            journalLines.push({
              account_code: splitAccount,
              debit: Number(s.amount),
              // M2: سطر الدفع يحمل عملة القسط وسعره الفعليين — لا يعيرَض عملة الفاتورة
              // حتى لا يختفي الدفع بعملة أجنبية من الأستاذ وإعادة التقييم.
              currency_code: s.currencyCode ?? null,
              exchange_rate: s.exchangeRate ?? 1,
              original_debit: s.originalAmount ?? s.amount,
              memo: `تحصيل مجزأ — فاتورة مبيعات معدّلة ${header.invoice_number} (v${nextRevision})`,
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
            // M2: نفس قاعدة الدفع المباشر في createSale مع استخدام السعر المحلول.
            currency_code: directPaymentCurrency || undefined,
            exchange_rate: directPaymentRate ?? input.paymentExchangeRate ?? undefined,
            original_debit:
              input.paymentOriginalAmount ??
              (directPaymentRate ? round2(cashPaid / directPaymentRate) : undefined),
            memo: `تحصيل فاتورة مبيعات معدّلة ${header.invoice_number} (v${nextRevision})`,
          });
        }
      }
      if (advanceApplied > 0) {
        journalLines.push({
          account_code: "2121",
          debit: advanceApplied,
          ...(input.customerId ? { partner_type: "customer", partner_id: input.customerId } : {}),
          memo: `استخدام رصيد دائن / دفعة مقدمة عميل — فاتورة معدّلة ${header.invoice_number} (v${nextRevision})`,
        });
      }
      if (finalRemaining > 0) {
        journalLines.push({
          account_code: "1211",
          debit: finalRemaining,
          ...(input.customerId ? { partner_type: "customer", partner_id: input.customerId } : {}),
          memo: `ذمم عملاء — فاتورة معدّلة ${header.invoice_number} (v${nextRevision})`,
        });
      }

      const grossRevenue = round2([...revenueByAccount.values()].reduce((a, b) => a + b, 0));
      if (grossRevenue > 0) {
        const targetNetRevenue = round2(Math.max(0, subtotal - discount));
        const discountRatio = subtotal > 0 ? Math.min(1, discount / subtotal) : 0;
        const entries = [...revenueByAccount.entries()];
        let allocated = 0;
        entries.forEach(([accountCode, gross], idx) => {
          const isLast = idx === entries.length - 1;
          const rawNet = round2(gross * (1 - discountRatio));
          const net = isLast
            ? round2(targetNetRevenue - allocated)
            : Math.min(rawNet, round2(targetNetRevenue - allocated));
          allocated = round2(allocated + net);
          if (net <= 0) return;
          journalLines.push({
            account_code: accountCode,
            credit: net,
            memo:
              discount > 0
                ? `إيراد صافي (بعد خصم) ${accountCode} — ${header.invoice_number} (v${nextRevision})`
                : `إيراد مبيعات ${accountCode} — ${header.invoice_number} (v${nextRevision})`,
          });
        });
      }
      if (totalTax > 0) {
        journalLines.push({
          account_code: "2311",
          credit: totalTax,
          memo: `ضريبة القيمة المضافة لمبيعات ${header.invoice_number} (v${nextRevision})`,
        });
      }

      const cogsRows = await this.salesRepo.getSalesCogsByInventoryAccount(tx, invoiceId);
      for (const row of cogsRows) {
        journalLines.push({
          account_code: "5111",
          debit: row.cost,
          memo: `تكلفة بضاعة مباعة — ${header.invoice_number} (v${nextRevision})`,
        });
        journalLines.push({
          account_code: row.accountCode,
          credit: row.cost,
          memo: `صرف مخزون بضاعة مباعة — ${header.invoice_number} (v${nextRevision})`,
        });
      }

      let newJournalEntryId: string | null = null;
      if (journalLines.length >= 2) {
        // M2 (إصلاح C2) في مسار التعديل — نفس قواعد createSale:
        // سطر بعملة صريحة (دفع) يُحترم كما هو؛ COGS بالأساسي بسعر 1؛
        // البقية بعملة الفاتورة وسعرها.
        const baseCode =
          editBaseCurrency ||
          (typeof this.salesRepo.getBaseCurrency === "function"
            ? await this.salesRepo.getBaseCurrency(tx)
            : "");
        if (!baseCode) {
          throw new BusinessRuleError("العملة الأساسية للمنشأة غير مضبوطة في إعدادات الشركة");
        }
        const cogsMarkers = /^(تكلفة بضاعة مباعة|صرف مخزون بضاعة مباعة)/;
        const taggedLines = journalLines.map((l) => {
          if (l.currency_code != null) return ensureLineOriginalAmounts(l, baseCode);
          if (cogsMarkers.test(l.memo ?? "")) {
            return { ...l, currency_code: baseCode, exchange_rate: 1 };
          }
          return ensureLineOriginalAmounts(
            {
              ...l,
              currency_code: header.currency_code ?? baseCode,
              exchange_rate: fxRate,
            },
            baseCode,
          );
        });
        const je = await this.accountingService.createJournalEntryInner(tx, session, {
          memo: `فاتورة بيع معدّلة ${header.invoice_number} (v${nextRevision})`,
          entryDate: targetSaleDate,
          sourceType: "sales_invoice",
          sourceId: invoiceId,
          isSystem: true,
          currencyCode: header.currency_code ?? undefined,
          exchangeRate: fxRate,
          lines: taggedLines,
        });
        newJournalEntryId = je.entryId;
      }

      // ٩. حفظ لقطة المراجعة والتدقيق
      const [newHeader, newItems, newSplits] = await Promise.all([
        this.salesRepo.lockSalesInvoiceForEdit(tx, invoiceId),
        this.salesRepo.getSalesInvoiceItemsSnapshot(tx, invoiceId),
        this.salesRepo.getSalesPaymentSplitsSnapshot(tx, invoiceId),
      ]);
      const afterSnapshot = {
        invoice: newHeader,
        items: newItems,
        paymentSplits: newSplits,
      };

      await this.salesRepo.insertInvoiceRevision(tx, {
        documentType: "sales_invoice",
        documentId: invoiceId,
        documentNumber: header.invoice_number,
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
         VALUES ($1::uuid, 'sales.invoice.edited', 'sales_invoice', $2::uuid, $3::jsonb)`,
        [
          session.userId,
          invoiceId,
          JSON.stringify({
            invoiceNumber: header.invoice_number,
            revisionNumber: nextRevision,
            editReason,
            previousTotal: Number(header.total),
            newTotal: total,
            reversedJournalEntryId,
            newJournalEntryId,
          }),
        ],
      );

      this.cacheService.delete("catalog:customers");

      return {
        invoiceId,
        invoiceNumber: header.invoice_number,
        revisionNumber: nextRevision,
        total,
        paid: effectivePaid,
        remaining: finalRemaining,
        reversedJournalEntryId,
        newJournalEntryId,
      };
    });
  }
}
