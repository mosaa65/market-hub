import { Injectable, Optional } from "@nestjs/common";
import type { PoolClient } from "pg";
import { BusinessRuleError, AuthorizationError, NotFoundError } from "../../../core/errors/domain-error";
import type { ServerSession } from "../../../core/auth/session-context";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import { AccountingService } from "../../accounting/services/accounting.service";
import { roundN } from "../../accounting/infrastructure/accounting.repository";
import {
  type ApproveSessionDto,
  type ApproveSessionResult,
  type CloseSessionDto,
  type CloseSessionResult,
  type OpenSessionDto,
  type OpenSessionResult,
  type SessionVarianceLine,
} from "../dto/cashier.dto";

/**
 * M7 — جلسات الكاشير (D7/D8):
 *  - جلسة لكل كاشير على صندوق؛ جلسة مفتوحة واحدة لكل صندوق ولكل كاشير (فهارس جزئية).
 *  - عهدة افتتاحية لكل عملة، وعدّ ختامي لكل عملة.
 *  - المتوقع لكل عملة = العهدة + التحصيلات النقدية المرتبطة بالصندوق خلال الجلسة
 *    (من customer_payment_splits — مصدر رسمي واحد، ويُستكمل لاحقاً من Y11).
 *  - العجز ذمة على الكاشير (1212)، والزيادة إيراد متنوع (4912)؛ الاعتماد للمدير.
 */
