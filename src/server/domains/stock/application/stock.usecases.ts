/**
 * Use Cases: المخزون — المرحلة 4.
 * post_stock_adjustment، create/update_opening_balance،
 * set_company_costing_method — مطابقة لدوال 006/009 الأصلية حرفيًا (التحقق،
 * الترتيب، رسائل الرفض).
 *
 * اعتماديات موثقة في DECISIONS-LOG:
 *  - المحاسبة عبر createJournalEntryInner المنقولة (المرحلة 15) — بلا جسور SQL.
 *  - item_effective_policy — تبقى في القاعدة (تستخدمها سياسات RLS).
 */
import type { PoolClient } from "pg";
import { AuthorizationError, BusinessRuleError } from "@/server/shared/errors/domain-error";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import { hasRole } from "@/server/domains/identity/infrastructure/identity.repository";
import { postStockDelta } from "./engine";
import {
  createJournalEntryInner,
  reverseJournalEntryInner,
} from "@/server/domains/accounting/application/accounting.usecases";
import {
  balanceOpeningDocumentToCapital,
  deleteOpeningLines,
  fixAdjustmentMovementReason,
  insertAudit,
  insertCostingPolicyHistory,
  insertOpeningBalanceDocument,
  insertOpeningBalanceLine,
  openingBankAccount,
  openingCashboxAccount,
  insertStockAdjustment,
  insertStockAdjustmentItem,
  insertStockTransfer,
  insertStockTransferItem,
  itemNatureAndPolicy,
  lockCostingSettings,
  lockOpeningDocument,
  nextStockAdjustmentNumber,
  nextTransferNumber,
  OPENING_SECTIONS,
  productCostPrice,
  roundN,
  sectionSide,
  stockItemClassCode,
  updateCostingSettings,
  updateOpeningDocument,
  updateStockAdjustmentTotal,
  anyCompanyStockOrCostLayers,
  isStaff,
  type OpeningLineInput,
} from "../infrastructure/stock.repository";

async function assertAnyRole(
  tx: PoolClient,
  session: ServerSession,
  roles: string[],
  message: string,
): Promise<void> {
  for (const r of roles) {
    if (await hasRole(tx, session.userId, r)) return;
  }
  throw new AuthorizationError(message);
}

async function itemEffectivePolicy(tx: PoolClient, productId: string): Promise<string> {
  const { rows } = await tx.query<{ policy: string }>(
    "SELECT public.item_effective_policy($1::uuid)::text AS policy",
    [productId],
  );
  return rows[0].policy;
}

// ── post_stock_adjustment ──────────────────────────────────────────────────

export interface AdjustmentLineInput {
  productId: string;
  /** موقعة: موجب يزيد، سالب ينقص. */
  quantity: number;
  unitCost: number;
  note?: string | null;
}

