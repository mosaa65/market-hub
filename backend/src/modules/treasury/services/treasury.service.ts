import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { PgService } from "../../../core/database/pg.service";
import { ServerSession, resolveCompanyContext } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { CacheService } from "../../../core/cache/cache.service";
import { businessTodayKey, resolveBusinessTimestamp } from "../../../core/database/business-time";
import { TreasuryRepository } from "../infrastructure/treasury.repository";
import {
  RecordCustomerPaymentDto,
  RecordSupplierPaymentDto,
  ClearChequeDto,
  BounceChequeDto,
  RecalcCustomerBalanceDto,
  RecordCustomerPaymentSplitsDto,
  RefundCustomerCreditDto,
  RefundSupplierAdvanceDto,
  RecordCustomerAdvancePaymentDto,
  RecordTreasuryTransferDto,
} from "../dto/treasury.dto";
import type { TreasuryVoucherInput } from "../dto/vouchers.dto";
import { CreatePaymentMethodDto, UpdatePaymentMethodIdentityDto } from "../dto/payment-methods.dto";
import { CurrencyService } from "../../currency/services/currency.service";
import { resolveDocumentCurrency } from "../../currency/services/currency-wiring";
import { assertSufficientVesselBalance as assertVesselBalance } from "./vessel-balance";
import { FX_GAIN_ACCOUNT_CODE, FX_LOSS_ACCOUNT_CODE } from "../../currency/services/fx.service";
import { randomUUID } from "node:crypto";
import {
  assertNotCreditTender,
  resolveWritablePaymentMethod,
} from "../../../core/database/payment-method-resolver";
import {
  CurrencyPrecision,
  MONEY_STORAGE_SCALE,
  readBaseCurrency,
  requireExplicitCurrency,
  roundMoney,
} from "../../../common/money";

/**
 * Y6: التقريب الافتراضي بمنزلتين = دقة التخزين الحالية numeric(18,2).
 * المبالغ المرتبطة بعملة محددة تُقرَّب عبر CurrencyPrecision (منازل العملة).
 */
function round2(num: number): number {
  return roundMoney(num, MONEY_STORAGE_SCALE);
}

/** Y7: سياسة الرصيد السالب وفحصه مشتركان مع المصروفات (vessel-balance.ts). */
export { negativeBalancePolicy } from "./vessel-balance";
export type { NegativeBalancePolicy } from "./vessel-balance";

/** Y9: حساب مصروف عمولات التحويل الافتراضي (مصروفات عمومية) ما لم يُمرَّر غيره. */
export const DEFAULT_TRANSFER_FEE_ACCOUNT_CODE = "5411";

