import type { ReactNode } from "react";
import type { DataTableColumn } from "@/components/ui/data-table";
import type { ColumnRegistry } from "@/lib/records/column-registry";
import type { LedgerMovement, PaymentVoucher, Supplier } from "@/lib/records/supplier-ledger-types";

export const SUPPLIER_LEDGER_COLUMN_DEFINITIONS = [
  {
    key: "occurred_at",
    labelAr: "التاريخ والوقت",
    labelEn: "Date & time",
    essential: true,
    defaultVisible: true,
  },
  { key: "entry_type", labelAr: "نوع الحركة", labelEn: "Movement type", defaultVisible: true },
  {
    key: "note",
    labelAr: "البيان / الملاحظة",
    labelEn: "Description / note",
    essential: true,
    defaultVisible: true,
  },
  { key: "due_date", labelAr: "تاريخ الاستحقاق", labelEn: "Due date", defaultVisible: true },
  {
    key: "debit",
    labelAr: "مدين (سداد/مرتجع)",
    labelEn: "Debit (payment/return)",
    defaultVisible: true,
  },
  {
    key: "credit",
    labelAr: "دائن (فاتورة/توريد)",
    labelEn: "Credit (invoice/supply)",
    defaultVisible: true,
  },
  {
    key: "running_balance",
    labelAr: "الرصيد التراكمي",
    labelEn: "Running balance",
    essential: true,
    defaultVisible: true,
  },
] as const;

export const SUPPLIER_VOUCHER_COLUMN_DEFINITIONS = [
  {
    key: "voucher_number",
    labelAr: "رقم السند",
    labelEn: "Voucher number",
    essential: true,
    defaultVisible: true,
  },
  { key: "supplier", labelAr: "المورد", labelEn: "Supplier", defaultVisible: true },
  { key: "payment_date", labelAr: "تاريخ الصرف", labelEn: "Payment date", defaultVisible: true },
  {
    key: "payment_method",
    labelAr: "طريقة الدفع",
    labelEn: "Payment method",
    defaultVisible: true,
  },
  {
    key: "account_code",
    labelAr: "الحساب المنصرف منه",
    labelEn: "Paid from account",
    defaultVisible: true,
  },
  { key: "amount", labelAr: "المبلغ المنصرف", labelEn: "Amount", defaultVisible: true },
  { key: "notes", labelAr: "البيان", labelEn: "Description", defaultVisible: true },
] as const;

export const SUPPLIER_LEDGER_COLUMNS: ColumnRegistry = {
  id: "supplier-ledger",
  columns: [...SUPPLIER_LEDGER_COLUMN_DEFINITIONS],
};

export const SUPPLIER_VOUCHER_COLUMNS: ColumnRegistry = {
  id: "supplier-ledger-vouchers",
  columns: [...SUPPLIER_VOUCHER_COLUMN_DEFINITIONS],
};

export interface SupplierLedgerRenderers {
  getEntryBadge: (type: string) => ReactNode;
  money: (amount: number) => string;
  formatDate: (date: string, isRtl: boolean) => string;
  dateBadge: (date: string) => ReactNode;
  paymentMethodBadge: (method: string) => ReactNode;
  accountName: (code: string) => string;
}

function columnLabels<T extends { key: string; labelAr: string; labelEn: string }>(
  definitions: readonly T[],
  isRtl: boolean,
) {
  return new Map(
    definitions.map((column) => [column.key, isRtl ? column.labelAr : column.labelEn]),
  );
}

export function createSupplierLedgerColumns(
  isRtl: boolean,
  renderers: SupplierLedgerRenderers,
): DataTableColumn<LedgerMovement>[] {
  const labels = columnLabels(SUPPLIER_LEDGER_COLUMN_DEFINITIONS, isRtl);
  const label = (key: string) => labels.get(key) ?? key;

  return [
    {
      key: "occurred_at",
      header: label("occurred_at"),
      cell: (row) => renderers.dateBadge(row.occurred_at),
      sortable: true,
      sortValue: (row) => row.occurred_at,
    },
    {
      key: "entry_type",
      header: label("entry_type"),
      cell: (row) => renderers.getEntryBadge(row.entry_type),
      sortable: true,
      sortValue: (row) => row.entry_type,
    },
    {
      key: "note",
      header: label("note"),
      cell: (row) => <span className="text-xs">{row.note || "—"}</span>,
      wrap: true,
    },
    {
      key: "due_date",
      header: label("due_date"),
      cell: (row) =>
        row.due_date ? (
          <span className="font-mono text-xs text-muted-foreground">
            {renderers.formatDate(row.due_date, isRtl)}
          </span>
        ) : (
          "—"
        ),
    },
    {
      key: "debit",
      header: label("debit"),
      align: "end",
      cell: (row) => (
        <span className="font-mono font-semibold text-emerald-600">
          {row.debit > 0 ? renderers.money(row.debit) : "—"}
        </span>
      ),
      sortable: true,
      sortValue: (row) => row.debit,
    },
    {
      key: "credit",
      header: label("credit"),
      align: "end",
      cell: (row) => (
        <span className="font-mono font-semibold text-blue-600">
          {row.credit > 0 ? renderers.money(row.credit) : "—"}
        </span>
      ),
      sortable: true,
      sortValue: (row) => row.credit,
    },
    {
      key: "running_balance",
      header: label("running_balance"),
      align: "end",
      cell: (row) => (
        <span className="font-mono font-bold text-primary">
          {renderers.money(row.running_balance)}
        </span>
      ),
      sortable: true,
      sortValue: (row) => row.running_balance,
    },
  ];
}

export function createSupplierVoucherColumns(
  isRtl: boolean,
  renderers: SupplierLedgerRenderers,
  suppliers: Supplier[],
): DataTableColumn<PaymentVoucher>[] {
  const labels = columnLabels(SUPPLIER_VOUCHER_COLUMN_DEFINITIONS, isRtl);
  const label = (key: string) => labels.get(key) ?? key;

  return [
    {
      key: "voucher_number",
      header: label("voucher_number"),
      cell: (row) => <span className="font-mono font-bold text-primary">{row.voucher_number}</span>,
      sortable: true,
      sortValue: (row) => row.voucher_number,
    },
    {
      key: "supplier",
      header: label("supplier"),
      cell: (row) =>
        suppliers.find((supplier) => supplier.id === row.supplier_id)?.name ??
        row.supplier_id.slice(0, 8),
      sortable: true,
      sortValue: (row) =>
        suppliers.find((supplier) => supplier.id === row.supplier_id)?.name ?? row.supplier_id,
    },
    {
      key: "payment_date",
      header: label("payment_date"),
      cell: (row) => <span className="font-mono text-xs">{row.payment_date}</span>,
      sortable: true,
      sortValue: (row) => row.payment_date,
    },
    {
      key: "payment_method",
      header: label("payment_method"),
      cell: (row) => renderers.paymentMethodBadge(row.payment_method),
    },
    {
      key: "account_code",
      header: label("account_code"),
      cell: (row) =>
        row.account_code ? `${row.account_code} — ${renderers.accountName(row.account_code)}` : "—",
      wrap: true,
    },
    {
      key: "amount",
      header: label("amount"),
      align: "end",
      cell: (row) => (
        <span className="font-mono font-bold text-emerald-600">{renderers.money(row.amount)}</span>
      ),
      sortable: true,
      sortValue: (row) => row.amount,
    },
    {
      key: "notes",
      header: label("notes"),
      cell: (row) => <span className="text-xs">{row.notes || "—"}</span>,
      wrap: true,
    },
  ];
}
