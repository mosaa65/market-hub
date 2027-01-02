export type PersonalVoucherType = "RECEIPT" | "PAYMENT" | "OPENING";
export type PersonalRelationType =
  | "LOAN_GIVEN"
  | "LOAN_RECEIVED"
  | "FUNDS_HELD"
  | "REPAYMENT_RECEIVED"
  | "REPAYMENT_PAID"
  | "FUNDS_RETURNED"
  | "OPENING_RECEIVABLE"
  | "OPENING_PAYABLE";
export type PersonalVoucherStatus = "POSTED" | "REVERSED";
export type PersonalPaymentMethod = "CASH" | "BANK" | "WALLET" | "OTHER";

export interface PersonalLedgerBalance {
  currencyCode: string;
  /** صافي الرصيد بهذه العملة: موجب = للمالك عند الجهة، سالب = للجهة عند المالك. */
  net: number;
  receivable: number;
  payable: number;
  lastMovementDate?: string | null;
}

export interface PersonalLedgerParty {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  balances: PersonalLedgerBalance[];
}

export interface PersonalLedgerVoucher {
  id: string;
  party_id: string;
  party_name: string;
  voucher_number: string;
  voucher_type: PersonalVoucherType;
  /** تصنيف قديم اختياري؛ السندات الجديدة بلا تصنيف، والافتتاحي يحدد اتجاهه. */
  relation_type: PersonalRelationType | null;
  voucher_date: string;
  amount: number;
  currency_code: string;
  payment_method: PersonalPaymentMethod | null;
  payment_method_id: string | null;
  payment_method_name: string | null;
  reference_no: string | null;
  description: string;
  notes: string | null;
  status: PersonalVoucherStatus;
  reversal_reason: string | null;
  created_at: string;
}

export interface PersonalVoucherListFilters {
  fromDate?: string | null;
  toDate?: string | null;
  partyId?: string | null;
  voucherType?: PersonalVoucherType | null;
  limit?: number;
}
