/**
 * /opening-balances/treasury — إعادة توجيه إلى شاشة إنشاء القيود الموحدة.
 */
import { createFileRoute, Navigate } from "@tanstack/react-router";

type Search = { edit?: string };

export const Route = createFileRoute("/_app/opening-balances/treasury")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    edit: typeof search.edit === "string" ? search.edit : undefined,
  }),
  component: OpeningTreasuryRedirect,
});

function OpeningTreasuryRedirect() {
  const { edit } = Route.useSearch();
  return <Navigate to="/opening-balances/create" search={{ edit }} replace />;
}
