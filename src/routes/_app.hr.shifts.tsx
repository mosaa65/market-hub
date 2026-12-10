import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { CalendarRange, Clock, Pencil, Plus, Trash2, UserPlus } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { QuantityInput } from "@/components/ui/quantity-input";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { Spinner, EmptyState } from "@/components/ui/feedback";
import {
  useHrShiftAssignments,
  useHrShiftAssignmentMutations,
  useHrShiftMutations,
  useHrShifts,
} from "@/hooks/use-hr-attendance";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import { formatFormalDate } from "@/lib/format-preferences";
import type { HrShift, HrShiftAssignment } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/shifts")({
  head: () => ({ meta: [{ title: "الورديات — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <ShiftsPage />
    </ModuleGuard>
  ),
});

interface FormState {
  id?: string;
  code: string;
  name_ar: string;
  name_en: string;
  start_time: string;
  end_time: string;
  break_minutes: string;
  grace_minutes: string;
  cross_midnight: boolean;
  is_active: boolean;
}

const EMPTY: FormState = {
  code: "",
  name_ar: "",
  name_en: "",
  start_time: "08:00",
  end_time: "17:00",
  break_minutes: "60",
  grace_minutes: "10",
  cross_midnight: false,
  is_active: true,
};

function ShiftsPage() {
  const [tab, setTab] = useState<"shifts" | "roster">("shifts");
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <SegmentedTabs
        value={tab}
        onChange={setTab}
        items={[
          { value: "shifts", label: t("hr.shifts.title") },
          { value: "roster", label: t("hr.roster.title") },
        ]}
      />
      {tab === "shifts" ? <ShiftsTab /> : <ShiftRosterTab />}
    </div>
  );
}

