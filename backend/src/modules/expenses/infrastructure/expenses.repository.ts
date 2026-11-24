import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";

export interface ExpenseRow {
  id: string;
  entry_number: string;
  status: string;
  total_amount: string;
  tax_amount: string;
  supplier_id: string | null;
  created_by: string;
}

@Injectable()
export class ExpensesRepository {
  async nextExpenseNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('expense') AS n",
    );
    return rows[0].n;
  }

  async insertExpenseEntry(
    tx: PoolClient,
    e: {
      entryNumber: string;
      expenseDate: string;
      dueDate: string | null;
      status: string;
      supplierId: string | null;
      employeeId: string | null;
      warehouseId: string | null;
      costCenterId: string | null;
      projectId: string | null;
      description: string | null;
      note: string | null;
      totalAmount: number;
      taxAmount: number;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.expense_entries
         (entry_number, expense_date, due_date, status, supplier_id, employee_id,
          warehouse_id, cost_center_id, project_id, description, notes,
          total_amount, tax_amount, created_by)
       VALUES ($1, $2::date, $3::date, $4, $5::uuid, $6::uuid,
               $7::uuid, $8::uuid, $9::uuid, $10, $11,
               $12::numeric, $13::numeric, $14::uuid)
       RETURNING id::text AS id`,
      [
        e.entryNumber,
        e.expenseDate,
        e.dueDate,
        e.status,
        e.supplierId,
        e.employeeId,
        e.warehouseId,
        e.costCenterId,
        e.projectId,
        e.description,
        e.note,
        String(e.totalAmount),
        String(e.taxAmount),
        e.createdBy,
      ],
    );
    return rows[0].id;
  }

  async insertExpenseLine(
    tx: PoolClient,
    line: {
      entryId: string;
      categoryId: string | null;
      description: string | null;
      quantity: number;
      unitPrice: number;
      taxRate: number;
      taxAmount: number;
      totalAmount: number;
      costCenterId: string | null;
      projectId: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.expense_lines
         (entry_id, category_id, description, quantity, unit_price,
          tax_rate, tax_amount, total_amount, cost_center_id, project_id)
       VALUES ($1::uuid, $2::uuid, $3, $4::numeric, $5::numeric,
               $6::numeric, $7::numeric, $8::numeric, $9::uuid, $10::uuid)`,
      [
        line.entryId,
        line.categoryId,
        line.description,
        String(line.quantity),
        String(line.unitPrice),
        String(line.taxRate),
        String(line.taxAmount),
        String(line.totalAmount),
        line.costCenterId,
        line.projectId,
      ],
    );
  }

  async lockExpenseById(tx: PoolClient, entryId: string): Promise<ExpenseRow | null> {
    const { rows } = await tx.query<ExpenseRow>(
      `SELECT id::text, entry_number, status, total_amount::text, tax_amount::text,
              supplier_id::text, created_by::text
         FROM public.expense_entries WHERE id = $1::uuid FOR UPDATE`,
      [entryId],
    );
    return rows[0] ?? null;
  }

  async updateExpenseStatus(tx: PoolClient, entryId: string, status: string): Promise<void> {
    await tx.query(
      "UPDATE public.expense_entries SET status = $2, updated_at = now() WHERE id = $1::uuid",
      [entryId, status],
    );
  }

  async insertExpenseApproval(
    tx: PoolClient,
    a: {
      entryId: string;
      action: "approved" | "rejected";
      decidedBy: string;
      notes: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.expense_approvals (entry_id, action, decided_by, notes)
       VALUES ($1::uuid, $2, $3::uuid, $4)`,
      [a.entryId, a.action, a.decidedBy, a.notes],
    );
  }

  async insertExpensePayment(
    tx: PoolClient,
    p: {
      entryId: string;
      amount: number;
      paymentDate: string;
      paymentMethod: string;
      cashboxId: string | null;
      bankAccountId: string | null;
      referenceNo: string | null;
      notes: string | null;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.expense_payments
         (entry_id, amount, payment_date, payment_method, cashbox_id, bank_account_id,
          reference_no, notes, status, created_by)
       VALUES ($1::uuid, $2::numeric, $3::date, $4, $5::uuid, $6::uuid,
               $7, $8, 'COMPLETED', $9::uuid)
       RETURNING id::text AS id`,
      [
        p.entryId,
        String(p.amount),
        p.paymentDate,
        p.paymentMethod,
        p.cashboxId,
        p.bankAccountId,
        p.referenceNo,
        p.notes,
        p.createdBy,
      ],
    );
    return rows[0].id;
  }
}