export async function postStockAdjustment(
  session: ServerSession,
  input: {
    warehouseId: string;
    reason: string;
    note?: string | null;
    effectiveDate?: string | null;
    items: AdjustmentLineInput[];
  },
): Promise<{ adjustmentId: string }> {
  return withTransaction(async (tx) => {
    await assertAnyRole(
      tx,
      session,
      ["owner", "manager", "warehouse", "accountant"],
      "You are not permitted to post stock adjustments",
    );
    if (!input.warehouseId) throw new BusinessRuleError("Warehouse is required");
    if (!input.reason || input.reason.trim() === "") {
      throw new BusinessRuleError("A documented reason is required for every stock adjustment");
    }
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BusinessRuleError("A stock adjustment requires at least one item");
    }

    for (const line of input.items) {
      if (!line.productId || line.quantity === null || line.quantity === 0) {
        throw new BusinessRuleError(
          "Every adjustment line requires an item and a non-zero quantity",
        );
      }
      const { nature } = await itemNatureAndPolicy(tx, line.productId);
      if (nature === null) {
        throw new BusinessRuleError(`Item ${line.productId} does not exist`);
      }
      if (nature === "SERVICE") {
        throw new BusinessRuleError(
          `Item ${line.productId} is a SERVICE and has no inventory to adjust`,
        );
      }
      const policy = await itemEffectivePolicy(tx, line.productId);
      if (policy !== "TRACKED") {
        throw new BusinessRuleError(
          `Item ${line.productId} has inventory policy ${policy}, so it has no inventory balance to adjust`,
        );
      }
    }

    const number = await nextStockAdjustmentNumber(tx);
    const adjustmentId = await insertStockAdjustment(tx, {
      number,
      warehouseId: input.warehouseId,
      effectiveDate: input.effectiveDate ?? null,
      reason: input.reason.trim(),
      note: input.note ?? null,
      createdBy: session.userId,
    });

    let total = 0;
    // سطور القيد تُجمع هنا وتُرحَّل عبر create_journal_entry (انتقالي — المرحلة 9)
    const journalLines: Array<Record<string, unknown>> = [];

    for (const line of input.items) {
      // لا نثق بتكلفة يرسلها المتصفح: التسوية تُقيَّم بمتوسط المستودع المختار
      // المحفوظ في طبقات التكلفة، مع رجوع لسعر الصنف إذا لم توجد طبقات.
      const unitCost = (await productCostPrice(tx, line.productId, input.warehouseId)) ?? 0;
      const lineTotal = roundN(Math.abs(line.quantity) * unitCost, 2);
      total += lineTotal;
      const stockCode = await stockItemClassCode(tx, line.productId);

      await insertStockAdjustmentItem(tx, {
        adjustmentId,
        productId: line.productId,
        quantity: line.quantity,
        unitCost,
        totalCost: lineTotal,
        note: line.note ?? null,
      });

      await postStockDelta(tx, {
        productId: line.productId,
        warehouseId: input.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: line.quantity,
        unitCost,
        movementKind: "ADJUSTMENT",
        sourceType: "stock_adjustment",
        sourceId: adjustmentId,
        note: line.note ?? input.reason.trim(),
        actorId: session.userId,
        movementTypeLegacy: "adjustment",
      });

      if (line.quantity < 0) {
        journalLines.push({
          account_code: "5921",
          debit: lineTotal,
          memo: `نقص جرد — ${input.reason.trim()}`,
        });
        journalLines.push({ account_code: stockCode, credit: lineTotal, memo: "مخزون" });
      } else {
        journalLines.push({ account_code: stockCode, debit: lineTotal, memo: "فائض جرد" });
        journalLines.push({
          account_code: "5911",
          credit: lineTotal,
          memo: `فائض جرد — ${input.reason.trim()}`,
        });
      }
    }

    // قيد قاعدة البيانات يشترط سببًا موثقًا لكل حركة تسوية.
    await fixAdjustmentMovementReason(tx, adjustmentId, input.reason.trim());
    await updateStockAdjustmentTotal(tx, adjustmentId, total);

    // T-09: قيد التسوية في الأستاذ — عبر usecase المحاسبة المنقول (المرحلة 15).
    let journalEntryId: string | null = null;
    if (total > 0 && journalLines.length >= 2) {
      const entryId = await createJournalEntryInner(tx, session, {
        memo: `تسوية مخزون ${number}`,
        entryDate: input.effectiveDate ?? null,
        sourceType: "stock_adjustment",
        sourceId: adjustmentId,
        isSystem: true,
        lines: journalLines as never,
      });
      journalEntryId = entryId;
    }

    await insertAudit(tx, {
      actorId: session.userId,
      action: "stock_adjustment.posted",
      entityType: "stock_adjustment",
      entityId: adjustmentId,
      payload: {
        document_number: number,
        warehouse_id: input.warehouseId,
        reason: input.reason.trim(),
        effective_date: input.effectiveDate ?? null,
        lines: input.items.length,
        total_value: total,
        journal_entry_id: journalEntryId,
      },
    });
    return { adjustmentId };
  });
}

// ── create_opening_balance / update_opening_balance ───────────────────────

function validateOpeningLine(l: OpeningLineInput): void {
  if (!OPENING_SECTIONS.includes(l.section as (typeof OPENING_SECTIONS)[number])) {
    throw new BusinessRuleError(`Unknown opening section: ${l.section}`);
  }
  if (l.section === "STOCK") {
    if (!l.productId) {
      throw new BusinessRuleError("Stock opening line requires a product");
    }
    if (!l.warehouseId) {
      throw new BusinessRuleError("Stock opening line requires a warehouse");
    }
    const qty = Number(l.quantity ?? 0);
    if (qty <= 0) {
      throw new BusinessRuleError("Stock opening line requires a quantity greater than zero");
    }
    const cost = Number(l.unitCost ?? 0);
    if (cost < 0) {
      throw new BusinessRuleError("Stock opening line unit cost cannot be negative");
    }
  }
  const amount = l.amount ?? 0;
  if (amount <= 0) {
    throw new BusinessRuleError(`Line amount must be greater than zero (section ${l.section})`);
  }
  if (l.section === "RECEIVABLE" && !l.customerId) {
    throw new BusinessRuleError("Receivable opening line requires a customer");
  }
  if (l.section === "PAYABLE" && !l.supplierId) {
    throw new BusinessRuleError("Payable opening line requires a supplier");
  }
}
/** المورد النقدي كيان تجميعي للمشتريات الفورية، وليس مورداً ذا رصيد افتتاحي مستقل. */
async function assertOpeningSupplierIsNotSystemCash(
  tx: PoolClient,
  supplierId: string | null | undefined,
): Promise<void> {
  if (!supplierId) return;
  const { rows } = await tx.query<{ is_system: boolean }>(
    "SELECT is_system FROM public.suppliers WHERE id = $1::uuid",
    [supplierId],
  );
  if (!rows[0]) throw new BusinessRuleError("Opening balance supplier does not exist");
  if (rows[0].is_system) {
    throw new BusinessRuleError(
      "Opening balances cannot be assigned to the system cash supplier; record balances against the actual suppliers",
    );
  }
}