function ShiftsTab() {
  const { t } = useI18n();
  const { data: rows = [], isLoading, error, refetch } = useHrShifts();
  const { save, remove } = useHrShiftMutations();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [confirmDelete, setConfirmDelete] = useState<HrShift | null>(null);

  const filtered = rows.filter((r) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [r.code, r.name_ar, r.name_en]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  function openNew() {
    setForm(EMPTY);
    setOpen(true);
  }

  function openEdit(row: HrShift) {
    setForm({
      id: row.id,
      code: row.code,
      name_ar: row.name_ar,
      name_en: row.name_en ?? "",
      start_time: row.start_time,
      end_time: row.end_time,
      break_minutes: String(row.break_minutes),
      grace_minutes: String(row.grace_minutes),
      cross_midnight: row.cross_midnight,
      is_active: row.is_active,
    });
    setOpen(true);
  }

  const columns: DataTableColumn<HrShift>[] = [
    {
      key: "name",
      header: t("hr.shifts.name"),
      sortable: true,
      cell: (row) => (
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary">
            <Clock className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium">{row.name_ar}</p>
            <p className="truncate text-caption text-muted-foreground">{row.code}</p>
          </div>
        </div>
      ),
    },
    {
      key: "hours",
      header: `${t("hr.shifts.start")} — ${t("hr.shifts.end")}`,
      cell: (row) => (
        <span className="font-mono text-xs tabular-nums" dir="ltr">
          {row.start_time} — {row.end_time}
        </span>
      ),
    },
    {
      key: "break",
      header: t("hr.shifts.break"),
      align: "end",
      hideBelow: "md",
      cell: (row) => row.break_minutes,
    },
    {
      key: "grace",
      header: t("hr.shifts.grace"),
      align: "end",
      hideBelow: "md",
      cell: (row) => row.grace_minutes,
    },
    {
      key: "active",
      header: t("common.status"),
      align: "center",
      cell: (row) => (
        <StatusBadge tone={row.is_active ? "success" : "neutral"}>
          {row.is_active ? t("hr.common.active") : t("hr.common.inactive")}
        </StatusBadge>
      ),
    },
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      cell: (row) => (
        <div className="flex items-center justify-end gap-1">
          <IconButton
            ariaLabel={t("common.edit")}
            icon={<Pencil className="size-4" />}
            onClick={() => openEdit(row)}
          />
          <IconButton
            ariaLabel={t("common.delete")}
            variant="danger"
            icon={<Trash2 className="size-4" />}
            onClick={() => setConfirmDelete(row)}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.shifts.title")}
        subtitle={t("hr.shifts.subtitle")}
        actions={
          <Button onClick={openNew}>
            <Plus className="size-4" />
            {t("hr.shifts.new")}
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
          title: t("hr.shifts.empty"),
          icon: <Clock className="size-5" />,
          action: (
            <Button size="sm" onClick={openNew}>
              <Plus className="size-4" />
              {t("hr.shifts.new")}
            </Button>
          ),
        }}
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={form.id ? t("hr.shifts.edit") : t("hr.shifts.new")}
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
                onClick={() => {
                  if (!form.code.trim() || !form.name_ar.trim()) return;
                  save.mutate(
                    {
                      id: form.id,
                      code: form.code.trim(),
                      name_ar: form.name_ar.trim(),
                      name_en: form.name_en.trim() || null,
                      start_time: form.start_time,
                      end_time: form.end_time,
                      break_minutes: Number(form.break_minutes) || 0,
                      grace_minutes: Number(form.grace_minutes) || 0,
                      cross_midnight: form.cross_midnight,
                      is_active: form.is_active,
                    },
                    { onSuccess: () => setOpen(false) },
                  );
                }}
              >
                {t("common.save")}
              </Button>
            }
          />
        }
      >
        <FormSection title={t("hr.shifts.title")}>
          <FormGrid cols={3}>
            <FormField label={t("hr.shifts.code")} required>
              <Input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                dir="ltr"
                autoFocus
              />
            </FormField>
            <FormField label={t("hr.shifts.name")} required>
              <Input
                value={form.name_ar}
                onChange={(e) => setForm({ ...form, name_ar: e.target.value })}
              />
            </FormField>
            <FormField label={t("hr.employees.name_en")}>
              <Input
                value={form.name_en}
                onChange={(e) => setForm({ ...form, name_en: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.shifts.start")} required>
              <Input
                type="time"
                value={form.start_time}
                onChange={(e) => setForm({ ...form, start_time: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.shifts.end")} required>
              <Input
                type="time"
                value={form.end_time}
                onChange={(e) => setForm({ ...form, end_time: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.shifts.break")}>
              <QuantityInput
                value={form.break_minutes === "" ? null : Number(form.break_minutes)}
                onValueChange={(v) =>
                  setForm({ ...form, break_minutes: v == null ? "" : String(v) })
                }
                decimals={0}
                min={0}
                max={720}
              />
            </FormField>
            <FormField label={t("hr.shifts.grace")}>
              <QuantityInput
                value={form.grace_minutes === "" ? null : Number(form.grace_minutes)}
                onValueChange={(v) =>
                  setForm({ ...form, grace_minutes: v == null ? "" : String(v) })
                }
                decimals={0}
                min={0}
                max={240}
              />
            </FormField>
            <FormField label={t("hr.shifts.cross_midnight")}>
              <div className="flex h-10 items-center gap-2">
                <Switch
                  checked={form.cross_midnight}
                  onCheckedChange={(v) => setForm({ ...form, cross_midnight: v })}
                />
              </div>
            </FormField>
            <FormField label={t("common.status")}>
              <div className="flex h-10 items-center gap-2">
                <Switch
                  checked={form.is_active}
                  onCheckedChange={(v) => setForm({ ...form, is_active: v })}
                />
                <span className="text-sm">
                  {form.is_active ? t("hr.common.active") : t("hr.common.inactive")}
                </span>
              </div>
            </FormField>
          </FormGrid>
        </FormSection>
      </Modal>

      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title={t("common.confirm_delete")}
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setConfirmDelete(null)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                variant="destructive"
                loading={remove.isPending}
                onClick={() => {
                  if (confirmDelete)
                    remove.mutate(confirmDelete.id, { onSuccess: () => setConfirmDelete(null) });
                }}
              >
                {t("common.delete")}
              </Button>
            }
          />
        }
      >
        <p className="text-sm text-muted-foreground">{t("common.confirm_delete")}</p>
        <p className="mt-2 font-medium">{confirmDelete?.name_ar}</p>
      </Modal>
    </div>
  );
}

/* ============================ جدول الورديات (الإسنادات) ============================ */

function ShiftRosterTab() {
  const { t } = useI18n();
  const { data: shifts = [] } = useHrShifts();
  const { data: employeesData } = useHrEmployees({ status: "ACTIVE" });
  const employees = useMemo(() => employeesData?.employees ?? [], [employeesData]);
  const { data: assignments = [], isLoading, error, refetch } = useHrShiftAssignments();
  const { assign, remove } = useHrShiftAssignmentMutations();

  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<HrShiftAssignment | null>(null);
  const [employeeId, setEmployeeId] = useState("");
  const [shiftId, setShiftId] = useState("");
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 10));
  const [to, setTo] = useState("");
  const [notes, setNotes] = useState("");

  const employeeOptions = useMemo(
    () => employees.map((e) => ({ id: e.id, label: `${e.employee_code} — ${e.full_name_ar}` })),
    [employees],
  );

  function openNew() {
    setEmployeeId("");
    setShiftId(shifts.find((s) => s.is_active)?.id ?? "");
    setFrom(new Date().toISOString().slice(0, 10));
    setTo("");
    setNotes("");
    setOpen(true);
  }

  const columns: DataTableColumn<HrShiftAssignment>[] = [
    {
      key: "employee",
      header: t("hr.roster.employee"),
      sortable: true,
      cell: (row) => (
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary">
            <CalendarRange className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium">{row.employee_name}</p>
            <p className="truncate text-caption text-muted-foreground">{row.employee_code}</p>
          </div>
        </div>
      ),
    },
    {
      key: "shift",
      header: t("hr.roster.shift"),
      cell: (row) => <span className="font-medium">{row.shift_name}</span>,
    },
    {
      key: "period",
      header: t("hr.roster.period"),
      cell: (row) => (
        <span className="text-xs tabular-nums">
          {formatFormalDate(row.effective_from)} —{" "}
          {row.effective_to ? formatFormalDate(row.effective_to) : t("hr.roster.open_ended")}
        </span>
      ),
    },
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      cell: (row) => (
        <div className="flex items-center justify-end gap-1">
          <IconButton
            ariaLabel={t("common.delete")}
            variant="danger"
            icon={<Trash2 className="size-4" />}
            onClick={() => setConfirmDelete(row)}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.roster.title")}
        subtitle={t("hr.roster.subtitle")}
        actions={
          <Button onClick={openNew} disabled={!shifts.length || !employees.length}>
            <UserPlus className="size-4" />
            {t("hr.roster.assign")}
          </Button>
        }
      />

      <ListPage
        columns={columns}
        rows={assignments}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error instanceof Error ? error : null}
        onRetry={() => void refetch()}
        empty={{
          title: t("hr.roster.empty"),
          icon: <CalendarRange className="size-5" />,
          action: (
            <Button size="sm" onClick={openNew} disabled={!shifts.length || !employees.length}>
              <UserPlus className="size-4" />
              {t("hr.roster.assign")}
            </Button>
          ),
        }}
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("hr.roster.assign")}
        size="md"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                loading={assign.isPending}
                onClick={() => {
                  if (!employeeId || !shiftId || !from) return;
                  assign.mutate(
                    {
                      employee_id: employeeId,
                      shift_id: shiftId,
                      effective_from: from,
                      effective_to: to || null,
                      notes: notes.trim() || null,
                    },
                    { onSuccess: () => setOpen(false) },
                  );
                }}
              >
                {t("common.save")}
              </Button>
            }
          />
        }
      >
        <FormSection title={t("hr.roster.title")}>
          <FormGrid cols={2}>
            <FormField label={t("hr.roster.employee")} required>
              <select
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
              >
                <option value="">— {t("hr.roster.employee")} —</option>
                {employeeOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label={t("hr.roster.shift")} required>
              <select
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={shiftId}
                onChange={(e) => setShiftId(e.target.value)}
              >
                <option value="">— {t("hr.roster.shift")} —</option>
                {shifts
                  .filter((s) => s.is_active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name_ar} ({s.start_time}–{s.end_time})
                    </option>
                  ))}
              </select>
            </FormField>
            <FormField label={t("hr.roster.from")} required>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} dir="ltr" />
            </FormField>
            <FormField label={t("hr.roster.to")}>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} dir="ltr" />
            </FormField>
            <FormField label={t("common.notes")} className="sm:col-span-2">
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
            </FormField>
          </FormGrid>
        </FormSection>
      </Modal>

      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title={t("common.confirm_delete")}
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setConfirmDelete(null)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                variant="destructive"
                loading={remove.isPending}
                onClick={() => {
                  if (confirmDelete)
                    remove.mutate(confirmDelete.id, { onSuccess: () => setConfirmDelete(null) });
                }}
              >
                {t("common.delete")}
              </Button>
            }
          />
        }
      >
        <p className="text-sm text-muted-foreground">{t("common.confirm_delete")}</p>
        <p className="mt-2 font-medium">
          {confirmDelete?.employee_name} — {confirmDelete?.shift_name}
        </p>
      </Modal>
    </div>
  );
}
