import { createFileRoute, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback } from "react";
import { z } from "zod";
import { ModuleGuard } from "@/lib/modules";
import { PersonalLedgerRegister } from "@/components/personal-ledger/personal-ledger-register";

const personalLedgerSearchSchema = z.object({
  /** يفتح نافذة سند جديد مباشرة (روابط البحث السريع وصفحة الأشخاص). */
  new: z.enum(["receipt", "payment"]).optional().catch(undefined),
  party: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/_app/personal-ledger")({
  validateSearch: (search: Record<string, unknown>) => personalLedgerSearchSchema.parse(search),
  head: () => ({ meta: [{ title: "السندات الشخصية — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="core">
      <PersonalLedgerRouteContent />
    </ModuleGuard>
  ),
});

function PersonalLedgerRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const search = Route.useSearch();
  const navigate = useNavigate();
  const clearCreate = useCallback(() => {
    void navigate({ to: "/personal-ledger", search: {}, replace: true });
  }, [navigate]);
  if (pathname !== "/personal-ledger") return <Outlet />;
  return (
    <PersonalLedgerRegister
      createRequest={search.new ?? null}
      createPartyId={search.party ?? null}
      onCreateRequestHandled={clearCreate}
    />
  );
}