async function assertOpeningRole(
  tx: PoolClient,
  session: ServerSession,
  verb: "open" | "edit",
): Promise<void> {
  for (const r of ["owner", "manager", "accountant"]) {
    if (await hasRole(tx, session.userId, r)) return;
  }
  throw new AuthorizationError(
    verb === "open"
      ? "Only an owner, manager or accountant may open the books"
      : "Only an owner, manager or accountant may edit opening balances",
  );
}

function parseOpeningLines(lines: unknown): OpeningLineInput[] {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new BusinessRuleError("An opening entry needs at least one line");
  }
  return lines as OpeningLineInput[];
}

export async function createOpeningBalance(
  session: ServerSession,
  input: { effectiveDate: string; lines: unknown; notes?: string | null },
): Promise<{ documentId: string }> {
  return withTransaction(async (tx) => {
    await assertOpeningRole(tx, session, "open");
    if (!input.effectiveDate) throw new BusinessRuleError("Effective date is required");
    const lines = parseOpeningLines(input.lines);

    const { rows: seqRows } = await tx.query<{ n: string }>(
      "SELECT 'OB-' || to_char($1::date, 'YYYYMMDD') || '-' || lpad(nextval('public.opening_balance_seq')::text, 3, '0') AS n",
      [input.effectiveDate],
    );
    const number = seqRows[0].n;
    const documentId = await insertOpeningBalanceDocument(tx, {
      number,
      effectiveDate: input.effectiveDate,
      notes: input.notes ?? null,
      createdBy: session.userId,
    });

    for (const l of lines) {
      validateOpeningLine(l);
      if (l.section === "RECEIVABLE" && l.customerId) {
        const { rows: cRow } = await tx.query<{ is_system: boolean }>(
          "SELECT is_system FROM public.customers WHERE id = $1::uuid",
          [l.customerId],
        );
        if (cRow[0]?.is_system) {
          throw new BusinessRuleError(
            "لا يمكن تسجيل رصيد افتتاحي على حساب العميل النقدي العام (حساب نظامي للمبيعات الفورية)",
          );
        }
      }
      if (l.section === "PAYABLE") {
        await assertOpeningSupplierIsNotSystemCash(tx, l.supplierId);
      }
      if (l.section === "CASH") {
        const cashboxId = l.cashboxId ?? (l.refType === "cashbox" ? l.refId : null);
        if (!cashboxId) {
          throw new BusinessRuleError("An opening cash balance must be linked to a cashbox");
        }
        await openingCashboxAccount(tx, cashboxId);
      }
      if (l.section === "BANK") {
        const bankAccountId = l.bankAccountId ?? (l.refType === "bank_account" ? l.refId : null);
        if (!bankAccountId) {
          throw new BusinessRuleError(
            "An opening bank or wallet balance must be linked to a bank account",
          );
        }
        await openingBankAccount(tx, bankAccountId);
      }
      const side = l.side === "DEBIT" || l.side === "CREDIT" ? l.side : sectionSide(l.section);
      await insertOpeningBalanceLine(tx, documentId, l, side);
    }
    // موازنة إلزامية برأس المال: لا يحفظ النظام قيداً افتتاحياً غير متوازن.
    await balanceOpeningDocumentToCapital(tx, documentId);
    return { documentId };
  });
}

export async function updateOpeningBalance(
  session: ServerSession,
  input: { documentId: string; effectiveDate: string; lines: unknown; notes?: string | null },
): Promise<{ documentId: string }> {
  return withTransaction(async (tx) => {
    await assertOpeningRole(tx, session, "edit");
    if (!input.effectiveDate) throw new BusinessRuleError("Effective date is required");
    const lines = parseOpeningLines(input.lines);

    const doc = await lockOpeningDocument(tx, input.documentId);
    if (!doc || doc.status !== "DRAFT") {
      throw new BusinessRuleError("Only a draft opening document can be edited");
    }

    await updateOpeningDocument(tx, {
      documentId: input.documentId,
      effectiveDate: input.effectiveDate,
      notes: input.notes ?? null,
    });
    await deleteOpeningLines(tx, input.documentId);

    for (const l of lines) {
      validateOpeningLine(l);
      if (l.section === "RECEIVABLE" && l.customerId) {
        const { rows: cRow } = await tx.query<{ is_system: boolean }>(
          "SELECT is_system FROM public.customers WHERE id = $1::uuid",
          [l.customerId],
        );
        if (cRow[0]?.is_system) {
          throw new BusinessRuleError(
            "لا يمكن تسجيل رصيد افتتاحي على حساب العميل النقدي العام (حساب نظامي للمبيعات الفورية)",
          );
        }
      }
      if (l.section === "PAYABLE") {
        await assertOpeningSupplierIsNotSystemCash(tx, l.supplierId);
      }
      if (l.section === "CASH") {
        const cashboxId = l.cashboxId ?? (l.refType === "cashbox" ? l.refId : null);
        if (!cashboxId) {
          throw new BusinessRuleError("An opening cash balance must be linked to a cashbox");
        }
        await openingCashboxAccount(tx, cashboxId);
      }
      if (l.section === "BANK") {
        const bankAccountId = l.bankAccountId ?? (l.refType === "bank_account" ? l.refId : null);
        if (!bankAccountId) {
          throw new BusinessRuleError(
            "An opening bank or wallet balance must be linked to a bank account",
          );
        }
        await openingBankAccount(tx, bankAccountId);
      }
      const side = l.side === "DEBIT" || l.side === "CREDIT" ? l.side : sectionSide(l.section);
      await insertOpeningBalanceLine(tx, input.documentId, l, side);
    }
    // نفس الموازنة الإلزامية بعد أي تعديل على المسودة.
    await balanceOpeningDocumentToCapital(tx, input.documentId);
    return { documentId: input.documentId };
  });
}

