/**
 * /opening-balances/treasury — شاشة «قيد الصندوق والبنوك والمحافظ».
 */
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { ModuleGuard } from "@/lib/modules";
import { fetchAccounts, fetchBankAccounts, fetchCashboxes } from "@/lib/opening-balances";
import { TreasuryEntry } from "@/components/opening-balances/treasury-entry";
import { useOpeningEntry } from "@/components/opening-balances/use-opening-entry";

type Search = { edit?: string };

export const Route = createFileRoute("/_app/opening-balances/treasury")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    edit: typeof search.edit === "string" ? search.edit : undefined,
  }),
  component: OpeningTreasuryRoute,
});

function OpeningTreasuryRoute() {
  const { edit } = Route.useSearch();
  return (
    <ModuleGuard moduleId="expenses">
      <OpeningTreasuryScreen editDocumentId={edit} />
    </ModuleGuard>
  );
}

function OpeningTreasuryScreen({ editDocumentId }: { editDocumentId?: string }) {
  const entry = useOpeningEntry(editDocumentId);

  const cashboxes = useQuery({ queryKey: ["opening", "cashboxes"], queryFn: fetchCashboxes });
  const bankAccounts = useQuery({
    queryKey: ["opening", "bankAccounts"],
    queryFn: fetchBankAccounts,
  });
  const accounts = useQuery({ queryKey: ["opening", "accounts"], queryFn: fetchAccounts });

  return (
    <TreasuryEntry
      draft={entry.draft}
      effectiveDate={entry.effectiveDate}
      onDateChange={entry.setEffectiveDate}
      notes={entry.notes}
      onNotesChange={entry.setNotes}
      cashboxes={cashboxes.data ?? []}
      bankAccounts={bankAccounts.data ?? []}
      accounts={accounts.data ?? []}
      onAddLine={entry.addLine}
      onRemoveLine={entry.removeLine}
      onRemoveAllLines={entry.removeAllLines}
      onSave={(postImmediate) => entry.save.mutate(postImmediate)}
      saving={entry.save.isPending}
      error={entry.error}
      notice={entry.notice}
      autoCapital={entry.autoCapital}
    />
  );
}
