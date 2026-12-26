import { createFileRoute } from "@tanstack/react-router";
import { MillingRecordsPage } from "@/components/milling/milling-records-page";

export const Route = createFileRoute("/_app/milling/delivery-records")({
  validateSearch: (search: Record<string, unknown>): { customerId?: string } => ({
    customerId: typeof search.customerId === "string" ? search.customerId : undefined,
  }),
  head: () => ({ meta: [{ title: "سجلات التسليم — فورتكس ERP" }] }),
  component: () => <MillingRecordsPage kind="delivery" />,
});
