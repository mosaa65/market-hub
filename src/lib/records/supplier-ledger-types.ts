export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  balance: number;
}

export interface LedgerMovement {
  id: string;
  occurred_at: string;
  entry_type: string;
  debit: number;
  credit: number;
  running_balance: number;
  reference_type: string | null;
  reference_id: string | null;
  due_date: string | null;
  note: string | null;
}

export interface PaymentVoucher {
  id: string;
  voucher_number: string;
  supplier_id: string;
  amount: number;
  payment_method: string;
  account_code: string;
  payment_date: string;
  journal_entry_id: string | null;
  notes: string | null;
}
