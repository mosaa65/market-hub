import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession, resolveCompanyContext } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
} from "../../../core/errors/domain-error";
import { businessTodayKey } from "../../../core/database/business-time";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { CurrencyService } from "../../currency/services/currency.service";
import { TreasuryService } from "./treasury.service";
import { lockAndReadVesselCurrencyBalance } from "./vessel-balance";
import { CurrencyPrecision, readBaseCurrency, roundMoney } from "../../../common/money";
import type { CreateOwnerDrawingInput, ReverseOwnerDrawingInput } from "../dto/owner-drawings.dto";

const PURPOSE_LABEL_AR: Record<string, string> = {
  HOUSEHOLD: "مصروف البيت",
  HOUSING: "سكن المالك",
  EDUCATION: "تعليم الأبناء",
  MEDICAL: "علاج",
  TRAVEL: "سفر",
  PERSONAL_PURCHASE: "مشتريات شخصية",
  PERSONAL_DEBT: "سداد دين شخصي",
  CHARITY: "صدقات وتبرعات",
  FAMILY_SUPPORT: "إعالة الأسرة",
  OTHER: "أخرى",
};

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * مسحوبات المالك: تخفيض لحقوق الملكية، لا مصروف.
 *   من حـ/ مسحوبات (32xx)  ←  إلى حـ/ الصندوق أو البنك
 * الإنشاء والإلغاء ذريان: القيد المحاسبي والسند في معاملة واحدة.
 */
