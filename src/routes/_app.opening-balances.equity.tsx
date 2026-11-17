/**
 * /opening-balances/equity — شاشة «قيد الالتزامات الأخرى ورأس المال».
 */
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { ModuleGuard } from "@/lib/modules";
import { fetchAccounts } from "@/lib/opening-balances";
import { EquityEntry } from "@/components/opening-balances/equity-entry";
import { useOpeningEntry } from "@/components/opening-balances/use-opening-entry";

type Search = { edit?: string };

export const Route = createFileRoute("/_app/opening-balances/equity")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    edit: typeof search.edit === "string" ? search.edit : undefined,
  }),
  component: OpeningEquityRoute,
});

function OpeningEquityRoute() {
  const { edit } = Route.useSearch();
  return (
    <ModuleGuard moduleId="expenses">
      <OpeningEquityScreen editDocumentId={edit} />
    </ModuleGuard>
  );
}

function OpeningEquityScreen({ editDocumentId }: { editDocumentId?: string }) {
  const entry = useOpeningEntry(editDocumentId);
  const accounts = useQuery({ queryKey: ["opening", "accounts"], queryFn: fetchAccounts });

  return (
    <EquityEntry
      draft={entry.draft}
      effectiveDate={entry.effectiveDate}
      onDateChange={entry.setEffectiveDate}
      notes={entry.notes}
      onNotesChange={entry.setNotes}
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
