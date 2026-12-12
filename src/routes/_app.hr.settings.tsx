import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Settings2, Sparkles } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FormGrid, FormSection, FormActions } from "@/components/ui/form-layout";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { Switch } from "@/components/ui/switch";
import { StatusBadge } from "@/components/ui/status-badge";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { Spinner } from "@/components/ui/feedback";
import { EmptyState } from "@/components/ui/feedback";
import {
  useHrGrants,
  useHrGrantMutations,
  useHrSettings,
  useHrSettingsMutation,
} from "@/hooks/use-hr";
import {
  CAPABILITY_LABELS,
  HR_CAPABILITIES,
  type HrCapability,
  type HrSettings,
} from "@/lib/hr/types";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { todayKey } from "@/lib/time/business-date";
import { useHrComplexityMode } from "@/lib/hr/complexity-mode";

export const Route = createFileRoute("/_app/hr/settings")({
  head: () => ({ meta: [{ title: "إعدادات الموارد البشرية — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <HrSettingsPage />
    </ModuleGuard>
  ),
});

const WEEK_DAYS = [
  { key: "saturday", ar: "السبت" },
  { key: "sunday", ar: "الأحد" },
  { key: "monday", ar: "الاثنين" },
  { key: "tuesday", ar: "الثلاثاء" },
  { key: "wednesday", ar: "الأربعاء" },
  { key: "thursday", ar: "الخميس" },
  { key: "friday", ar: "الجمعة" },
];

function HrSettingsPage() {
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const { currencySymbol } = useCompanyCurrency();
  const { data: settings, isLoading, error } = useHrSettings();
  const save = useHrSettingsMutation();
  const hrMode = useHrComplexityMode();
  const [tab, setTab] = useState<"general" | "capabilities">("general");
  const [draft, setDraft] = useState<HrSettings | null>(null);
  const currentMonthCode = todayKey().slice(0, 7);

  useEffect(() => {
    if (settings) setDraft(settings);
  }, [settings]);

  if (isLoading || !draft) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error) {
    return (
      <EmptyState
        title={t("common.error")}
        description={error instanceof Error ? error.message : undefined}
        variant="page"
      />
    );
  }

  const patch = (updates: Partial<HrSettings>) => setDraft({ ...draft, ...updates });

  function toggleWeekend(day: string) {
    const current = new Set(draft!.weekend_days);
    if (current.has(day)) current.delete(day);
    else current.add(day);
    patch({ weekend_days: Array.from(current) });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.settings.title")}
        subtitle={t("hr.settings.subtitle")}
        actions={
          <Button loading={save.isPending} onClick={() => void save.mutateAsync(draft)}>
            {t("common.save")}
          </Button>
        }
      />

      {hrMode.isAdvanced && (
        <SegmentedTabs
          value={tab}
          onChange={(v) => setTab(v)}
          items={[
            { value: "general", label: t("hr.settings.title") },
            { value: "capabilities", label: t("hr.settings.capabilities") },
          ]}
        />
      )}

      {/* وضع النظام: أساسي (رواتب شهرية فقط) أو متقدم (كل الوحدات) */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex items-start gap-3">
            <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
              <Sparkles className="size-4" />
            </div>
            <div>
              <p className="text-sm font-bold">
                {hrMode.isAdvanced ? "الوضع المتقدم" : "الوضع الأساسي"}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {hrMode.isAdvanced
                  ? "كل وحدات الموارد البشرية ظاهرة: الحضور والإجازات والورديات والعهد والمستندات ومكوّنات الرواتب."
                  : "يظهر الأساس فقط: الموظفون والراتب الشهري والسلف والتقارير — مناسب للمنشآت التي تعمل براتب شهري ثابت."}
              </p>
            </div>
          </div>
          <div className="flex w-full max-w-xs items-center gap-2 sm:w-auto">
            <Button
              size="sm"
              variant={hrMode.isAdvanced ? "outline" : "default"}
              onClick={hrMode.setBasic}
            >
              أساسي
            </Button>
            <Button
              size="sm"
              variant={hrMode.isAdvanced ? "default" : "outline"}
              onClick={hrMode.setAdvanced}
            >
              متقدم
            </Button>
          </div>
        </CardContent>
      </Card>

      {tab === "general" || !hrMode.isAdvanced ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-section">
              {hrMode.isAdvanced
                ? t("hr.settings.title")
                : isRtl
                  ? "الإعدادات الأساسية للرواتب"
                  : "Basic Payroll Settings"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            {!hrMode.isAdvanced ? (
              <div className="space-y-5">
                <div className="rounded-xl border border-primary/20 bg-primary/5 p-3.5 text-xs leading-relaxed text-foreground/90">
                  {isRtl
                    ? `الشهر المحاسبي للرواتب يُحدَّد تلقائياً حسب تاريخ النظام الموحد (الشهر الحالي: ${currentMonthCode}) بدون الحاجة لإعداد فترات أو مسيرات يدوياً.`
                    : `Payroll month is automatically derived from the unified system date (Current: ${currentMonthCode}) without manual period setup.`}
                </div>
                <FormGrid cols={2}>
                  <FormField label={isRtl ? "عملة الراتب الافتراضية" : "Salary Currency"}>
                    <Input value={currencySymbol} readOnly />
                  </FormField>
                  <FormField label={t("hr.settings.working_days")}>
                    <QuantityInput
                      value={draft.working_days}
                      onValueChange={(v) => patch({ working_days: v ?? 30 })}
                      decimals={0}
                      min={1}
                      max={31}
                    />
                  </FormField>
                </FormGrid>
                <ToggleRow
                  label={t("hr.settings.owner_self_approval")}
                  checked={draft.allow_owner_self_approval}
                  onCheckedChange={(v) => patch({ allow_owner_self_approval: v })}
                />
              </div>
            ) : (
              <>
                <FormSection title={t("hr.settings.working_days")}>
                  <FormGrid cols={3}>
                    <FormField label={t("hr.settings.working_days")}>
                      <QuantityInput
                        value={draft.working_days}
                        onValueChange={(v) => patch({ working_days: v ?? 0 })}
                        decimals={1}
                        min={1}
                      />
                    </FormField>
                    <FormField label={t("hr.settings.overtime_multiplier")}>
                      <QuantityInput
                        value={draft.overtime_multiplier}
                        onValueChange={(v) => patch({ overtime_multiplier: v ?? 1 })}
                        decimals={2}
                        min={1}
                      />
                    </FormField>
                    <FormField label={t("hr.settings.holiday_overtime_multiplier")}>
                      <QuantityInput
                        value={draft.holiday_overtime_multiplier}
                        onValueChange={(v) => patch({ holiday_overtime_multiplier: v ?? 1 })}
                        decimals={2}
                        min={1}
                      />
                    </FormField>
                    <FormField label={t("hr.settings.proration")}>
                      <select
                        className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                        value={draft.proration_basis}
                        onChange={(e) =>
                          patch({
                            proration_basis: e.target.value as HrSettings["proration_basis"],
                          })
                        }
                      >
                        <option value="WORKING_DAYS">{t("hr.settings.proration_working")}</option>
                        <option value="CALENDAR_DAYS">{t("hr.settings.proration_calendar")}</option>
                      </select>
                    </FormField>
                    <FormField label={t("hr.settings.payslip_template")}>
                      <Input
                        value={draft.payslip_template ?? ""}
                        onChange={(e) => patch({ payslip_template: e.target.value || null })}
                        dir="ltr"
                      />
                    </FormField>
                  </FormGrid>
                </FormSection>

                <FormSection title={t("hr.settings.weekend")}>
                  <div className="flex flex-wrap gap-2">
                    {WEEK_DAYS.map((d) => {
                      const on = draft.weekend_days.includes(d.key);
                      return (
                        <button
                          key={d.key}
                          type="button"
                          onClick={() => toggleWeekend(d.key)}
                          className={
                            on
                              ? "rounded-full border border-primary/40 bg-primary/15 px-3 py-1 text-xs font-medium text-primary"
                              : "rounded-full border border-border px-3 py-1 text-xs text-muted-foreground"
                          }
                        >
                          {d.ar}
                        </button>
                      );
                    })}
                  </div>
                </FormSection>

                <FormSection title={t("common.status")}>
                  <FormGrid cols={2}>
                    <ToggleRow
                      label={t("hr.settings.owner_self_approval")}
                      checked={draft.allow_owner_self_approval}
                      onCheckedChange={(v) => patch({ allow_owner_self_approval: v })}
                    />
                    <ToggleRow
                      label={t("hr.settings.audit_salary_views")}
                      checked={draft.audit_salary_views}
                      onCheckedChange={(v) => patch({ audit_salary_views: v })}
                    />
                    <ToggleRow
                      label={t("hr.settings.enable_performance")}
                      checked={draft.enable_performance}
                      onCheckedChange={(v) => patch({ enable_performance: v })}
                    />
                    <ToggleRow
                      label={t("hr.settings.enable_self_service")}
                      checked={draft.enable_self_service}
                      onCheckedChange={(v) => patch({ enable_self_service: v })}
                    />
                  </FormGrid>
                </FormSection>
              </>
            )}

            <FormActions
              cancel={null}
              submit={
                <Button loading={save.isPending} onClick={() => void save.mutateAsync(draft)}>
                  {t("common.save")}
                </Button>
              }
            />
          </CardContent>
        </Card>
      ) : (
        <CapabilitiesPanel />
      )}
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
      <span className="text-sm">{label}</span>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

function CapabilitiesPanel() {
  const { t } = useI18n();
  const { data: grants = [], isLoading } = useHrGrants();
  const { grant, revoke } = useHrGrantMutations();
  const [userId, setUserId] = useState("");
  const [capability, setCapability] = useState<HrCapability>("hr.leave.approve");

  const byUser = new Map<string, { name: string; caps: string[] }>();
  for (const g of grants) {
    const entry = byUser.get(g.user_id) ?? { name: g.full_name ?? g.user_id.slice(0, 8), caps: [] };
    entry.caps.push(g.capability);
    byUser.set(g.user_id, entry);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-section">{t("hr.settings.capabilities")}</CardTitle>
        <p className="text-caption text-muted-foreground">{t("hr.settings.capabilities_hint")}</p>
      </CardHeader>
      <CardContent className="space-y-6">
        <FormGrid cols={3}>
          <FormField label={t("hr.settings.user")}>
            <Input
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              placeholder="user-id (uuid)"
              dir="ltr"
            />
          </FormField>
          <FormField label={t("hr.settings.capability")}>
            <select
              className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
              value={capability}
              onChange={(e) => setCapability(e.target.value as HrCapability)}
            >
              {HR_CAPABILITIES.map((c) => (
                <option key={c} value={c}>
                  {CAPABILITY_LABELS[c].ar}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label={t("common.actions")}>
            <Button
              disabled={!userId.trim()}
              loading={grant.isPending}
              onClick={() => {
                grant.mutate({ user_id: userId.trim(), capability });
                setUserId("");
              }}
            >
              {t("hr.settings.grant")}
            </Button>
          </FormField>
        </FormGrid>

        {isLoading ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : grants.length === 0 ? (
          <EmptyState title={t("hr.settings.no_grants")} icon={<Settings2 className="size-5" />} />
        ) : (
          <ul className="divide-y divide-border/60">
            {Array.from(byUser.entries()).map(([uid, entry]) => (
              <li key={uid} className="space-y-2 py-3">
                <p className="text-sm font-medium">{entry.name}</p>
                <div className="flex flex-wrap gap-1.5">
                  {entry.caps.map((cap) => (
                    <span key={cap} className="inline-flex items-center gap-1">
                      <StatusBadge tone="info">
                        {CAPABILITY_LABELS[cap as HrCapability]?.ar ?? cap}
                      </StatusBadge>
                      <button
                        type="button"
                        className="text-caption text-destructive hover:underline"
                        onClick={() =>
                          revoke.mutate({ user_id: uid, capability: cap as HrCapability })
                        }
                      >
                        {t("hr.settings.revoke")}
                      </button>
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