@Injectable()
export class TreasuryService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly pgService: PgService,
    private readonly treasuryRepo: TreasuryRepository,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
    private readonly cacheService: CacheService,
    private readonly currencyService?: CurrencyService,
  ) {}

  /**
   * يحل عملة السند وسعر الصرف إلى العملة الأساسية.
   * - Y8: العملة إلزامية صراحةً على كل حركة نقدية (الصندوق متعدد العملات —
   *   لا تُفترض الأساسية بصمت). حركة بلا عملة تُرفض برسالة واضحة.
   * - إن كانت العملة = الأساسية: سعر 1.
   * - وإلا: السعر المُرسل أو يُحلّ من exchange_rates.
   */
  private async resolveTreasuryCurrency(
    tx: any,
    input: {
      currencyCode?: string | null;
      exchangeRate?: number | null;
      date: string;
      /** سياق الشركة (المرحلة 10) لاختيار سعر الصرف الصحيح. */
      companyId?: string | null;
      /** وصف الحركة في رسالة الرفض عند غياب العملة (Y8). */
      context?: string;
    },
  ): Promise<{ currencyCode: string; exchangeRate: number; baseCurrencyCode: string }> {
    const baseCurrency = await this.getBaseCurrency(tx);
    const requested = requireExplicitCurrency(input.currencyCode, input.context ?? "حركة الخزينة");
    if (requested === baseCurrency) {
      return { currencyCode: baseCurrency, exchangeRate: 1, baseCurrencyCode: baseCurrency };
    }
    if (!this.currencyService) {
      throw new BusinessRuleError("خدمة العملات غير متوفرة لهذه العملية");
    }
    return resolveDocumentCurrency({
      requestedCurrency: requested,
      requestedRate: input.exchangeRate ?? null,
      partyDefaultCurrency: null,
      baseCurrency,
      date: input.date,
      rateResolver: (from, to, date) =>
        this.currencyService!.resolveRateInner(tx, from, to, date, input.companyId ?? null).then(
          (r) => r.rate,
        ),
    });
  }

  /** Y5: العملة الأساسية من company_settings.currency — بلا افتراض YER صامت. */
  private async getBaseCurrency(tx: any): Promise<string> {
    return readBaseCurrency(tx);
  }

  /**
   * Y4: عملة الشيك وسعره المجمّد ومبلغه الأصلي كما سُجّل عند استلامه.
   * السجلات القديمة بلا عملة تُقرأ بالأساسية وسعر 1 (هكذا رُحّلت أصلاً).
   */
  private async chequeCurrency(
    tx: any,
    cheque: { amount: string; currency_code?: string | null; exchange_rate?: string | null; original_amount?: string | null },
  ): Promise<{ currencyCode: string; exchangeRate: number; originalAmount: number; baseAmount: number }> {
    const base = await this.getBaseCurrency(tx);
    const baseAmount = round2(Number(cheque.amount));
    const code = (cheque.currency_code ?? "").trim().toUpperCase() || base;
    const rate = code === base ? 1 : Number(cheque.exchange_rate ?? 0);
    if (!(rate > 0)) {
      throw new BusinessRuleError(`سعر صرف الشيك غير صالح للعملة ${code}`);
    }
    const original =
      cheque.original_amount != null && Number.isFinite(Number(cheque.original_amount))
        ? round2(Number(cheque.original_amount))
        : round2(baseAmount / rate);
    return { currencyCode: code, exchangeRate: rate, originalAmount: original, baseAmount };
  }

  private async assertSufficientVesselBalance(
    tx: any,
    session: ServerSession,
    o: {
      cashboxId?: string | null;
      bankAccountId?: string | null;
      accountCode: string;
      currencyCode: string;
      /** المبلغ الخارج بعملة الحركة (الأصلي، لا الأساسي). */
      amount: number;
      context: string;
    },
  ): Promise<void> {
    await assertVesselBalance(tx, o, async (w) => {
      await this.insertAudit(
        tx,
        session.userId,
        "treasury.vessel.negative_balance_warning",
        "treasury_vessel",
        w.cashboxId ?? w.bankAccountId,
        {
          cashbox_id: w.cashboxId,
          bank_account_id: w.bankAccountId,
          account_code: w.accountCode,
          currency_code: w.currencyCode,
          available: w.available,
          required: w.required,
          context: w.context,
        },
      );
    });
  }


  /** عملة الحساب البنكي/المحفظة الثابتة؛ الصندوق النقدي متعدد العملات. */
  private async getVesselCurrency(
    tx: any,
    o: { cashboxId?: string | null; bankAccountId?: string | null },
  ): Promise<string | null> {
    if (o.cashboxId) return null;
    if (o.bankAccountId) {
      const { rows } = await tx.query(
        "SELECT currency_code::text AS c FROM public.company_bank_accounts WHERE id = $1::uuid",
        [o.bankAccountId],
      );
      return rows?.[0]?.c ?? null;
    }
    return null;
  }

  private async assertVesselCurrency(
    tx: any,
    args: { currencyCode: string; cashboxId?: string | null; bankAccountId?: string | null },
  ): Promise<void> {
    const vesselCurrency = await this.getVesselCurrency(tx, args);
    if (vesselCurrency && vesselCurrency.trim().toUpperCase() !== args.currencyCode) {
      throw new BusinessRuleError(
        `عملة الوعاء ${vesselCurrency} لا تطابق عملة الدفعة ${args.currencyCode}`,
      );
    }
  }

  private async assertTreasuryRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "accountant", "cashier"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بإجراء عمليات الخزينة والمدفوعات");
  }

  /**
   * سياق حساب سعر السداد للفواتير في دفعة واحدة:
   *   - نفس عملة الدفع ⇒ سعر الدفع (paymentRate).
   *   - عملة فاتورة مختلفة ⇒ السعر الفعّال للعملة مقابل الأساسية يوم الدفع.
   */
  private makeAllocationFxContext(args: {
    kind: "sales" | "purchase";
    paymentCurrency: string;
    paymentRate: number;
    baseCurrency: string;
    date: string;
    companyId?: string | null;
  }): {
    resolveSettlementRate: (tx: any, invoiceCurrency: string) => Promise<number>;
  } {
    const payCcy = args.paymentCurrency.trim().toUpperCase();
    return {
      resolveSettlementRate: async (tx, invoiceCurrency) => {
        const invCcy = invoiceCurrency.trim().toUpperCase();
        if (invCcy === payCcy) return args.paymentRate;
        if (!this.currencyService) {
          throw new BusinessRuleError("خدمة العملات غير متوفرة لهذه العملية");
        }
        const r = await this.currencyService.resolveRateInner(
          tx,
          invCcy,
          args.baseCurrency,
          args.date,
          args.companyId ?? null,
        );
        if (!(r.rate > 0)) {
          throw new BusinessRuleError(`لا يوجد سعر صرف فعّال للعملة ${invCcy} في تاريخ الدفعة`);
        }
        return r.rate;
      },
    };
  }

  /**
   * تخصيص مبلغ سند قبض على فواتير العميل: الفاتورة المحددة أولاً ثم الأقدم فالأحدث (FIFO).
   * يحدّث المسدد في الفواتير ويكتب صف تخصيص واحد لكل فاتورة. يُستخدم في الإنشاء والتعديل.
   *
   * `fxContext` (اختياري): إن مُرّر، يُحسب فرق العملة لكل تخصيص على حدة
   * ويُعاد في `fx` لكل تخصيص (وإجماليه في `fxGainLoss`).
   * قاعدة الفائض (غير المخصص): بلا فرق عملة — يبقى كرصيد دائن/دفعة مقدمة.
   */
  async allocateCustomerPayment(
    tx: any,
    session: ServerSession,
    args: {
      customerId: string;
      paymentId: string;
      amount: number;
      invoiceId: string | null;
      /** true: ترفض فاتورة غير موجودة/لعميل آخر/مسددة؛ false: تتجاهلها وتكمل FIFO */
      strictInvoice: boolean;
      /** سياق حساب فرق العملة لسداد بعملة أجنبية (اختياري للتوافق). */
      fxContext?: ReturnType<TreasuryService["makeAllocationFxContext"]>;
    },
  ): Promise<{
    allocations: Array<{
      invoiceId: string;
      invoiceNumber: string;
      /** المبلغ المخصص بالأساسية (سعر الفاتورة). */
      amount: number;
      /** عملة الفاتورة. */
      currencyCode: string;
      /** سعر الفاتورة مقابل الأساسية (مجمّد). */
      invoiceRate: number;
      /** المبلغ المخصص بعملة الفاتورة. */
      invoiceForeign: number;
      /** فرق العملة المحقق لهذا التخصيص (موجب=ربح، سالب=خسارة). */
      gainLoss: number;
    }>;
    surplus: number;
  }> {
    let remainingCash = round2(args.amount);
    const allocations: Array<{
      invoiceId: string;
      invoiceNumber: string;
      amount: number;
      currencyCode: string;
      invoiceRate: number;
      invoiceForeign: number;
      gainLoss: number;
    }> = [];

    /**
     * تخصيص فاتورة واحدة من الميزانية.
     * الميزانية `remainingCash` بالأساسية (ما دُفع فعلاً).
     * المبلغ المُطفأ من الفاتورة = الجزء الذي تغطّه الميزانية بعد تحويله بسعر الفاتورة/سعر اليوم.
     */
    const allocate = async (
      tx: any,
      inv: {
        id: string;
        invoice_number: string;
        total: string;
        paid: string;
        currency_code?: string | null;
        exchange_rate?: string | null;
      },
    ) => {
      const invRem = round2(Math.max(0, Number(inv.total) - Number(inv.paid)));
      if (invRem <= 0 || remainingCash <= 0) return;
      const invCurrency =
        (inv.currency_code ?? "").trim().toUpperCase() || (await this.getBaseCurrency(tx));
      const invRate = Number(inv.exchange_rate ?? 1) || 1;
      // سعر عملة الفاتورة مقابل الأساسية يوم السداد (سعر الدفع إن تطابقتا).
      // بلا سياق FX (استدعاء توافقي محض): نُبقي السلوك القديم (تخصيص بالأساسية 1:1، بلا فارق).
      let settlementRate = invRate;
      if (args.fxContext) {
        settlementRate = await args.fxContext.resolveSettlementRate(tx, invCurrency);
      }
      if (!(settlementRate > 0)) settlementRate = invRate;
      // كل 1 من عملة الفاتورة يُقيّد في الذمة بـ invRate ويستهلك من النقد settlementRate.
      // الحد الأقصى لما تغطيه الميزانية من الذمة: remainingCash × (invRate / settlementRate).
      const maxArBase = round2(remainingCash * (invRate / settlementRate));
      const arBase = round2(Math.min(invRem, maxArBase));
      if (arBase <= 0) return;
      const invoiceForeign = round2(arBase / invRate);
      const cashBase = round2(invoiceForeign * settlementRate);
      const gainLoss = round2(cashBase - arBase);
      await this.treasuryRepo.updateSalesInvoicePaid(tx, inv.id, arBase);
      await this.treasuryRepo.insertCustomerPaymentAllocation(tx, {
        customerId: args.customerId,
        paymentId: args.paymentId,
        invoiceId: inv.id,
        amount: arBase,
        createdBy: session.userId,
      });
      allocations.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoice_number,
        amount: arBase,
        currencyCode: invCurrency,
        invoiceRate: invRate,
        invoiceForeign,
        gainLoss,
      });
      remainingCash = round2(remainingCash - cashBase);
    };

    if (args.invoiceId) {
      const inv = await this.treasuryRepo.getInvoiceForUpdate(tx, args.invoiceId);
      const valid = !!inv && inv.customer_id === args.customerId;
      if (args.strictInvoice) {
        if (!inv) throw new NotFoundError("الفاتورة المحددة غير موجودة");
        if (inv.customer_id !== args.customerId) {
          throw new BusinessRuleError("الفاتورة المحددة لا تنتمي لهذا العميل");
        }
        if (inv.status === "draft") {
          throw new BusinessRuleError(`الفاتورة رقم ${inv.invoice_number} مسودة غير مؤكدة`);
        }
        if (["cancelled", "returned"].includes(inv.status)) {
          throw new BusinessRuleError(`الفاتورة رقم ${inv.invoice_number} ملغاة أو مرتجعة`);
        }
      }
      if (valid && inv && inv.status === "confirmed") {
        const invRem = round2(Math.max(0, Number(inv.total) - Number(inv.paid)));
        if (invRem <= 0 && args.strictInvoice) {
          throw new BusinessRuleError(`الفاتورة رقم ${inv.invoice_number} مسددة بالكامل بالفعل`);
        }
        if (invRem > 0) {
          await allocate(tx, inv as any);
        }
      }
    }

    if (remainingCash > 0) {
      const openInvoices = await this.treasuryRepo.fetchOpenCustomerInvoices(
        tx,
        args.customerId,
        args.invoiceId,
      );
      for (const openInv of openInvoices) {
        if (remainingCash <= 0) break;
        await allocate(tx, openInv as any);
      }
    }

    return { allocations, surplus: round2(Math.max(0, remainingCash)) };
  }

  /**
   * تخصيص مبلغ سند صرف على فواتير مشتريات المورد (المحددة ثم FIFO) مع حفظ
   * supplier_payment_allocations لتمكين العكس الدقيق عند التعديل.
   */
  async allocateSupplierPayment(
    tx: any,
    session: ServerSession,
    args: {
      supplierId: string;
      paymentId: string;
      amount: number;
      invoiceId: string | null;
      fxContext?: ReturnType<TreasuryService["makeAllocationFxContext"]>;
    },
  ): Promise<{
    allocations: Array<{
      invoiceId: string;
      invoiceNumber: string;
      amount: number;
      currencyCode: string;
      invoiceRate: number;
      invoiceForeign: number;
      gainLoss: number;
    }>;
    surplus: number;
  }> {
    let remainingCash = round2(args.amount);
    const allocations: Array<{
      invoiceId: string;
      invoiceNumber: string;
      amount: number;
      currencyCode: string;
      invoiceRate: number;
      invoiceForeign: number;
      gainLoss: number;
    }> = [];

    const allocate = async (
      tx: any,
      inv: {
        id: string;
        invoice_number: string;
        total: string;
        paid: string;
        currency_code?: string | null;
        exchange_rate?: string | null;
      },
    ) => {
      const invRem = round2(Math.max(0, Number(inv.total) - Number(inv.paid)));
      if (invRem <= 0 || remainingCash <= 0) return;
      const invCurrency =
        (inv.currency_code ?? "").trim().toUpperCase() || (await this.getBaseCurrency(tx));
      const invRate = Number(inv.exchange_rate ?? 1) || 1;
      let settlementRate = invRate;
      if (args.fxContext) {
        settlementRate = await args.fxContext.resolveSettlementRate(tx, invCurrency);
      }
      if (!(settlementRate > 0)) settlementRate = invRate;
      const maxArBase = round2(remainingCash * (invRate / settlementRate));
      const arBase = round2(Math.min(invRem, maxArBase));
      if (arBase <= 0) return;
      const invoiceForeign = round2(arBase / invRate);
      const cashBase = round2(invoiceForeign * settlementRate);
      const gainLoss = round2(cashBase - arBase);
      await this.treasuryRepo.updatePurchaseInvoicePaid(tx, inv.id, arBase);
      await this.treasuryRepo.insertSupplierPaymentAllocation(tx, {
        supplierId: args.supplierId,
        paymentId: args.paymentId,
        invoiceId: inv.id,
        amount: arBase,
        createdBy: session.userId,
      });
      allocations.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoice_number,
        amount: arBase,
        currencyCode: invCurrency,
        invoiceRate: invRate,
        invoiceForeign,
        gainLoss,
      });
      remainingCash = round2(remainingCash - cashBase);
    };

    if (args.invoiceId) {
      const inv = await this.treasuryRepo.getPurchaseInvoiceForUpdate(tx, args.invoiceId);
      if (!inv) throw new NotFoundError("فاتورة المشتريات المحددة غير موجودة");
      if (inv.supplier_id !== args.supplierId) {
        throw new BusinessRuleError("فاتورة المشتريات المحددة لا تخص هذا المورد");
      }
      if (inv.status === "draft") {
        throw new BusinessRuleError(`فاتورة المشتريات رقم ${inv.invoice_number} مسودة غير مؤكدة`);
      }
      if (["cancelled", "returned"].includes(inv.status)) {
        throw new BusinessRuleError(`فاتورة المشتريات رقم ${inv.invoice_number} ملغاة أو مرتجعة`);
      }
      const invRem = round2(Math.max(0, Number(inv.total) - Number(inv.paid)));
      if (invRem <= 0) {
        throw new BusinessRuleError(
          `فاتورة المشتريات رقم ${inv.invoice_number} مسددة بالكامل بالفعل`,
        );
      }
      if (remainingCash > invRem + 0.001) {
        throw new BusinessRuleError(
          `المبلغ يتجاوز متبقي فاتورة المشتريات رقم ${inv.invoice_number} (${invRem}). للتسديد بمبلغ أكبر اختر سند سداد عام دون فاتورة محددة.`,
        );
      }
      await allocate(tx, inv as any);
    }

    if (remainingCash > 0) {
      const openInvoices = await this.treasuryRepo.fetchOpenPurchaseInvoices(
        tx,
        args.supplierId,
        args.invoiceId,
      );
      for (const openInv of openInvoices) {
        if (remainingCash <= 0) break;
        await allocate(tx, openInv as any);
      }
    }

    return { allocations, surplus: round2(Math.max(0, remainingCash)) };
  }

  /**
   * تسجيل سند قبض من عميل (Customer Payment Receipt)
   */
  async recordCustomerPayment(
    session: ServerSession,
    input: RecordCustomerPaymentDto,
  ): Promise<{ paymentId: string; receiptNumber: string; newBalance: number }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);

      await this.treasuryRepo.customerBalanceLock(tx, input.customerId);

      const todayStr = businessTodayKey();
      const paymentDate = input.paymentDate ?? todayStr;
      const receiptNumber = await this.treasuryRepo.nextCustomerReceiptNumber(tx);

      // العملة: input.amount بعملة السند (افتراضي الأساسية). نحوّل للأساسي للقياس.
      const fx = await this.resolveTreasuryCurrency(tx, {
        currencyCode: input.currencyCode ?? null,
        exchangeRate: input.exchangeRate ?? null,
        date: paymentDate,
        companyId: resolveCompanyContext(session).companyId,
      });
      // Y6: المبلغ الأصلي يُقرَّب بمنازل عملته (JPY بلا كسور)، والمقابل بالأساسي بمنزلتين.
      input = { ...input, amount: await new CurrencyPrecision(tx).round(input.amount, fx.currencyCode) };
      const baseAmount = round2(input.amount * fx.exchangeRate);

      await this.assertVesselCurrency(tx, {
        currencyCode: fx.currencyCode,
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
      });

      const paymentId = await this.treasuryRepo.insertCustomerPayment(tx, {
        customerId: input.customerId,
        invoiceId: input.invoiceId ?? null,
        amount: baseAmount,
        paymentMethod: input.method,
        paymentDate,
        notes: input.note ?? null,
        receiptNumber,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        paymentMethodId: input.paymentMethodId ?? null,
        paymentReference: input.paymentReference ?? null,
        status: "COMPLETED",
        createdBy: session.userId,
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        originalAmount: input.amount,
      });

      // تسجيل الشيك في سجل الشيكات إذا كانت طريقة الدفع شيك
      if (input.method === "cheque") {
        if (!input.chequeNumber) {
          throw new BusinessRuleError("رقم الشيك مطلوب عند السداد بشيك");
        }
        await this.treasuryRepo.insertChequeRegister(tx, {
          customerId: input.customerId,
          paymentId,
          chequeNumber: input.chequeNumber,
          bankName: input.chequeBank ?? null,
          dueDate: input.chequeDueDate ?? paymentDate,
          drawer: input.chequeDrawer ?? null,
          amount: baseAmount,
          createdBy: session.userId,
          // Y4: الشيك يحفظ عملته وسعره ومبلغه الأصلي — لا يتحوّل إلى أساسي بصمت.
          currencyCode: fx.currencyCode,
          exchangeRate: fx.exchangeRate,
          originalAmount: input.amount,
        });
      }

      // ─── تخصيص الدفعة على الفواتير (المحددة ثم FIFO) وحساب فرق العملة لكل تخصيص ───
      // الميزانية = كامل مبلغ الدفعة بالأساسية (ما دُفع فعلاً). لكل فاتورة يُحسب الفارق الخاص بها
      // بسعرها المثبت وسعر يوم السداد؛ الفائض (غير المخصص) بلا فارق ويبقى رصيدًا دائنًا للعميل.
      const fxContext = this.makeAllocationFxContext({
        kind: "sales",
        paymentCurrency: fx.currencyCode,
        paymentRate: fx.exchangeRate,
        baseCurrency: fx.baseCurrencyCode,
        date: paymentDate,
        companyId: resolveCompanyContext(session).companyId,
      });
      const { allocations: allocatedInvoices, surplus: surplusCashBase } =
        await this.allocateCustomerPayment(tx, session, {
          customerId: input.customerId,
          paymentId,
          amount: baseAmount,
          invoiceId: input.invoiceId ?? null,
          strictInvoice: true,
          fxContext,
        });
      // مجموع الفارق المحقق = Σ (نقد لكل تخصيص − ذمة لكل تخصيص) = baseAmount − surplus − ΣarBase.
      const totalArBase = round2(
        allocatedInvoices.reduce((sum, a) => sum + a.amount, 0),
      );
      const totalGainLoss = round2(
        allocatedInvoices.reduce((sum, a) => sum + a.gainLoss, 0),
      );
      // الذمة + الفائض = ما يُقرأ به دفتر العميل.
      const customerCreditBase = round2(totalArBase + surplusCashBase);

      // صياغة بيان دفتر الأستاذ موثقاً بأرقام الفواتير المسددة
      const allocationDesc =
        allocatedInvoices.length > 0
          ? ` (سداد: ${allocatedInvoices.map((a) => `#${a.invoiceNumber}`).join(", ")})`
          : "";
      const surplusDesc = surplusCashBase > 0 ? ` [فائض دائن: ${surplusCashBase}]` : "";
      const ledgerNotes = [
        input.note?.trim() || null,
        `سند قبض رقم: ${receiptNumber}${allocationDesc}${surplusDesc}`,
      ]
        .filter(Boolean)
        .join(" — ");

      // إضافة حركة إلى دفتر العميل وتحديث الرصيد
      // Y4: دفتر العميل يحمل عملة السند وسعره ومبلغه الأصلي (قبض 100$ يظهر 100$)،
      // بينما debit/credit تبقى بالأساسي لقياس الذمة.
      await this.treasuryRepo.insertCustomerLedgerPayment(tx, {
        customerId: input.customerId,
        amount: customerCreditBase,
        referenceId: paymentId,
        notes: ledgerNotes,
        paymentMethodId: input.paymentMethodId ?? null,
        createdAt: paymentDate,
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        originalAmount: input.amount,
      });

      const newBalance = await this.treasuryRepo.recalculateCustomerBalance(tx, input.customerId);
      this.cacheService.delete("catalog:customers");

      // إنشاء القيد المحاسبي المتوازن:
      //   Dr النقدية = baseAmount (سعر الدفع)
      //   Cr ذمم العملاء 1211 = Σ arBase لكل تخصيص + الفائض (دفعة مقدمة)
      //   + سطر ربح (4913) أو خسارة (5711) لكل تخصيص على حدة.
      const debitAccount = await this.resolveVesselAccount(tx, {
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
        paymentMethodId: input.paymentMethodId,
        method: input.method,
      });
      const customerJournalLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string | null;
        partner_type?: string | null;
        partner_id?: string | null;
        currency_code?: string | null;
        exchange_rate?: number | null;
        original_debit?: number | null;
        original_credit?: number | null;
      }> = [
        {
          account_code: debitAccount,
          debit: baseAmount,
          memo: `قبض سند ${receiptNumber}`,
          currency_code: fx.currencyCode,
          exchange_rate: fx.exchangeRate,
          original_debit: input.amount,
        },
      ];
      // ذمم العملاء لكل تخصيص بسعر فاتورته (بغض النظر عن عملة الدفع).
      for (const a of allocatedInvoices) {
        customerJournalLines.push({
          account_code: "1211",
          credit: a.amount,
          partner_type: "customer",
          partner_id: input.customerId,
          memo: `سداد فاتورة ${a.invoiceNumber} — سند قبض ${receiptNumber}`,
          currency_code: a.currencyCode,
          exchange_rate: a.invoiceRate,
          original_credit: a.invoiceForeign,
        });
      }
      // الفائض غير المخصص (دفعة مقدمة): رصيد دائن بالأساسية.
      if (surplusCashBase > 0) {
        customerJournalLines.push({
          account_code: "1211",
          credit: surplusCashBase,
          partner_type: "customer",
          partner_id: input.customerId,
          memo: `فائض دائن للعميل — سند قبض ${receiptNumber}`,
          currency_code: fx.baseCurrencyCode,
          exchange_rate: 1,
          original_credit: surplusCashBase,
        });
      }
      // فرق العملة المحقق لكل تخصيص على حدة (موجب=ربح → دائن 4913، سالب=خسارة → مدين 5711).
      for (const a of allocatedInvoices) {
        if (a.gainLoss === 0) continue;
        const amt = Math.abs(a.gainLoss);
        if (a.gainLoss > 0) {
          customerJournalLines.push({
            account_code: FX_GAIN_ACCOUNT_CODE,
            credit: amt,
            memo: `ربح فرق عملة محقق — فاتورة ${a.invoiceNumber} — سند قبض ${receiptNumber}`,
            currency_code: fx.baseCurrencyCode,
            exchange_rate: 1,
          });
        } else {
          customerJournalLines.push({
            account_code: FX_LOSS_ACCOUNT_CODE,
            debit: amt,
            memo: `خسارة فرق عملة محققة — فاتورة ${a.invoiceNumber} — سند قبض ${receiptNumber}`,
            currency_code: fx.baseCurrencyCode,
            exchange_rate: 1,
          });
        }
      }
      void totalGainLoss;
      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `سند قبض ${receiptNumber} من عميل`,
        entryDate: paymentDate,
        sourceType: "customer_payment",
        sourceId: paymentId,
        isSystem: true,
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        lines: customerJournalLines,
      });

      return { paymentId, receiptNumber, newBalance };
    });
  }

  /**
   * سند صرف عميل (Customer Payment Voucher) — صرف من الرصيد الدائن للعميل.
   *
   * العكس المحاسبي لسند القبض:
   *   - دفتر العميل: مدين بالمبلغ (يقترب رصيده الدائن من الصفر).
   *   - القيد: مدين ذمم العملاء 1211 / دائن الصندوق أو البنك المختار.
   * الرصيد المتاح يُقرأ من دفتر العميل نفسه داخل القفل، فلا يمكن صرف أكثر منه.
   */
  async refundCustomerCredit(
    session: ServerSession,
    input: RefundCustomerCreditDto,
  ): Promise<{ paymentId: string; voucherNumber: string; newBalance: number }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);
      await this.treasuryRepo.customerBalanceLock(tx, input.customerId);

      const amount = Math.round(input.amount * 100) / 100;
      const currentBalance = await this.treasuryRepo.customerLedgerBalance(tx, input.customerId);
      const availableCredit = Math.max(0, Math.round(-currentBalance * 100) / 100);
      if (availableCredit <= 0) {
        throw new BusinessRuleError("لا يوجد رصيد دائن لهذا العميل لصرفه");
      }

      const paymentDate = input.paymentDate ?? businessTodayKey();
      const voucherNumber = await this.treasuryRepo.nextTreasuryPaymentVoucherNumber(tx);

      // عملة السند وسعره؛ نحسم العملة وسعر الصرف قبل مقارنة السقف حتى لا يُقارَن
      // مبلغ أجنبي (مثلاً SAR) برصيد دائن بالعملة الأساسية (YER).
      const fx = await this.resolveTreasuryCurrency(tx, {
        currencyCode: input.currencyCode ?? null,
        exchangeRate: input.exchangeRate ?? null,
        date: paymentDate,
        companyId: resolveCompanyContext(session).companyId,
      });
      await this.assertVesselCurrency(tx, {
        currencyCode: fx.currencyCode,
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
      });
      let baseAmount = round2(amount * fx.exchangeRate);
      const fxTolerance = fx.exchangeRate !== 1 ? round2(Math.max(0.01, fx.exchangeRate * 0.005)) : 0.001;
      if (baseAmount > availableCredit + fxTolerance) {
        throw new BusinessRuleError(
          `مبلغ سند الصرف (${baseAmount}) يتجاوز الرصيد الدائن للعميل (${availableCredit})`,
        );
      }
      if (fx.exchangeRate !== 1 && Math.abs(baseAmount - availableCredit) <= fxTolerance) {
        baseAmount = availableCredit;
      }

      const paymentId = await this.treasuryRepo.insertCustomerPayment(tx, {
        customerId: input.customerId,
        invoiceId: null,
        amount: baseAmount,
        paymentMethod: input.paymentMethod ?? "cash",
        paymentDate,
        notes: input.notes ?? null,
        receiptNumber: voucherNumber,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        paymentMethodId: input.paymentMethodId ?? null,
        paymentReference: input.reference ?? null,
        status: "COMPLETED",
        createdBy: session.userId,
        transactionType: "refund",
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        originalAmount: amount,
      });

      const ledgerNote = [input.notes?.trim() || null, `سند صرف عميل رقم: ${voucherNumber}`]
        .filter(Boolean)
        .join(" — ");
      // المفتاح customer_refund:<id> هو ما تميّز به الكشوف سند صرف العميل.
      await tx.query(
        `INSERT INTO public.customer_ledger
           (customer_id, entry_type, reference_type, reference_id, note, occurred_at,
            debit, credit, created_by, source_key, currency_code, exchange_rate, original_amount)
         VALUES ($1::uuid, 'payment', 'customer_payment', $2::uuid, $3,
                 coalesce($4::timestamptz, now()), $5::numeric, 0, $6::uuid, $7,
                 $8::char(3), $9::numeric, $10::numeric)`,
        [
          input.customerId,
          paymentId,
          ledgerNote,
          resolveBusinessTimestamp(paymentDate),
          String(baseAmount),
          session.userId,
          `customer_refund:${paymentId}`,
          // Y4: عملة السند وسعره ومبلغه الأصلي في كشف العميل.
          fx.currencyCode,
          String(fx.exchangeRate),
          String(amount),
        ],
      );

      const newBalance = await this.treasuryRepo.recalculateCustomerBalance(tx, input.customerId);
      this.cacheService.delete("catalog:customers");

      const creditAccount = await this.resolveVesselAccount(tx, {
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
        paymentMethodId: input.paymentMethodId,
        method: input.paymentMethod,
      });
      // Y7: لا يُصرف من الوعاء أكثر من رصيده بعملة السند.
      await this.assertSufficientVesselBalance(tx, session, {
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
        accountCode: creditAccount,
        currencyCode: fx.currencyCode,
        amount,
        context: `سند صرف العميل ${voucherNumber}`,
      });
      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `سند صرف عميل ${voucherNumber}`,
        entryDate: paymentDate,
        sourceType: "customer_refund",
        sourceId: paymentId,
        isSystem: true,
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        lines: [
          {
            account_code: "1211",
            debit: baseAmount,
            partner_type: "customer",
            partner_id: input.customerId,
            memo: `صرف من رصيد العميل — سند ${voucherNumber}`,
            currency_code: fx.currencyCode,
            exchange_rate: fx.exchangeRate,
            original_debit: amount,
          },
          {
            account_code: creditAccount,
            credit: baseAmount,
            memo: `سند صرف عميل ${voucherNumber}`,
            currency_code: fx.currencyCode,
            exchange_rate: fx.exchangeRate,
            original_credit: amount,
          },
        ],
      });

      return { paymentId, voucherNumber, newBalance };
    });
  }

  /**
   * سند قبض من مورد — استرداد رصيد مدفوع له مقدمًا.
   *
   * الرصيد المدين للمورد (دفعنا له أكثر من مستحقاته) أصلٌ لنا عنده. الاسترداد:
   *   - دفتر المورد: حركة دائنة بالمبلغ (يقترب رصيده المدين من الصفر).
   *   - القيد: مدين الصندوق أو البنك المختار / دائن ذمم الموردين 2111 (طرف: المورد).
   *   - الرقم: من تسلسل سند القبض العام، لأنه قبض فعلي يدخل الخزينة.
   * الرصيد المتاح يُقرأ من دفتر المورد داخل قفل صفه، فلا يمكن استرداد أكثر منه،
   * ومشغّل قاعدة البيانات يعيد الفحص نفسه كخط دفاع ثانٍ.
   */
  async refundSupplierAdvance(
    session: ServerSession,
    input: RefundSupplierAdvanceDto,
  ): Promise<{
    refundId: string;
    voucherNumber: string;
    journalEntryId: string;
    newBalance: number;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);

      const supplier = await this.treasuryRepo.getSupplierForPayment(tx, input.supplierId);
      if (!supplier) {
        throw new NotFoundError("المورد المحدد غير موجود");
      }
      if (supplier.is_system || supplier.system_key === "CASH_SUPPLIER") {
        throw new BusinessRuleError(
          "لا يمكن استرداد رصيد من المورد النقدي؛ المورد النقدي لا يحمل رصيدًا",
        );
      }

      const amount = round2(input.amount);
      const balanceBefore = await this.treasuryRepo.supplierLedgerBalance(tx, input.supplierId);
      const availableAdvance = Math.max(0, round2(-balanceBefore));
      if (availableAdvance <= 0) {
        throw new BusinessRuleError("لا يوجد رصيد مدفوع مقدمًا لدى هذا المورد لاسترداده");
      }
      if (amount > availableAdvance + 0.001) {
        throw new BusinessRuleError(
          `مبلغ الاسترداد (${amount}) يتجاوز الرصيد المدفوع مقدمًا لدى المورد (${availableAdvance})`,
        );
      }

      const rawMethod = (input.paymentMethodId || input.paymentMethod || "cash").trim() || "cash";
      if (rawMethod === "cheque" || input.paymentMethod === "cheque") {
        throw new BusinessRuleError(
          "استرداد رصيد المورد يكون نقدًا أو تحويلًا بنكيًا أو محفظة؛ الشيكات تُسجّل من سجل الشيكات",
        );
      }
      const method = await resolveWritablePaymentMethod(tx, rawMethod, "purchases");
      assertNotCreditTender(method, "سند استرداد المورد");
      if (method === "cheque") {
        throw new BusinessRuleError(
          "استرداد رصيد المورد يكون نقدًا أو تحويلًا بنكيًا أو محفظة؛ الشيكات تُسجّل من سجل الشيكات",
        );
      }
      if (input.cashboxId && input.bankAccountId) {
        throw new BusinessRuleError("اختر وعاءً ماليًا واحدًا: صندوقًا أو حسابًا بنكيًا");
      }

      const refundDate = input.refundDate ?? businessTodayKey();
      // Y8: العملة صريحة. جدول supplier_refunds لا يحمل أعمدة عملة بعد، والرصيد
      // المقدم يُقاس بالأساسي؛ لذا يُقبل الاسترداد بالعملة الأساسية فقط حتى يُضاف
      // عقد العملة لهذا الجدول (طلب عقد لموسى) — بدل تسجيل دولارات كريالات بصمت.
      const refundFx = await this.resolveTreasuryCurrency(tx, {
        currencyCode: input.currencyCode ?? null,
        exchangeRate: input.exchangeRate ?? null,
        date: refundDate,
        companyId: resolveCompanyContext(session).companyId,
        context: "سند استرداد المورد",
      });
      if (refundFx.currencyCode !== refundFx.baseCurrencyCode) {
        throw new BusinessRuleError(
          `استرداد رصيد المورد يُسجَّل حالياً بالعملة الأساسية ${refundFx.baseCurrencyCode} فقط`,
        );
      }
      await this.assertVesselCurrency(tx, {
        currencyCode: refundFx.currencyCode,
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
      });
      // يتأكد من الوعاء وحسابه المحاسبي قبل حجز رقم السند.
      const debitAccount = await this.resolveVesselAccount(tx, {
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
        paymentMethodId: input.paymentMethodId,
        method,
      });

      const voucherNumber = await this.treasuryRepo.nextTreasuryReceiptVoucherNumber(tx);
      const balanceAfter = round2(balanceBefore + amount);
      const reference = input.reference?.trim() || null;
      const notes = input.notes?.trim() || null;

      const refundId = await this.treasuryRepo.insertSupplierRefund(tx, {
        supplierId: input.supplierId,
        voucherNumber,
        amount,
        refundDate,
        paymentMethod: method,
        paymentMethodId: input.paymentMethodId ?? null,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        reference,
        notes,
        balanceBefore,
        balanceAfter,
        createdBy: session.userId,
      });

      const ledgerNote = [
        notes,
        reference ? `مرجع: ${reference}` : null,
        `سند قبض استرداد من مورد رقم: ${voucherNumber}`,
      ]
        .filter(Boolean)
        .join(" — ");
      await this.treasuryRepo.insertSupplierLedgerRefund(tx, {
        supplierId: input.supplierId,
        refundId,
        amount,
        notes: ledgerNote,
        createdBy: session.userId,
        refundDate,
      });

      const newBalance = await this.treasuryRepo.recalculateSupplierBalance(tx, input.supplierId);
      this.cacheService.delete("catalog:suppliers");

      const { entryId } = await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `سند قبض ${voucherNumber} — استرداد دفعة مقدمة من المورد ${supplier.name}`,
        entryDate: refundDate,
        sourceType: "supplier_refund",
        sourceId: refundId,
        isSystem: true,
        lines: [
          {
            account_code: debitAccount,
            debit: amount,
            memo: `قبض استرداد من المورد — سند ${voucherNumber}`,
            currency_code: refundFx.currencyCode,
            exchange_rate: 1,
            original_debit: amount,
          },
          {
            account_code: "2111",
            credit: amount,
            partner_type: "supplier",
            partner_id: input.supplierId,
            memo: `استرداد دفعة مقدمة من المورد — سند ${voucherNumber}`,
            currency_code: refundFx.currencyCode,
            exchange_rate: 1,
            original_credit: amount,
          },
        ],
      });
      await this.treasuryRepo.setSupplierRefundJournal(tx, refundId, entryId);

      return { refundId, voucherNumber, journalEntryId: entryId, newBalance };
    });
  }

  /**
   * تسجيل دفعة مقدمة من عميل (Customer Advance Payment)
   *
   * تقوم بتوزيع المبلغ تلقائياً على أقدم الفواتير المفتوحة أولاً ثم تعجز البقية كدفعة مقدمة،
   * وتنشئ قيداً محاسبياً متوازناً في نفس العملية.
   */
  async recordCustomerAdvancePayment(
    session: ServerSession,
    input: RecordCustomerAdvancePaymentDto,
  ): Promise<{ paymentId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);
      await this.treasuryRepo.customerBalanceLock(tx, input.customerId);

      const todayStr = businessTodayKey();
      const paymentDate = input.paymentDate ?? todayStr;
      const methodId = input.paymentMethodId ?? input.method;
      const fx = await this.resolveTreasuryCurrency(tx, {
        currencyCode: input.currencyCode ?? null,
        exchangeRate: input.exchangeRate ?? null,
        date: paymentDate,
        companyId: resolveCompanyContext(session).companyId,
      });
      // Y6: المبلغ الأصلي يُقرَّب بمنازل عملته (JPY بلا كسور)، والمقابل بالأساسي بمنزلتين.
      input = { ...input, amount: await new CurrencyPrecision(tx).round(input.amount, fx.currencyCode) };
      const baseAmount = round2(input.amount * fx.exchangeRate);
      await this.assertVesselCurrency(tx, {
        currencyCode: fx.currencyCode,
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
      });

      const paymentId = await this.treasuryRepo.insertCustomerPayment(tx, {
        customerId: input.customerId,
        invoiceId: null,
        amount: baseAmount,
        paymentMethod: input.method,
        paymentDate,
        notes: input.note?.trim() || "دفعة مقدمة",
        receiptNumber: await this.treasuryRepo.nextCustomerReceiptNumber(tx),
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        paymentMethodId: methodId,
        paymentReference: input.paymentReference ?? null,
        status: "COMPLETED",
        createdBy: session.userId,
        transactionType: "advance",
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        originalAmount: input.amount,
      });

      // ─── تسديد وتخصيص أي فواتير مفتوحة للعميل أولاً ثم إبقاء البقية كدفعة مقدمة ───
      // الدفعة المقدمة قد تلاحظ فواتير مفتوحة؛ نخصمها بنفس نموذج FX (لكل تخصيص فارق خاص).
      const advanceFxContext = this.makeAllocationFxContext({
        kind: "sales",
        paymentCurrency: fx.currencyCode,
        paymentRate: fx.exchangeRate,
        baseCurrency: fx.baseCurrencyCode,
        date: paymentDate,
        companyId: resolveCompanyContext(session).companyId,
      });
      const advanceSettlement = await this.allocateCustomerPayment(tx, session, {
        customerId: input.customerId,
        paymentId,
        amount: baseAmount,
        invoiceId: null,
        strictInvoice: false,
        fxContext: advanceFxContext,
      });
      const advanceAllocs = advanceSettlement.allocations;
      const advanceArBase = round2(advanceAllocs.reduce((s, a) => s + a.amount, 0));
      const advanceSurplusBase = round2(Math.max(0, advanceSettlement.surplus));

      await this.treasuryRepo.insertCustomerLedgerPayment(tx, {
        customerId: input.customerId,
        amount: baseAmount,
        referenceId: paymentId,
        notes: input.note?.trim() || "دفعة مقدمة",
        paymentMethodId: methodId,
        createdAt: paymentDate,
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        originalAmount: input.amount,
      });

      await this.treasuryRepo.recalculateCustomerBalance(tx, input.customerId);
      this.cacheService.delete("catalog:customers");

      // القيد المحاسبي للدفعة المقدمة:
      //   Dr النقد = baseAmount؛ Cr 1211 = Σ arBase للتخصيصات + الفائض المتبقي (دفعة مقدمة)
      //   + سطر ربح/خسارة لكل تخصيص على حدة.
      const debitAccount = await this.resolveVesselAccount(tx, {
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
        paymentMethodId: methodId,
        method: input.method,
      });
      const advanceLines: any[] = [
        {
          account_code: debitAccount,
          debit: baseAmount,
          currency_code: fx.currencyCode,
          exchange_rate: fx.exchangeRate,
          original_debit: input.amount,
          memo: "دفعة مقدمة من عميل",
        },
      ];
      for (const a of advanceAllocs) {
        advanceLines.push({
          account_code: "1211",
          credit: a.amount,
          currency_code: a.currencyCode,
          exchange_rate: a.invoiceRate,
          original_credit: a.invoiceForeign,
          partner_type: "customer",
          partner_id: input.customerId,
          memo: `سداد فاتورة ${a.invoiceNumber} — دفعة مقدمة`,
        });
      }
      if (advanceSurplusBase > 0) {
        advanceLines.push({
          account_code: "1211",
          credit: advanceSurplusBase,
          currency_code: fx.baseCurrencyCode,
          exchange_rate: 1,
          original_credit: advanceSurplusBase,
          partner_type: "customer",
          partner_id: input.customerId,
          memo: "تحصيل دفعة مقدمة",
        });
      }
      for (const a of advanceAllocs) {
        if (a.gainLoss === 0) continue;
        const amt = Math.abs(a.gainLoss);
        if (a.gainLoss > 0) {
          advanceLines.push({
            account_code: FX_GAIN_ACCOUNT_CODE,
            credit: amt,
            currency_code: fx.baseCurrencyCode,
            exchange_rate: 1,
            memo: `ربح فرق عملة محقق — فاتورة ${a.invoiceNumber} — دفعة مقدمة`,
          });
        } else {
          advanceLines.push({
            account_code: FX_LOSS_ACCOUNT_CODE,
            debit: amt,
            currency_code: fx.baseCurrencyCode,
            exchange_rate: 1,
            memo: `خسارة فرق عملة محققة — فاتورة ${a.invoiceNumber} — دفعة مقدمة`,
          });
        }
      }
      void advanceArBase;
      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `دفعة مقدمة من عميل`,
        entryDate: paymentDate,
        sourceType: "customer_advance_payment",
        sourceId: paymentId,
        isSystem: true,
        lines: advanceLines,
      });

      return { paymentId };
    });
  }

  /**
   * تحصيل مجزأ (Multi-tender Customer Payment) — يدعم تعدد طرق الدفع في سند واحد
   * مع توزيع تلقائي على أقدم الفواتير المفتوحة والتحقق من توازن الأقساط.
   */
  async recordCustomerPaymentSplits(
    session: ServerSession,
    input: RecordCustomerPaymentSplitsDto,
  ): Promise<{ paymentId: string; receiptNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);
      await this.treasuryRepo.customerBalanceLock(tx, input.customerId);

      if (!Array.isArray(input.splits) || input.splits.length < 2) {
        throw new BusinessRuleError("التحصيل المجزأ يتطلب وسيطين على الأقل");
      }

      const todayStr = businessTodayKey();
      const paymentDate = input.paymentDate ?? todayStr;
      const normalizedSplits = await Promise.all(
        input.splits.map(async (s) => {
          const fx = await this.resolveTreasuryCurrency(tx, {
            currencyCode: s.currencyCode ?? null,
            exchangeRate: s.exchangeRate ?? null,
            date: paymentDate,
            companyId: resolveCompanyContext(session).companyId,
          });
          await this.assertVesselCurrency(tx, {
            currencyCode: fx.currencyCode,
            cashboxId: s.cashboxId,
            bankAccountId: s.bankAccountId,
          });
          return {
            source: s,
            fx,
            originalAmount: s.amount,
            baseAmount: round2(s.amount * fx.exchangeRate),
          };
        }),
      );
      const baseTotal = round2(normalizedSplits.reduce((sum, s) => sum + s.baseAmount, 0));
      const total = baseTotal;
      if (Math.abs(total - input.amount) > 0.001) {
        throw new BusinessRuleError(
          `مبلغ التحصيل (${input.amount.toFixed(2)}) لا يتطابق مع مجموع الأقساط (${total.toFixed(2)})`,
        );
      }

      const receiptNumber = await this.treasuryRepo.nextCustomerReceiptNumber(tx);

      let lastId = "";
      const paymentGroupId = randomUUID();
      const paymentIds: string[] = [];
      const postedSplits: Array<any> = [];
      for (const normalized of normalizedSplits) {
        const s = normalized.source;
        const method = s.methodId ?? s.method ?? "cash";
        const paymentId = await this.treasuryRepo.insertCustomerPayment(tx, {
          customerId: input.customerId,
          invoiceId: input.invoiceId ?? null,
          amount: normalized.baseAmount,
          paymentMethod: method,
          paymentDate,
          notes: [input.note?.trim(), s.reference?.trim()].filter(Boolean).join(" — ") || null,
          receiptNumber,
          cashboxId: s.cashboxId ?? null,
          bankAccountId: s.bankAccountId ?? null,
          paymentMethodId: s.paymentMethodId ?? method,
          paymentReference: s.reference ?? null,
          status: "COMPLETED",
          createdBy: session.userId,
          currencyCode: normalized.fx.currencyCode,
          exchangeRate: normalized.fx.exchangeRate,
          originalAmount: normalized.originalAmount,
          paymentGroupId,
        });
        lastId = paymentId;
        paymentIds.push(paymentId);

        // Keep every invoice allocation attached to the tender payment that
        // funded it; allocating the receipt total to lastId can exceed that row.
        // الميزانية = كامل مبلغ هذا القسط بالأساسية، والفرق يُحسب لكل تخصيص على حدة.
        const tickFxContext = this.makeAllocationFxContext({
          kind: "sales",
          paymentCurrency: normalized.fx.currencyCode,
          paymentRate: normalized.fx.exchangeRate,
          baseCurrency: normalized.fx.baseCurrencyCode,
          date: paymentDate,
          companyId: resolveCompanyContext(session).companyId,
        });
        const settlement = await this.allocateCustomerPayment(tx, session, {
          customerId: input.customerId,
          paymentId,
          amount: normalized.baseAmount,
          invoiceId: input.invoiceId ?? null,
          strictInvoice: false,
          fxContext: tickFxContext,
        });
        const allocatedAr = round2(
          settlement.allocations.reduce((sum, a) => sum + a.amount, 0),
        );
        const splitGainLoss = round2(
          settlement.allocations.reduce((sum, a) => sum + a.gainLoss, 0),
        );
        const surplusBase = round2(Math.max(0, settlement.surplus));
        postedSplits.push({
          source: s,
          fx: normalized.fx,
          baseAmount: normalized.baseAmount,
          originalAmount: normalized.originalAmount,
          arAmount: round2(allocatedAr + surplusBase),
          gainLoss: splitGainLoss,
          allocations: settlement.allocations,
          surplusBase,
        });
        await this.treasuryRepo.insertCustomerLedgerPayment(tx, {
          customerId: input.customerId,
          amount: round2(allocatedAr + surplusBase),
          referenceId: paymentId,
          notes: input.note?.trim() || "دفعة عميل (دفع مجزأ)",
          paymentMethodId: s.paymentMethodId ?? method,
          createdAt: paymentDate,
          currencyCode: normalized.fx.currencyCode,
          exchangeRate: normalized.fx.exchangeRate,
          originalAmount: round2((allocatedAr + surplusBase) / normalized.fx.exchangeRate),
        });
      }

      await this.treasuryRepo.recalculateCustomerBalance(tx, input.customerId);
      this.cacheService.delete("catalog:customers");

      // القيد المحاسبي المتوازن: Dr الوعاء لكل قسط / Cr ذمم العملاء 1211 لكل تخصيص
      // + سطر ربح/خسارة لكل تخصيص على حدة + الفائض غير المخصص (دفعة مقدمة).
      const lines = (
        await Promise.all(
          postedSplits.map(
            async ({
              source: s,
              fx,
              baseAmount,
              originalAmount,
              arAmount,
              gainLoss,
              allocations,
              surplusBase,
            }) => {
              const splitMethod = s.paymentMethodId ?? s.methodId ?? s.method;
              const accountCode = await this.resolveVesselAccount(tx, {
                cashboxId: s.cashboxId,
                bankAccountId: s.bankAccountId,
                paymentMethodId: s.paymentMethodId,
                method: splitMethod,
              });
              const lines: any[] = [
                {
                  account_code: accountCode,
                  debit: baseAmount,
                  currency_code: fx.currencyCode,
                  exchange_rate: fx.exchangeRate,
                  original_debit: originalAmount,
                  memo: `تحصيل مجزأ ${receiptNumber}`,
                },
              ];
              // ذمم العملاء لكل تخصيص بسعر فاتورته.
              for (const a of (allocations ?? []) as any[]) {
                lines.push({
                  account_code: "1211",
                  credit: a.amount,
                  partner_type: "customer",
                  partner_id: input.customerId,
                  currency_code: a.currencyCode,
                  exchange_rate: a.invoiceRate,
                  original_credit: a.invoiceForeign,
                  memo: `سداد فاتورة ${a.invoiceNumber} — قبض مجزأ ${receiptNumber}`,
                });
                if (a.gainLoss !== 0) {
                  const amt = Math.abs(a.gainLoss);
                  if (a.gainLoss > 0) {
                    lines.push({
                      account_code: FX_GAIN_ACCOUNT_CODE,
                      credit: amt,
                      currency_code: fx.baseCurrencyCode,
                      exchange_rate: 1,
                      memo: `ربح فرق عملة محقق — فاتورة ${a.invoiceNumber} — قبض مجزأ ${receiptNumber}`,
                    });
                  } else {
                    lines.push({
                      account_code: FX_LOSS_ACCOUNT_CODE,
                      debit: amt,
                      currency_code: fx.baseCurrencyCode,
                      exchange_rate: 1,
                      memo: `خسارة فرق عملة محققة — فاتورة ${a.invoiceNumber} — قبض مجزأ ${receiptNumber}`,
                    });
                  }
                }
              }
              // الفائض غير المخصص (دفعة مقدمة) بالأساسية.
              if ((surplusBase ?? 0) > 0) {
                lines.push({
                  account_code: "1211",
                  credit: surplusBase,
                  partner_type: "customer",
                  partner_id: input.customerId,
                  currency_code: fx.baseCurrencyCode,
                  exchange_rate: 1,
                  original_credit: surplusBase,
                  memo: `فائض دائن للعميل — قبض مجزأ ${receiptNumber}`,
                });
              }
              return lines;
            },
          ),
        )
      ).flat();
      const journalResult = await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `سند قبض مجزأ ${receiptNumber}`,
        entryDate: paymentDate,
        sourceType: "customer_payment_split",
        sourceId: paymentGroupId,
        isSystem: true,
        lines,
      });
      if (journalResult?.entryId && paymentIds.length > 0) {
        await tx.query(
          `UPDATE public.customer_payments
              SET journal_entry_id = $2::uuid
            WHERE payment_group_id = $1::uuid`,
          [paymentGroupId, journalResult.entryId],
        );
      }

      return { paymentId: lastId, receiptNumber };
    });
  }

  /**
   * تسجيل سند صرف لمورد (Supplier Payment Voucher)
   */
  async recordSupplierPayment(
    session: ServerSession,
    input: RecordSupplierPaymentDto,
  ): Promise<{
    paymentId: string;
    voucherNumber: string;
    journalEntryId: string;
    newBalance: number;
  }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);

      const supplier = await this.treasuryRepo.getSupplierForPayment(tx, input.supplierId);
      if (!supplier) {
        throw new NotFoundError("المورد المحدد غير موجود");
      }
      if (
        supplier.is_system ||
        supplier.system_key === "CASH_SUPPLIER" ||
        supplier.name === "مورد نقدي" ||
        supplier.name.toLowerCase() === "cash supplier"
      ) {
        throw new BusinessRuleError(
          "لا يمكن إصدار سند صرف للمورد النقدي؛ المورد النقدي مشترياته نقدية وفورية دائمًا ورصيده صفر ولا يحمل ذممًا دائنة",
        );
      }

      const todayStr = businessTodayKey();
      const paymentDate = input.paymentDate ?? todayStr;
      const voucherNumber = await this.treasuryRepo.nextSupplierVoucherNumber(tx);

      // العملة: input.amount بعملة السند (افتراضي الأساسية). نحوّل للأساسي للقياس.
      const fx = await this.resolveTreasuryCurrency(tx, {
        currencyCode: input.currencyCode ?? null,
        exchangeRate: input.exchangeRate ?? null,
        date: paymentDate,
        companyId: resolveCompanyContext(session).companyId,
      });
      // Y6: المبلغ الأصلي يُقرَّب بمنازل عملته (JPY بلا كسور)، والمقابل بالأساسي بمنزلتين.
      input = { ...input, amount: await new CurrencyPrecision(tx).round(input.amount, fx.currencyCode) };
      const baseAmount = round2(input.amount * fx.exchangeRate);

      await this.assertVesselCurrency(tx, {
        currencyCode: fx.currencyCode,
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
      });

      const paymentId = await this.treasuryRepo.insertSupplierPayment(tx, {
        supplierId: input.supplierId,
        amount: baseAmount,
        paymentDate,
        paymentMethod: input.paymentMethod ?? "cash",
        notes: input.notes ?? null,
        voucherNumber,
        dueDate: input.dueDate ?? null,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        createdBy: session.userId,
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        originalAmount: input.amount,
      });

      // ─── تخصيص الدفعة على فواتير المشتريات (المحددة ثم FIFO) وحساب فرق العملة لكل تخصيص ───
      const fxContext = this.makeAllocationFxContext({
        kind: "purchase",
        paymentCurrency: fx.currencyCode,
        paymentRate: fx.exchangeRate,
        baseCurrency: fx.baseCurrencyCode,
        date: paymentDate,
        companyId: resolveCompanyContext(session).companyId,
      });
      const { allocations: allocatedInvoices, surplus: surplusCashBase } =
        await this.allocateSupplierPayment(tx, session, {
          supplierId: input.supplierId,
          paymentId,
          amount: baseAmount,
          invoiceId: input.invoiceId ?? null,
          fxContext,
        });
      const totalApBase = round2(
        allocatedInvoices.reduce((sum, a) => sum + a.amount, 0),
      );
      const supplierCreditBase = round2(totalApBase + surplusCashBase);

      const allocationDesc =
        allocatedInvoices.length > 0
          ? ` (سداد: ${allocatedInvoices.map((a) => `#${a.invoiceNumber}`).join(", ")})`
          : "";
      const surplusDesc =
        surplusCashBase > 0 ? ` [دفعة مقدمة للمورد: ${surplusCashBase}]` : "";
      const ledgerNotes = [
        input.notes?.trim() || null,
        `سند صرف مورد رقم: ${voucherNumber}${allocationDesc}${surplusDesc}`,
      ]
        .filter(Boolean)
        .join(" — ");

      // Y4: دفتر المورد يحمل عملة السند وسعره ومبلغه الأصلي.
      await this.treasuryRepo.insertSupplierLedgerPayment(tx, {
        supplierId: input.supplierId,
        amount: supplierCreditBase,
        referenceId: paymentId,
        notes: ledgerNotes,
        createdBy: session.userId,
        createdAt: paymentDate,
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        originalAmount: input.amount,
      });

      const newBalance = await this.treasuryRepo.debitSupplierBalance(
        tx,
        input.supplierId,
        supplierCreditBase,
      );
      this.cacheService.delete("catalog:suppliers");

      // القيد المحاسبي:
      //   Cr الخزينة = baseAmount (سعر الدفع)
      //   Dr ذمم الموردين 2111 = Σ arBase لكل تخصيص + الفائض (دفعة مقدمة)
      //   + سطر ربح (4913) أو خسارة (5711) لكل تخصيص على حدة.
      //   الإشارة من منظور المشتري (المورد):
      //     gainLoss = نقد − ذمة. gainLoss>0 ⇒ دفعنا أكثر مما سُجل ⇒ خسارة (مدين 5711).
      //     gainLoss<0 ⇒ دفعنا أقل ⇒ ربح (دائن 4913).
      const creditAccount = await this.resolveVesselAccount(tx, {
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
        method: input.paymentMethod,
      });
      // Y7: لا يُصرف من الوعاء أكثر من رصيده بعملة السند.
      await this.assertSufficientVesselBalance(tx, session, {
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
        accountCode: creditAccount,
        currencyCode: fx.currencyCode,
        amount: input.amount,
        context: `سند صرف المورد ${voucherNumber}`,
      });
      const supplierJournalLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string | null;
        partner_type?: string | null;
        partner_id?: string | null;
        currency_code?: string | null;
        exchange_rate?: number | null;
        original_debit?: number | null;
        original_credit?: number | null;
      }> = [
        {
          account_code: creditAccount,
          credit: baseAmount,
          memo: `صرف من الخزينة سند ${voucherNumber}`,
          currency_code: fx.currencyCode,
          exchange_rate: fx.exchangeRate,
          original_credit: input.amount,
        },
      ];
      for (const a of allocatedInvoices) {
        supplierJournalLines.push({
          account_code: "2111",
          debit: a.amount,
          partner_type: "supplier",
          partner_id: input.supplierId,
          memo: `سداد فاتورة ${a.invoiceNumber} — سند صرف مورد ${voucherNumber}`,
          currency_code: a.currencyCode,
          exchange_rate: a.invoiceRate,
          original_debit: a.invoiceForeign,
        });
      }
      if (surplusCashBase > 0) {
        supplierJournalLines.push({
          account_code: "2111",
          debit: surplusCashBase,
          partner_type: "supplier",
          partner_id: input.supplierId,
          memo: `دفعة مقدمة للمورد — سند ${voucherNumber}`,
          currency_code: fx.baseCurrencyCode,
          exchange_rate: 1,
          original_debit: surplusCashBase,
        });
      }
      for (const a of allocatedInvoices) {
        if (a.gainLoss === 0) continue;
        const amt = Math.abs(a.gainLoss);
        if (a.gainLoss > 0) {
          // دفعنا أكثر بالأساسي مما سُجل على المورد ⇒ خسارة.
          supplierJournalLines.push({
            account_code: FX_LOSS_ACCOUNT_CODE,
            debit: amt,
            memo: `خسارة فرق عملة محققة — فاتورة ${a.invoiceNumber} — سند صرف مورد ${voucherNumber}`,
            currency_code: fx.baseCurrencyCode,
            exchange_rate: 1,
          });
        } else {
          supplierJournalLines.push({
            account_code: FX_GAIN_ACCOUNT_CODE,
            credit: amt,
            memo: `ربح فرق عملة محقق — فاتورة ${a.invoiceNumber} — سند صرف مورد ${voucherNumber}`,
            currency_code: fx.baseCurrencyCode,
            exchange_rate: 1,
          });
        }
      }
      const { entryId } = await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `سند صرف مورد ${voucherNumber}`,
        entryDate: paymentDate,
        sourceType: "supplier_payment",
        sourceId: paymentId,
        isSystem: true,
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        lines: supplierJournalLines,
      });
      await tx.query(
        "UPDATE public.supplier_payments SET journal_entry_id = $2::uuid WHERE id = $1::uuid",
        [paymentId, entryId],
      );

      return {
        paymentId,
        voucherNumber,
        journalEntryId: entryId,
        newBalance,
      };
    });
  }

  /**
   * تحصيل شيك بنكي (Clear Cheque)
   */
  async clearCheque(session: ServerSession, input: ClearChequeDto): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);

      const cheque = await this.treasuryRepo.lockChequeById(tx, input.chequeId);
      if (!cheque) throw new NotFoundError("cheque", input.chequeId);
      if (!["RECEIVED", "UNDER_COLLECTION"].includes(cheque.status)) {
        throw new BusinessRuleError(`لا يمكن تحصيل شيك حالته الحالية: ${cheque.status}`);
      }

      // حساب البنك الفعلي الذي أُودع فيه الشيك (لا نعتمد الكود العام 1111).
      const clearingAccountCode = await this.bankAccountCode(tx, input.clearingBankAccountId);
      if (!clearingAccountCode) {
        throw new BusinessRuleError(
          "الحساب البنكي المختار لتحصيل الشيك غير نشط أو غير مربوط بحساب محاسبي قابل للترحيل",
        );
      }

      // قيد تحصيل الشيك: Dr البنك الفعلي / Cr شيكات تحت التحصيل 1221
      // Y4: بعملة الشيك وسعره المجمّد؛ شيك بالدولار لا يُودع في حساب بالريال.
      const chq = await this.chequeCurrency(tx, cheque);
      await this.assertVesselCurrency(tx, {
        currencyCode: chq.currencyCode,
        bankAccountId: input.clearingBankAccountId,
      });
      const amount = chq.baseAmount;
      const todayStr = businessTodayKey();
      const { entryId } = await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `تحصيل شيك رقم ${cheque.cheque_number}`,
        entryDate: input.clearedDate ?? todayStr,
        sourceType: "cheque_clear",
        sourceId: input.chequeId,
        isSystem: true,
        currencyCode: chq.currencyCode,
        exchangeRate: chq.exchangeRate,
        lines: [
          {
            account_code: clearingAccountCode,
            debit: amount,
            memo: `إيداع شيك ${cheque.cheque_number} في البنك`,
            currency_code: chq.currencyCode,
            exchange_rate: chq.exchangeRate,
            original_debit: chq.originalAmount,
          },
          {
            account_code: "1221",
            credit: amount,
            memo: `تسوية أوراق قبض شيك ${cheque.cheque_number}`,
            currency_code: chq.currencyCode,
            exchange_rate: chq.exchangeRate,
            original_credit: chq.originalAmount,
          },
        ],
      });

      await this.treasuryRepo.updateChequeStatus(
        tx,
        input.chequeId,
        "CLEARED",
        input.clearedDate || null,
        input.clearingBankAccountId,
        entryId,
      );

      return { ok: true };
    });
  }

  /**
   * ارتداد شيك (Bounce Cheque)
   *
   * يُلغي أثر الشيك على الفاتورة/السند والذمة والأستاذ العام:
   *   - إن كان الشيك مرتبطاً بسند قبض (payment_id): تُعكس تخصيصات السند
   *     (تُخفّض paid وتُحدّث payment_status لكل فاتورة) ويُعكس أثر السند على
   *     دفتر العميل والقيد المحاسبي.
   *   - إن كان الشيك قديماً مرتبطاً بفاتورة فقط (invoice_id): يُخفَّض paid
   *     للفاتورة ويُحدّث payment_status.
   */
  async bounceCheque(session: ServerSession, input: BounceChequeDto): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);

      const cheque = await this.treasuryRepo.lockChequeById(tx, input.chequeId);
      if (!cheque) throw new NotFoundError("cheque", input.chequeId);
      // يُقبل الارتداد للشيك المعلّق أو المحصّل (ارتداد بعد الإيداع/التحصيل).
      if (!["RECEIVED", "UNDER_COLLECTION", "CLEARED"].includes(cheque.status)) {
        throw new BusinessRuleError(`لا يمكن ارتداد شيك حالته الحالية: ${cheque.status}`);
      }
      const wasCleared = cheque.status === "CLEARED";

      const chq = await this.chequeCurrency(tx, cheque);
      const amount = chq.baseAmount;
      const reason = input.reason?.trim() || "ارتداد";
      const todayStr = businessTodayKey();

      // 1) عكس التخصيصات وتحديث المسدد وحالة السداد على الفواتير.
      if (cheque.payment_id) {
        await this.treasuryRepo.lockAllocatedInvoices(tx, "customer", cheque.payment_id);
        await this.treasuryRepo.reverseCustomerPaymentAllocations(tx, cheque.payment_id);
        await tx.query(
          `UPDATE public.customer_payments
              SET note = coalesce(nullif(btrim(note), ''), '') || ' | ارتداد شيك: ' || $2,
                  updated_at = now()
            WHERE id = $1::uuid`,
          [cheque.payment_id, reason],
        );
      } else if (cheque.invoice_id) {
        await tx.query(`SELECT id FROM public.sales_invoices WHERE id = $1::uuid FOR UPDATE`, [
          cheque.invoice_id,
        ]);
        const { rows } = await tx.query<{ paid: string; invoice_number: string }>(
          `UPDATE public.sales_invoices
              SET paid = greatest(round(paid - $2::numeric, 2), 0),
                  payment_status = public.derive_payment_status(
                    greatest(round(paid - $2::numeric, 2), 0), total),
                  updated_at = now()
            WHERE id = $1::uuid
            RETURNING paid::text, invoice_number`,
          [cheque.invoice_id, String(amount)],
        );
        if (!rows[0] || Number(rows[0].paid) < -0.005) {
          throw new BusinessRuleError(
            `تعذر عكس أثر الشيك على الفاتورة ${rows[0]?.invoice_number ?? cheque.invoice_id}: المسدد أقل من مبلغ الشيك`,
          );
        }
      }

      await this.treasuryRepo.updateChequeStatus(tx, input.chequeId, "BOUNCED");

      // 2) عكس أثر السداد على دفتر العميل (إعادة المبلغ إلى ذمته).
      if (cheque.customer_id) {
        if (cheque.payment_id) {
          // إلغاء صافي أثر السند في دفتر العميل (قد يختلف عن مبلغ الشيك عند وجود فائض/فرق عملة).
          const { rows: netRows } = await tx.query<{ net: string }>(
            `SELECT coalesce(round(sum(credit - debit), 2), 0)::text AS net
               FROM public.customer_ledger
              WHERE customer_id = $1::uuid
                AND reference_type = 'customer_payment'
                AND reference_id = $2::uuid`,
            [cheque.customer_id, cheque.payment_id],
          );
          const netCredit = Number(netRows[0]?.net ?? 0);
          if (Math.abs(netCredit) >= 0.005) {
            await tx.query(
              `INSERT INTO public.customer_ledger
                 (customer_id, entry_type, reference_type, reference_id, note, occurred_at,
                  debit, credit, source_key, currency_code, exchange_rate, original_amount)
               VALUES ($1::uuid, 'adjustment', 'customer_payment', $2::uuid, $3,
                       coalesce($4::timestamptz, now()),
                       CASE WHEN $5::numeric > 0 THEN $5::numeric ELSE 0 END,
                       CASE WHEN $5::numeric < 0 THEN -$5::numeric ELSE 0 END,
                       $6, $7::char(3), $8::numeric, $9::numeric)`,
              [
                cheque.customer_id,
                cheque.payment_id,
                `ارتداد شيك رقم: ${cheque.cheque_number} — ${reason}`,
                resolveBusinessTimestamp(todayStr),
                String(netCredit),
                `cheque_bounce:${cheque.id}`,
                // Y4: الارتداد يحمل عملة الشيك ومبلغه الأصلي.
                chq.currencyCode,
                String(chq.exchangeRate),
                String(chq.originalAmount),
              ],
            );
          }
        } else {
          await this.treasuryRepo.insertCustomerLedgerPayment(tx, {
            customerId: cheque.customer_id,
            amount: -amount, // سالب لإلغاء أثر السداد
            referenceId: cheque.id,
            notes: `ارتداد شيك رقم: ${cheque.cheque_number} — ${reason}`,
            currencyCode: chq.currencyCode,
            exchangeRate: chq.exchangeRate,
            originalAmount: chq.originalAmount,
          });
        }
        await this.treasuryRepo.recalculateCustomerBalance(tx, cheque.customer_id);
        this.cacheService.delete("catalog:customers");
      }

      // 3) قيد الارتداد:
      //    - شيك معلّق: Dr ذمم العملاء 1211 / Cr شيكات برسم التحصيل 1221
      //    - شيك محصّل: Dr ذمم العملاء 1211 / Cr حساب البنك الذي أُودع فيه (عكس التحصيل)
      let contraAccount = "1221";
      if (wasCleared) {
        contraAccount = (await this.bankAccountCode(tx, cheque.clearing_bank_account_id)) || "1111";
      }
      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `ارتداد شيك رقم ${cheque.cheque_number} — ${reason}`,
        entryDate: todayStr,
        sourceType: "cheque_bounce",
        sourceId: input.chequeId,
        isSystem: true,
        currencyCode: chq.currencyCode,
        exchangeRate: chq.exchangeRate,
        lines: [
          {
            account_code: "1211",
            debit: amount,
            partner_type: "customer",
            partner_id: cheque.customer_id ?? null,
            memo: `إعادة قيد شيك مرتد ${cheque.cheque_number} على ذمة العميل`,
            currency_code: chq.currencyCode,
            exchange_rate: chq.exchangeRate,
            original_debit: chq.originalAmount,
          },
          {
            account_code: contraAccount,
            credit: amount,
            currency_code: chq.currencyCode,
            exchange_rate: chq.exchangeRate,
            original_credit: chq.originalAmount,
            memo: wasCleared
              ? `إلغاء تحصيل شيك مرتد ${cheque.cheque_number} من البنك`
              : `إلغاء ورقة قبض شيك مرتد ${cheque.cheque_number}`,
          },
        ],
      });

      return { ok: true };
    });
  }

  /**
   * إعادة احتساب رصيد العميل
   */
  async recalculateCustomerBalance(
    session: ServerSession,
    input: RecalcCustomerBalanceDto,
  ): Promise<{ customerId: string; balance: number }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);
      await this.treasuryRepo.customerBalanceLock(tx, input.customerId);
      const balance = await this.treasuryRepo.recalculateCustomerBalance(
        tx,
        input.customerId,
        input.reason ?? null,
      );
      this.cacheService.delete("catalog:customers");
      return { customerId: input.customerId, balance };
    });
  }

  /* ================= التحويلات المالية بين الأوعية ================= */

  /**
   * تحويل مالي بين وعاءين (صندوق ↔ بنك ↔ محفظة) بمستند مرقّم مركزياً.
   * القيد: مدين حساب الوعاء الوجهة / دائن حساب الوعاء المصدر.
   */
  async recordTreasuryTransfer(
    session: ServerSession,
    input: RecordTreasuryTransferDto,
  ): Promise<{ transferId: string; transferNumber: string; journalEntryId: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);

      const prec = new CurrencyPrecision(tx);
      const companyId = resolveCompanyContext(session).companyId;

      const vessel = async (cashboxId?: string | null, bankAccountId?: string | null) => {
        if (cashboxId) {
          if (!(await this.isCashboxActive(tx, cashboxId))) {
            throw new BusinessRuleError("الصندوق المحدد غير موجود أو غير نشط");
          }
          const code = await this.cashboxAccountCode(tx, cashboxId);
          if (!code) throw new BusinessRuleError("الصندوق المحدد غير مربوط بحساب في شجرة الحسابات");
          return code;
        }
        if (bankAccountId) {
          if (!(await this.isBankAccountActive(tx, bankAccountId))) {
            throw new BusinessRuleError("الحساب البنكي / المحفظة المحددة غير موجودة أو غير نشطة");
          }
          const code = await this.bankAccountCode(tx, bankAccountId);
          if (!code) {
            throw new BusinessRuleError(
              "الحساب البنكي / المحفظة غير مربوطة بحساب في شجرة الحسابات",
            );
          }
          return code;
        }
        throw new BusinessRuleError("يجب تحديد الوعاء المالي");
      };

      // Y8: عملة كل طرف إلزامية صراحةً — الصندوق متعدد العملات فلا تُستنتج منه.
      const fromCurrency = requireExplicitCurrency(input.fromCurrencyCode, "عملة المصدر في التحويل");
      const toCurrency = requireExplicitCurrency(input.toCurrencyCode, "عملة الوجهة في التحويل");
      const isExchange = fromCurrency !== toCurrency;

      const sameVessel = Boolean(
        (input.fromCashboxId && input.fromCashboxId === input.toCashboxId) ||
          (input.fromBankAccountId && input.fromBankAccountId === input.toBankAccountId),
      );
      if (sameVessel && !isExchange) {
        throw new BusinessRuleError("لا يمكن التحويل إلى نفس الوعاء المالي بنفس العملة");
      }

      const fromCode = await vessel(input.fromCashboxId, input.fromBankAccountId);
      const toCode = await vessel(input.toCashboxId, input.toBankAccountId);
      // Y2: الصرافة داخل الوعاء نفسه (النموذج B) مسموحة: سطران على الحساب نفسه بعملتين
      // مختلفتين + سطر فرق العملة. ويبقى الرفض لنفس العملة أو لوعاءين مختلفين على حساب واحد.
      if (fromCode === toCode && !(isExchange && sameVessel)) {
        throw new BusinessRuleError("الوعاءان مربوطان بنفس الحساب المحاسبي؛ لا أثر محاسبي للتحويل");
      }

      const transferDate = input.transferDate ?? businessTodayKey();
      const baseCurrency = await this.getBaseCurrency(tx);
      await this.assertVesselCurrency(tx, {
        currencyCode: fromCurrency,
        cashboxId: input.fromCashboxId,
        bankAccountId: input.fromBankAccountId,
      }).catch((e) => {
        throw new BusinessRuleError(`عملة المصدر: ${(e as Error).message}`);
      });
      await this.assertVesselCurrency(tx, {
        currencyCode: toCurrency,
        cashboxId: input.toCashboxId,
        bankAccountId: input.toBankAccountId,
      }).catch((e) => {
        throw new BusinessRuleError(`عملة الوجهة: ${(e as Error).message}`);
      });

      // سعر تحويل كل عملة إلى العملة الأساسية (1 إن كانت هي الأساسية).
      const rateCache = new Map<string, number>();
      const rateToBase = async (currency: string): Promise<number> => {
        if (currency === baseCurrency) return 1;
        const hit = rateCache.get(currency);
        if (hit !== undefined) return hit;
        if (!this.currencyService) {
          throw new BusinessRuleError("خدمة العملات غير متوفرة لهذه العملية");
        }
        const r = (
          await this.currencyService.resolveRateInner(tx, currency, baseCurrency, transferDate, companyId)
        ).rate;
        if (!(r > 0)) {
          throw new BusinessRuleError(`لا يوجد سعر صرف فعّال للعملة ${currency} في تاريخ التحويل`);
        }
        rateCache.set(currency, r);
        return r;
      };

      // Y6: كل مبلغ يُقرَّب بمنازل عملته، والمقابل بالأساسي بمنازل الأساسية.
      const fromAmount = await prec.round(Number(input.fromAmount ?? input.amount), fromCurrency);
      if (!(fromAmount > 0)) {
        throw new BusinessRuleError("مبلغ التحويل يجب أن يكون أكبر من صفر");
      }
      let toAmount = fromAmount;
      let exchangeRate = 1;
      if (isExchange) {
        if (input.toAmount != null) {
          toAmount = await prec.round(Number(input.toAmount), toCurrency);
        } else if (input.exchangeRate != null) {
          toAmount = await prec.round(fromAmount * Number(input.exchangeRate), toCurrency);
        } else {
          throw new BusinessRuleError(
            "تحويل الصرافة يتطلب مبلغ الوجهة (toAmount) أو سعر التحويل (exchangeRate)",
          );
        }
        if (!(toAmount > 0)) {
          throw new BusinessRuleError("مبلغ الوجهة في تحويل الصرافة يجب أن يكون أكبر من صفر");
        }
        // سعر الصرف المُدخل بين العملتين (للعرض): 1 من المصدر = exchangeRate من الوجهة.
        exchangeRate =
          input.exchangeRate != null
            ? Number(input.exchangeRate)
            : Math.round((toAmount / fromAmount) * 1e10) / 1e10;
      }
      const fromRateToBase = await rateToBase(fromCurrency);
      const toRateToBase = isExchange ? await rateToBase(toCurrency) : fromRateToBase;
      const fromBaseValue = await prec.round(fromAmount * fromRateToBase, baseCurrency);
      const toBaseValue = isExchange
        ? await prec.round(toAmount * toRateToBase, baseCurrency)
        : fromBaseValue;
      // فرق العملة (موجب=ربح، سالب=خسارة) = قيمة الوجهة بالأساسي − قيمة المصدر بالأساسي.
      const fxGainLossAmount = isExchange
        ? await prec.round(toBaseValue - fromBaseValue, baseCurrency)
        : 0;

      // ─── Y9: عمولة التحويل ───
      const feeBorneBy: "sender" | "receiver" | "third_party" = input.feeBorneBy ?? "sender";
      const rawFee = Number(input.feeAmount ?? 0);
      if (!Number.isFinite(rawFee) || rawFee < 0) {
        throw new BusinessRuleError("عمولة التحويل يجب أن تكون صفراً أو أكبر");
      }
      let feeAmount = 0;
      let feeCurrency: string | null = null;
      let feeRateToBase = 1;
      let feeBaseValue = 0;
      let feeAccountCode: string | null = null;
      if (rawFee > 0) {
        feeCurrency = requireExplicitCurrency(
          input.feeCurrencyCode ?? (feeBorneBy === "receiver" ? toCurrency : fromCurrency),
          "عملة عمولة التحويل",
        );
        feeAmount = await prec.round(rawFee, feeCurrency);
        if (feeBorneBy !== "third_party") {
          // العمولة تخرج من وعاء من يتحملها؛ البنك/المحفظة بعملة ثابتة.
          const side =
            feeBorneBy === "sender"
              ? { cashboxId: input.fromCashboxId, bankAccountId: input.fromBankAccountId }
              : { cashboxId: input.toCashboxId, bankAccountId: input.toBankAccountId };
          await this.assertVesselCurrency(tx, { currencyCode: feeCurrency, ...side }).catch((e) => {
            throw new BusinessRuleError(`عملة العمولة: ${(e as Error).message}`);
          });
          if (feeBorneBy === "receiver" && feeCurrency === toCurrency && feeAmount >= toAmount) {
            throw new BusinessRuleError("عمولة التحويل على المستلم لا يمكن أن تساوي المبلغ الوارد أو تتجاوزه");
          }
          feeRateToBase =
            feeCurrency === fromCurrency
              ? fromRateToBase
              : feeCurrency === toCurrency
                ? toRateToBase
                : await rateToBase(feeCurrency);
          feeBaseValue = await prec.round(feeAmount * feeRateToBase, baseCurrency);
          feeAccountCode = (input.feeAccountCode ?? DEFAULT_TRANSFER_FEE_ACCOUNT_CODE).trim();
          const { rows: feeAcc } = await tx.query(
            `SELECT code, account_type::text AS account_type
               FROM public.accounts
              WHERE code = $1 AND is_active AND is_postable`,
            [feeAccountCode],
          );
          if (!feeAcc?.[0]) {
            throw new BusinessRuleError(`حساب مصروف العمولة ${feeAccountCode} غير موجود أو غير قابل للترحيل`);
          }
          if (feeAcc[0].account_type && String(feeAcc[0].account_type).toUpperCase() !== "EXPENSE") {
            throw new BusinessRuleError(`حساب العمولة ${feeAccountCode} يجب أن يكون حساب مصروف`);
          }
        }
      }

      // ─── Y7: فحص كفاية الرصيد لكل (وعاء، عملة) مع قفل الصف ───
      const senderFeeSameCcy =
        feeBorneBy === "sender" && feeCurrency === fromCurrency ? feeAmount : 0;
      await this.assertSufficientVesselBalance(tx, session, {
        cashboxId: input.fromCashboxId,
        bankAccountId: input.fromBankAccountId,
        accountCode: fromCode,
        currencyCode: fromCurrency,
        amount: fromAmount + senderFeeSameCcy,
        context: "التحويل",
      });
      if (feeAmount > 0 && feeCurrency && feeBorneBy === "sender" && feeCurrency !== fromCurrency) {
        await this.assertSufficientVesselBalance(tx, session, {
          cashboxId: input.fromCashboxId,
          bankAccountId: input.fromBankAccountId,
          accountCode: fromCode,
          currencyCode: feeCurrency,
          amount: feeAmount,
          context: "عمولة التحويل",
        });
      }
      if (feeAmount > 0 && feeCurrency && feeBorneBy === "receiver" && feeCurrency !== toCurrency) {
        await this.assertSufficientVesselBalance(tx, session, {
          cashboxId: input.toCashboxId,
          bankAccountId: input.toBankAccountId,
          accountCode: toCode,
          currencyCode: feeCurrency,
          amount: feeAmount,
          context: "عمولة التحويل",
        });
      }

      const { rows: numRows } = await tx.query(
        "SELECT public.fn_next_treasury_transfer_number() AS n",
      );
      const transferNumber: string = numRows[0].n;

      // يُحفظ amount بالأساسي؛ وتُحفظ المبالغ الأصلية والعملات على طرفي التحويل والعمولة.
      const recordedAmount = toBaseValue;
      let rows: any[];
      try {
        ({ rows } = await tx.query(
          `INSERT INTO public.treasury_transfers
             (transfer_number, transfer_date, amount, from_cashbox_id, from_bank_account_id,
              to_cashbox_id, to_bank_account_id, reference, notes, created_by,
              from_currency_code, to_currency_code, from_amount, to_amount, exchange_rate,
              fx_gain_loss_amount, fee_amount, fee_currency_code, fee_borne_by)
           VALUES ($1, $2::date, $3, $4::uuid, $5::uuid, $6::uuid, $7::uuid, $8, $9, $10::uuid,
                   $11::char(3), $12::char(3), $13::numeric, $14::numeric, $15::numeric, $16::numeric,
                   $17::numeric, $18::char(3), $19)
           RETURNING id`,
          [
            transferNumber,
            transferDate,
            recordedAmount,
            input.fromCashboxId ?? null,
            input.fromBankAccountId ?? null,
            input.toCashboxId ?? null,
            input.toBankAccountId ?? null,
            this.clean(input.reference),
            this.clean(input.notes),
            session.userId,
            fromCurrency,
            toCurrency,
            fromAmount,
            toAmount,
            exchangeRate,
            fxGainLossAmount,
            feeAmount > 0 ? feeAmount : null,
            feeAmount > 0 ? feeCurrency : null,
            feeBorneBy,
          ],
        ));
      } catch (e: any) {
        if (sameVessel && String(e?.constraint ?? e?.message ?? "").includes("distinct_vessels")) {
          throw new BusinessRuleError(
            "الصرافة داخل الوعاء نفسه تتطلب تحديث قيد treasury_transfers_distinct_vessels في قاعدة البيانات (طلب عقد Y2)",
          );
        }
        throw e;
      }
      const transferId: string = rows[0].id;

      const transferLines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string | null;
        currency_code?: string | null;
        exchange_rate?: number | null;
        original_debit?: number | null;
        original_credit?: number | null;
      }> = [];
      const kindLabel = isExchange ? (sameVessel ? "صرافة داخل الوعاء" : "صرافة") : "";
      // مدين الوجهة بقيمتها بالأساسي، دائن المصدر بقيمته بالأساسي، ولكل سطر عملته وسعره.
      transferLines.push(
        {
          account_code: toCode,
          debit: toBaseValue,
          original_debit: toAmount,
          currency_code: toCurrency,
          exchange_rate: toRateToBase,
          memo: `وارد تحويل ${kindLabel ? kindLabel + " " : ""}${transferNumber} (${toAmount} ${toCurrency})`,
        },
        {
          account_code: fromCode,
          credit: fromBaseValue,
          original_credit: fromAmount,
          currency_code: fromCurrency,
          exchange_rate: fromRateToBase,
          memo: `صادر تحويل ${kindLabel ? kindLabel + " " : ""}${transferNumber} (${fromAmount} ${fromCurrency})`,
        },
      );
      if (fxGainLossAmount > 0) {
        // ربح (موجب): قيمة الوجهة أعلى من قيمة المصدر ⇒ دائن 4913.
        transferLines.push({
          account_code: FX_GAIN_ACCOUNT_CODE,
          credit: fxGainLossAmount,
          memo: `ربح فرق عملة — تحويل صرافة ${transferNumber}`,
          currency_code: baseCurrency,
          exchange_rate: 1,
        });
      } else if (fxGainLossAmount < 0) {
        // خسارة (سالب): قيمة المصدر أعلى من قيمة الوجهة ⇒ مدين 5711.
        transferLines.push({
          account_code: FX_LOSS_ACCOUNT_CODE,
          debit: Math.abs(fxGainLossAmount),
          memo: `خسارة فرق عملة — تحويل صرافة ${transferNumber}`,
          currency_code: baseCurrency,
          exchange_rate: 1,
        });
      }
      // Y9: العمولة مصروف ضمن قيد التحويل نفسه، وتخرج من وعاء من يتحملها بعملتها.
      // third_party: تُحفظ على المستند فقط بلا أثر محاسبي على المنشأة.
      if (feeBaseValue > 0 && feeAccountCode && feeCurrency) {
        const feeVesselCode = feeBorneBy === "sender" ? fromCode : toCode;
        transferLines.push(
          {
            account_code: feeAccountCode,
            debit: feeBaseValue,
            original_debit: feeAmount,
            currency_code: feeCurrency,
            exchange_rate: feeRateToBase,
            memo: `عمولة تحويل ${transferNumber} (${feeAmount} ${feeCurrency}) على ${feeBorneBy === "sender" ? "المرسل" : "المستلم"}`,
          },
          {
            account_code: feeVesselCode,
            credit: feeBaseValue,
            original_credit: feeAmount,
            currency_code: feeCurrency,
            exchange_rate: feeRateToBase,
            memo: `خصم عمولة تحويل ${transferNumber}`,
          },
        );
      }

      const memo = isExchange
        ? `سند تحويل صرافة ${transferNumber}`
        : `سند تحويل مالي ${transferNumber}`;
      const { entryId } = await this.accountingService.createJournalEntryInner(tx, session, {
        memo: input.notes?.trim() ? `${memo} — ${input.notes.trim()}` : memo,
        entryDate: transferDate,
        sourceType: "treasury_transfer",
        sourceId: transferId,
        isSystem: true,
        currencyCode: isExchange ? baseCurrency : fromCurrency,
        exchangeRate: isExchange ? 1 : fromRateToBase,
        lines: transferLines,
      });
      await tx.query(
        "UPDATE public.treasury_transfers SET journal_entry_id = $2::uuid WHERE id = $1::uuid",
        [transferId, entryId],
      );
      await this.insertAudit(
        tx,
        session.userId,
        isExchange ? "treasury_transfer.exchange" : "treasury_transfer.create",
        "treasury_transfer",
        transferId,
        {
          transferNumber,
          amount: recordedAmount,
          fromCode,
          toCode,
          fromCurrency,
          toCurrency,
          fromAmount,
          toAmount,
          exchangeRate,
          fxGainLossAmount,
          sameVessel,
          feeAmount,
          feeCurrency,
          feeBorneBy,
          feeBaseValue,
        },
      );

      return { transferId, transferNumber, journalEntryId: entryId };
    });
  }

  /* ================= سندات القبض والصرف العامة (Treasury Vouchers) ================= */

  /** توليد رقم تسلسلي فريد للسند التالي حسب النوع */
  private async nextTreasuryVoucherNumber(
    tx: any,
    voucherType: "RECEIPT" | "PAYMENT",
  ): Promise<string> {
    const { rows } = await tx.query(`SELECT public.next_treasury_voucher_number($1) AS next_num`, [
      voucherType,
    ]);
    return rows[0]?.next_num;
  }

  async isCashboxActive(tx: any, id: string): Promise<boolean> {
    const { rows } = await tx.query(
      `SELECT is_active AS ok FROM public.cashboxes WHERE id = $1::uuid`,
      [id],
    );
    return rows[0]?.ok === true;
  }

  async isBankAccountActive(tx: any, id: string): Promise<boolean> {
    const { rows } = await tx.query(
      `SELECT is_active AS ok FROM public.company_bank_accounts WHERE id = $1::uuid`,
      [id],
    );
    return rows[0]?.ok === true;
  }

  async cashboxAccountCode(tx: any, id: string): Promise<string | null> {
    const { rows } = await tx.query(
      `SELECT a.code
         FROM public.cashboxes c
         JOIN public.accounts a ON a.id = c.account_id
        WHERE c.id = $1::uuid AND c.is_active AND a.is_active AND a.is_postable`,
      [id],
    );
    return rows[0]?.code ?? null;
  }

  async bankAccountCode(tx: any, id: string): Promise<string | null> {
    const { rows } = await tx.query(
      `SELECT a.code
         FROM public.company_bank_accounts b
         JOIN public.accounts a ON a.id = b.account_id
        WHERE b.id = $1::uuid AND b.is_active AND a.is_active AND a.is_postable`,
      [id],
    );
    return rows[0]?.code ?? null;
  }

  async resolveVesselAccount(
    tx: any,
    opts: {
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentMethodId?: string | null;
      method?: string | null;
    },
  ): Promise<string> {
    if (opts.method === "cheque") {
      return "1221";
    }
    // الوعاء المختار صراحةً يتقدم على طريقة الدفع العامة؛ فطريقة "cash"
    // قد تشير إلى الصندوق الافتراضي بينما cashboxId يحدد صندوقًا آخر.
    if (opts.bankAccountId) {
      const code = await this.bankAccountCode(tx, opts.bankAccountId);
      if (!code) {
        throw new BusinessRuleError(
          "الحساب البنكي / المحفظة المختار غير نشط أو غير مربوط بحساب محاسبي قابل للترحيل",
        );
      }
      return code;
    }
    if (opts.cashboxId) {
      const code = await this.cashboxAccountCode(tx, opts.cashboxId);
      if (!code) {
        throw new BusinessRuleError(
          "الصندوق المختار غير نشط أو غير مربوط بحساب محاسبي قابل للترحيل",
        );
      }
      return code;
    }
    if (opts.paymentMethodId) {
      const code = await this.paymentMethodLedgerAccount(tx, opts.paymentMethodId);
      if (code) return code;
    }
    if (opts.method && opts.method !== "cash") {
      const code = await this.paymentMethodLedgerAccount(tx, opts.method);
      if (code) return code;
    }
    return "1101";
  }

  private validateVoucherInput(input: TreasuryVoucherInput) {
    if (!input.voucherType || !["RECEIPT", "PAYMENT"].includes(input.voucherType)) {
      throw new BusinessRuleError("نوع السند يجب أن يكون سند قبض (RECEIPT) أو سند صرف (PAYMENT)");
    }
    if (!input.amount || Number(input.amount) <= 0) {
      throw new BusinessRuleError("مبلغ السند يجب أن يكون أكبر من الصفر");
    }
    if (!input.partyName || input.partyName.trim() === "") {
      throw new BusinessRuleError("يجب تحديد اسم الطرف المقابل (المودع / المستلم)");
    }
    if (!input.counterAccountId) {
      throw new BusinessRuleError("يجب تحديد الحساب المالي المقابل من شجرة الحسابات");
    }
    if (!input.cashboxId && !input.bankAccountId) {
      throw new BusinessRuleError("يجب تحديد الوعاء المالي (الصندوق أو الحساب البنكي / المحفظة)");
    }
    if (!input.description || input.description.trim() === "") {
      throw new BusinessRuleError("يجب كتابة البيان التوضيحي للسند");
    }
  }

  /* ================= طرق الدفع (Payment Methods) ================= */

  private async canAuthorPaymentMethods(tx: any, userId: string): Promise<boolean> {
    for (const r of ["owner", "manager"]) {
      if (await this.identityRepo.hasRole(tx, userId, r)) return true;
    }
    return await this.identityRepo.isPlatformSuperadmin(tx, userId);
  }

  private async assertAuthorPaymentMethods(tx: any, userId: string): Promise<void> {
    if (!(await this.canAuthorPaymentMethods(tx, userId))) {
      throw new AuthorizationError(
        "لا تملك صلاحية إدارة طرق الدفع — هذه الصلاحية لصاحب المنشأة والمدير وسوبر أدمن المنصة",
      );
    }
  }

  private clean(label: string | null | undefined): string | null {
    const v = (label ?? "").trim();
    return v === "" ? null : v;
  }

  private async paymentMethodLedgerAccount(tx: any, methodId: string): Promise<string | null> {
    const { rows } = await tx.query(`SELECT public.payment_method_ledger_account($1) AS code`, [
      methodId,
    ]);
    return rows[0]?.code ?? null;
  }

  private async isPlatformSuperadmin(tx: any, userId: string): Promise<boolean> {
    return await this.identityRepo.isPlatformSuperadmin(tx, userId);
  }

  async getPaymentMethodAccountLinkage(): Promise<unknown[]> {
    return this.txRunner.withTransaction(async (tx) => {
      const { rows } = await tx.query(
        `SELECT m.id                        AS method_id,
              m.name_ar                   AS method_name,
              m.ledger_kind               AS ledger_kind,
              m.is_active                 AS is_active,
              coalesce(sa.code, l.account_code)               AS account_code,
              coalesce(sa.name_ar, ga.name_ar)                AS account_name,
              (coalesce(sa.id, ga.id) IS NOT NULL)            AS account_exists,
              coalesce(sa.is_postable, ga.is_postable, false) AS account_postable,
              CASE
                WHEN m.ledger_kind IN ('CREDIT', 'OTHER') THEN true
                ELSE coalesce(
                  coalesce(sa.id, ga.id) IS NOT NULL
                  AND coalesce(sa.is_postable, ga.is_postable, false)
                  AND coalesce(sa.is_active, ga.is_active, false),
                  false)
              END                         AS is_healthy
         FROM public.payment_methods m
         CROSS JOIN LATERAL (
           SELECT public.payment_method_ledger_account(m.id) AS account_code
         ) AS l
         LEFT JOIN public.payment_method_settings s ON s.payment_method_id = m.id
         LEFT JOIN public.accounts sa ON sa.id = s.default_account_id
         LEFT JOIN public.accounts ga ON ga.code = l.account_code
        ORDER BY m.sort_order, m.id`,
      );
      return rows;
    });
  }

  private async insertAudit(
    tx: any,
    actor: string,
    action: string,
    entityType: string,
    entityId: string | null,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
       VALUES ($1::uuid, $2, $3, $4::uuid, $5::jsonb)`,
      [actor, action, entityType, entityId, JSON.stringify(payload)],
    );
  }

  /** حفظ مسودة سند قبض أو صرف (إنشاء أو تحديث) */
  async saveTreasuryVoucherDraft(
    session: ServerSession,
    input: TreasuryVoucherInput,
  ): Promise<{ voucherId: string; voucherNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);
      this.validateVoucherInput(input);

      let voucherNumber = input.voucherNumber?.trim();
      if (!voucherNumber) {
        voucherNumber = await this.nextTreasuryVoucherNumber(tx, input.voucherType);
      }

      const amt = Number(input.amount.toFixed(2));
      const vDate = input.voucherDate || businessTodayKey();
      const fx = await this.resolveTreasuryCurrency(tx, {
        currencyCode: input.currencyCode ?? null,
        exchangeRate: input.exchangeRate ?? null,
        date: vDate,
        companyId: resolveCompanyContext(session).companyId,
      });
      await this.assertVesselCurrency(tx, {
        currencyCode: fx.currencyCode,
        cashboxId: input.cashboxId,
        bankAccountId: input.bankAccountId,
      });
      const baseAmount = round2(amt * fx.exchangeRate);
      const vType = input.vesselType ?? (input.bankAccountId ? "bank" : "cashbox");
      const pMethod = input.paymentMethod ?? (input.bankAccountId ? "bank_transfer" : "cash");

      if (input.cashboxId && !(await this.isCashboxActive(tx, input.cashboxId))) {
        throw new BusinessRuleError("الصندوق المختار غير مفعّل أو غير موجود");
      }
      if (input.bankAccountId && !(await this.isBankAccountActive(tx, input.bankAccountId))) {
        throw new BusinessRuleError("الحساب البنكي أو المحفظة المختارة غير مفعّلة أو غير موجودة");
      }

      if (input.id) {
        // تحديث مسودة موجودة فقط
        const { rows: existing } = await tx.query(
          `SELECT status, voucher_number FROM public.treasury_vouchers WHERE id = $1::uuid FOR UPDATE`,
          [input.id],
        );
        if (!existing.length) throw new NotFoundError("voucher", input.id);
        if (existing[0].status !== "DRAFT") {
          throw new BusinessRuleError("لا يمكن تعديل سند مرحل أو معكوس");
        }
        voucherNumber = existing[0].voucher_number;

        await tx.query(
          `UPDATE public.treasury_vouchers
              SET voucher_date = $2,
                  voucher_type = $3,
                  cashbox_id = $4,
                  bank_account_id = $5,
                  payment_method = $6,
                  payment_reference = $7,
                  counter_account_id = $8,
                  counter_account_code = $9,
                  party_name = $10,
                  amount = $11,
                  description = $12,
                  attachment_url = $13,
                  notes = $14,
                  currency_code = $15,
                  exchange_rate = $16,
                  original_amount = $17,
                  base_currency_code = $18
            WHERE id = $1::uuid`,
          [
            input.id,
            vDate,
            input.voucherType,
            input.cashboxId || null,
            input.bankAccountId || null,
            pMethod,
            input.paymentReference || null,
            input.counterAccountId,
            input.counterAccountCode || null,
            input.partyName.trim(),
            baseAmount,
            input.description.trim(),
            input.attachmentUrl || null,
            input.notes || null,
            fx.currencyCode,
            fx.exchangeRate,
            amt,
            fx.baseCurrencyCode,
          ],
        );
        return { voucherId: input.id, voucherNumber: voucherNumber as string };
      }

      // إدخال سند جديد بحالة DRAFT
      const { rows } = await tx.query(
        `INSERT INTO public.treasury_vouchers (
           voucher_number, voucher_type, voucher_date, status,
           vessel_type, cashbox_id, bank_account_id, payment_method,
           payment_reference, counter_account_id, counter_account_code,
           party_name, amount, description, attachment_url, notes,
           currency_code, exchange_rate, original_amount, base_currency_code,
           created_by, company_id
         ) VALUES (
           $1, $2, $3, 'DRAFT',
           $4, $5::uuid, $6::uuid, $7,
           $8, $9::uuid, $10,
           $11, $12::numeric, $13, $14, $15,
           $16::char(3), $17::numeric, $18::numeric, $19::char(3),
           $20::uuid, $21::uuid
         ) RETURNING id`,
        [
          voucherNumber,
          input.voucherType,
          vDate,
          vType,
          input.cashboxId || null,
          input.bankAccountId || null,
          pMethod,
          input.paymentReference || null,
          input.counterAccountId,
          input.counterAccountCode || null,
          input.partyName.trim(),
          baseAmount,
          input.description.trim(),
          input.attachmentUrl || null,
          input.notes || null,
          fx.currencyCode,
          fx.exchangeRate,
          amt,
          fx.baseCurrencyCode,
          session.userId,
          // سياق الشركة (المرحلة 10): توسم السند بشركة الجلسة إن وُجدت (NULL = مشترك).
          resolveCompanyContext(session).companyId,
        ],
      );

      return { voucherId: rows[0].id, voucherNumber: voucherNumber as string };
    });
  }

  /**
   * بناء القيد المحاسبي لسند قبض/صرف عام (يُستخدم في الترحيل الأول وإعادة الترحيل بعد التعديل).
   */
  async buildTreasuryVoucherEntry(
    tx: any,
    voucher: {
      voucher_number: string;
      voucher_type: string;
      vessel_type?: string | null;
      cashbox_id?: string | null;
      bank_account_id?: string | null;
      counter_account_id?: string | null;
      counter_account_code?: string | null;
      party_name: string;
      description: string;
      amount: number;
      currency_code?: string | null;
      exchange_rate?: number | null;
      original_amount?: number | null;
      base_currency_code?: string | null;
    },
    memoSuffix = "",
  ): Promise<{
    memo: string;
    lines: Array<{ account_code: string; debit?: number; credit?: number; memo: string }>;
  }> {
    const amt = Number(Number(voucher.amount).toFixed(2));
    const currencyCode = (voucher.currency_code ?? "").trim().toUpperCase() || null;
    const exchangeRate = Number(voucher.exchange_rate ?? 1);
    const originalAmount = Number(voucher.original_amount ?? amt);
    const baseCurrencyCode = (voucher.base_currency_code ?? "").trim().toUpperCase() || null;
    const foreignLine = currencyCode && baseCurrencyCode && currencyCode !== baseCurrencyCode;
    // تحديد حساب الوعاء المالي (صندوق / بنك / محفظة)
    let settlementAccountCode: string | null = null;
    if (voucher.cashbox_id) {
      settlementAccountCode = await this.cashboxAccountCode(tx, voucher.cashbox_id);
    } else if (voucher.bank_account_id) {
      settlementAccountCode = await this.bankAccountCode(tx, voucher.bank_account_id);
    }
    if (!settlementAccountCode) {
      settlementAccountCode =
        voucher.vessel_type === "wallet"
          ? "1131"
          : voucher.vessel_type === "bank"
            ? "1111"
            : "1101";
    }

    // تحديد كود الحساب المقابل
    let counterCode = voucher.counter_account_code;
    if (!counterCode && voucher.counter_account_id) {
      const accRes = await tx.query(`SELECT code FROM public.accounts WHERE id = $1::uuid`, [
        voucher.counter_account_id,
      ]);
      counterCode = accRes.rows[0]?.code;
    }
    if (!counterCode) {
      throw new BusinessRuleError("تعذر العثور على كود الحساب المقابل من شجرة الحسابات");
    }

    const isReceipt = voucher.voucher_type === "RECEIPT";
    const memo =
      (isReceipt
        ? `سند قبض عام ${voucher.voucher_number} — ${voucher.party_name} — ${voucher.description}`
        : `سند صرف عام ${voucher.voucher_number} — ${voucher.party_name} — ${voucher.description}`) +
      memoSuffix;

    const settlementLine = {
      currency_code: currencyCode,
      exchange_rate: exchangeRate,
      original_debit: isReceipt ? originalAmount : 0,
      original_credit: isReceipt ? 0 : originalAmount,
    };
    const counterLine = {
      currency_code: foreignLine ? baseCurrencyCode : currencyCode,
      exchange_rate: foreignLine ? 1 : exchangeRate,
      original_debit: isReceipt ? 0 : foreignLine ? amt : originalAmount,
      original_credit: isReceipt ? (foreignLine ? amt : originalAmount) : 0,
    };

    const lines = isReceipt
      ? [
          {
            account_code: settlementAccountCode,
            debit: amt,
            memo: `قبض إلى ${settlementAccountCode}`,
            ...settlementLine,
          },
          {
            account_code: counterCode,
            credit: amt,
            memo: `إيداع لحساب ${counterCode} (${voucher.party_name})`,
            ...counterLine,
          },
        ]
      : [
          {
            account_code: counterCode,
            debit: amt,
            memo: `صرف على حساب ${counterCode} (${voucher.party_name})`,
            ...counterLine,
          },
          {
            account_code: settlementAccountCode,
            credit: amt,
            memo: `صرف من ${settlementAccountCode}`,
            ...settlementLine,
          },
        ];
    return { memo, lines };
  }

  /** اعتماد وترحيل سند القبض أو الصرف وإنشاء القيد المحاسبي المتوازن */
  async postTreasuryVoucher(
    session: ServerSession,
    input: { voucherId?: string; reason?: string },
  ): Promise<{ voucherId: string; voucherNumber: string; journalEntryId: string }> {
    const voucherId = input.voucherId;
    if (!voucherId) throw new BusinessRuleError("معرف السند مطلوب");
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);

      // قفل السند وقراءة بياناته
      const { rows } = await tx.query(
        `SELECT id, voucher_number, voucher_type, voucher_date, status,
              vessel_type, payment_method, cashbox_id, bank_account_id,
              counter_account_id, counter_account_code, party_name, amount, description,
              currency_code, exchange_rate, original_amount, base_currency_code
         FROM public.treasury_vouchers
        WHERE id = $1::uuid FOR UPDATE`,
        [voucherId],
      );

      if (!rows.length) throw new NotFoundError("voucher", voucherId);
      const voucher = rows[0];

      if (voucher.status === "POSTED") {
        throw new BusinessRuleError("هذا السند مرحل بالفعل مسبقاً");
      }
      if (voucher.status === "REVERSED") {
        throw new BusinessRuleError("لا يمكن ترحيل سند تم إلغاؤه وعكسه");
      }

      const amt = Number(Number(voucher.amount).toFixed(2));
      if (amt <= 0) throw new BusinessRuleError("مبلغ السند غير صحيح");

      const { memo: memoText, lines: journalLines } = await this.buildTreasuryVoucherEntry(tx, {
        ...voucher,
        amount: amt,
      });

      // Y7: سند الصرف لا يُخرج من الوعاء أكثر من رصيده بعملة السند.
      if (voucher.voucher_type !== "RECEIPT") {
        const settlement = journalLines[journalLines.length - 1];
        const vCurrency =
          (voucher.currency_code ?? "").trim().toUpperCase() || (await this.getBaseCurrency(tx));
        await this.assertSufficientVesselBalance(tx, session, {
          cashboxId: voucher.cashbox_id ?? null,
          bankAccountId: voucher.bank_account_id ?? null,
          accountCode: settlement.account_code,
          currencyCode: vCurrency,
          amount: Number(voucher.original_amount ?? amt),
          context: `سند الصرف ${voucher.voucher_number}`,
        });
      }

      const { entryId: journalEntryId } = await this.accountingService.createJournalEntryInner(
        tx,
        session,
        {
          memo: memoText,
          entryDate: voucher.voucher_date,
          sourceType: "treasury_voucher",
          sourceId: voucher.id,
          isSystem: true,
          lines: journalLines,
        },
      );

      await tx.query(
        `UPDATE public.treasury_vouchers
            SET status = 'POSTED',
                journal_entry_id = $2::uuid,
                posted_by = $3::uuid,
                posted_at = now()
          WHERE id = $1::uuid`,
        [voucher.id, journalEntryId, session.userId],
      );

      return { voucherId: voucher.id, voucherNumber: voucher.voucher_number, journalEntryId };
    });
  }

  /** إلغاء وعكس سند قبض أو صرف مرحّل */
  async reverseTreasuryVoucher(
    session: ServerSession,
    input: { voucherId?: string; reason?: string },
  ): Promise<{ voucherId: string; reversalJournalEntryId?: string; revision: number }> {
    const voucherId = input.voucherId;
    if (!voucherId) throw new BusinessRuleError("معرف السند مطلوب");
    if (!input.reason || input.reason.trim() === "") {
      throw new BusinessRuleError("يجب ذكر سبب واضح وموثق لعكس وإلغاء السند المالي");
    }
    return this.txRunner.withTransaction(async (tx) => {
      // التحقق من الصلاحيات (owner, manager, accountant)
      let authorized = false;
      for (const r of ["owner", "manager", "accountant"]) {
        if (await this.identityRepo.hasRole(tx, session.userId, r)) {
          authorized = true;
          break;
        }
      }
      if (!authorized) {
        throw new AuthorizationError(
          "صلاحية إلغاء وعكس السندات المرحلة مقصورة على المحاسبين والمدراء",
        );
      }
      if (!input.reason || input.reason.trim() === "") {
        throw new BusinessRuleError("يجب ذكر سبب واضح وموثق لعكس وإلغاء السند المالي");
      }

      const { rows } = await tx.query(
        `SELECT id, voucher_number, status, journal_entry_id, coalesce(revision_count, 1) AS revision_count
           FROM public.treasury_vouchers
          WHERE id = $1::uuid FOR UPDATE`,
        [voucherId],
      );

      if (!rows.length) throw new NotFoundError("voucher", voucherId);
      const voucher = rows[0];
      if (voucher.status === "REVERSED") {
        throw new BusinessRuleError("هذا السند ملغي ومعكوس مسبقاً");
      }

      /*
       * رقم النسخة: كل عكس/إلغاء يرفع نسخة السند بمرة واحدة (v1 ← v2 ← v3…)،
       * فلا يبدو السند الملغى كما صدر أول مرة ولا يُفتح للمستخدم تفاهم خاطئ.
       */
      const nextRevision = Number(voucher.revision_count ?? 1) + 1;

      if (voucher.status === "DRAFT") {
        await tx.query(
          `UPDATE public.treasury_vouchers
              SET status = 'REVERSED',
                  reversal_reason = $2,
                  reversed_by = $3::uuid,
                  reversed_at = now(),
                  revision_count = $4,
                  last_edited_at = now(),
                  last_edited_by = $3::uuid,
                  last_edit_reason = $2
            WHERE id = $1::uuid`,
          [voucher.id, input.reason.trim(), session.userId, nextRevision],
        );
        return { voucherId: voucher.id, revision: nextRevision };
      }

      // إذا كان السند مرحلاً وله قيد محاسبي، نقوم بعكس القيد محاسبياً
      let reversalJournalEntryId: string | undefined;
      if (voucher.journal_entry_id) {
        const rev = await this.accountingService.reverseJournalEntryInner(tx, session, {
          entryId: voucher.journal_entry_id,
          reason: `عكس السند ${voucher.voucher_number}: ${input.reason.trim()}`,
        });
        reversalJournalEntryId = rev.reversalId;
      }

      await tx.query(
        `UPDATE public.treasury_vouchers
            SET status = 'REVERSED',
                reversal_reason = $2,
                reversed_by = $3::uuid,
                reversed_at = now(),
                revision_count = $4,
                last_edited_at = now(),
                last_edited_by = $3::uuid,
                last_edit_reason = $2
          WHERE id = $1::uuid`,
        [voucher.id, input.reason.trim(), session.userId, nextRevision],
      );

      return { voucherId: voucher.id, reversalJournalEntryId, revision: nextRevision };
    });
  }

  /* ================= طرق الدفع — عمليات الإدارة ================= */

  async createPaymentMethod(session: ServerSession, input: CreatePaymentMethodDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAuthorPaymentMethods(tx, session.userId);

      const name = this.clean(input.nameAr);
      if (name === null) throw new BusinessRuleError("اسم طريقة الدفع مطلوب");
      if (name.length > 60) {
        throw new BusinessRuleError("اسم طريقة الدفع طويل جداً (الحد 60 حرفاً)");
      }

      const nameEn = this.clean(input.nameEn);
      if (nameEn !== null && nameEn.length > 60) {
        throw new BusinessRuleError("الاسم الإنجليزي طويل جداً (الحد 60 حرفاً)");
      }

      const legacy = (input.legacyId ?? "").trim().toLowerCase();
      const kindByLegacy: Record<string, string> = {
        cash: "CASH",
        bank_transfer: "BANK",
        mobile_money: "WALLET",
      };
      const kind = kindByLegacy[legacy];
      if (!kind) {
        throw new BusinessRuleError(
          `القيمة المخزّنة "${input.legacyId}" غير متاحة (المتاح: cash, bank_transfer, mobile_money)`,
        );
      }

      const contexts =
        input.contexts && input.contexts.length > 0
          ? input.contexts
          : ["pos", "sales", "purchases", "expenses", "customer_collection"];

      const { rows: clash } = await tx.query(
        `SELECT m.id FROM public.payment_methods m
          WHERE m.is_active AND lower(btrim(m.name_ar)) = lower($1)`,
        [name],
      );
      if (clash[0]) {
        throw new BusinessRuleError(`توجد طريقة دفع مفعّلة بهذا الاسم: ${name}`);
      }

      let base = (nameEn ?? "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
      if (base === "") base = "tenant_" + legacy.replace(/^_+|_+$/g, "");

      let autoId = base;
      let suffix = 1;
      for (;;) {
        const { rows } = await tx.query(
          "SELECT count(*)::text AS n FROM public.payment_methods m WHERE m.id = $1",
          [autoId],
        );
        if (Number(rows[0].n) === 0) break;
        suffix += 1;
        autoId = `${base}_${suffix}`;
      }

      const { rows: orderRows } = await tx.query(
        "SELECT coalesce(max(m.sort_order), 100) + 10 AS next_order FROM public.payment_methods m",
      );
      const sortOrder = orderRows[0].next_order;
      const defaultAccountCode = await this.paymentMethodLedgerAccount(tx, legacy);

      await tx.query(
        `INSERT INTO public.payment_methods (
           id, name_ar, name_en, icon_key, is_active, sort_order, allowed_contexts,
           ledger_kind, default_account_code, is_credit_term, requires_reference,
           legacy_ids, legacy_id, default_ledger_kind, is_system, created_by, notes
         ) VALUES (
           $1, $2, $3, coalesce($4, 'wallet'), false, $5, $6::text[],
           $7, $8, false, coalesce($9, true),
           ARRAY[]::text[], $10, $7, false, $11::uuid, 'طريقة دفع أنشأتها المنشأة.'
         )`,
        [
          autoId,
          name,
          nameEn,
          this.clean(input.iconKey),
          sortOrder,
          contexts,
          kind,
          defaultAccountCode,
          input.requiresReference ?? null,
          legacy,
          session.userId,
        ],
      );

      await tx.query(
        `INSERT INTO public.payment_method_settings (
           payment_method_id, enabled, sort_order, enabled_contexts, created_by
         )
         SELECT m.id, true, m.sort_order, m.allowed_contexts, $2::uuid
           FROM public.payment_methods m
          WHERE m.id = $1
         ON CONFLICT (payment_method_id) DO NOTHING`,
        [autoId, session.userId],
      );

      await this.insertAudit(tx, session.userId, "payment_method.created", "payment_method", null, {
        id: autoId,
        name_ar: name,
        legacy_id: legacy,
        ledger_kind: kind,
        contexts,
        by_platform: await this.isPlatformSuperadmin(tx, session.userId),
      });

      return { id: autoId };
    });
  }

  async updatePaymentMethodIdentity(session: ServerSession, input: UpdatePaymentMethodIdentityDto) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAuthorPaymentMethods(tx, session.userId);

      const { rows } = await tx.query(
        `SELECT name_ar, name_en, icon_key, is_system
           FROM public.payment_methods WHERE payment_methods.id = $1 FOR UPDATE`,
        [input.id],
      );
      const current = rows[0];
      if (!current) {
        throw new BusinessRuleError(`طريقة الدفع "${input.id}" غير موجودة في الكتالوج`);
      }

      if (
        input.nameAr !== undefined &&
        input.nameAr !== null &&
        this.clean(input.nameAr) === null
      ) {
        throw new BusinessRuleError("اسم طريقة الدفع لا يمكن أن يكون فارغاً");
      }

      const nameAr = this.clean(input.nameAr) ?? current.name_ar;
      const nameEn =
        input.nameEn === undefined || input.nameEn === null
          ? current.name_en
          : this.clean(input.nameEn);
      const iconKey = this.clean(input.iconKey) ?? current.icon_key;

      const { rows: updated } = await tx.query(
        `UPDATE public.payment_methods m
            SET name_ar = $2, name_en = $3, icon_key = $4, updated_at = now()
          WHERE m.id = $1
          RETURNING m.id, m.name_ar, m.name_en, m.icon_key, m.is_system`,
        [input.id, nameAr, nameEn, iconKey],
      );

      await this.insertAudit(tx, session.userId, "payment_method.updated", "payment_method", null, {
        id: input.id,
        name_ar: nameAr,
        name_en: nameEn,
        icon_key: iconKey,
        by_platform: await this.isPlatformSuperadmin(tx, session.userId),
      });

      return updated[0];
    });
  }

  async removePaymentMethod(session: ServerSession, methodId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAuthorPaymentMethods(tx, session.userId);

      const { rows } = await tx.query(
        `SELECT is_system, name_ar, legacy_id FROM public.payment_methods
          WHERE public.payment_methods.id = $1 FOR UPDATE`,
        [methodId],
      );
      const row = rows[0];
      if (!row) {
        throw new BusinessRuleError(`طريقة الدفع "${methodId}" غير موجودة`);
      }
      if (row.is_system) {
        throw new BusinessRuleError(
          `لا يمكن حذف طريقة دفع نظامية (${methodId}) — عطّلها أو غيّر تسميتها بدلاً من ذلك`,
        );
      }

      const legacy = row.legacy_id;
      const { rows: usedRows } = await tx.query(
        `SELECT EXISTS (
           SELECT 1 FROM public.customer_payment_splits s WHERE s.method::text = $1
           UNION ALL
           SELECT 1 FROM public.sales_returns  r WHERE r.refund_method::text = $1
           UNION ALL
           SELECT 1 FROM public.purchase_returns r WHERE r.refund_method::text = $1
           UNION ALL
           SELECT 1 FROM public.expenses e WHERE e.payment_method::text = $1
         ) AS in_use`,
        [legacy],
      );
      if (usedRows[0]?.in_use) {
        throw new BusinessRuleError(
          `طريقة الدفع "${methodId}" مستخدمة في مستندات قائمة — عطّلها (Disabled) بدلاً من حذفها`,
        );
      }

      await this.insertAudit(tx, session.userId, "payment_method.deleted", "payment_method", null, {
        id: methodId,
        name_ar: row.name_ar,
        legacy_id: legacy,
        by_platform: await this.isPlatformSuperadmin(tx, session.userId),
      });

      await tx.query("DELETE FROM public.payment_methods WHERE public.payment_methods.id = $1", [
        methodId,
      ]);

      return { ok: true as const };
    });
  }

  async setPaymentMethodDefaultAccount(
    session: ServerSession,
    methodId: string,
    accountId: string | null,
  ) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertAuthorPaymentMethods(tx, session.userId);

      const { rows: kindRows } = await tx.query(
        "SELECT m.ledger_kind, m.is_system FROM public.payment_methods m WHERE m.id = $1",
        [methodId],
      );
      const kind = kindRows[0]?.ledger_kind ?? null;
      if (!kindRows[0]) {
        throw new BusinessRuleError(`طريقة الدفع غير موجودة أو متوقفة: ${methodId}`);
      }
      if (!["CASH", "BANK", "WALLET"].includes(kind ?? "")) {
        throw new BusinessRuleError(`هذه الطريقة لا تُسوّى على حساب: ${methodId}`);
      }

      if (accountId) {
        const { rows } = await tx.query(
          "SELECT code, is_postable, is_active FROM public.accounts a WHERE a.id = $1::uuid",
          [accountId],
        );
        const acct = rows[0];
        if (!acct) {
          throw new BusinessRuleError("الحساب غير موجود في دليل الحسابات");
        }
        if (acct.is_postable !== true || acct.is_active !== true) {
          throw new BusinessRuleError(`الحساب "${acct.code}" غير قابل للترحيل أو غير مفعّل`);
        }

        const expected = kind === "CASH" ? "1101" : kind === "BANK" ? "1111" : "1131";
        const expectedCode = (await this.paymentMethodLedgerAccount(tx, methodId)) ?? expected;
        const inFamily =
          acct.code === expected ||
          acct.code.startsWith(expected) ||
          acct.code === expectedCode ||
          acct.code.startsWith(expectedCode);
        if (!inFamily) {
          throw new BusinessRuleError(
            `الحساب "${acct.code}" لا ينتمي إلى عائلة هذه الطريقة (المتوقع ${expected} أو أحد فروعه)`,
          );
        }
      }

      await tx.query(
        `INSERT INTO public.payment_method_settings AS s (
           payment_method_id, enabled, sort_order, enabled_contexts, default_account_id,
           updated_at, updated_by
         )
         VALUES (
           $1, true,
           coalesce((SELECT m.sort_order FROM public.payment_methods m WHERE m.id = $1), 100),
           ARRAY[]::text[], $2::uuid, now(), $3::uuid
         )
         ON CONFLICT (payment_method_id) DO UPDATE
           SET default_account_id = EXCLUDED.default_account_id,
               updated_at         = now(),
               updated_by         = EXCLUDED.updated_by`,
        [methodId, accountId, session.userId],
      );

      const { rows } = await tx.query(
        `SELECT s.payment_method_id, s.default_account_id::text AS default_account_id, a.code
           FROM public.payment_method_settings s
           LEFT JOIN public.accounts a ON a.id = s.default_account_id
          WHERE s.payment_method_id = $1`,
        [methodId],
      );
      return rows[0];
    });
  }

  async getCashboxes() {
    return this.cacheService.getOrSet(
      "treasury:cashboxes",
      async () => {
        const pool = this.pgService.getPool();
        const { rows } = await pool.query(
          `SELECT c.id, c.name_ar, c.name_en, c.code, c.account_id, c.warehouse_id,
                c.is_default, c.is_active, c.notes,
                json_build_object('id', a.id, 'code', a.code, 'name_ar', a.name_ar) as account
           FROM public.cashboxes c
           LEFT JOIN public.accounts a ON a.id = c.account_id
          WHERE c.is_active = true
          ORDER BY c.is_default DESC, c.name_ar ASC`,
        );
        return rows;
      },
      5 * 60 * 1000,
    );
  }

  async getCompanyBankAccounts() {
    return this.cacheService.getOrSet(
      "treasury:bank_accounts",
      async () => {
        const pool = this.pgService.getPool();
        const { rows } = await pool.query(
          `SELECT b.id, b.name_ar, b.name_en, b.kind, b.bank_name, b.account_number,
                b.iban, b.currency, b.account_id, b.is_default, b.is_active, b.notes,
                json_build_object('id', a.id, 'code', a.code, 'name_ar', a.name_ar) as account
           FROM public.company_bank_accounts b
           LEFT JOIN public.accounts a ON a.id = b.account_id
          WHERE b.is_active = true
          ORDER BY b.is_default DESC, b.name_ar ASC`,
        );
        return rows;
      },
      5 * 60 * 1000,
    );
  }

  async getPostableAssetAccounts() {
    return this.cacheService.getOrSet(
      "treasury:postable_asset_accounts",
      async () => {
        const pool = this.pgService.getPool();
        const { rows } = await pool.query(
          `SELECT id, code, name_ar, coalesce(name_ar, '') as name_en, account_type
           FROM public.accounts
          WHERE is_postable = true
            AND (account_type = 'ASSET' OR code LIKE '1%')
          ORDER BY code ASC`,
        );
        return rows;
      },
      5 * 60 * 1000,
    );
  }
}
