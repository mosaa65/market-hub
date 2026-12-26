import { useCallback, useEffect, useMemo, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";
import { todayKey } from "@/lib/time/business-date";
import {
  SAVED_REPORT_PARAM,
  captureReportConfig,
  isConfigModified,
  legacyTemplateToSaved,
  savedReportDomainPath,
  savedReportSearch,
  type SavedReport,
} from "@/lib/reports/saved-reports/config";
import {
  createSavedReport,
  deleteSavedReport,
  listSavedReports,
  touchSavedReport,
  updateSavedReport,
  type SavedReportInput,
} from "@/lib/reports/saved-reports/service";
import { deleteCustomTemplate, getCustomTemplates } from "@/lib/reports/custom-templates-store";
import type { ReportSearchParams } from "@/lib/reports/report-url-state";
import type { ReportDefinition } from "@/lib/reports/types";

export const savedReportKeys = {
  all: ["saved-reports"] as const,
  list: (ownerId: string | null) => ["saved-reports", ownerId] as const,
};

/** ينقل القوالب المخصصة القديمة من localStorage إلى الجدول مرة واحدة ثم يحذفها محليًا. */
async function migrateLegacyTemplates(ownerId: string, existing: SavedReport[]) {
  const templates = getCustomTemplates();
  if (templates.length === 0) return false;
  for (const template of templates) {
    const saved = legacyTemplateToSaved(template);
    const taken = existing.some((r) => r.domain === saved.domain && r.name === saved.name);
    try {
      if (!taken) await createSavedReport(ownerId, saved);
      deleteCustomTemplate(template.id);
    } catch {
      // يبقى القالب محليًا ويُعاد نقله في الزيارة التالية.
    }
  }
  return true;
}

/** كل تقارير المستخدم المحفوظة (لكل المجالات)، مرتبة: المثبّت ثم الأحدث فتحًا. */
export function useSavedReportsList() {
  const { user } = useAuth();
  const ownerId = user?.id ?? null;
  const queryClient = useQueryClient();
  const migrated = useRef(false);

  const query = useQuery({
    queryKey: savedReportKeys.list(ownerId),
    queryFn: async () => {
      const list = await listSavedReports(ownerId!);
      if (!migrated.current && typeof window !== "undefined") {
        migrated.current = true;
        if (await migrateLegacyTemplates(ownerId!, list)) return listSavedReports(ownerId!);
      }
      return list;
    },
    enabled: Boolean(ownerId),
    staleTime: 60_000,
  });

  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: savedReportKeys.all }),
    [queryClient],
  );

  return { ownerId, reports: query.data ?? [], loading: query.isLoading, invalidate };
}

/** حالة الحفظ للتقرير المفتوح: هل الإعدادات معدّلة، والتقرير المحفوظ المفتوح، والعمليات. */
export function useSavedReportControls(definition: ReportDefinition) {
  const location = useLocation();
  const navigate = useNavigate();
  const today = todayKey();
  const search = location.search as ReportSearchParams;
  const { ownerId, reports: allReports, loading, invalidate } = useSavedReportsList();

  const reports = useMemo(
    () => allReports.filter((r) => r.domain === definition.domain),
    [allReports, definition.domain],
  );
  const activeId =
    typeof search[SAVED_REPORT_PARAM] === "string" ? String(search[SAVED_REPORT_PARAM]) : null;
  const active = useMemo(
    () => reports.find((r) => r.id === activeId && r.reportId === definition.id) ?? null,
    [reports, activeId, definition.id],
  );
  const current = useMemo(() => captureReportConfig(search, today), [search, today]);
  const modified = isConfigModified(current, active?.config ?? null);

  const open = useCallback(
    (saved: SavedReport, replace = false) => {
      const path = savedReportDomainPath(saved.domain);
      void navigate({ to: path as never, search: savedReportSearch(saved) as never, replace });
      if (ownerId) void touchSavedReport(ownerId, saved.id).then(invalidate);
    },
    [navigate, ownerId, invalidate],
  );

  // فتح التقرير الافتراضي للمجال عند الدخول إليه بلا أي اختيار في الرابط.
  const appliedDefault = useRef(false);
  useEffect(() => {
    if (appliedDefault.current || loading) return;
    appliedDefault.current = true;
    const hasSelection = Object.keys(search).some((key) => search[key] !== undefined);
    const fallback = reports.find((r) => r.isDefault);
    if (!hasSelection && fallback) open(fallback, true);
  }, [loading, reports, search, open]);

  const createMutation = useMutation({
    mutationFn: (input: Omit<SavedReportInput, "domain" | "reportId" | "config">) =>
      createSavedReport(ownerId!, {
        ...input,
        domain: definition.domain,
        reportId: definition.id,
        config: current,
      }),
    onSuccess: (saved) => {
      void invalidate();
      open(saved, true);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      saved,
      patch,
    }: {
      saved: SavedReport;
      patch: Parameters<typeof updateSavedReport>[2];
    }) => updateSavedReport(ownerId!, saved, patch),
    onSuccess: () => void invalidate(),
  });

  const deleteMutation = useMutation({
    mutationFn: (saved: SavedReport) => deleteSavedReport(ownerId!, saved.id),
    onSuccess: (_, saved) => {
      void invalidate();
      if (saved.id === activeId) {
        void navigate({
          to: location.pathname as never,
          search: ((prev: ReportSearchParams) => {
            const next = { ...prev };
            delete next[SAVED_REPORT_PARAM];
            return next;
          }) as never,
          replace: true,
        });
      }
    },
  });

  return {
    enabled: Boolean(ownerId),
    reports,
    active,
    modified,
    open,
    saveNew: createMutation.mutateAsync,
    saveChanges: () =>
      active
        ? updateMutation.mutateAsync({ saved: active, patch: { config: current } })
        : Promise.resolve(null),
    update: (saved: SavedReport, patch: Parameters<typeof updateSavedReport>[2]) =>
      updateMutation.mutateAsync({ saved, patch }),
    remove: deleteMutation.mutateAsync,
    saving: createMutation.isPending || updateMutation.isPending,
  };
}