@Injectable()
export class OwnerDrawingsService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly identityRepo: IdentityRepository,
    private readonly accountingService: AccountingService,
    private readonly treasuryService: TreasuryService,
    private readonly currencyService?: CurrencyService,
  ) {}

  private async assertFinanceRole(tx: PoolClient, session: ServerSession): Promise<void> {
    for (const r of ["owner", "manager", "accountant"]) {
      if (await this.identityRepo.hasRole(tx, session.userId, r)) return;
    }
    throw new AuthorizationError("تسجيل مسحوبات المالك متاح للمالك والمدير والمحاسب فقط");
  }

  /** حساب المسحوبات: حقوق ملكية من مجموعة 32xx، نشط وقابل للترحيل. لا يُقبل حساب مصروف. */
  private async resolveDrawingsAccount(tx: PoolClient, accountId: string) {
    const { rows } = await tx.query(
      `SELECT id, code, name_ar, account_type, is_postable, is_active
         FROM public.accounts WHERE id = $1::uuid`,
      [accountId],
    );
    const acc = rows[0];
    if (!acc) throw new NotFoundError("account", accountId);
    if (acc.account_type !== "EQUITY" || !String(acc.code).startsWith("32")) {
      throw new BusinessRuleError(
        "حساب المسحوبات يجب أن يكون من حسابات المسحوبات في حقوق الملكية (3211 أو مسحوبات الشركاء 32xx) — ولا يجوز استخدام حساب مصروف",
      );
    }
    if (acc.is_active === false || !acc.is_postable) {
      throw new BusinessRuleError("حساب المسحوبات المختار غير نشط أو غير قابل للترحيل");
    }
    return { id: acc.id as string, code: String(acc.code), name: String(acc.name_ar) };
  }

  private async vesselName(tx: PoolClient, input: CreateOwnerDrawingInput): Promise<string | null> {
    if (input.cashboxId) {
      const { rows } = await tx.query(`SELECT name_ar FROM public.cashboxes WHERE id = $1::uuid`, [
        input.cashboxId,
      ]);
      return rows[0]?.name_ar ?? null;
    }
    if (input.bankAccountId) {
      const { rows } = await tx.query(
        `SELECT name_ar FROM public.company_bank_accounts WHERE id = $1::uuid`,
        [input.bankAccountId],
      );
      return rows[0]?.name_ar ?? null;
    }
    return null;
  }

  /**
   * سحب نقدي بلا صندوق أو بنك محدد: يُصرف من الصندوق الافتراضي النشط، كبقية
   * الشاشات، فلا يُلزم المستخدم باختيار الصندوق. إن لم يوجد صندوق افتراضي
   * يبقى الصرف على حساب الصندوق الرئيسي (1101) كما في resolveVesselAccount.
   */
  private async withDefaultCashbox(
    tx: PoolClient,
    input: CreateOwnerDrawingInput,
  ): Promise<CreateOwnerDrawingInput> {
    if (input.cashboxId || input.bankAccountId) return input;
    const method = input.paymentMethod ?? input.paymentMethodId ?? "cash";
    if (method !== "cash") return input;
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM public.cashboxes
        WHERE is_active = true
        ORDER BY is_default DESC, created_at ASC
        LIMIT 1`,
    );
    return rows[0] ? { ...input, cashboxId: rows[0].id } : input;
  }

  private overdraftColumnsKnown: boolean | null = null;

  private currencyColumnsKnown: boolean | null = null;

  /** هل طُبّق ترحيل أعمدة العملات على owner_drawings؟ */
  private async hasCurrencyColumns(tx: PoolClient): Promise<boolean> {
    if (this.currencyColumnsKnown !== null) return this.currencyColumnsKnown;
    const { rows } = await tx.query(
      `SELECT count(*)::int AS n
         FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'owner_drawings'
          AND column_name IN ('currency_code', 'exchange_rate', 'original_amount', 'base_currency_code')`,
    );
    const known = Number(rows[0]?.n ?? 0) === 4;
    if (known) this.currencyColumnsKnown = true;
    return known;
  }

  /** هل طُبّق ترحيل أعمدة السحب بالسالب؟ (يُفحص مرة واحدة لكل عملية تشغيل). */
  private async hasOverdraftColumns(tx: PoolClient): Promise<boolean> {
    if (this.overdraftColumnsKnown !== null) return this.overdraftColumnsKnown;
    const { rows } = await tx.query(
      `SELECT count(*)::int AS n
         FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'owner_drawings'
          AND column_name IN ('balance_before', 'overdraft_amount')`,
    );
    const known = Number(rows[0]?.n ?? 0) === 2;
    if (known) this.overdraftColumnsKnown = true;
    return known;
  }

  private async nextNumber(tx: PoolClient, date: string): Promise<string> {
    const { rows } = await tx.query<{ n: string | null }>(
      `SELECT public.fn_next_document_number(
                'owner_drawing', NULL::uuid, NULL::uuid, NULL::uuid,
                public.business_timestamp($1::date, NULL)
              ) AS n`,
      [date],
    );
    const n = rows[0]?.n?.trim();
    if (!n) throw new BusinessRuleError("تعذّر توليد رقم سند المسحوبات — تحقق من إعدادات الترقيم");
    return n;
  }

  async create(session: ServerSession, rawInput: CreateOwnerDrawingInput) {
    return this.txRunner.withTransaction(async (tx) => {
      let input = rawInput;
      await this.assertFinanceRole(tx, session);

      if (input.requestKey) {
        const { rows } = await tx.query(
          `SELECT id, drawing_number, journal_entry_number
             FROM public.owner_drawings WHERE request_key = $1`,
          [input.requestKey],
        );
        if (rows[0]) {
          return {
            drawingId: rows[0].id as string,
            drawingNumber: rows[0].drawing_number as string,
            journalEntryNumber: rows[0].journal_entry_number as string | null,
            duplicate: true,
          };
        }
      }

      const amount = round4(input.amount);
      if (!(amount > 0)) throw new BusinessRuleError("مبلغ السحب يجب أن يكون أكبر من الصفر");
      const drawingDate = input.drawingDate || businessTodayKey();

      const account = await this.resolveDrawingsAccount(tx, input.ownerAccountId);
      input = await this.withDefaultCashbox(tx, input);
      const creditCode = await this.treasuryService.resolveVesselAccount(tx, {
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        paymentMethodId: input.paymentMethodId ?? null,
        method: input.paymentMethod ?? null,
      });
      if (creditCode === "1221") {
        throw new BusinessRuleError(
          "لا تُسجّل مسحوبات المالك بشيك تحت التحصيل — اختر صندوقًا أو بنكًا",
        );
      }
      // H-5: دعم العملات المتعددة لمسحوبات المالك مع مطابقة عملة الحساب البنكي/المحفظة.
      const baseCurrency = await readBaseCurrency(tx as any);
      let vesselCurrency: string | null = null;
      if (input.bankAccountId) {
        const { rows: bk } = await tx.query<{ c: string | null }>(
          "SELECT currency_code::text AS c FROM public.company_bank_accounts WHERE id = $1::uuid",
          [input.bankAccountId],
        );
        const vc = (bk[0]?.c ?? "").trim().toUpperCase();
        vesselCurrency = vc || null;
      }
      const drawingCurrency =
        (input.currencyCode ?? "").trim().toUpperCase() || vesselCurrency || baseCurrency;
      if (vesselCurrency && vesselCurrency !== drawingCurrency) {
        throw new BusinessRuleError(
          `عملة السحب (${drawingCurrency}) لا تطابق عملة الحساب البنكي/المحفظة (${vesselCurrency})`,
        );
      }
      let exchangeRate = 1;
      if (drawingCurrency !== baseCurrency) {
        if (input.exchangeRate != null && input.exchangeRate > 0) {
          exchangeRate = input.exchangeRate;
        } else if (this.currencyService && typeof this.currencyService.resolveRateInner === "function") {
          const resolved = await this.currencyService.resolveRateInner(
            tx,
            drawingCurrency,
            baseCurrency,
            drawingDate,
            resolveCompanyContext(session).companyId,
          );
          exchangeRate = resolved.rate;
        } else {
          throw new BusinessRuleError(
            `يجب تحديد سعر الصرف للعملة ${drawingCurrency} — لا يمكن افتراض السعر 1`,
          );
        }
        if (!(exchangeRate > 0)) {
          throw new BusinessRuleError(`سعر الصرف للعملة ${drawingCurrency} يجب أن يكون موجباً`);
        }
      }
      const prec = new CurrencyPrecision(tx as any);
      const originalAmount = await prec.round(amount, drawingCurrency);
      const baseAmount =
        drawingCurrency === baseCurrency
          ? originalAmount
          : await prec.round(originalAmount * exchangeRate, baseCurrency);

      // السحب بالسالب: المالك يسحب حتى لو لم يكفِ رصيد الوعاء بعملة السحب،
      // وغير المالك يبقى ممنوعًا من تجاوز الرصيد بعملة السحب.
      let balanceBefore: number | null = null;
      let overdraftAmount = 0;
      if (input.cashboxId || input.bankAccountId) {
        balanceBefore = await lockAndReadVesselCurrencyBalance(tx as any, {
          cashboxId: input.cashboxId ?? null,
          bankAccountId: input.bankAccountId ?? null,
          accountCode: creditCode,
          currencyCode: drawingCurrency,
        });
        overdraftAmount = roundMoney(
          Math.min(originalAmount, Math.max(0, originalAmount - balanceBefore)),
        );
        if (overdraftAmount > 0.005) {
          const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
          if (!isOwner) {
            throw new BusinessRuleError(
              `مسحوبات المالك: رصيد الوعاء بعملة ${drawingCurrency} (${balanceBefore}) لا يكفي لصرف ${originalAmount} — ` +
                "السحب بالسالب متاح لحساب المالك فقط",
            );
          }
        } else {
          overdraftAmount = 0;
        }
      }
      const vesselName = await this.vesselName(tx, input);
      const drawingNumber = await this.nextNumber(tx, drawingDate);
      const drawingId = randomUUID();
      const purposeAr = PURPOSE_LABEL_AR[input.purpose] ?? PURPOSE_LABEL_AR.OTHER;
      const memo = `مسحوبات المالك ${drawingNumber} — ${purposeAr}: ${input.description}`;

      const journal = await this.accountingService.createJournalEntryInner(tx, session, {
        memo,
        entryDate: drawingDate,
        sourceType: "owner_drawing",
        sourceId: drawingId,
        isSystem: true,
        currencyCode: baseCurrency,
        exchangeRate: 1,
        lines: [
          {
            account_code: account.code,
            debit: baseAmount,
            credit: 0,
            memo,
            currency_code: baseCurrency,
            exchange_rate: 1,
            original_debit: baseAmount,
          },
          {
            account_code: creditCode,
            debit: 0,
            credit: baseAmount,
            currency_code: drawingCurrency,
            exchange_rate: exchangeRate,
            original_credit: originalAmount,
            memo:
              `صرف مسحوبات ${drawingNumber}${vesselName ? ` من ${vesselName}` : ""}` +
              (overdraftAmount > 0
                ? ` — سحب بالسالب: تجاوز الرصيد بمبلغ ${overdraftAmount} ${drawingCurrency}`
                : ""),
          },
        ],
      });

      // السحب بالسالب والعملة يُوثَّقان على السند نفسه إن وُجدت الأعمدة.
      const [overdraftCols, currencyCols] = await Promise.all([
        this.hasOverdraftColumns(tx),
        this.hasCurrencyColumns(tx),
      ]);
      await tx.query(
        `INSERT INTO public.owner_drawings (
           id, drawing_number, drawing_date, amount, purpose, description,
           beneficiary_name, reference_no, notes,
           owner_account_id, owner_account_code, owner_name,
           cashbox_id, bank_account_id, payment_method_id, settlement_account_code, vessel_name,
           status, journal_entry_id, journal_entry_number, request_key, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,
                 'POSTED',$18,$19,$20,$21)`,
        [
          drawingId,
          drawingNumber,
          drawingDate,
          baseAmount,
          input.purpose,
          input.description.trim(),
          input.beneficiaryName?.trim() || null,
          input.referenceNo?.trim() || null,
          input.notes?.trim() || null,
          account.id,
          account.code,
          account.name,
          input.cashboxId ?? null,
          input.bankAccountId ?? null,
          input.paymentMethodId ?? input.paymentMethod ?? null,
          creditCode,
          vesselName,
          journal.entryId,
          journal.entryNumber,
          input.requestKey ?? null,
          session.userId,
        ],
      );

      if (overdraftCols) {
        await tx.query(
          `UPDATE public.owner_drawings
              SET balance_before = $2, overdraft_amount = $3
            WHERE id = $1::uuid`,
          [drawingId, balanceBefore, overdraftAmount],
        );
      }
      if (currencyCols) {
        await tx.query(
          `UPDATE public.owner_drawings
              SET currency_code = $2::char(3),
                  exchange_rate = $3::numeric,
                  original_amount = $4::numeric,
                  base_currency_code = $5::char(3)
            WHERE id = $1::uuid`,
          [drawingId, drawingCurrency, exchangeRate, originalAmount, baseCurrency],
        );
      }

      return {
        drawingId,
        drawingNumber,
        journalEntryNumber: journal.entryNumber,
        duplicate: false,
        currencyCode: drawingCurrency,
        exchangeRate,
        originalAmount,
        baseAmount,
        balanceBefore,
        overdraftAmount,
        balanceAfter: balanceBefore == null ? null : roundMoney(balanceBefore - originalAmount),
      };
    });
  }

  async reverse(session: ServerSession, input: ReverseOwnerDrawingInput) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertFinanceRole(tx, session);
      const { rows } = await tx.query(
        `SELECT id, drawing_number, status, journal_entry_id
           FROM public.owner_drawings WHERE id = $1::uuid FOR UPDATE`,
        [input.drawingId],
      );
      const d = rows[0];
      if (!d) throw new NotFoundError("owner_drawing", input.drawingId);
      if (d.status !== "POSTED") throw new BusinessRuleError("هذا السحب ملغى مسبقًا");
      if (!d.journal_entry_id) throw new BusinessRuleError("لا يوجد قيد مرتبط بهذا السحب");

      const reversal = await this.accountingService.reverseJournalEntryInner(tx, session, {
        entryId: d.journal_entry_id,
        reason: `إلغاء مسحوبات المالك ${d.drawing_number}: ${input.reason}`,
        reversalDate: input.reversalDate ?? null,
      });

      await tx.query(
        `UPDATE public.owner_drawings
            SET status = 'REVERSED', reversal_entry_id = $2, reversal_entry_number = $3,
                reversal_reason = $4, reversed_at = now(), reversed_by = $5, updated_at = now()
          WHERE id = $1::uuid`,
        [d.id, reversal.reversalId, reversal.reversalNumber, input.reason, session.userId],
      );

      return {
        drawingId: d.id as string,
        drawingNumber: d.drawing_number as string,
        reversalEntryNumber: reversal.reversalNumber,
      };
    });
  }
}
