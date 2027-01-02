import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { findMillingOperationForInvoice } from "@/lib/milling/linked-invoice";
import { ModuleGuard } from "@/lib/modules";
import { SalesInvoiceComposer } from "@/components/sales/sales-invoice-composer";

export const Route = createFileRoute("/_app/sales-invoice/new")({
  head: () => ({ meta: [{ title: "فاتورة مبيعات — فورتيكس ERP" }] }),
  validateSearch: (
    search: Record<string, unknown>,
  ): { editId?: string; customerId?: string; productId?: string } => ({
    editId: typeof search.editId === "string" && search.editId ? search.editId : undefined,
    customerId:
      typeof search.customerId === "string" && search.customerId ? search.customerId : undefined,
    productId:
      typeof search.productId === "string" && search.productId ? search.productId : undefined,
  }),
  component: SalesInvoiceNewRoutePage,
});

function SalesInvoiceNewRoutePage() {
  const { editId, customerId, productId } = Route.useSearch();
  const navigate = useNavigate();
  // فتح تعديل فاتورة أجور طحن مباشرة (رابط/درج) يُحوَّل إلى تعديل عملية الطحن نفسها.
  const [checkedEditId, setCheckedEditId] = useState<string | undefined>(editId ? undefined : "");
  useEffect(() => {
    if (!editId) {
      setCheckedEditId("");
      return;
    }
    let alive = true;
    void findMillingOperationForInvoice(editId).then((operationNumber) => {
      if (!alive) return;
      if (operationNumber) {
        void navigate({
          to: "/milling/milling",
          search: { editId: operationNumber } as any,
          replace: true,
        });
        return;
      }
      setCheckedEditId(editId);
    });
    return () => {
      alive = false;
    };
  }, [editId, navigate]);
  if (editId && checkedEditId !== editId) return null;
  return (
    <ModuleGuard moduleId="core">
      <SalesInvoiceComposer
        editInvoiceId={editId}
        initialCustomerId={customerId}
        initialProductId={productId}
      />
    </ModuleGuard>
  );
}
