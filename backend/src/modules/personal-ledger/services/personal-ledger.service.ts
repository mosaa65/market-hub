import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import {
  CreatePersonalPartyInput,
  PersonalOpeningBalanceInput,
  CreatePersonalVoucherInput,
  ListPersonalVouchersInput,
  ReversePersonalVoucherInput,
  UpdatePersonalPartyInput,
} from "../dto/personal-ledger.dto";

type VoucherKind = "RECEIPT" | "PAYMENT" | "OPENING";

/**
 * أثر السند على صافي رصيد الجهة (ما للمالك عند الجهة):
 *   • الصرف يزيده: المالك أعطى الجهة مالًا (قرضًا أو سدادًا أو ردًّا).
 *   • القبض ينقصه: المالك استلم من الجهة مالًا (تحصيلًا أو قرضًا أو أمانة).
 *   • الافتتاحي حسب اتجاهه.
 * يطابق تصنيفات السندات القديمة كلها، فلا يتغير رصيد أي سجل قائم.
 * موجب = للمالك عند الجهة، سالب = للجهة عند المالك.
 */
export const PERSONAL_NET_SIGN_SQL = `CASE
    WHEN voucher_type = 'PAYMENT' THEN amount
    WHEN voucher_type = 'RECEIPT' THEN -amount
    WHEN relation_type = 'OPENING_RECEIVABLE' THEN amount
    WHEN relation_type = 'OPENING_PAYABLE' THEN -amount
    ELSE 0 END`;

/** سياق ظهور طريقة الدفع حسب نوع السند، بنفس سياقات سندات القبض والصرف المعتمدة. */
export const PERSONAL_VOUCHER_PAYMENT_CONTEXT = {
  RECEIPT: "customer_collection",
  PAYMENT: "purchases",
} as const;

export interface PersonalOpeningBalanceLine {
  role: "PARTY" | "CAPITAL";
  side: "DEBIT" | "CREDIT";
  amount: number;
  currencyCode: string;
  accountCode: string;
  description: string;
}

export interface BalancedPersonalOpeningEntry {
  relationType: "OPENING_RECEIVABLE" | "OPENING_PAYABLE";
  amount: number;
  currencyCode: string;
  date: string;
  description: string;
  lines: [PersonalOpeningBalanceLine, PersonalOpeningBalanceLine];
  totalDebit: number;
  totalCredit: number;
  difference: number;
}

/**
 * نفس منطق موازنة القيد الافتتاحي في شاشة إنشاء قيد الرصيد الافتتاحي
 * (مقابل حساب رأس المال الموازن)، لكنه معزول داخل الدفتر الشخصي للمالك
 * ولا يمس دفتر الأستاذ العام أو رأس مال المنشأة (3111).
 */
export function buildPersonalOpeningBalanceEntry(
  input: PersonalOpeningBalanceInput,
): BalancedPersonalOpeningEntry {
  const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new BusinessRuleError("مبلغ الرصيد الافتتاحي يجب أن يكون أكبر من صفر");
  }
  const currencyCode = String(input.currencyCode || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currencyCode)) {
    throw new BusinessRuleError("رمز عملة الرصيد الافتتاحي غير صالح");
  }
  const isReceivable = input.side === "RECEIVABLE";
  const partyLine: PersonalOpeningBalanceLine = {
    role: "PARTY",
    side: isReceivable ? "DEBIT" : "CREDIT",
    amount,
    currencyCode,
    accountCode: isReceivable ? "PERSONAL_AR" : "PERSONAL_AP",
    description: isReceivable ? "رصيد افتتاحي: لك عند الشخص" : "رصيد افتتاحي: للشخص عندك",
  };
  const capitalLine: PersonalOpeningBalanceLine = {
    role: "CAPITAL",
    side: isReceivable ? "CREDIT" : "DEBIT",
    amount,
    currencyCode,
    accountCode: "PERSONAL_3111",
    description: "رأس المال الموازن للرصيد الافتتاحي (الدفتر الشخصي)",
  };
  const totalDebit =
    Math.round(
      ((partyLine.side === "DEBIT" ? amount : 0) + (capitalLine.side === "DEBIT" ? amount : 0)) *
        100,
    ) / 100;
  const totalCredit =
    Math.round(
      ((partyLine.side === "CREDIT" ? amount : 0) + (capitalLine.side === "CREDIT" ? amount : 0)) *
        100,
    ) / 100;
  return {
    relationType: isReceivable ? "OPENING_RECEIVABLE" : "OPENING_PAYABLE",
    amount,
    currencyCode,
    date: input.date,
    description: isReceivable ? "رصيد افتتاحي: له عند الطرف" : "رصيد افتتاحي: عليه للطرف",
    lines: [partyLine, capitalLine],
    totalDebit,
    totalCredit,
    difference: Math.round((totalDebit - totalCredit) * 100) / 100,
  };
}

