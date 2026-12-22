import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TransactionRunner } from "../../../core/database/transaction-runner";
import { businessTodayKey } from "../../../core/database/business-time";
import { ServerSession, resolveCompanyContext } from "../../../core/auth/session-context";
import {
  AuthorizationError,
  BusinessRuleError,
  ValidationError,
  NotFoundError,
} from "../../../core/errors/domain-error";
import { IdentityRepository } from "../../identity/infrastructure/identity.repository";
import {
  AccountingRepository,
  roundN,
  type JournalLineInput,
} from "../infrastructure/accounting.repository";
import {
  CreateJournalEntryDto,
  type CreateJournalEntryInnerInput,
  ReverseJournalEntryDto,
  SetPeriodStatusDto,
} from "../dto/journal-entry.dto";

@Injectable()
export class AccountingService {
  constructor(
    private readonly txRunner: TransactionRunner,
    private readonly accountingRepo: AccountingRepository,
    private readonly identityRepo: IdentityRepository,
  ) {}

  async createJournalEntry(
    session: ServerSession,
    input: CreateJournalEntryDto,
  ): Promise<{ entryId: string; entryNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isManager && !isAccountant) {
        throw new AuthorizationError(
          "Only an owner, manager or accountant may create manual journal entries",
        );
      }
      return this.createJournalEntryInner(tx, session, {
        memo: input.memo,
        entryDate: input.entryDate ?? null,
        sourceType: input.sourceType ?? null,
        sourceId: input.sourceId ?? null,
        isSystem: false,
        isReversal: false,
        currencyCode: input.currencyCode ?? null,
        exchangeRate: input.exchangeRate ?? null,
        lines: input.lines,
      });
    });
  }

  /**
   * تنفيذ إنشاء القيد المحاسبي المتوازن داخل معاملة ذرية ممرّرة
   */
  async createJournalEntryInner(
    tx: PoolClient,
    session: ServerSession,
    input: CreateJournalEntryInnerInput,
  ): Promise<{ entryId: string; entryNumber: string }> {
    const memo = input.memo?.trim();
    if (!memo) throw new ValidationError("Memo is required");
    if (!input.lines || input.lines.length < 2) {
      throw new ValidationError("A journal entry requires at least two lines");
    }

    // Check fiscal period
    if (!input.isReversal) {
      await this.accountingRepo.assertPeriodOpen(tx, input.entryDate || null);
    }

    // العملة الأساسية + عملة القيد وسعره المجمّد (مع افتراضات آمنة للتوافق الخلفي).
    // احتياط: بعض اختبارات الوحدة تستخدم مستودعاً جزئياً بلا getBaseCurrency.
    const baseCurrency =
      typeof this.accountingRepo.getBaseCurrency === "function"
        ? await this.accountingRepo.getBaseCurrency(tx)
        : "YER";
    const entryCurrency = (input.currencyCode ?? baseCurrency).trim().toUpperCase();
    const entryRate = input.exchangeRate != null ? Number(input.exchangeRate) : 1;
    if (!(entryRate > 0) || !Number.isFinite(entryRate)) {
      throw new ValidationError("exchangeRate must be a positive finite number");
    }

    // Calculate totals
    let totalDebit = 0;
    let totalCredit = 0;
    const cleanLines: JournalLineInput[] = [];

    for (const l of input.lines) {
      const accountCode = l.account_code?.trim();
      const d = roundN(Number(l.debit ?? 0), 2);
      const c = roundN(Number(l.credit ?? 0), 2);
      if (!Number.isFinite(d) || !Number.isFinite(c) || d < 0 || c < 0) {
        throw new ValidationError("Debit and credit amounts must be non-negative finite numbers");
      }
      if (d === 0 && c === 0) continue;
      if (!accountCode) {
        throw new ValidationError("Account code is required on non-zero journal lines");
      }
      if (d > 0 && c > 0) {
        throw new ValidationError("A single journal line cannot have both debit and credit");
      }

      // عملة السطر وسعره: من السطر إن وُجد، وإلا من القيد.
      const lineCurrency = (l.currency_code ?? entryCurrency).trim().toUpperCase();
      const lineRate = l.exchange_rate != null ? Number(l.exchange_rate) : entryRate;
      if (!/^[A-Z]{3}$/.test(lineCurrency)) {
        throw new ValidationError(`Invalid currency code on journal line: ${lineCurrency}`);
      }
      if (!(lineRate > 0) || !Number.isFinite(lineRate)) {
        throw new ValidationError("exchange_rate must be a positive finite number on journal line");
      }

      // المبلغ الأصلي: من السطر إن أرسله المستخدم، وإلا يُشتق من الأساسي/السعر.
      const derivedOriginalDebit = lineRate === 1 ? d : roundN(d / lineRate, 2);
      const derivedOriginalCredit = lineRate === 1 ? c : roundN(c / lineRate, 2);
      const originalDebit =
        l.original_debit != null ? roundN(Number(l.original_debit), 2) : derivedOriginalDebit;
      const originalCredit =
        l.original_credit != null ? roundN(Number(l.original_credit), 2) : derivedOriginalCredit;
      if (
        originalDebit < 0 ||
        originalCredit < 0 ||
        !Number.isFinite(originalDebit) ||
        !Number.isFinite(originalCredit)
      ) {
        throw new ValidationError(
          "original_debit/original_credit must be non-negative finite numbers",
        );
      }

      totalDebit = roundN(totalDebit + d, 2);
      totalCredit = roundN(totalCredit + c, 2);
      cleanLines.push({
        account_code: l.account_code,
        debit: d,
        credit: c,
        partner_type: l.partner_type ?? null,
        partner_id: l.partner_id ?? null,
        memo: l.memo ?? null,
        cost_center_id: l.cost_center_id ?? null,
        project_id: l.project_id ?? null,
        currency_code: lineCurrency,
        exchange_rate: lineRate,
        original_debit: originalDebit,
        original_credit: originalCredit,
      });
    }

    if (totalDebit === 0) {
      throw new ValidationError("Journal entry must have non-zero amounts");
    }
    if (totalDebit !== totalCredit) {
      throw new BusinessRuleError(
        `Journal entry is out of balance: debit ${totalDebit.toFixed(2)}, credit ${totalCredit.toFixed(2)}`,
      );
    }

    const todayStr = businessTodayKey();
    const dateStr = input.entryDate ?? todayStr;
    const entryNumber = await this.accountingRepo.nextJournalNumber(tx, dateStr);

    const entryId = await this.accountingRepo.insertJournalEntry(tx, {
      entryNumber,
      entryDate: dateStr,
      memo,
      sourceType: input.sourceType ?? null,
      sourceId: input.sourceId ?? null,
      isSystem: Boolean(input.isSystem),
      createdBy: session.userId,
      currencyCode: entryCurrency,
      exchangeRate: entryRate,
      baseCurrencyCode: baseCurrency,
      // سياق الشركة (المرحلة 10): يُشتق من الجلسة إن لم يُحدد صراحة (NULL = مشترك).
      companyId: input.companyId ?? resolveCompanyContext(session).companyId,
    });

    const insertedCount = await this.accountingRepo.insertJournalLines(tx, entryId, cleanLines);
    if (insertedCount !== cleanLines.length) {
      throw new BusinessRuleError("Some account codes could not be resolved or are invalid");
    }

    await this.accountingRepo.finalizeEntry(tx, entryId, totalDebit, totalCredit);

    await this.accountingRepo.insertAudit(
      tx,
      "accounting.journal.created",
      "journal_entry",
      entryId,
      session.userId,
      {
        entry_number: entryNumber,
        memo,
        total: totalDebit,
        is_system: input.isSystem,
      },
    );

    return { entryId, entryNumber };
  }

  async reverseJournalEntry(
    session: ServerSession,
    input: ReverseJournalEntryDto,
  ): Promise<{ reversalId: string; reversalNumber: string }> {
    return this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isManager && !isAccountant) {
        throw new AuthorizationError(
          "Only an owner, manager or accountant may reverse journal entries",
        );
      }

      const entry = await this.accountingRepo.lockEntry(tx, input.entryId);
      if (!entry) throw new NotFoundError("journal entry", input.entryId);
      if (entry.is_system) {
        throw new BusinessRuleError(
          "لا يمكن عكس قيد نظامي آلي من شاشة القيود مباشرة — يجب عكس أو تعديل المستند المصدر",
        );
      }
      if (entry.status !== "POSTED") {
        throw new BusinessRuleError(
          `Only posted entries can be reversed (status: ${entry.status})`,
        );
      }

      const reversalDate = await this.resolveReversalDate(tx, input.reversalDate, entry.entry_date);

      const origLines = await this.accountingRepo.entryLines(tx, input.entryId);
      // Flip lines: debit becomes credit, credit becomes debit
      const reversedLines = origLines.map((l) => ({
        account_code: l.account_code,
        debit: l.credit,
        credit: l.debit,
        partner_type: l.partner_type,
        partner_id: l.partner_id,
        memo: `Reversal: ${input.reason}`,
        // الأبعاد تُنقل كما هي، وإلا فقد القيد العكسي توزيعه الإداري.
        cost_center_id: l.cost_center_id ?? null,
        project_id: l.project_id ?? null,
        // العملة والسعر والأصل تُعكس جهتها (مدين/دائن) مع بقاء القيم.
        currency_code: l.currency_code ?? null,
        exchange_rate: l.exchange_rate ?? null,
        original_debit: l.original_credit ?? null,
        original_credit: l.original_debit ?? null,
      }));

      const memo = `عكس قيد ${entry.entry_number} — ${input.reason}`;
      const revResult = await this.createJournalEntryInner(tx, session, {
        memo,
        entryDate: reversalDate,
        sourceType: "journal_entry",
        sourceId: input.entryId,
        isSystem: false,
        isReversal: true,
        // رأس القيد العكسي يحمل عملة القيد الأصلي وسعره المجمّد (لا يرجع للأساسي/1).
        currencyCode: entry.currency_code,
        exchangeRate: entry.exchange_rate != null ? Number(entry.exchange_rate) : null,
        lines: reversedLines,
      });

      await this.accountingRepo.markReversed(tx, input.entryId, revResult.entryId);
      return { reversalId: revResult.entryId, reversalNumber: revResult.entryNumber };
    });
  }

  /** نسخة داخلية تأخذ tx — تُستخدم من وحدة الخزينة (عكس سند مرحّل) داخل نفس المعاملة */
  async reverseJournalEntryInner(
    tx: PoolClient,
    session: ServerSession,
    input: ReverseJournalEntryDto,
  ): Promise<{ reversalId: string; reversalNumber: string }> {
    const entry = await this.accountingRepo.lockEntry(tx, input.entryId);
    if (!entry) throw new NotFoundError("journal entry", input.entryId);
    if (entry.status !== "POSTED") {
      throw new BusinessRuleError(`Only posted entries can be reversed (status: ${entry.status})`);
    }
    if (
      entry.source_type === "fiscal_year_close" ||
      entry.source_type === "fiscal_year_close_reversal"
    ) {
      throw new BusinessRuleError(
        "قيد الإقفال السنوي لا يُعكس يدويًا — استخدم إعادة فتح السنة من شاشة الإقفال",
      );
    }

    const reversalDate = await this.resolveReversalDate(tx, input.reversalDate, entry.entry_date);

    const origLines = await this.accountingRepo.entryLines(tx, input.entryId);
    const reversedLines = origLines.map((l) => ({
      account_code: l.account_code,
      debit: l.credit,
      credit: l.debit,
      partner_type: l.partner_type,
      partner_id: l.partner_id,
      memo: `Reversal: ${input.reason}`,
      cost_center_id: l.cost_center_id ?? null,
      project_id: l.project_id ?? null,
      currency_code: l.currency_code ?? null,
      exchange_rate: l.exchange_rate ?? null,
      original_debit: l.original_credit ?? null,
      original_credit: l.original_debit ?? null,
    }));

    const memo = `عكس قيد ${entry.entry_number} — ${input.reason}`;
    const revResult = await this.createJournalEntryInner(tx, session, {
      memo,
      entryDate: reversalDate,
      sourceType: "journal_entry",
      sourceId: input.entryId,
      isSystem: false,
      isReversal: true,
      // رأس القيد العكسي يحمل عملة القيد الأصلي وسعره المجمّد.
      currencyCode: entry.currency_code,
      exchangeRate: entry.exchange_rate != null ? Number(entry.exchange_rate) : null,
      lines: reversedLines,
    });

    await this.accountingRepo.markReversed(tx, input.entryId, revResult.entryId);
    return { reversalId: revResult.entryId, reversalNumber: revResult.entryNumber };
  }

  async assertPeriodOpen(tx: PoolClient, date: string | null): Promise<void> {
    await this.accountingRepo.assertPeriodOpen(tx, date);
  }

  /**
   * العكس تصحيح لاحق، وليس ترحيلاً جديداً داخل تاريخ المستند بالضرورة.
   * إذا أُغلقت فترة القيد الأصلي، يُرحّل العكس في تاريخ العمل الحالي المفتوح
   * حتى لا يفشل إلغاء سند قديم بسبب قفل الفترة.
   */
  private async resolveReversalDate(
    tx: PoolClient,
    requestedDate: string | null | undefined,
    originalDate: string,
  ): Promise<string> {
    const candidate = requestedDate || originalDate;
    const { rows } = await tx.query<{ status: string | null }>(
      `SELECT status::text
         FROM public.fiscal_periods
        WHERE $1::date BETWEEN start_date AND end_date
        LIMIT 1`,
      [candidate],
    );
    if (rows[0]?.status !== "CLOSED") {
      await this.accountingRepo.assertPeriodOpen(tx, candidate);
      return candidate;
    }

    const currentDate = businessTodayKey();
    await this.accountingRepo.assertPeriodOpen(tx, currentDate);
    return currentDate;
  }

  async findActiveEntryBySource(
    tx: PoolClient,
    sourceType: string,
    sourceId: string,
  ): Promise<{ id: string; entryNumber: string; entryDate: string } | null> {
    const { rows } = await tx.query<{
      id: string;
      entry_number: string;
      entry_date: string;
    }>(
      `SELECT id::text, entry_number, entry_date::text
         FROM public.journal_entries
        WHERE source_type = $1
          AND source_id = $2::uuid
          AND status = 'POSTED'
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
      [sourceType, sourceId],
    );
    if (!rows[0]) return null;
    return {
      id: rows[0].id,
      entryNumber: rows[0].entry_number,
      entryDate: rows[0].entry_date,
    };
  }

  async setPeriodStatus(session: ServerSession, input: SetPeriodStatusDto): Promise<void> {
    await this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isManager && !isAccountant) {
        throw new AuthorizationError(
          "Only an owner, manager or accountant may manage fiscal periods",
        );
      }

      const period = await this.accountingRepo.lockFiscalPeriod(tx, input.periodId);
      if (!period) throw new NotFoundError("fiscal period", input.periodId);

      await this.accountingRepo.updateFiscalPeriodStatus(
        tx,
        input.periodId,
        input.status,
        input.status === "CLOSED" ? session.userId : null,
      );

      await this.accountingRepo.insertAudit(
        tx,
        "accounting.period.status_changed",
        "fiscal_period",
        input.periodId,
        session.userId,
        { status: input.status },
      );
    });
  }

  /** تفعيل عقد مقدم/مؤجل من حالة DRAFT إلى ACTIVE مع التدقيق والسجل */
  async activatePrepaidContract(session: ServerSession, contractId: string): Promise<void> {
    await this.txRunner.withTransaction(async (tx) => {
      const isOwner = await this.identityRepo.hasRole(tx, session.userId, "owner");
      const isManager = await this.identityRepo.hasRole(tx, session.userId, "manager");
      const isAccountant = await this.identityRepo.hasRole(tx, session.userId, "accountant");
      if (!isOwner && !isManager && !isAccountant) {
        throw new AuthorizationError(
          "Only an owner, manager or accountant may activate prepaid contracts",
        );
      }

      const { rows } = await tx.query<{
        id: string;
        contract_number: string;
        status: string;
        total_amount: number;
      }>(
        "SELECT id, contract_number, status, total_amount FROM public.prepaid_and_deferred_contracts WHERE id = $1::uuid FOR UPDATE",
        [contractId],
      );
      const contract = rows[0];
      if (!contract) throw new NotFoundError("prepaid contract", contractId);
      if (contract.status !== "DRAFT") {
        throw new BusinessRuleError(
          `Contract ${contract.contract_number} is already in status ${contract.status}`,
        );
      }
      await tx.query(
        "UPDATE public.prepaid_and_deferred_contracts SET status = 'ACTIVE' WHERE id = $1::uuid",
        [contractId],
      );

      await tx.query(
        `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
         VALUES ($1::uuid, $2, 'prepaid_contract', $3::uuid, $4::jsonb)`,
        [
          session.userId,
          "prepaid_contract.activated",
          contractId,
          JSON.stringify({
            contract_number: contract.contract_number,
            total_amount: contract.total_amount,
          }),
        ],
      );
    });
  }
}