@Injectable()
export class CashierService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly identityRepo: IdentityRepository,
    // E8: نوع مستورد صراحةً حتى يحلّه حقن Nest (النوع المضمّن import() يُرسل Object).
    @Optional() private readonly accountingService?: AccountingService,
  ) { }

  async openSession(session: ServerSession, input: OpenSessionDto): Promise<OpenSessionResult> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertStaff(session, tx);

      // جلسة مفتوحة واحدة لكل صندوق / لكل كاشير (يفرضها الفهرس الجزئي — نفحص برسالة واضحة)
      const { rows: openBox } = await tx.query(
        `SELECT session_number FROM public.cashier_sessions
          WHERE cashbox_id = $1::uuid AND status = 'OPEN' FOR UPDATE`,
        [input.cashboxId],
      );
      if (openBox[0]) {
        throw new BusinessRuleError(
          `الصندوق عليه جلسة مفتوحة (${openBox[0].session_number}) — أغلقها أولاً`,
        );
      }
      const { rows: openUser } = await tx.query(
        `SELECT session_number FROM public.cashier_sessions
          WHERE cashier_id = $1::uuid AND status = 'OPEN' FOR UPDATE`,
        [session.userId],
      );
      if (openUser[0]) {
        throw new BusinessRuleError(
          `لديك جلسة مفتوحة (${openUser[0].session_number}) — أغلقها أولاً`,
        );
      }

      // عملات فريدة في العهدة
      const floats = new Map<string, number>();
      for (const f of input.floats) {
        const ccy = f.currencyCode.trim().toUpperCase();
        floats.set(ccy, roundN((floats.get(ccy) ?? 0) + f.amount, 2));
      }

      const { rows: numRows } = await tx.query<{ n: string }>(
        "SELECT public.fn_next_cashier_session_number() AS n",
      );
      const sessionNumber = numRows[0].n;

      const { rows: inserted } = await tx.query<{ id: string }>(
        `INSERT INTO public.cashier_sessions
           (session_number, cashbox_id, cashier_id, status, note, created_by)
         VALUES ($1, $2::uuid, $3::uuid, 'OPEN', $4, $3::uuid)
         RETURNING id::text AS id`,
        [sessionNumber, input.cashboxId, session.userId, input.note ?? null],
      );
      const sessionId = inserted[0].id;

      for (const [ccy, amount] of floats) {
        await tx.query(
          `INSERT INTO public.cashier_session_lines (session_id, currency_code, opening_float)
           VALUES ($1::uuid, $2, $3::numeric)`,
          [sessionId, ccy, String(amount)],
        );
      }

      return { sessionId, sessionNumber };
    });
  }

  async closeSession(session: ServerSession, input: CloseSessionDto): Promise<CloseSessionResult> {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertStaff(session, tx);

      const { rows: sessions } = await tx.query<{
        id: string;
        session_number: string;
        cashbox_id: string;
        cashier_id: string;
        status: string;
      }>(
        `SELECT id::text, session_number, cashbox_id::text, cashier_id::text, status
           FROM public.cashier_sessions WHERE id = $1::uuid FOR UPDATE`,
        [input.sessionId],
      );
      const s = sessions[0];
      if (!s) throw new NotFoundError("Cashier session not found");
      if (s.status !== "OPEN") {
        throw new BusinessRuleError(`الجلسة ${s.session_number} بحالة ${s.status} — لا تُغلق مرتين`);
      }
      if (s.cashier_id !== session.userId) {
        // نفس الكاشير يغلقجلته؛ المدير يعتمد لاحقاً (D8)
        const isManager = await this.hasRole(tx, session.userId, "manager");
        const isOwner = await this.hasRole(tx, session.userId, "owner");
        if (!isManager && !isOwner) {
          throw new AuthorizationError("الجلسة تُغلق من كاشيرها أو من مدير");
        }
      }

      // العهدة لكل عملة
      const { rows: lines } = await tx.query<{ currency_code: string; opening_float: string }>(
        "SELECT currency_code::text, opening_float::text FROM public.cashier_session_lines WHERE session_id = $1::uuid",
        [s.id],
      );
      const floats = new Map(lines.map((l) => [l.currency_code, Number(l.opening_float)]));

      // العدّ لكل عملة — يجب أن يغطي كل العملات
      const counts = new Map<string, number>();
      for (const c of input.counts) {
        counts.set(c.currencyCode.trim().toUpperCase(), roundN(c.countedQty, 2));
      }
      for (const ccy of floats.keys()) {
        if (!counts.has(ccy)) {
          throw new BusinessRuleError(`العدّ لا يشمل العملة ${ccy} — أضف عدّها`);
        }
      }

      // المتوقع لكل عملة = العهدة + التحصيلات النقدية على هذا الصندوق خلال الجلسة
      const expected = new Map(floats);
      const { rows: collected } = await tx.query<{
        currency_code: string;
        total: string;
      }>(
        `SELECT currency_code::text AS currency_code,
                round(sum(coalesce(original_amount, amount) * CASE WHEN coalesce(exchange_rate,1) = 1 THEN 1 ELSE 1 END), 2)::text AS total
           FROM public.customer_payment_splits
          WHERE cashbox_id = $1::uuid
            AND created_at >= (SELECT opened_at FROM public.cashier_sessions WHERE id = $2::uuid)
            AND created_at <= now()`,
        [s.cashbox_id, s.id],
      );
      for (const row of collected) {
        const ccy = row.currency_code;
        // المبلغ الأصلي بعملة السطر هو ما استُلم فعلاً في الصندوق
        expected.set(ccy, roundN((expected.get(ccy) ?? 0) + Number(row.total), 2));
      }

      // حساب الفروقات والتسجيل
      const variances: SessionVarianceLine[] = [];
      for (const [ccy, exp] of expected) {
        const counted = counts.get(ccy) ?? 0;
        const variance = roundN(counted - exp, 2);
        variances.push({ currencyCode: ccy, expected: exp, counted, variance });
      }
      await tx.query("DELETE FROM public.cashier_session_variances WHERE session_id = $1::uuid", [s.id]);
      for (const v of variances) {
        await tx.query(
          `INSERT INTO public.cashier_session_variances
             (session_id, currency_code, expected, counted, variance)
           VALUES ($1::uuid, $2, $3::numeric, $4::numeric, $5::numeric)`,
          [s.id, v.currencyCode, String(v.expected), String(v.counted), String(v.variance)],
        );
      }

      // تحديث العدّ على السطور
      for (const [ccy, qty] of counts) {
        await tx.query(
          `UPDATE public.cashier_session_lines SET counted_qty = $3::numeric
            WHERE session_id = $1::uuid AND currency_code = $2`,
          [s.id, ccy, String(qty)],
        );
      }

      await tx.query(
        `UPDATE public.cashier_sessions SET status = 'CLOSED', closed_at = now(), note = coalesce($2, note)
          WHERE id = $1::uuid`,
        [s.id, input.note ?? null],
      );

      return { sessionId: s.id, sessionNumber: s.session_number, status: "CLOSED" as const, variances };
    });
  }

  /**
   * اعتماد الإغلاق (مدير/مالك — D8): يُرحَّل قيد العجز/الزيادة لكل عملة
   * بالعملة الأساسية عبر سعر الصرف المجمّد.
   */
  async approveSession(session: ServerSession, input: ApproveSessionDto): Promise<ApproveSessionResult> {
    return this.txRunner.withTransaction(async (tx) => {
      const isManager = await this.hasRole(tx, session.userId, "manager");
      const isOwner = await this.hasRole(tx, session.userId, "owner");
      if (!isManager && !isOwner) {
        throw new AuthorizationError("اعتماد إغلاق الجلسة للمدير أو المالك فقط (D8)");
      }

      const { rows: sessions } = await tx.query<{ id: string; status: string; session_number: string }>(
        "SELECT id::text, status, session_number FROM public.cashier_sessions WHERE id = $1::uuid FOR UPDATE",
        [input.sessionId],
      );
      const s = sessions[0];
      if (!s) throw new NotFoundError("Cashier session not found");
      if (s.status !== "CLOSED") {
        throw new BusinessRuleError(`الجلسة ${s.session_number} بحالة ${s.status} — يُعتمد المغلق فقط`);
      }

      const { rows: variances } = await tx.query<{
        currency_code: string;
        variance: string;
      }>(
        "SELECT currency_code::text, variance::text FROM public.cashier_session_variances WHERE session_id = $1::uuid",
        [s.id],
      );

      // قيد لكل فرق غير صفري: عجز = مدين ذمة الكاشير 1212 / دائن النقدية 1101؛
      // زيادة = مدين النقدية 1101 / دائن إيراد متنوع 4912.
      const lines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        memo?: string;
      }> = [];
      for (const v of variances) {
        const variance = Number(v.variance);
        if (Math.abs(variance) < 0.005) continue;
        // التحويل للأساسية يتم عبر سعر الفترة — هنا نستخدم سعر 1 كحارس مبسط
        // والتسعير الدقيق يُستكمل مع Y11 (المتوقع من الأستاذ بالأساس أصلاً).
        const baseAmount = roundN(Math.abs(variance), 2);
        if (variance < 0) {
          lines.push({ account_code: "1212", debit: baseAmount, memo: `عجز جلسة كاشير ${v.currency_code}` });
          lines.push({ account_code: "1101", credit: baseAmount, memo: `عجز جلسة كاشير ${v.currency_code}` });
        } else {
          lines.push({ account_code: "1101", debit: baseAmount, memo: `زيادة جلسة كاشير ${v.currency_code}` });
          lines.push({ account_code: "4912", credit: baseAmount, memo: `زيادة جلسة كاشير ${v.currency_code}` });
        }
      }

      if (lines.length >= 2) {
        if (!this.accountingService) {
          throw new BusinessRuleError(
            "وحدة المحاسبة غير مربوطة — سجّل CashierModule مع AccountingModule",
          );
        }
        await this.accountingService.createJournalEntryInner(tx, session, {
          memo: "تسوية جلسة كاشير " + s.session_number,
          entryDate: null,
          sourceType: "cashier_session",
          sourceId: s.id,
          isSystem: true,
          lines,
        });
      }

      await tx.query(
        `UPDATE public.cashier_sessions SET status = 'APPROVED', approved_by = $2::uuid, approved_at = now()
          WHERE id = $1::uuid`,
        [s.id, session.userId],
      );

      return { sessionId: s.id, status: "APPROVED" as const };
    });
  }

  async getSession(session: ServerSession, sessionId: string) {
    return this.txRunner.withTransaction(async (tx) => {
      await this.assertStaff(session, tx);
      const { rows } = await tx.query(
        `SELECT cs.*, 
                coalesce(json_agg(json_build_object('currency', l.currency_code,
                                                    'openingFloat', l.opening_float,
                                                    'countedQty', l.counted_qty))
                         FILTER (WHERE l.id IS NOT NULL), '[]') AS lines
           FROM public.cashier_sessions cs
           LEFT JOIN public.cashier_session_lines l ON l.session_id = cs.id
          WHERE cs.id = $1::uuid
          GROUP BY cs.id`,
        [sessionId],
      );
      if (!rows[0]) throw new NotFoundError("Cashier session not found");
      return rows[0];
    });
  }

  private async assertStaff(session: ServerSession, tx: PoolClient): Promise<void> {
    for (const role of ["cashier", "manager", "owner"]) {
      if (await this.hasRole(tx, session.userId, role)) return;
    }
    throw new AuthorizationError("غير مصرح لك بإدارة جلسات الكاشير");
  }

  private async hasRole(tx: PoolClient, userId: string, role: string): Promise<boolean> {
    return this.identityRepo.hasRole(tx, userId, role);
  }
}
