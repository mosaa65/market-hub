import { Injectable } from "@nestjs/common";
import { TransactionRunner } from "@/core/database/transaction-runner";
import { PgService } from "@/core/database/pg.service";
import { ServerSession } from "@/core/auth/session-context";
import { AuthorizationError, BusinessRuleError, NotFoundError } from "@/core/errors/domain-error";
import { IdentityRepository } from "@/modules/identity/infrastructure/identity.repository";
import { AccountingService } from "@/modules/accounting/services/accounting.service";
import { CacheService } from "@/core/cache/cache.service";
import { TreasuryRepository } from "../infrastructure/treasury.repository";
import {
  RecordCustomerPaymentDto,
  RecordSupplierPaymentDto,
  ClearChequeDto,
  BounceChequeDto,
  RecalcCustomerBalanceDto,
} from "../dto/treasury.dto";

@Injectable()
export class TreasuryService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly pgService: PgService,
    private readonly treasuryRepo: TreasuryRepository,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
    private readonly cacheService: CacheService,
  ) {}

  private async assertTreasuryRole(session: ServerSession, tx: any): Promise<void> {
    for (const r of ["owner", "manager", "accountant", "cashier"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("غير مصرح لك بإجراء عمليات الخزينة والمدفوعات");
  }

  /**
   * تسجيل سند قبض من عميل (Customer Payment Receipt)
   */
  async recordCustomerPayment(
    session: ServerSession,
    input: RecordCustomerPaymentDto,
  ): Promise<{ paymentId: string; receiptNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);

      await this.treasuryRepo.customerBalanceLock(tx, input.customerId);

      const todayStr = new Date().toISOString().slice(0, 10);
      const paymentDate = input.paymentDate ?? todayStr;
      const receiptNumber = await this.treasuryRepo.nextCustomerReceiptNumber(tx);

      const paymentId = await this.treasuryRepo.insertCustomerPayment(tx, {
        customerId: input.customerId,
        invoiceId: input.invoiceId ?? null,
        amount: input.amount,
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
          amount: input.amount,
          createdBy: session.userId,
        });
      }

      // إضافة حركة إلى دفتر العميل وتحديث الرصيد
      await this.treasuryRepo.insertCustomerLedgerPayment(tx, {
        customerId: input.customerId,
        amount: input.amount,
        referenceId: paymentId,
        notes: `سند قبض رقم: ${receiptNumber}`,
        paymentMethodId: input.paymentMethodId ?? null,
        createdAt: paymentDate,
      });

      await this.treasuryRepo.recalculateCustomerBalance(tx, input.customerId);
      this.cacheService.delete("catalog:customers");

      // إنشاء القيد المحاسبي المتوازن (Dr النقدية أو أوراق القبض / Cr ذمم العملاء 1211)
      const debitAccount =
        input.method === "cheque" ? "1104" : input.bankAccountId ? "1102" : "1101";
      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `سند قبض ${receiptNumber} من عميل`,
        entryDate: paymentDate,
        sourceType: "customer_payment",
        sourceId: paymentId,
        isSystem: true,
        lines: [
          { account_code: debitAccount, debit: input.amount, memo: `قبض سند ${receiptNumber}` },
          {
            account_code: "1211",
            credit: input.amount,
            partner_type: "customer",
            partner_id: input.customerId,
            memo: `سداد عميل سند ${receiptNumber}`,
          },
        ],
      });

      return { paymentId, receiptNumber };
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

      const todayStr = new Date().toISOString().slice(0, 10);
      const paymentDate = input.paymentDate ?? todayStr;
      const voucherNumber = await this.treasuryRepo.nextSupplierVoucherNumber(tx);

      const paymentId = await this.treasuryRepo.insertSupplierPayment(tx, {
        supplierId: input.supplierId,
        amount: input.amount,
        paymentDate,
        paymentMethod: input.paymentMethod ?? "cash",
        notes: input.notes ?? null,
        voucherNumber,
        dueDate: input.dueDate ?? null,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        createdBy: session.userId,
      });

      await this.treasuryRepo.insertSupplierLedgerPayment(tx, {
        supplierId: input.supplierId,
        amount: input.amount,
        referenceId: paymentId,
        notes: `سند صرف مورد رقم: ${voucherNumber}`,
        createdAt: paymentDate,
      });

      const newBalance = await this.treasuryRepo.debitSupplierBalance(
        tx,
        input.supplierId,
        input.amount,
      );
      this.cacheService.delete("catalog:suppliers");

      // القيد المحاسبي: Dr ذمم الموردين 2111 / Cr الصندوق أو البنك
      const creditAccount = input.bankAccountId ? "1102" : "1101";
      const { entryId } = await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `سند صرف مورد ${voucherNumber}`,
        entryDate: paymentDate,
        sourceType: "supplier_payment",
        sourceId: paymentId,
        isSystem: true,
        lines: [
          {
            account_code: "2111",
            debit: input.amount,
            partner_type: "supplier",
            partner_id: input.supplierId,
            memo: `سداد مورد سند ${voucherNumber}`,
          },
          {
            account_code: creditAccount,
            credit: input.amount,
            memo: `صرف من الخزينة سند ${voucherNumber}`,
          },
        ],
      });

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
      if (cheque.status !== "RECEIVED") {
        throw new BusinessRuleError(`لا يمكن تحصيل شيك حالته الحالية: ${cheque.status}`);
      }

      await this.treasuryRepo.updateChequeStatus(
        tx,
        input.chequeId,
        "CLEARED",
        input.clearedDate || null,
      );

      // قيد تحصيل الشيك: Dr البنك 1102 / Cr شيكات تحت التحصيل 1104
      const amount = Number(cheque.amount);
      const todayStr = new Date().toISOString().slice(0, 10);
      await this.accountingService.createJournalEntryInner(tx, session, {
        memo: `تحصيل شيك رقم ${cheque.cheque_number}`,
        entryDate: input.clearedDate ?? todayStr,
        sourceType: "cheque_clear",
        sourceId: input.chequeId,
        isSystem: true,
        lines: [
          {
            account_code: "1102",
            debit: amount,
            memo: `إيداع شيك ${cheque.cheque_number} في البنك`,
          },
          {
            account_code: "1104",
            credit: amount,
            memo: `تسوية أوراق قبض شيك ${cheque.cheque_number}`,
          },
        ],
      });

      return { ok: true };
    });
  }

  /**
   * ارتداد شيك (Bounce Cheque)
   */
  async bounceCheque(session: ServerSession, input: BounceChequeDto): Promise<{ ok: boolean }> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertTreasuryRole(session, tx);

      const cheque = await this.treasuryRepo.lockChequeById(tx, input.chequeId);
      if (!cheque) throw new NotFoundError("cheque", input.chequeId);
      if (cheque.status !== "RECEIVED") {
        throw new BusinessRuleError(`لا يمكن ارتداد شيك حالته الحالية: ${cheque.status}`);
      }

      await this.treasuryRepo.updateChequeStatus(tx, input.chequeId, "BOUNCED");

      // إعادة تسجيل المبلغ في ذمة العميل
      if (cheque.customer_id) {
        await this.treasuryRepo.insertCustomerLedgerPayment(tx, {
          customerId: cheque.customer_id,
          amount: -Number(cheque.amount), // سالب لإلغاء أثر السداد
          referenceId: input.chequeId,
          notes: `ارتداد شيك رقم: ${cheque.cheque_number} — ${input.reason ?? "ارتداد"}`,
        });
        await this.treasuryRepo.recalculateCustomerBalance(tx, cheque.customer_id);
      }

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
      const balance = await this.treasuryRepo.recalculateCustomerBalance(tx, input.customerId);
      this.cacheService.delete("catalog:customers");
      return { customerId: input.customerId, balance };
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
