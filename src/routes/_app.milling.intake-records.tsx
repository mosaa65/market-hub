import { createFileRoute } from "@tanstack/react-router";
import { MillingRecordsPage } from "@/components/milling/milling-records-page";

export const Route = createFileRoute("/_app/milling/intake-records")({
  validateSearch: (search: Record<string, unknown>): { customerId?: string } => ({
    customerId: typeof search.customerId === "string" ? search.customerId : undefined,
  }),
  head: () => ({ meta: [{ title: "سجلات الاستلام — فورتكس ERP" }] }),
  component: () => <MillingRecordsPage kind="intake" />,
});
