import { createFileRoute } from "@tanstack/react-router";
import { ExpenseCreatePage } from "@/components/expenses/expense-create-page";
import { ModuleGuard } from "@/lib/modules";

type VesselKind = "CASH" | "BANK" | "WALLET";

interface ExpenseNewSearch {
  categoryId?: string;
  /** وعاء الصرف المحدد مسبقًا (عند الفتح من شاشة الصناديق والخزينة). */
  vesselKind?: VesselKind;
  cashboxId?: string;
  bankAccountId?: string;
  returnTo?: "treasury";
}

const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : undefined);

export const Route = createFileRoute("/_app/expenses/new")({
  validateSearch: (search: Record<string, unknown>): ExpenseNewSearch => ({
    categoryId: str(search.categoryId),
    vesselKind:
      search.vesselKind === "CASH" || search.vesselKind === "BANK" || search.vesselKind === "WALLET"
        ? search.vesselKind
        : undefined,
    cashboxId: str(search.cashboxId),
    bankAccountId: str(search.bankAccountId),
    returnTo: search.returnTo === "treasury" ? "treasury" : undefined,
  }),
  head: () => ({ meta: [{ title: "إنشاء مصروف — فورتكس ERP" }] }),
  component: ExpenseNewRoute,
});

function ExpenseNewRoute() {
  const { categoryId, vesselKind, cashboxId, bankAccountId, returnTo } = Route.useSearch();
  return (
    <ModuleGuard moduleId="expenses">
      <ExpenseCreatePage
        initialCategoryId={categoryId}
        presetVessel={vesselKind ? { kind: vesselKind, cashboxId, bankAccountId } : null}
        returnTo={returnTo === "treasury" ? "/treasury" : "/expenses"}
      />
    </ModuleGuard>
  );
}
