import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { HelpCenterHub } from "@/components/help-center/help-center-hub";

export const Route = createFileRoute("/_app/help")({
  head: () => ({ meta: [{ title: "مركز المساعدة ودليل الاستخدام — فورتكس ERP" }] }),
  component: HelpCenterRouteContent,
});

function HelpCenterRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname.replace(/\/+$/, "") !== "/help") {
    return <Outlet />;
  }
  return <HelpCenterHub />;
}