// ── set_company_costing_method ─────────────────────────────────────────────

export async function setCompanyCostingMethod(
  session: ServerSession,
  input: { method: string; source?: string | null; notes?: string | null },
): Promise<{ changed: boolean }> {
  return withTransaction(async (tx) => {
    const ownerOk =
      (await hasRole(tx, session.userId, "owner")) ||
      (await hasRole(tx, session.userId, "manager"));
    if (!ownerOk) {
      throw new AuthorizationError(
        "Only an owner or manager can change the company costing method",
      );
    }

    const method = (input.method ?? "").trim().toUpperCase();
    if (method !== "MOVING_AVERAGE") {
      throw new BusinessRuleError(
        "Only MOVING_AVERAGE is currently available. FIFO valuation layers and standard cost variance posting are not complete.",
      );
    }

    const old = await lockCostingSettings(tx);
    if (old === null) {
      throw new BusinessRuleError("Company costing settings row is missing");
    }
    if (old === "MOVING_AVERAGE") return { changed: false };

    if (await anyCompanyStockOrCostLayers(tx)) {
      throw new BusinessRuleError(
        "Cannot switch the saved costing method while company stock or non-zero cost layers exist. Reconcile the balances before changing the valuation method.",
      );
    }

    await updateCostingSettings(tx, { notes: input.notes ?? null, updatedBy: session.userId });
    await insertCostingPolicyHistory(tx, {
      previous: old,
      notes: input.notes ?? null,
      changedBy: session.userId,
    });
    return { changed: true };
  });
}

// ── post_opening_balance (نقل كامل — 13.2) ──────────────────────────────────

