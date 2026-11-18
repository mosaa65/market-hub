/**
 * /opening-balances/create — واجهة إنشاء القيود الافتتاحية الموحدة.
 *
 * مصممة بنفس أسلوب شاشة التسوية الجردية:
 * أطراف وحسابات ونقدية ورأس مال في نموذج كاونتر فاخر موزون برأس المال (3111).
 */
import { createFileRoute } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { OpeningBalanceForm } from "@/components/opening-balances/opening-balance-form";

type Search = { edit?: string };

export const Route = createFileRoute("/_app/opening-balances/create")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    edit: typeof search.edit === "string" ? search.edit : undefined,
  }),
  head: () => ({ meta: [{ title: "إنشاء القيود الافتتاحية — فورتيكس ERP" }] }),
  component: OpeningBalancesCreateRoute,
});

function OpeningBalancesCreateRoute() {
  const { edit } = Route.useSearch();
  return (
    <ModuleGuard moduleId="expenses">
      <OpeningBalanceForm editDocumentId={edit} />
    </ModuleGuard>
  );
}
