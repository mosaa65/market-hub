import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { PackageCheck, Plus, Undo2 } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { ListPage } from "@/components/ui/list-page";
import type { DataTableColumn } from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Modal } from "@/components/ui/modal";
import { FormGrid, FormSection, FormActions } from "@/components/ui/form-layout";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AmountInput } from "@/components/ui/amount-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatFormalDate, formatSystemNumber } from "@/lib/format-preferences";
import { useHrAssetMutations, useHrAssets } from "@/hooks/use-hr-phase7";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import type { AssetStatus, HrEmployeeAsset } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/assets")({
  head: () => ({ meta: [{ title: "العهد والأصول — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <AssetsPage />
    </ModuleGuard>
  ),
});

const TONE: Record<AssetStatus, "neutral" | "success" | "danger" | "warning"> = {
  ASSIGNED: "success",
  RETURNED: "neutral",
  DAMAGED: "warning",
  LOST: "danger",
};

function statusLabel(t: (k: string) => string, v: AssetStatus) {
  return t(`hr.assets.status_${v.toLowerCase()}`);
}

function AssetsPage() {
  const { t } = useI18n();
  const { data: rows = [], isLoading, error, refetch } = useHrAssets();
  const { data: empData } = useHrEmployees({});
  const employees = empData?.employees ?? [];
  const { save, returnAsset } = useHrAssetMutations();

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    employee_id: "",
    asset_name: "",
    asset_code: "",
    assigned_date: "",
    value: null as number | null,
    notes: "",
  });
  const [returnFor, setReturnFor] = useState<HrEmployeeAsset | null>(null);
  const [returnDate, setReturnDate] = useState("");
  const [returnStatus, setReturnStatus] = useState<AssetStatus>("RETURNED");
  const [returnNotes, setReturnNotes] = useState("");

  const filtered = rows.filter((r) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [r.employee_name, r.employee_code, r.asset_name, r.asset_code]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  const columns: DataTableColumn<HrEmployeeAsset>[] = [
    {
      key: "asset",
      header: t("hr.assets.name"),
      sortable: true,
      cell: (row) => (
        <div>
          <p className="font-medium">{row.asset_name}</p>
          <p className="text-caption text-muted-foreground">{row.asset_code ?? "—"}</p>
        </div>
      ),
    },
    {
      key: "employee",
      header: t("hr.assets.employee"),
      cell: (row) => (
        <div>
          <p className="text-sm">{row.employee_name}</p>
          <p className="text-caption text-muted-foreground">{row.employee_code ?? "—"}</p>
        </div>
      ),
    },
    {
      key: "assigned",
      header: t("hr.assets.assigned_date"),
      hideBelow: "md",
      cell: (row) => formatFormalDate(row.assigned_date),
    },
    {
      key: "returned",
      header: t("hr.assets.returned_date"),
      hideBelow: "lg",
      cell: (row) => (row.returned_date ? formatFormalDate(row.returned_date) : "—"),
    },
    {
      key: "value",
      header: t("hr.assets.value"),
      align: "end",
      hideBelow: "lg",
      cell: (row) => (row.value != null ? formatSystemNumber(row.value) : "—"),
    },
    {
      key: "status",
      header: t("hr.assets.status"),
      cell: (row) => (
        <StatusBadge tone={TONE[row.status]}>{statusLabel(t, row.status)}</StatusBadge>
      ),
    },
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      cell: (row) =>
        row.status === "ASSIGNED" ? (
          <IconButton
            ariaLabel={t("hr.assets.return")}
            icon={<Undo2 className="size-4" />}
            onClick={() => {
              setReturnFor(row);
              setReturnDate(new Date().toISOString().slice(0, 10));
              setReturnStatus("RETURNED");
              setReturnNotes("");
            }}
          />
        ) : (
          <span className="text-caption text-muted-foreground">—</span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.assets.title")}
        subtitle={t("hr.assets.subtitle")}
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="size-4" />
            {t("hr.assets.new")}
          </Button>
        }
      />

      <ListPage
        columns={columns}
        rows={filtered}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error instanceof Error ? error : null}
        onRetry={() => void refetch()}
        search={{ value: query, onValueChange: setQuery, placeholder: t("common.search") }}
        empty={{
          title: t("hr.assets.empty"),
          icon: <PackageCheck className="size-5" />,
        }}
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("hr.assets.new")}
        size="lg"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                loading={save.isPending}
                disabled={!form.employee_id || !form.asset_name.trim() || !form.assigned_date}
                onClick={() =>
                  save.mutate(
                    {
                      employee_id: form.employee_id,
                      asset_name: form.asset_name.trim(),
                      asset_code: form.asset_code.trim() || null,
                      assigned_date: form.assigned_date,
                      value: form.value,
                      notes: form.notes.trim() || null,
                    },
                    { onSuccess: () => setOpen(false) },
                  )
                }
              >
                {t("common.save")}
              </Button>
            }
          />
        }
      >
        <div className="space-y-4">
          <FormSection title={t("hr.assets.section_basic")}>
            <FormGrid cols={2}>
              <FormField label={t("hr.assets.employee")} required>
                <Select
                  value={form.employee_id}
                  onValueChange={(v) => setForm((f) => ({ ...f, employee_id: v }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t("hr.assets.choose_employee")} />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    {employees.map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.full_name_ar} · {e.employee_code ?? "—"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label={t("hr.assets.name")} required>
                <Input
                  value={form.asset_name}
                  onChange={(e) => setForm((f) => ({ ...f, asset_name: e.target.value }))}
                />
              </FormField>
              <FormField label={t("hr.assets.code")}>
                <Input
                  value={form.asset_code}
                  onChange={(e) => setForm((f) => ({ ...f, asset_code: e.target.value }))}
                />
              </FormField>
              <FormField label={t("hr.assets.assigned_date")} required>
                <Input
                  type="date"
                  value={form.assigned_date}
                  onChange={(e) => setForm((f) => ({ ...f, assigned_date: e.target.value }))}
                />
              </FormField>
              <FormField label={t("hr.assets.value")}>
                <AmountInput
                  value={form.value}
                  onValueChange={(v) => setForm((f) => ({ ...f, value: v }))}
                />
              </FormField>
            </FormGrid>
          </FormSection>
          <FormSection title={t("hr.assets.section_notes")}>
            <FormField label={t("hr.assets.notes")}>
              <Textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              />
            </FormField>
          </FormSection>
        </div>
      </Modal>

      <Modal
        open={Boolean(returnFor)}
        onClose={() => setReturnFor(null)}
        title={t("hr.assets.return")}
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setReturnFor(null)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                loading={returnAsset.isPending}
                disabled={!returnDate}
                onClick={() =>
                  returnFor &&
                  returnAsset.mutate(
                    {
                      id: returnFor.id,
                      returned_date: returnDate,
                      status: returnStatus,
                      notes: returnNotes.trim() || null,
                    },
                    { onSuccess: () => setReturnFor(null) },
                  )
                }
              >
                {t("hr.assets.return_confirm")}
              </Button>
            }
          />
        }
      >
        <div className="space-y-3">
          <FormField label={t("hr.assets.returned_date")} required>
            <Input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
          </FormField>
          <FormField label={t("hr.assets.return_status")} required>
            <Select value={returnStatus} onValueChange={(v) => setReturnStatus(v as AssetStatus)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="RETURNED">{statusLabel(t, "RETURNED")}</SelectItem>
                <SelectItem value="DAMAGED">{statusLabel(t, "DAMAGED")}</SelectItem>
                <SelectItem value="LOST">{statusLabel(t, "LOST")}</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={t("hr.assets.notes")}>
            <Textarea
              rows={2}
              value={returnNotes}
              onChange={(e) => setReturnNotes(e.target.value)}
            />
          </FormField>
        </div>
      </Modal>
    </div>
  );
}