/** التنفيذ الداخلي داخل معاملة ممرّرة — كما الأصل حرفيًا (009). */
export async function postOpeningBalanceInner(
  tx: PoolClient,
  session: ServerSession,
  documentId: string,
): Promise<string> {
  const userId = session.userId;
  let ok = false;
  for (const r of ["owner", "manager", "accountant"]) {
    if (await hasRole(tx, userId, r)) {
      ok = true;
      break;
    }
  }
  if (!ok) {
    throw new AuthorizationError("Only an owner, manager or accountant may post opening balances");
  }

  const doc = await lockOpeningDocument(tx, documentId);
  if (!doc) throw new BusinessRuleError("Opening document not found");
  if (doc.status !== "DRAFT") {
    throw new BusinessRuleError(`Document ${doc.documentNumber} is already ${doc.status}`);
  }

  /*
   * الموازنة برأس المال تُطبَّق عند الحفظ (create/update) إلزامياً، لكن نُعيدها هنا
   * أيضاً لأن المسودات المحفوظة قبل هذا التغيير (أو القيود الواردة من مسارات قديمة)
   * قد تصل غير متوازنة. نفس الدالة تعيد الضبط بالفرق فقط، فلا يتكرر سطر رأس المال.
   */
  const balance = await balanceOpeningDocumentToCapital(tx, documentId);
  const debit = balance.debit;
  const credit = balance.credit;
  const { rows: capRows } = await tx.query<{ capital: string }>(
    `SELECT coalesce(sum(amount) FILTER (WHERE section = 'CAPITAL'), 0)::text AS capital
       FROM public.opening_balance_lines WHERE document_id = $1::uuid`,
    [documentId],
  );
  const capital = Number(capRows[0]?.capital ?? 0);

  const { rows: lines } = await tx.query<Record<string, unknown>>(
    "SELECT * FROM public.opening_balance_lines WHERE document_id = $1::uuid ORDER BY id",
    [documentId],
  );

  // يشمل المسودات القديمة التي سبقت فرض منع المورد النقدي عند إنشاء السطر.
  for (const l of lines) {
    if (l.section === "PAYABLE") {
      await assertOpeningSupplierIsNotSystemCash(tx, l.supplier_id as string | null);
    }
  }

  const jl: Array<{
    account_code: string;
    debit?: number;
    credit?: number;
    partner_type?: string | null;
    partner_id?: string | null;
    memo?: string;
  }> = [];
  for (const l of lines) {
    const section = l.section as string;
    const amount = Number(l.amount);
    const description = (l.description as string) ?? "";
    const memo = `رصيد افتتاحي — ${description}`;
    if (section === "STOCK") {
      const qty = Number(l.quantity ?? 0);
      const unitCost = Number(l.unit_cost ?? 0);
      const prodId = l.product_id as string;
      const whId = l.warehouse_id as string;
      if (!prodId || !whId || qty <= 0) {
        throw new BusinessRuleError(`Invalid stock opening line in document ${doc.documentNumber}`);
      }

      await postStockDelta(tx, {
        productId: prodId,
        warehouseId: whId,
        signedQty: qty,
        unitCost: unitCost,
        movementKind: "OPENING",
        movementTypeLegacy: "opening",
        sourceType: "opening_balance",
        sourceId: documentId,
        note: `رصيد افتتاحي ${doc.documentNumber}`,
        ownerType: "COMPANY",
        ownerId: null,
        actorId: userId,
      });

      const defaultStockAcct = "1311";
      jl.push({
        account_code: (l.ledger_account_code as string) ?? defaultStockAcct,
        ...(l.side === "CREDIT" ? { credit: roundN(amount, 2) } : { debit: roundN(amount, 2) }),
        partner_type: "warehouse",
        partner_id: whId,
        memo,
      });
    } else if (section === "RECEIVABLE") {
      const isDebit = l.side !== "CREDIT";
      const debitVal = isDebit ? amount : 0;
      const creditVal = isDebit ? 0 : amount;
      await tx.query(
        `INSERT INTO public.customer_ledger
           (customer_id, entry_type, debit, credit, reference_id, reference_type, occurred_at, created_by, note)
         VALUES ($1::uuid, 'adjustment', $2::numeric, $3::numeric, $4::uuid, 'opening_balance',
           $5::date::timestamptz, $6::uuid, $7)`,
        [
          l.customer_id,
          debitVal,
          creditVal,
          documentId,
          doc.effectiveDate,
          userId,
          `رصيد افتتاحي ${doc.documentNumber}${isDebit ? "" : " (دفعة مقدمة / دائن)"}`,
        ],
      );
      const defaultAcct = isDebit ? "1211" : "2121";
      jl.push({
        account_code: (l.ledger_account_code as string) ?? defaultAcct,
        ...(isDebit ? { debit: roundN(amount, 2) } : { credit: roundN(amount, 2) }),
        partner_type: "customer",
        partner_id: l.customer_id as string,
        memo,
      });
    } else if (section === "PAYABLE") {
      const isCredit = l.side !== "DEBIT";
      const signedChange = isCredit ? amount : -amount;
      await tx.query(
        "UPDATE public.suppliers SET balance = coalesce(balance, 0) + $2::numeric WHERE id = $1::uuid",
        [l.supplier_id, signedChange],
      );
      const { rows: bal } = await tx.query<{ balance: string }>(
        "SELECT balance::text AS balance FROM public.suppliers WHERE id = $1::uuid",
        [l.supplier_id],
      );
      const debitVal = isCredit ? 0 : amount;
      const creditVal = isCredit ? amount : 0;
      await tx.query(
        `INSERT INTO public.supplier_ledger
           (supplier_id, entry_type, debit, credit, balance_after, reference_type, reference_id,
            occurred_at, source_key, note, created_by)
         VALUES ($1::uuid, 'OPENING_BALANCE', $2::numeric, $3::numeric, $4::numeric, 'opening_balance', $5::uuid,
           $6::date::timestamptz, $7, $8, $9::uuid)
         ON CONFLICT (source_key) DO NOTHING`,
        [
          l.supplier_id,
          debitVal,
          creditVal,
          bal[0]?.balance ?? "0",
          documentId,
          doc.effectiveDate,
          `OB-${documentId}-${l.id}`,
          `رصيد افتتاحي ${doc.documentNumber}${isCredit ? "" : " (دفعة مقدمة للمورد / مدين)"}`,
          userId,
        ],
      );
      const defaultAcct = isCredit ? "2111" : "1132";
      jl.push({
        account_code: (l.ledger_account_code as string) ?? defaultAcct,
        ...(isCredit ? { credit: roundN(amount, 2) } : { debit: roundN(amount, 2) }),
        partner_type: "supplier",
        partner_id: l.supplier_id as string,
        memo,
      });
    } else if (section === "CASH") {
      const cbId = (l.cashbox_id as string | null) || (l.ref_id as string | null);
      if (!cbId) {
        throw new BusinessRuleError("An opening cash balance must be linked to a cashbox");
      }
      const cashbox = await openingCashboxAccount(tx, cbId);
      const cashAccount = cashbox.accountCode;
      const cashMemo = `رصيد افتتاحي — صندوق: ${cashbox.name} (${cashAccount})`;

      jl.push({
        account_code: cashAccount,
        ...(l.side === "DEBIT" ? { debit: roundN(amount, 2) } : { credit: roundN(amount, 2) }),
        partner_type: "cashbox",
        partner_id: cbId,
        memo: cashMemo,
      });
    } else if (section === "BANK") {
      const baId = (l.bank_account_id as string | null) || (l.ref_id as string | null);
      if (!baId) {
        throw new BusinessRuleError(
          "An opening bank or wallet balance must be linked to a bank account",
        );
      }
      const bank = await openingBankAccount(tx, baId);
      const bankAccount = bank.accountCode;
      const pType = bank.kind === "WALLET" ? "wallet" : "bank";
      const bankMemo =
        bank.kind === "WALLET"
          ? `رصيد افتتاحي — محفظة: ${bank.bankName} (${bank.name}, ${bankAccount})`
          : `رصيد افتتاحي — بنك: ${bank.bankName} (${bank.name}, ${bankAccount})`;

      jl.push({
        account_code: bankAccount,
        ...(l.side === "DEBIT" ? { debit: roundN(amount, 2) } : { credit: roundN(amount, 2) }),
        partner_type: pType,
        partner_id: baId,
        memo: bankMemo,
      });
    } else {
      const fallback =
        section === "ASSET"
          ? "1411"
          : section === "CURRENT_ASSET"
            ? "1101"
            : section === "LIABILITY"
              ? "2211"
              : section === "CAPITAL"
                ? "3111"
                : null;
      const account = (l.ledger_account_code as string) ?? fallback;
      if (!account) {
        throw new BusinessRuleError(`No ledger account mapping for ${section}`);
      }
      jl.push({
        account_code: account,
        ...(l.side === "DEBIT" ? { debit: roundN(amount, 2) } : { credit: roundN(amount, 2) }),
        memo,
      });
    }
  }

  const journalId = await createJournalEntryInner(tx, session, {
    memo: `رصيد افتتاحي ${doc.documentNumber}`,
    entryDate: doc.effectiveDate,
    sourceType: "opening_balance",
    sourceId: documentId,
    isSystem: true,
    lines: jl,
  });

  await tx.query(
    `UPDATE public.opening_balance_documents
        SET total_assets = $2::numeric, total_liabilities = $3::numeric,
            capital_required = $4::numeric, status = 'POSTED',
            posted_by = $5::uuid, posted_at = now()
      WHERE id = $1::uuid`,
    [documentId, debit, credit - capital, debit - credit + capital, userId],
  );
  await insertAudit(tx, {
    actorId: userId,
    action: "opening_balance.posted",
    entityType: "opening_balance",
    entityId: documentId,
    payload: {
      document_number: doc.documentNumber,
      debits: debit,
      credits: credit,
      journal_entry_id: journalId,
    },
  });
  return documentId;
}

