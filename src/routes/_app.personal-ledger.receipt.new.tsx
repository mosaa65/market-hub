import { createFileRoute } from "@tanstack/react-router";
import { PersonalLedgerVoucherForm } from "@/components/personal-ledger/personal-ledger-voucher-form";

export const Route = createFileRoute("/_app/personal-ledger/receipt/new")({
  head: () => ({ meta: [{ title: "سند قبض شخصي — Vortex ERP" }] }),
  component: () => <PersonalLedgerVoucherForm voucherType="RECEIPT" />,
});
