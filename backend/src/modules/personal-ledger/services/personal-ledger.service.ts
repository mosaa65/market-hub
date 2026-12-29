import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { ServerSession } from "../../../core/auth/session-context";
import { AuthorizationError, BusinessRuleError, NotFoundError } from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import {
  CreatePersonalPartyInput,
  CreatePersonalVoucherInput,
  ListPersonalVouchersInput,
  ReversePersonalVoucherInput,
  UpdatePersonalPartyInput,
} from "../dto/personal-ledger.dto";

type VoucherKind = "RECEIPT" | "PAYMENT" | "OPENING";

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
                COALESCE(SUM(CASE
                  WHEN relation_type IN ('LOAN_GIVEN', 'OPENING_RECEIVABLE') THEN amount
                  WHEN relation_type = 'REPAYMENT_RECEIVED' THEN -amount
                  ELSE 0 END), 0) AS receivable,
                COALESCE(SUM(CASE
                  WHEN relation_type IN ('LOAN_RECEIVED', 'FUNDS_HELD', 'OPENING_PAYABLE') THEN amount
                  WHEN relation_type IN ('REPAYMENT_PAID', 'FUNDS_RETURNED') THEN -amount
                  ELSE 0 END), 0) AS payable,
                MAX(voucher_date) AS last_movement_date
           FROM public.personal_ledger_vouchers
          WHERE owner_user_id = $1::uuid AND status = 'POSTED'
          GROUP BY party_id, currency_code`,
        [session.userId],
      );
      const byParty = new Map<string, Array<Record<string, unknown>>>();
      for (const row of balances.rows) {
        const list = byParty.get(String(row.party_id)) ?? [];
        list.push({
          currencyCode: String(row.currency_code),
          receivable: Number(row.receivable ?? 0),
          payable: Number(row.payable ?? 0),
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
        const side = input.openingBalance.side;
        openingVoucherNumber = await this.nextNumber(
          tx,
          session.userId,
          "OPENING",
          input.openingBalance.date,
        );
        await tx.query(
          `INSERT INTO public.personal_ledger_vouchers
             (owner_user_id, party_id, voucher_number, voucher_type, relation_type,
              voucher_date, amount, currency_code, description, status)
           VALUES ($1::uuid, $2::uuid, $3, 'OPENING', $4, $5::date, $6, $7, $8, 'POSTED')`,
          [
            session.userId,
            partyId,
            openingVoucherNumber,
            side === "RECEIVABLE" ? "OPENING_RECEIVABLE" : "OPENING_PAYABLE",
            input.openingBalance.date,
            input.openingBalance.amount,
            input.openingBalance.currencyCode,
            side === "RECEIVABLE" ? "رصيد افتتاحي: له عند الطرف" : "رصيد افتتاحي: عليه للطرف",
          ],
        );
      }
      return { partyId, openingVoucherNumber, duplicate: false };
    });
  }

  async updateParty(session: ServerSession, input: UpdatePersonalPartyInput) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertOwner(tx, session);
      const { rows } = await tx.query(
        `UPDATE public.personal_ledger_parties
            SET name = $3, phone = $4, notes = $5, is_active = $6, updated_at = now()
          WHERE owner_user_id = $1::uuid AND id = $2::uuid
          RETURNING id`,
        [session.userId, input.partyId, input.name, input.phone ?? null, input.notes ?? null, input.isActive],
      );
      if (!rows[0]) throw new NotFoundError("personal_ledger_party", input.partyId);
      return { partyId: input.partyId };
    });
  }

  async listVouchers(session: ServerSession, input: ListPersonalVouchersInput) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertOwner(tx, session);
      const { rows } = await tx.query(
        `SELECT v.id, v.party_id, p.name AS party_name, v.voucher_number,
                v.voucher_type, v.relation_type, v.voucher_date, v.amount,
                v.currency_code, v.payment_method, v.reference_no, v.description,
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
        return { voucherId: existing[0].id, voucherNumber: existing[0].voucher_number, duplicate: true };
      }

      const { rows: partyRows } = await tx.query(
        `SELECT id, is_active FROM public.personal_ledger_parties
          WHERE owner_user_id = $1::uuid AND id = $2::uuid FOR UPDATE`,
        [session.userId, input.partyId],
      );
      const party = partyRows[0];
      if (!party) throw new NotFoundError("personal_ledger_party", input.partyId);
      if (!party.is_active) throw new BusinessRuleError("هذا الطرف موقوف؛ فعّله قبل تسجيل حركة جديدة");

      if (["REPAYMENT_RECEIVED", "REPAYMENT_PAID", "FUNDS_RETURNED"].includes(input.relationType)) {
        const { rows: balanceRows } = await tx.query(
          `SELECT COALESCE(SUM(CASE
                    WHEN relation_type IN ('LOAN_GIVEN', 'OPENING_RECEIVABLE') THEN amount
                    WHEN relation_type = 'REPAYMENT_RECEIVED' THEN -amount
                    ELSE 0 END), 0) AS receivable,
                  COALESCE(SUM(CASE
                    WHEN relation_type IN ('LOAN_RECEIVED', 'FUNDS_HELD', 'OPENING_PAYABLE') THEN amount
                    WHEN relation_type IN ('REPAYMENT_PAID', 'FUNDS_RETURNED') THEN -amount
                    ELSE 0 END), 0) AS payable
             FROM public.personal_ledger_vouchers
            WHERE owner_user_id = $1::uuid AND party_id = $2::uuid
              AND currency_code = $3 AND status = 'POSTED'`,
          [session.userId, input.partyId, input.currencyCode],
        );
        const current = Number(
          input.relationType === "REPAYMENT_RECEIVED"
            ? balanceRows[0]?.receivable ?? 0
            : balanceRows[0]?.payable ?? 0,
        );
        if (input.amount > current + 0.00005) {
          throw new BusinessRuleError(
            input.relationType === "REPAYMENT_RECEIVED"
              ? "مبلغ التحصيل أكبر من الرصيد المستحق لك على هذا الشخص"
              : "مبلغ السداد أكبر من الرصيد المستحق لهذا الشخص",
          );
        }
      }

      const voucherNumber = await this.nextNumber(tx, session.userId, input.voucherType, input.voucherDate);
      const { rows } = await tx.query(
        `INSERT INTO public.personal_ledger_vouchers
           (owner_user_id, party_id, voucher_number, voucher_type, relation_type,
            voucher_date, amount, currency_code, payment_method, reference_no,
            description, notes, request_key)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::date, $7, $8, $9, $10, $11, $12, $13::uuid)
         ON CONFLICT (owner_user_id, request_key) DO NOTHING
         RETURNING id`,
        [
          session.userId,
          input.partyId,
          voucherNumber,
          input.voucherType,
          input.relationType,
          input.voucherDate,
          input.amount,
          input.currencyCode,
          input.paymentMethod,
          input.referenceNo ?? null,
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
          return { voucherId: duplicateRows[0].id, voucherNumber: duplicateRows[0].voucher_number, duplicate: true };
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
        `SELECT id, party_id, voucher_number, status, relation_type, amount, currency_code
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
      if (["LOAN_GIVEN", "OPENING_RECEIVABLE", "LOAN_RECEIVED", "FUNDS_HELD", "OPENING_PAYABLE"].includes(voucher.relation_type)) {
        const receivableSide = ["LOAN_GIVEN", "OPENING_RECEIVABLE"].includes(voucher.relation_type);
        const { rows: balanceRows } = await tx.query(
          `SELECT COALESCE(SUM(CASE
                    WHEN relation_type IN ('LOAN_GIVEN', 'OPENING_RECEIVABLE') THEN amount
                    WHEN relation_type = 'REPAYMENT_RECEIVED' THEN -amount
                    ELSE 0 END), 0) AS receivable,
                  COALESCE(SUM(CASE
                    WHEN relation_type IN ('LOAN_RECEIVED', 'FUNDS_HELD', 'OPENING_PAYABLE') THEN amount
                    WHEN relation_type IN ('REPAYMENT_PAID', 'FUNDS_RETURNED') THEN -amount
                    ELSE 0 END), 0) AS payable
             FROM public.personal_ledger_vouchers
            WHERE owner_user_id = $1::uuid AND party_id = $2::uuid
              AND currency_code = $3 AND status = 'POSTED'`,
          [session.userId, voucher.party_id, voucher.currency_code],
        );
        const current = Number(receivableSide ? balanceRows[0]?.receivable ?? 0 : balanceRows[0]?.payable ?? 0);
        if (current - Number(voucher.amount) < -0.00005) {
          throw new BusinessRuleError(
            receivableSide
              ? "لا يمكن عكس أصل الدين لأن هناك تحصيلات مسجلة عليه؛ اعكس التحصيلات المرتبطة أولًا"
              : "لا يمكن عكس أصل المبلغ المستحق لأن هناك سدادًا أو ردًا مسجلًا عليه؛ اعكس حركات التسوية أولًا",
          );
        }
      }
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
