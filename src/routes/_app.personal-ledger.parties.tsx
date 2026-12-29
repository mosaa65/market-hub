import { createFileRoute } from "@tanstack/react-router";
import { PersonalLedgerPartiesPage } from "@/components/personal-ledger/personal-ledger-parties-page";

export const Route = createFileRoute("/_app/personal-ledger/parties")({
  head: () => ({ meta: [{ title: "أطراف الدفتر الشخصي — Vortex ERP" }] }),
  component: PersonalLedgerPartiesPage,
});