export function postOpeningBalance(
  session: ServerSession,
  documentId: string,
): Promise<{ documentId: string }> {
  return withTransaction((tx) =>
    postOpeningBalanceInner(tx, session, documentId).then((documentId) => ({ documentId })),
  );
}

// ── reverse_opening_balance (نقل كامل — 13.2) ───────────────────────────────

/** التنفيذ الداخلي داخل معاملة ممرّرة — كما الأصل حرفيًا (009). */
export async function reverseOpeningBalanceInner(
  tx: PoolClient,
  session: ServerSession,
  input: { documentId: string; reason: string },
): Promise<string> {
  const userId = session.userId;
  let ok = false;
  try {
    const { rows: roleRows } = await tx.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.user_roles ur
         WHERE ur.user_id = $1::uuid AND ur.role = ANY(ARRAY['owner', 'manager', 'accountant']::public.app_role[])
       ) AS ok`,
      [userId],
    );
    ok = roleRows[0]?.ok === true;
  } catch {
    ok = false;
  }
  if (!ok) {
    for (const r of ["owner", "manager", "accountant"]) {
      if (await hasRole(tx, userId, r)) {
        ok = true;
        break;
      }
    }
  }
  if (!ok) {
    throw new AuthorizationError(
      "Only an owner, manager or accountant may reverse opening balances",
    );
  }
  const reason = input.reason?.trim() ?? "";
  if (reason === "") {
    throw new BusinessRuleError("Reversing an opening entry requires a reason");
  }
  const doc = await lockOpeningDocument(tx, input.documentId);
  if (!doc || doc.status !== "POSTED") {
    throw new BusinessRuleError("Only a posted opening document can be reversed");
  }

  const { rows: newRows } = await tx.query<{ id: string }>(
    `INSERT INTO public.opening_balance_documents
       (document_number, effective_date, status, fiscal_year, reverses_document_id,
        notes, created_by, posted_at, posted_by,
        total_assets, total_liabilities, capital_required)
     VALUES ('OBR-' || $2, $3::date, 'REVERSED', $4, $1::uuid,
       $5, $6::uuid, now(), $6::uuid,
       $7::numeric, $8::numeric, $9::numeric)
     RETURNING id`,
    [
      input.documentId,
      doc.documentNumber,
      doc.effectiveDate,
      doc.fiscalYear,
      `عكس القيد الافتتاحي ${doc.documentNumber}: ${reason}`,
      userId,
      doc.totalAssets ?? 0,
      doc.totalLiabilities ?? 0,
      doc.capitalRequired ?? 0,
    ],
  );
  const newId = newRows[0].id;

  await tx.query(
    `INSERT INTO public.opening_balance_lines
       (document_id, section, side, ref_type, ref_id, product_id, warehouse_id,
        customer_id, supplier_id, cashbox_id, bank_account_id, description, quantity, unit_cost, amount, ledger_account_code)
     SELECT $2::uuid, section, CASE WHEN side = 'DEBIT' THEN 'CREDIT' ELSE 'DEBIT' END,
       ref_type, ref_id, product_id, warehouse_id, customer_id, supplier_id, cashbox_id, bank_account_id,
       'عكس: ' || description, quantity, unit_cost, amount, ledger_account_code
       FROM public.opening_balance_lines WHERE document_id = $1::uuid`,
    [input.documentId, newId],
  );

  const { rows: lines } = await tx.query<Record<string, unknown>>(
    "SELECT * FROM public.opening_balance_lines WHERE document_id = $1::uuid ORDER BY id",
    [input.documentId],
  );

  for (const l of lines) {
    const section = l.section as string;
    const amount = Number(l.amount);
    if (section === "STOCK") {
      const qty = Number(l.quantity ?? 0);
      const unitCost = Number(l.unit_cost ?? 0);
      const prodId = l.product_id as string;
      const whId = l.warehouse_id as string;

      if (prodId && whId && qty > 0) {
        await postStockDelta(tx, {
          productId: prodId,
          warehouseId: whId,
          signedQty: -qty,
          unitCost: unitCost,
          movementKind: "OPENING",
          movementTypeLegacy: "opening",
          sourceType: "opening_balance_reversal",
          sourceId: newId,
          note: `عكس رصيد افتتاحي ${doc.documentNumber}`,
          ownerType: "COMPANY",
          ownerId: null,
          actorId: userId,
        });
      }
    } else if (section === "RECEIVABLE") {
      const isDebit = l.side !== "CREDIT";
      const revDebit = isDebit ? 0 : amount;
      const revCredit = isDebit ? amount : 0;
      await tx.query(
        `INSERT INTO public.customer_ledger
           (customer_id, entry_type, debit, credit, reference_id, reference_type, occurred_at, created_by, note)
         VALUES ($1::uuid, 'adjustment', $2::numeric, $3::numeric, $4::uuid, 'opening_balance_reversal',
           now(), $5::uuid, $6)`,
        [
          l.customer_id,
          revDebit,
          revCredit,
          newId,
          userId,
          `عكس رصيد افتتاحي ${doc.documentNumber}`,
        ],
      );
    } else if (section === "PAYABLE") {
      const isCredit = l.side !== "DEBIT";
      const signedReversal = isCredit ? -amount : amount;
      await tx.query(
        "UPDATE public.suppliers SET balance = coalesce(balance, 0) + $2::numeric WHERE id = $1::uuid",
        [l.supplier_id, signedReversal],
      );
      const { rows: bal } = await tx.query<{ balance: string }>(
        "SELECT balance::text AS balance FROM public.suppliers WHERE id = $1::uuid",
        [l.supplier_id],
      );
      const revDebit = isCredit ? amount : 0;
      const revCredit = isCredit ? 0 : amount;
      await tx.query(
        `INSERT INTO public.supplier_ledger
           (supplier_id, entry_type, debit, credit, balance_after, reference_type, reference_id,
            occurred_at, source_key, note, created_by)
         VALUES ($1::uuid, 'OPENING_BALANCE', $2::numeric, $3::numeric, $4::numeric, 'opening_balance_reversal', $5::uuid,
           now(), $6, $7, $8::uuid)
         ON CONFLICT (source_key) DO NOTHING`,
        [
          l.supplier_id,
          revDebit,
          revCredit,
          bal[0]?.balance ?? "0",
          newId,
          `OBR-${input.documentId}-${l.id}`,
          `عكس رصيد افتتاحي ${doc.documentNumber}: ${reason}`,
          userId,
        ],
      );
    }
  }

  const { rows: jr } = await tx.query<{ id: string }>(
    `SELECT id FROM public.journal_entries
      WHERE source_type = 'opening_balance' AND source_id = $1::uuid AND status = 'POSTED'
      FOR UPDATE`,
    [input.documentId],
  );
  if (jr[0]) {
    await reverseJournalEntryInner(tx, session, { entryId: jr[0].id, reason });
  }

  await tx.query(
    "UPDATE public.opening_balance_documents SET status = 'REVERSED' WHERE id = $1::uuid",
    [input.documentId],
  );
  await insertAudit(tx, {
    actorId: userId,
    action: "opening_balance.reversed",
    entityType: "opening_balance",
    entityId: input.documentId,
    payload: {
      reversal_document_id: newId,
      journal_entry_id: jr[0]?.id ?? null,
      reason,
    },
  });
  return newId;
}

export function reverseOpeningBalance(
  session: ServerSession,
  input: { documentId: string; reason: string },
): Promise<{ reversalDocumentId: string }> {
  return withTransaction((tx) =>
    reverseOpeningBalanceInner(tx, session, input).then((reversalDocumentId) => ({
      reversalDocumentId,
    })),
  );
}

// ── create_stock_transfer (نقل كامل — 13.2) ─────────────────────────────────

interface StockTransferLineInput {
  productId: string;
  quantity: number;
}

/** التنفيذ الداخلي داخل معاملة ممرّرة — كما الأصل حرفيًا (006). */
export async function createStockTransferInner(
  tx: PoolClient,
  session: ServerSession,
  input: { from: string; to: string; note?: string | null; items: StockTransferLineInput[] },
): Promise<string> {
  const userId = session.userId;
  if (!(await isStaff(tx, userId))) throw new AuthorizationError("Forbidden");
  if (input.from === input.to) {
    throw new BusinessRuleError("Source and destination must differ");
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new BusinessRuleError("No items");
  }

  // فحص مسبق لكل الأسطر: طبيعة الصنف، السياسة الفعلية، والرصيد (كما في الأصل).
  for (const l of input.items) {
    if (!l.productId || l.quantity === null || l.quantity === undefined || l.quantity <= 0) {
      throw new BusinessRuleError("Invalid transfer quantity");
    }
    const { nature } = await itemNatureAndPolicy(tx, l.productId);
    if (nature === "SERVICE") {
      throw new BusinessRuleError(`Item ${l.productId} is a SERVICE and cannot be transferred`);
    }
    if ((await itemEffectivePolicy(tx, l.productId)) !== "TRACKED") {
      throw new BusinessRuleError(
        `Item ${l.productId} is not a tracked item and cannot be transferred between warehouses`,
      );
    }
    const { rows: stock } = await tx.query<{ quantity: string | null }>(
      `SELECT i.quantity::text AS quantity FROM public.inventory i
        WHERE i.product_id = $1::uuid AND i.warehouse_id = $2::uuid
          AND i.owner_type = 'COMPANY' AND i.owner_id IS NULL`,
      [l.productId, input.from],
    );
    if (Number(stock[0]?.quantity ?? 0) < l.quantity) {
      throw new BusinessRuleError(`Insufficient stock for item ${l.productId}`);
    }
  }

  const transferNumber = await nextTransferNumber(tx);
  const transferId = await insertStockTransfer(tx, {
    transferNumber,
    fromWarehouseId: input.from,
    toWarehouseId: input.to,
    note: input.note?.trim() || null,
    createdBy: userId,
  });

  for (const l of input.items) {
    await insertStockTransferItem(tx, { transferId, productId: l.productId, quantity: l.quantity });

    await postStockDelta(tx, {
      productId: l.productId,
      warehouseId: input.from,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: -l.quantity,
      unitCost: null,
      movementKind: "TRANSFER_OUT",
      sourceType: "stock_transfer",
      sourceId: transferId,
      note: "Transfer out",
      actorId: userId,
      movementTypeLegacy: "transfer_out",
    });
    await postStockDelta(tx, {
      productId: l.productId,
      warehouseId: input.to,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: l.quantity,
      unitCost: null,
      movementKind: "TRANSFER_IN",
      sourceType: "stock_transfer",
      sourceId: transferId,
      note: "Transfer in",
      actorId: userId,
      movementTypeLegacy: "transfer_in",
    });
  }

  await insertAudit(tx, {
    actorId: userId,
    action: "stock_transfer.posted",
    entityType: "stock_transfer",
    entityId: transferId,
    payload: {
      transfer_number: transferNumber,
      from_warehouse_id: input.from,
      to_warehouse_id: input.to,
      line_count: input.items.length,
    },
  });

  return transferId;
}

export function createStockTransfer(
  session: ServerSession,
  input: { from: string; to: string; note?: string | null; items: StockTransferLineInput[] },
): Promise<{ transferId: string }> {
  return withTransaction((tx) =>
    createStockTransferInner(tx, session, input).then((transferId) => ({ transferId })),
  );
}
