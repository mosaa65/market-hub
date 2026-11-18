/**
 * /opening-balances/parties — إعادة توجيه إلى شاشة إنشاء القيود الموحدة.
 */
import { createFileRoute, Navigate } from "@tanstack/react-router";

type Search = { edit?: string };

export const Route = createFileRoute("/_app/opening-balances/parties")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    edit: typeof search.edit === "string" ? search.edit : undefined,
  }),
  component: OpeningPartiesRedirect,
});

function OpeningPartiesRedirect() {
  const { edit } = Route.useSearch();
  return <Navigate to="/opening-balances/create" search={{ edit }} replace />;
}
