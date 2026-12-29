import { createFileRoute } from "@tanstack/react-router";
import { PersonalLedgerVoucherForm } from "@/components/personal-ledger/personal-ledger-voucher-form";

export const Route = createFileRoute("/_app/personal-ledger/payment/new")({
  head: () => ({ meta: [{ title: "سند صرف شخصي — Vortex ERP" }] }),
  component: () => <PersonalLedgerVoucherForm voucherType="PAYMENT" />,
});