/** القيمة القديمة لعمود payment_method (للتوافق مع القراءات السابقة فقط). */
export function legacyPersonalMethod(
  ledgerKind: string | null | undefined,
): "CASH" | "BANK" | "WALLET" | "OTHER" {
  if (ledgerKind === "CASH") return "CASH";
  if (ledgerKind === "BANK" || ledgerKind === "CARD") return "BANK";
  if (ledgerKind === "WALLET") return "WALLET";
  return "OTHER";
}

interface CatalogMethodRow {
  id: string;
  name_ar: string;
  ledger_kind: string | null;
  is_credit_term: boolean;
  is_active: boolean;
  enabled: boolean;
  requires_reference: boolean;
  effective_contexts: string[] | null;
}

@Injectable()
export class PersonalLedgerService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly identityRepo: IdentityRepository,
  ) {}

  private async assertOwner(tx: PoolClient, session: ServerSession): Promise<void> {
    if (!session.userId || !(await this.identityRepo.hasRole(tx, session.userId, "owner"))) {
      throw new AuthorizationError("الدفتر الشخصي متاح لصاحب المنشأة فقط");
    }
  }

  private async nextNumber(
    tx: PoolClient,
    ownerUserId: string,
    kind: VoucherKind,
    date: string,
  ): Promise<string> {
    const period = date.slice(0, 7).replace("-", "");
    const { rows } = await tx.query<{ sequence_value: string | number }>(
      `INSERT INTO public.personal_ledger_number_counters
         (owner_user_id, voucher_kind, period_key, sequence_value)
       VALUES ($1::uuid, $2, $3, 1)
       ON CONFLICT (owner_user_id, voucher_kind, period_key)
       DO UPDATE SET sequence_value = public.personal_ledger_number_counters.sequence_value + 1
       RETURNING sequence_value`,
      [ownerUserId, kind, period],
    );
    const prefix = kind === "RECEIPT" ? "PLR" : kind === "PAYMENT" ? "PLP" : "PLO";
    return `${prefix}-${period}-${String(Number(rows[0]?.sequence_value ?? 1)).padStart(4, "0")}`;
  }

  /**
   * طريقة الدفع من الكتالوج الموحّد (نفس مصدر سندات القبض والصرف): نشطة
   * ومفعّلة لسياق السند وليست آجلة ولا مجزأة. لا تُقرأ صناديق المنشأة أو
   * حساباتها، ولا يُنشأ أي قيد أو حركة خزينة.
   */
  private async resolvePaymentMethod(
    tx: PoolClient,
    paymentMethodId: string,
    voucherType: "RECEIPT" | "PAYMENT",
  ): Promise<CatalogMethodRow> {
    const { rows } = await tx.query<CatalogMethodRow>(
      `SELECT id, name_ar, ledger_kind, is_credit_term, is_active, enabled,
              requires_reference, effective_contexts
         FROM public.payment_method_catalog_view()
        WHERE id = $1`,
      [paymentMethodId],
    );
    const method = rows[0];
    if (!method || !method.is_active || !method.enabled || method.id === "split") {
      throw new BusinessRuleError("طريقة الدفع غير متاحة؛ اختر طريقة دفع نشطة");
    }
    if (method.is_credit_term || method.ledger_kind === "CREDIT") {
      throw new BusinessRuleError("الدفع الآجل ليس وسيلة دفع فعلية في السند الشخصي");
    }
    const context = PERSONAL_VOUCHER_PAYMENT_CONTEXT[voucherType];
    if (!(method.effective_contexts ?? []).includes(context)) {
      throw new BusinessRuleError(
        voucherType === "RECEIPT"
          ? "طريقة الدفع غير مفعّلة لسندات القبض"
          : "طريقة الدفع غير مفعّلة لسندات الصرف",
      );
    }
    return method;
  }

  async listParties(session: ServerSession) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertOwner(tx, session);
      const { rows } = await tx.query(
        `SELECT id, name, phone, notes, is_active, created_at, updated_at
           FROM public.personal_ledger_parties
          WHERE owner_user_id = $1::uuid
          ORDER BY is_active DESC, lower(name), created_at DESC`,
        [session.userId],
      );
      const balances = await tx.query(
        `SELECT party_id, currency_code,
                COALESCE(SUM(${PERSONAL_NET_SIGN_SQL}), 0) AS net,
                MAX(voucher_date) AS last_movement_date
           FROM public.personal_ledger_vouchers
          WHERE owner_user_id = $1::uuid AND status = 'POSTED'
          GROUP BY party_id, currency_code
          ORDER BY currency_code`,
        [session.userId],
      );
      const byParty = new Map<string, Array<Record<string, unknown>>>();
      for (const row of balances.rows) {
        const list = byParty.get(String(row.party_id)) ?? [];
        const net = Number(row.net ?? 0);
        list.push({
          currencyCode: String(row.currency_code),
          net,
          receivable: net > 0 ? net : 0,
          payable: net < 0 ? -net : 0,
          lastMovementDate: row.last_movement_date,
        });
        byParty.set(String(row.party_id), list);
      }
      return rows.map((row: any) => ({ ...row, balances: byParty.get(String(row.id)) ?? [] }));
    });
  }

  async createParty(session: ServerSession, input: CreatePersonalPartyInput) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertOwner(tx, session);
      const { rows: existing } = await tx.query(
        `SELECT id FROM public.personal_ledger_parties
          WHERE owner_user_id = $1::uuid AND request_key = $2::uuid`,
        [session.userId, input.requestKey],
      );
      if (existing[0]) return { partyId: existing[0].id, duplicate: true };

      const { rows } = await tx.query(
        `INSERT INTO public.personal_ledger_parties
           (owner_user_id, name, phone, notes, request_key)
         VALUES ($1::uuid, $2, $3, $4, $5::uuid)
         ON CONFLICT (owner_user_id, request_key) DO NOTHING
         RETURNING id`,
        [session.userId, input.name, input.phone ?? null, input.notes ?? null, input.requestKey],
      );
      if (!rows[0]) {
        const { rows: duplicateRows } = await tx.query(
          `SELECT id FROM public.personal_ledger_parties
            WHERE owner_user_id = $1::uuid AND request_key = $2::uuid`,
          [session.userId, input.requestKey],
        );
        if (duplicateRows[0]) return { partyId: duplicateRows[0].id, duplicate: true };
        throw new BusinessRuleError("تعذر إنشاء الطرف الشخصي");
      }
      const partyId = String(rows[0].id);
      let openingVoucherNumber: string | null = null;
      if (input.openingBalance && input.openingBalance.amount > 0) {
        openingVoucherNumber = await this.insertOpeningVoucher(
          tx,
          session.userId,
          partyId,
          input.openingBalance,
          null,
        );
      }
      return { partyId, openingVoucherNumber, duplicate: false };
    });
  }

  private async insertOpeningVoucher(
    tx: PoolClient,
    ownerUserId: string,
    partyId: string,
    opening: PersonalOpeningBalanceInput,
    requestKey: string | null,
  ): Promise<string> {
    const entry = buildPersonalOpeningBalanceEntry(opening);
    const openingVoucherNumber = await this.nextNumber(tx, ownerUserId, "OPENING", entry.date);
    await tx.query(
      `INSERT INTO public.personal_ledger_vouchers
         (owner_user_id, party_id, voucher_number, voucher_type, relation_type,
          voucher_date, amount, currency_code, description, status, request_key)
       VALUES ($1::uuid, $2::uuid, $3, 'OPENING', $4, $5::date, $6, $7, $8, 'POSTED', $9::uuid)`,
      [
        ownerUserId,
        partyId,
        openingVoucherNumber,
        entry.relationType,
        entry.date,
        entry.amount,
        entry.currencyCode,
        entry.description,
        requestKey,
      ],
    );
    return openingVoucherNumber;
  }

  async updateParty(session: ServerSession, input: UpdatePersonalPartyInput) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertOwner(tx, session);
      const { rows } = await tx.query(
        `UPDATE public.personal_ledger_parties
            SET name = $3, phone = $4, notes = $5, is_active = $6, updated_at = now()
          WHERE owner_user_id = $1::uuid AND id = $2::uuid
          RETURNING id`,
        [
          session.userId,
          input.partyId,
          input.name,
          input.phone ?? null,
          input.notes ?? null,
          input.isActive,
        ],
      );
      if (!rows[0]) throw new NotFoundError("personal_ledger_party", input.partyId);

      let openingVoucherNumber: string | null = null;
      let openingUpdated = false;

      if (input.openingBalance !== undefined) {
        if (input.openingRequestKey) {
          const { rows: dupRows } = await tx.query(
            `SELECT voucher_number FROM public.personal_ledger_vouchers
              WHERE owner_user_id = $1::uuid AND request_key = $2::uuid`,
            [session.userId, input.openingRequestKey],
          );
          if (dupRows[0]) {
            return {
              partyId: input.partyId,
              openingVoucherNumber: String(dupRows[0].voucher_number),
              openingUpdated: false,
              duplicate: true,
            };
          }
        }

        const { rows: currentOpenings } = await tx.query<{
          id: string;
          relation_type: string;
          voucher_date: string;
          amount: string | number;
          currency_code: string;
        }>(
          `SELECT id, relation_type, voucher_date::text AS voucher_date, amount, currency_code
             FROM public.personal_ledger_vouchers
            WHERE owner_user_id = $1::uuid
              AND party_id = $2::uuid
              AND voucher_type = 'OPENING'
              AND status = 'POSTED'
            FOR UPDATE`,
          [session.userId, input.partyId],
        );

        if (input.openingBalance === null) {
          if (currentOpenings.length > 0) {
            await tx.query(
              `UPDATE public.personal_ledger_vouchers
                  SET status = 'REVERSED',
                      reversed_at = now(),
                      reversed_by = $3::uuid,
                      reversal_reason = $4
                WHERE owner_user_id = $1::uuid
                  AND party_id = $2::uuid
                  AND voucher_type = 'OPENING'
                  AND status = 'POSTED'`,
              [
                session.userId,
                input.partyId,
                session.userId,
                "إلغاء الرصيد الافتتاحي عند تعديل بيانات الشخص",
              ],
            );
            openingUpdated = true;
          }
        } else {
          const nextEntry = buildPersonalOpeningBalanceEntry(input.openingBalance);
          const sameSingleOpening =
            currentOpenings.length === 1 &&
            currentOpenings[0].relation_type === nextEntry.relationType &&
            currentOpenings[0].currency_code === nextEntry.currencyCode &&
            String(currentOpenings[0].voucher_date).slice(0, 10) === nextEntry.date &&
            Math.abs(Number(currentOpenings[0].amount) - nextEntry.amount) < 0.005;

          if (!sameSingleOpening) {
            if (currentOpenings.length > 0) {
              await tx.query(
                `UPDATE public.personal_ledger_vouchers
                    SET status = 'REVERSED',
                        reversed_at = now(),
                        reversed_by = $3::uuid,
                        reversal_reason = $4
                  WHERE owner_user_id = $1::uuid
                    AND party_id = $2::uuid
                    AND voucher_type = 'OPENING'
                    AND status = 'POSTED'`,
                [
                  session.userId,
                  input.partyId,
                  session.userId,
                  "تعديل الرصيد الافتتاحي عند تحديث بيانات الشخص",
                ],
              );
            }
            openingVoucherNumber = await this.insertOpeningVoucher(
              tx,
              session.userId,
              input.partyId,
              input.openingBalance,
              input.openingRequestKey ?? null,
            );
            openingUpdated = true;
          }
        }
      }

      return { partyId: input.partyId, openingVoucherNumber, openingUpdated, duplicate: false };
    });
  }

  async listVouchers(session: ServerSession, input: ListPersonalVouchersInput) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertOwner(tx, session);
      const { rows } = await tx.query(
        `SELECT v.id, v.party_id, p.name AS party_name, v.voucher_number,
                v.voucher_type, v.relation_type, v.voucher_date, v.amount,
                v.currency_code, v.payment_method, v.payment_method_id,
                v.payment_method_name, v.reference_no, v.description,
                v.notes, v.status, v.reversal_reason, v.created_at
           FROM public.personal_ledger_vouchers v
           JOIN public.personal_ledger_parties p
             ON p.id = v.party_id AND p.owner_user_id = v.owner_user_id
          WHERE v.owner_user_id = $1::uuid
            AND ($2::date IS NULL OR v.voucher_date >= $2::date)
            AND ($3::date IS NULL OR v.voucher_date <= $3::date)
            AND ($4::uuid IS NULL OR v.party_id = $4::uuid)
            AND ($5::text IS NULL OR v.voucher_type = $5)
          ORDER BY v.voucher_date DESC, v.created_at DESC
          LIMIT $6`,
        [
          session.userId,
          input.fromDate ?? null,
          input.toDate ?? null,
          input.partyId ?? null,
          input.voucherType ?? null,
          input.limit ?? 2000,
        ],
      );
      return rows.map((row: any) => ({ ...row, amount: Number(row.amount) }));
    });
  }

  async createVoucher(session: ServerSession, input: CreatePersonalVoucherInput) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertOwner(tx, session);
      const { rows: existing } = await tx.query(
        `SELECT id, voucher_number FROM public.personal_ledger_vouchers
          WHERE owner_user_id = $1::uuid AND request_key = $2::uuid`,
        [session.userId, input.requestKey],
      );
      if (existing[0]) {
        return {
          voucherId: existing[0].id,
          voucherNumber: existing[0].voucher_number,
          duplicate: true,
        };
      }

      const { rows: partyRows } = await tx.query(
        `SELECT id, is_active FROM public.personal_ledger_parties
          WHERE owner_user_id = $1::uuid AND id = $2::uuid FOR UPDATE`,
        [session.userId, input.partyId],
      );
      const party = partyRows[0];
      if (!party) throw new NotFoundError("personal_ledger_party", input.partyId);
      if (!party.is_active)
        throw new BusinessRuleError("هذا الطرف موقوف؛ فعّله قبل تسجيل حركة جديدة");

      const method = await this.resolvePaymentMethod(tx, input.paymentMethodId, input.voucherType);
      const referenceNo = input.referenceNo?.trim() || null;
      if (method.requires_reference && !referenceNo) {
        throw new BusinessRuleError(`طريقة الدفع «${method.name_ar}» تتطلب رقمًا مرجعيًا`);
      }

      const voucherNumber = await this.nextNumber(
        tx,
        session.userId,
        input.voucherType,
        input.voucherDate,
      );
      const { rows } = await tx.query(
        `INSERT INTO public.personal_ledger_vouchers
           (owner_user_id, party_id, voucher_number, voucher_type, relation_type,
            voucher_date, amount, currency_code, payment_method, payment_method_id,
            payment_method_name, reference_no, description, notes, request_key)
         VALUES ($1::uuid, $2::uuid, $3, $4, NULL, $5::date, $6, $7, $8, $9, $10, $11, $12, $13, $14::uuid)
         ON CONFLICT (owner_user_id, request_key) DO NOTHING
         RETURNING id`,
        [
          session.userId,
          input.partyId,
          voucherNumber,
          input.voucherType,
          input.voucherDate,
          input.amount,
          input.currencyCode,
          legacyPersonalMethod(method.ledger_kind),
          method.id,
          method.name_ar,
          referenceNo,
          input.description,
          input.notes ?? null,
          input.requestKey,
        ],
      );
      if (!rows[0]) {
        const { rows: duplicateRows } = await tx.query(
          `SELECT id, voucher_number FROM public.personal_ledger_vouchers
            WHERE owner_user_id = $1::uuid AND request_key = $2::uuid`,
          [session.userId, input.requestKey],
        );
        if (duplicateRows[0]) {
          return {
            voucherId: duplicateRows[0].id,
            voucherNumber: duplicateRows[0].voucher_number,
            duplicate: true,
          };
        }
        throw new BusinessRuleError("تعذر حفظ السند الشخصي");
      }
      return { voucherId: rows[0].id, voucherNumber, duplicate: false };
    });
  }

  async reverseVoucher(session: ServerSession, input: ReversePersonalVoucherInput) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertOwner(tx, session);
      const { rows } = await tx.query(
        `SELECT id, party_id, voucher_number, status
           FROM public.personal_ledger_vouchers
          WHERE owner_user_id = $1::uuid AND id = $2::uuid FOR UPDATE`,
        [session.userId, input.voucherId],
      );
      const voucher = rows[0];
      if (!voucher) throw new NotFoundError("personal_ledger_voucher", input.voucherId);
      if (voucher.status === "REVERSED") throw new BusinessRuleError("السند معكوس مسبقًا");
      await tx.query(
        `SELECT id FROM public.personal_ledger_parties
          WHERE owner_user_id = $1::uuid AND id = $2::uuid FOR UPDATE`,
        [session.userId, voucher.party_id],
      );
      await tx.query(
        `UPDATE public.personal_ledger_vouchers
            SET status = 'REVERSED', reversed_at = now(), reversed_by = $3::uuid,
                reversal_reason = $4
          WHERE owner_user_id = $1::uuid AND id = $2::uuid`,
        [session.userId, input.voucherId, session.userId, input.reason],
      );
      return { voucherId: input.voucherId, voucherNumber: voucher.voucher_number };
    });
  }
}
