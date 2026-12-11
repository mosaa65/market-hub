import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { ArrowLeft, Upload } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/feedback";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { useHrAttendanceImport } from "@/hooks/use-hr-attendance";
import type { AttendanceStatus, HrAttendanceImportRow } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/attendance/import")({
  head: () => ({ meta: [{ title: "استيراد الحضور — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <AttendanceImportPage />
    </ModuleGuard>
  ),
});

const STATUSES: AttendanceStatus[] = [
  "PRESENT",
  "ABSENT",
  "LATE",
  "HALF_DAY",
  "LEAVE",
  "HOLIDAY",
  "REMOTE",
  "REST_DAY",
];

interface ParsedRow extends HrAttendanceImportRow {
  __line: number;
  __error?: string;
}

/** يحلّل CSV بسيطًا مع احترام علامات التنصيص. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else if (ch !== "\r") field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

function toNumber(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const n = Number(value.replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : undefined;
}

function parseRows(text: string): ParsedRow[] {
  const table = parseCsv(text);
  if (!table.length) return [];
  const header = table[0].map((h) => h.trim().toLowerCase());
  const index = (...names: string[]) => {
    for (const name of names) {
      const i = header.indexOf(name);
      if (i >= 0) return i;
    }
    return -1;
  };
  const cCode = index("employee_code", "code", "رمز الموظف", "الرمز");
  const cDate = index("work_date", "date", "التاريخ");
  const cStatus = index("status", "الحالة");
  const cIn = index("check_in", "in", "الدخول");
  const cOut = index("check_out", "out", "الخروج");
  const cWorked = index("worked_minutes", "worked", "دقائق العمل");
  const cLate = index("late_minutes", "late", "تأخير");
  const cEarly = index("early_minutes", "early");
  const cOt = index("overtime_minutes", "overtime", "إضافي");
  const cNotes = index("notes", "ملاحظات");

  const out: ParsedRow[] = [];
  for (let i = 1; i < table.length; i++) {
    const cells = table[i];
    const line = i + 1;
    const code = cCode >= 0 ? (cells[cCode] ?? "").trim() : "";
    const workDate = cDate >= 0 ? (cells[cDate] ?? "").trim() : "";
    const rawStatus = (cStatus >= 0 ? (cells[cStatus] ?? "").trim() : "").toUpperCase();
    const status = (STATUSES as string[]).includes(rawStatus) ? rawStatus : "PRESENT";

    let error: string | undefined;
    if (!code) error = "رمز الموظف مفقود";
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) error = "تاريخ غير صالح (YYYY-MM-DD)";

    out.push({
      __line: line,
      __error: error,
      employee_code: code,
      work_date: workDate,
      status: status as AttendanceStatus,
      check_in: cIn >= 0 ? (cells[cIn] ?? "").trim() || null : null,
      check_out: cOut >= 0 ? (cells[cOut] ?? "").trim() || null : null,
      worked_minutes: cWorked >= 0 ? toNumber(cells[cWorked]) : undefined,
      late_minutes: cLate >= 0 ? toNumber(cells[cLate]) : undefined,
      early_minutes: cEarly >= 0 ? toNumber(cells[cEarly]) : undefined,
      overtime_minutes: cOt >= 0 ? toNumber(cells[cOt]) : undefined,
      notes: cNotes >= 0 ? (cells[cNotes] ?? "").trim() || null : null,
    });
  }
  return out;
}

function AttendanceImportPage() {
  const { t } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<ParsedRow[]>([]);
  const [result, setResult] = useState<{
    total: number;
    imported: number;
    failed: number;
    errors: Array<{ row: number; employee_code: string; work_date: string; reason: string }>;
  } | null>(null);
  const importRows = useHrAttendanceImport();

  const validRows = useMemo(() => parsed.filter((r) => !r.__error), [parsed]);
  const invalidCount = parsed.length - validRows.length;

  async function onFile(file: File) {
    setFileName(file.name);
    setResult(null);
    const text = await file.text();
    setParsed(parseRows(text));
  }

  function submit() {
    const rows: HrAttendanceImportRow[] = validRows.map((r) => ({
      employee_code: r.employee_code,
      work_date: r.work_date,
      status: r.status,
      check_in: r.check_in,
      check_out: r.check_out,
      worked_minutes: r.worked_minutes,
      late_minutes: r.late_minutes,
      early_minutes: r.early_minutes,
      overtime_minutes: r.overtime_minutes,
      notes: r.notes,
    }));
    importRows.mutate(rows, {
      onSuccess: (data) => {
        setResult({
          total: data.total,
          imported: data.imported,
          failed: data.failed,
          errors: data.errors,
        });
      },
    });
  }

  const previewColumns: DataTableColumn<ParsedRow>[] = [
    { key: "line", header: "#", cell: (r) => r.__line },
    {
      key: "code",
      header: t("hr.import.employee_code"),
      cell: (r) => <span className="font-mono text-xs">{r.employee_code || "—"}</span>,
    },
    {
      key: "date",
      header: t("hr.import.work_date"),
      cell: (r) => <span className="tabular-nums">{r.work_date || "—"}</span>,
    },
    {
      key: "status",
      header: t("common.status"),
      cell: (r) => (
        <StatusBadge tone="neutral">
          {t(`hr.attendance.status_${r.status.toLowerCase()}`)}
        </StatusBadge>
      ),
    },
    {
      key: "worked",
      header: t("hr.import.worked"),
      align: "end",
      hideBelow: "md",
      cell: (r) => r.worked_minutes ?? "—",
    },
    {
      key: "validation",
      header: t("hr.import.validation"),
      cell: (r) =>
        r.__error ? (
          <StatusBadge tone="danger">{r.__error}</StatusBadge>
        ) : (
          <StatusBadge tone="success">{t("hr.import.ok")}</StatusBadge>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.import.title")}
        subtitle={t("hr.import.subtitle")}
        actions={
          <Button asChild variant="outline">
            <Link to="/hr/attendance">
              <ArrowLeft className="size-4" />
              {t("hr.attendance.title")}
            </Link>
          </Button>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-section">{t("hr.import.choose_file")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">{t("hr.import.format_hint")}</p>
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onFile(file);
              }}
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <Upload className="size-4" />
              {t("hr.import.choose_file")}
            </Button>
            {fileName ? (
              <span className="text-sm text-muted-foreground">
                {fileName} — {parsed.length} {t("hr.import.rows")}
              </span>
            ) : null}
          </div>

          {parsed.length > 0 ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border/60 bg-muted/30 p-3 text-sm">
              <span>
                {t("hr.import.valid")}: <b>{validRows.length}</b>
              </span>
              <span>
                {t("hr.import.invalid")}: <b>{invalidCount}</b>
              </span>
              <Button
                className="ms-auto"
                disabled={!validRows.length || importRows.isPending}
                loading={importRows.isPending}
                onClick={submit}
              >
                {t("hr.import.start")}
              </Button>
            </div>
          ) : null}

          {result ? (
            <div className="rounded-lg border border-border/60 p-3 text-sm">
              <p>
                {t("hr.import.result")}: {t("hr.import.imported")} <b>{result.imported}</b> ·{" "}
                {t("hr.import.failed")} <b>{result.failed}</b>
              </p>
              {result.errors.length ? (
                <div className="mt-3 max-h-56 overflow-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-muted-foreground">
                        <th className="p-1 text-start">#</th>
                        <th className="p-1 text-start">{t("hr.import.employee_code")}</th>
                        <th className="p-1 text-start">{t("hr.import.work_date")}</th>
                        <th className="p-1 text-start">{t("hr.import.reason")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.errors.map((e, i) => (
                        <tr key={`${e.row}-${i}`} className="border-t border-border/50">
                          <td className="p-1 tabular-nums">{e.row}</td>
                          <td className="p-1 font-mono">{e.employee_code}</td>
                          <td className="p-1 tabular-nums">{e.work_date}</td>
                          <td className="p-1">{e.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {parsed.length === 0 ? (
        <EmptyState
          title={t("hr.import.empty")}
          description={t("hr.import.empty_hint")}
          variant="page"
        />
      ) : (
        <div className="panel-elevated -mx-1 overflow-x-auto sm:mx-0">
          <DataTable
            columns={previewColumns}
            rows={parsed.slice(0, 500)}
            rowKey={(r) => String(r.__line)}
            minWidth={640}
          />
        </div>
      )}
    </div>
  );
}
