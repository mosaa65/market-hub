/**
 * /production — وحدة الإنتاج والتصنيع المستقلة عن المطحنة.
 * الشاشة نفسها التي كانت تُخدَم من /milling/manufacture (فُصل بطلب المالك
 * لأن الإنتاج وظيفة عامة لأي نشاط لا للمطاحن فقط)، والمسارات القديمة
 * ما زالت تعمل كتحويل توافقي في _app.milling.manufacture.tsx.
 */
import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { CompanyProductionPage } from "@/routes/_app.milling.manufacture";

export const Route = createFileRoute("/_app/production")({
  head: () => ({ meta: [{ title: "الإنتاج والتصنيع — فورتكس ERP" }] }),
  component: ProductionRouteContent,
});

function ProductionRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname.replace(/\/+$/, "") !== "/production") {
    return <Outlet />;
  }
  return <CompanyProductionPage />;
}
