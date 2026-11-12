import { createFileRoute } from "@tanstack/react-router";
import { ExpenseCreatePage } from "@/components/expenses/expense-create-page";
import { ModuleGuard } from "@/lib/modules";

export const Route = createFileRoute("/_app/expenses/new")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { costCenterId?: string; categoryId?: string } => ({
    costCenterId: typeof search.costCenterId === "string" ? search.costCenterId : undefined,
    categoryId: typeof search.categoryId === "string" ? search.categoryId : undefined,
  }),
  head: () => ({ meta: [{ title: "تسجيل مصروف جديد — فورتكس ERP" }] }),
  component: ExpenseNewRoute,
});

function ExpenseNewRoute() {
  const { costCenterId, categoryId } = Route.useSearch();
  return (
    <ModuleGuard moduleId="expenses">
      <ExpenseCreatePage initialCostCenterId={costCenterId} initialCategoryId={categoryId} />
    </ModuleGuard>
  );
}
