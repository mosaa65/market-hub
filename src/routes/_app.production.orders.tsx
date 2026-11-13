/**
 * /production/orders — سجل تشغيلات الإنتاج (الوحدة المستقلة عن المطحنة).
 * الشاشة نفسها التي كانت تُخدَم من /milling/production-orders، والمسار
 * القديم ما زال يعمل كتحويل توافقي في _app.milling.production-orders.tsx.
 */
import { createFileRoute } from "@tanstack/react-router";
import { ProductionOrderHistoryPage } from "@/routes/_app.milling.production-orders";

export const Route = createFileRoute("/_app/production/orders")({
  head: () => ({ meta: [{ title: "سجل تشغيلات الإنتاج — فورتكس ERP" }] }),
  component: ProductionOrderHistoryPage,
});
