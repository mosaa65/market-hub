import { createFileRoute } from "@tanstack/react-router";
import { CashierSessionReport } from "@/components/cashier/cashier-sessions-page";

/** E8 — تقرير جلسة الكاشير: العهدة والمتوقع والمعدود والفرق لكل عملة، والإغلاق والاعتماد. */
export const Route = createFileRoute("/_app/cashier-sessions/$sessionId")({
  head: () => ({ meta: [{ title: "تقرير جلسة الكاشير — Vortex ERP" }] }),
  component: CashierSessionRoute,
});

function CashierSessionRoute() {
  const { sessionId } = Route.useParams();
  return <CashierSessionReport sessionId={sessionId} />;
}
