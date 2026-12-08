import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { ArrowLeftRight, Link2, ShieldCheck, TriangleAlert } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { Spinner, EmptyState } from "@/components/ui/feedback";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useHrLedgerMappingMutations, useHrLedgerMappings } from "@/hooks/use-hr-payroll";
import { HR_MAPPING_ROLES, MAPPING_ROLE_LABELS, type HrMappingRole } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/payroll/ledger")({
  head: () => ({ meta: [{ title: "ربط حسابات الرواتب — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <LedgerMappingPage />
    </ModuleGuard>
  ),
});

/**
 * صفحة ربط حسابات الرواتب (المرحلة 6).
 *
 * كل دور هنا عقد: محرك الترحيل يتوقف برسالة واضحة إذا كان أي دور غير مربوط
 * أو مربوطاً بحساب غير نشط/غير قابل للترحيل. لا يستخدم الترحيل أي كود حساب
 * مكتوب يدوياً في الكود.
 */
function LedgerMappingPage() {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const { data, isLoading, error } = useHrLedgerMappings();
  const { save } = useHrLedgerMappingMutations();

  const byRole = useMemo(() => {
    const map = new Map<string, NonNullable<typeof data>["mappings"][number]>();
    for (const row of data?.mappings ?? []) map.set(row.role, row);
    return map;
  }, [data]);

  const accounts = data?.accounts ?? [];
  const accrualRoles = useMemo(
    () =>
      new Set<HrMappingRole>([
        "SALARY_EXPENSE",
        "EMPLOYER_CONTRIBUTION_EXPENSE",
        "NET_PAY",
        "SI_EMPLOYEE",
        "SI_EMPLOYER",
        "INCOME_TAX",
        "OTHER_DEDUCTION",
        "EMPLOYEE_LOAN",
      ]),
    [],
  );

  const problems = useMemo(() => {
    const list: string[] = [];
    for (const role of accrualRoles) {
      const row = byRole.get(role);
      if (!row) list.push(`${role}: ${t("hr.ledger.missing")}`);
      else if (!row.account_name_ar) list.push(`${role}: ${t("common.error")}`);
      else if (row.is_active === false) list.push(`${role}: ${t("hr.ledger.inactive")}`);
      else if (row.is_postable === false) list.push(`${role}: ${t("hr.ledger.not_postable")}`);
    }
    return list;
  }, [byRole, accrualRoles, t]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.ledger.title")}
        subtitle={t("hr.ledger.subtitle")}
        actions={
          <StatusBadge tone={problems.length === 0 ? "success" : "danger"}>
            {problems.length === 0
              ? t("hr.ledger.ready")
              : `${problems.length} ${t("hr.ledger.problems")}`}
          </StatusBadge>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-section">
            <Link2 className="size-4 text-muted-foreground" />
            {t("hr.ledger.accrual")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          ) : error ? (
            <EmptyState
              title={t("common.error")}
              description={errorMessage(error)}
              variant="inline"
            />
          ) : accounts.length === 0 ? (
            <EmptyState title={t("hr.ledger.no_accounts")} variant="inline" />
          ) : (
            <div className="space-y-3">
              {HR_MAPPING_ROLES.map((role) => {
                const meta = MAPPING_ROLE_LABELS[role];
                const row = byRole.get(role);
                const invalid =
                  !row ||
                  !row.account_name_ar ||
                  row.is_active === false ||
                  row.is_postable === false;
                return (
                  <div
                    key={role}
                    className="flex flex-col gap-3 rounded-xl border border-border/60 bg-card/50 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <ArrowLeftRight
                          className={
                            meta.side === "debit" ? "size-3.5 text-success" : "size-3.5 text-info"
                          }
                        />
                        {isAr ? meta.ar : meta.en}
                      </p>
                      <p className="text-caption text-muted-foreground">{role}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {row?.account_name_ar ? (
                        <span className="text-caption text-muted-foreground">
                          {row.account_name_ar}
                        </span>
                      ) : null}
                      <StatusBadge tone={invalid ? "danger" : "success"}>
                        {invalid ? t("hr.ledger.invalid") : t("hr.ledger.valid")}
                      </StatusBadge>
                      <Select
                        value={row?.account_code ?? ""}
                        onValueChange={(code) => save.mutate({ role, account_code: code })}
                      >
                        <SelectTrigger className="w-full sm:w-64">
                          <SelectValue placeholder={t("hr.ledger.choose")} />
                        </SelectTrigger>
                        <SelectContent className="max-h-72">
                          {accounts.map((account) => (
                            <SelectItem key={account.code} value={account.code}>
                              {account.code} — {account.name_ar}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-section">
            {problems.length === 0 ? (
              <ShieldCheck className="size-4 text-success" />
            ) : (
              <TriangleAlert className="size-4 text-warning" />
            )}
            {t("hr.ledger.check_title")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {problems.length === 0 ? (
            <p className="text-sm text-success">{t("hr.ledger.check_ok")}</p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {problems.map((p) => (
                <li key={p} className="flex items-start gap-2">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "—";
}
