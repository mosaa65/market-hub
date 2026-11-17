/**
 * /opening-balances/parties — شاشة «قيد الموردين والعملاء».
 *
 * شاشة مستقلة (لا تبويب داخل السجل). تحتفظ بأرصدة أطراف التداول فقط، وتحفظ في
 * مستند قيد واحد عبر نفس دالة السجل؛ الموازنة برأس المال إلزامية في الخادم.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { ModuleGuard } from "@/lib/modules";
import { fetchCustomers, fetchSuppliers } from "@/lib/opening-balances";
import { PartiesEntry } from "@/components/opening-balances/parties-entry";
import { useOpeningEntry } from "@/components/opening-balances/use-opening-entry";

type Search = { edit?: string };

export const Route = createFileRoute("/_app/opening-balances/parties")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    edit: typeof search.edit === "string" ? search.edit : undefined,
  }),
  component: OpeningPartiesRoute,
});

function OpeningPartiesRoute() {
  const { edit } = Route.useSearch();
  return (
    <ModuleGuard moduleId="expenses">
      <OpeningPartiesScreen editDocumentId={edit} />
    </ModuleGuard>
  );
}

function OpeningPartiesScreen({ editDocumentId }: { editDocumentId?: string }) {
  const entry = useOpeningEntry(editDocumentId);

  const customers = useQuery({ queryKey: ["opening", "customers"], queryFn: fetchCustomers });
  const suppliers = useQuery({ queryKey: ["opening", "suppliers"], queryFn: fetchSuppliers });

  // الطرف النقدي النظامي لا يحمل رصيداً افتتاحياً — يستبعده الخادم أيضاً.
  const customerOptions = useMemo(
    () => (customers.data ?? []).filter((c) => !c.is_system),
    [customers.data],
  );
  const supplierOptions = useMemo(
    () => (suppliers.data ?? []).filter((s) => !s.is_system),
    [suppliers.data],
  );

  return (
    <PartiesEntry
      draft={entry.draft}
      effectiveDate={entry.effectiveDate}
      onDateChange={entry.setEffectiveDate}
      notes={entry.notes}
      onNotesChange={entry.setNotes}
      customers={customerOptions}
      suppliers={supplierOptions}
      onAddLine={entry.addLine}
      onRemoveLine={entry.removeLine}
      onRemoveAllLines={entry.removeAllLines}
      onSave={(postImmediate) => entry.save.mutate(postImmediate)}
      saving={entry.save.isPending}
      error={entry.error}
      notice={entry.notice}
      totals={entry.totals}
      autoCapital={entry.autoCapital}
      editingDocumentId={entry.editingId}
    />
  );
}
