import { createFileRoute } from "@tanstack/react-router";
import { TreasuryVesselsPage } from "@/components/treasury/treasury-vessels-page";

export const Route = createFileRoute("/_app/treasury/cashboxes")({
  head: () => ({ meta: [{ title: "الصناديق — فورتيكس ERP" }] }),
  component: () => <TreasuryVesselsPage kind="CASH" />,
});
