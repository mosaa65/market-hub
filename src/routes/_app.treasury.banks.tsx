import { createFileRoute } from "@tanstack/react-router";
import { TreasuryVesselsPage } from "@/components/treasury/treasury-vessels-page";

export const Route = createFileRoute("/_app/treasury/banks")({
  head: () => ({ meta: [{ title: "البنوك — فورتيكس ERP" }] }),
  component: () => <TreasuryVesselsPage kind="BANK" />,
});
