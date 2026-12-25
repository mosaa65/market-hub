import { createFileRoute } from "@tanstack/react-router";
import { TreasuryVesselsPage } from "@/components/treasury/treasury-vessels-page";

export const Route = createFileRoute("/_app/treasury/wallets")({
  head: () => ({ meta: [{ title: "المحافظ الإلكترونية — فورتيكس ERP" }] }),
  component: () => <TreasuryVesselsPage kind="WALLET" />,
});
