import { createFileRoute } from "@tanstack/react-router";
import { ExpenseCreatePage } from "@/components/expenses/expense-create-page";
import { ModuleGuard } from "@/lib/modules";

export const Route = createFileRoute("/_app/expenses/new")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { categoryId?: string } => ({
    categoryId: typeof search.categoryId === "string" ? search.categoryId : undefined,
  }),
  head: () => ({ meta: [{ title: "تسجيل مصروف جديد — فورتكس ERP" }] }),
  component: ExpenseNewRoute,
});

function ExpenseNewRoute() {
  const { categoryId } = Route.useSearch();
  return (
    <ModuleGuard moduleId="expenses">
      <ExpenseCreatePage initialCategoryId={categoryId} />
    </ModuleGuard>
  );
}
