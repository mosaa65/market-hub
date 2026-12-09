import { Wallet } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { Spinner } from "@/components/ui/feedback";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { formatFormalDate, formatSystemNumber } from "@/lib/format-preferences";
import { useHrPaymentsSummary } from "@/hooks/use-hr-phase7";
import type { HrPaymentRecord } from "@/lib/hr/types";

/** PaymentsCard — ملخص دفعات P-02 وسجلها. */
export function PaymentsCard({ runId }: { runId: string }) {
  const { t } = useI18n();
  const { data, isLoading } = useHrPaymentsSummary(runId);

  const columns: DataTableColumn<HrPaymentRecord>[] = [
    {
      key: "number",
      header: t("hr.payroll.payment_number"),
      cell: (r) => r.payment_number ?? "—",
    },
    {
      key: "employee",
      header: t("hr.payroll.employee"),
      hideBelow: "md",
      cell: (r) => r.employee_name ?? "—",
    },
    {
      key: "amount",
      header: t("hr.payroll.amount"),
      align: "end",
      cell: (r) => formatSystemNumber(r.amount),
    },
    {
      key: "method",
      header: t("hr.payroll.payment_method"),
      hideBelow: "lg",
      cell: (r) => r.payment_method,
    },
    {
      key: "date",
      header: t("hr.payroll.payment_date"),
      hideBelow: "md",
      cell: (r) => formatFormalDate(r.payment_date),
    },
    {
      key: "status",
      header: t("hr.payroll.status"),
      cell: (r) => (
        <StatusBadge tone={r.status === "POSTED" ? "success" : "neutral"}>{r.status}</StatusBadge>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-section">
          <Wallet className="size-4 text-muted-foreground" />
          {t("hr.payroll.payments")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Kpi label={t("hr.payroll.paid")} value={formatSystemNumber(data?.paidTotal ?? 0)} />
              <Kpi
                label={t("hr.payroll.outstanding")}
                value={formatSystemNumber(data?.outstanding ?? 0)}
              />
            </div>
            {(data?.payments?.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground">{t("hr.payroll.no_payments")}</p>
            ) : (
              <div className="panel-elevated -mx-1 sm:mx-0">
                <DataTable
                  columns={columns}
                  rows={data?.payments ?? []}
                  rowKey={(r) => r.id}
                  minWidth={560}
                />
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/60 bg-card/60 p-3">
      <p className="text-caption text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
