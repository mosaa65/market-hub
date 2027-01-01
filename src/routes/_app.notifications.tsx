/**
 * مركز الإشعارات — Notification Command Center.
 *
 * التخطيط (مستوحى من شاشات الإعدادات مثل ترقيم المستندات):
 *  - «نبض المنشأة» + بلاطات مؤشرات قابلة للنقر.
 *  - شبكة رئيسية: ملاح قنوات مجمّع | خط الإشعارات | لوحة التفاصيل.
 *    على الجوال/الآيباد يتحول الملاح إلى تبويبات أفقية، والتفاصيل إلى نافذة سفلية.
 *  - أدوات السجلات الموحدة: RecordsToolbar (البحث الموحد + الفلترة + الترتيب)،
 *    QuickFilterBar للحالة، RecordsFilterPanel وRecordsSortPanel.
 *
 * الأداء: مصادر مستقلة (use-notification-feed) والمخزون محسوب على الخادم،
 * عدّادات القنوات في مرور واحد، صفوف memo مع content-visibility، وعرض تدريجي.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import {
  BellRing,
  CalendarClock,
  CheckCheck,
  Clock,
  Download,
  FileSpreadsheet,
  Hourglass,
  PackageX,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShoppingCart,
  Sparkles,
  Users,
  X,
  Loader2,
  CheckSquare,
  Square,
  AlertCircle,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { money, num } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsFilterPanel, RecordsSortPanel } from "@/components/ui/records-panels";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import type { FilterDefinition, FilterValues } from "@/components/ui/table-toolbar";
import { VortexDrawerDialog } from "@/components/vortex-ui/form/vortex-drawer-dialog";
import { useMediaQuery } from "@/hooks/use-media-query";
import { dateKey } from "@/components/dashboard/dashboard-period";
import { useBackupHealth } from "@/lib/backup/use-backup-center";
import { formatRelative, type ProtectionState } from "@/lib/backup/control-plane";
import { useBatchSettings } from "@/hooks/use-batch-settings";
import { exportToCSV, exportToHTMLTable } from "@/lib/excel-export";
import { openWhatsAppDirect } from "@/lib/communication/phone";
import {
  DueRemindersPanel,
  useDueReminderStats,
} from "@/components/payment-reminders/due-reminders-panel";
import { AlertPreferencesSheet } from "@/components/notifications/alert-preferences-sheet";
import {
  type AlertKind,
  type AlertLimitFilter,
  type AlertSeverity,
  matchesAlertLimit,
  matchesAlertPeriod,
  matchesAlertSearch,
  normalizeAlertDay,
} from "@/lib/notifications/alert-filters";
import {
  buildCustomerReminderMessage,
  isSelectableStockAlert,
  serializeProductIdsParam,
} from "@/lib/notifications/alert-actions";
import {
  ALERT_SORT_KEYS,
  type AlertSortKey,
  buildAlertExportPayload,
  formatLastCheckedLabel,
  severityRank,
  sortAlerts,
} from "@/lib/notifications/alert-sort-export";
import {
  type AlertPreferences,
  defaultPreferencesForRoles,
  loadAlertPreferences,
  matchesAlertPreferences,
  saveAlertPreferences,
} from "@/lib/notifications/alert-preferences";
import {
  type AlertVisibilityView,
  type SnoozePreset,
  computeAlertStateCounts,
  getAlertSnoozeUntil,
  isAlertRead,
  loadAlertState,
  markAlertRead,
  markAlertUnread,
  markAllAlertsRead,
  matchesAlertVisibilityView,
  saveAlertState,
  snoozeAlert,
  unsnoozeAlert,
} from "@/lib/notifications/alert-state";
import {
  type AlertItem,
  type NotificationChannel,
  type TimelineBucket,
  computeChannelCounts,
  computeHealthScore,
  isNotificationChannel,
  matchesChannel,
  timelineBucket,
} from "@/lib/notifications/notification-model";
import { STOCK_SIGNAL_LIMIT, useNotificationFeed } from "@/lib/notifications/use-notification-feed";
import { AlertRow } from "@/components/notifications/center/alert-row";
import { AlertInspector, Detail } from "@/components/notifications/center/alert-inspector";
import { ChannelNavigator, ChannelTabs } from "@/components/notifications/center/channel-navigator";
import { HealthPulse, PulseTile } from "@/components/notifications/center/health-pulse";
import {
  CHANNEL_META,
  KIND_META,
  SEVERITY_META,
} from "@/components/notifications/center/notification-meta";

export const Route = createFileRoute("/_app/notifications")({
  head: () => ({ meta: [{ title: "Notifications — Vortex ERP" }] }),
  validateSearch: (search: Record<string, unknown>): { tab?: NotificationChannel } =>
    isNotificationChannel(search.tab) ? { tab: search.tab } : {},
  component: NotificationsPage,
});

const PAGE_SIZE = 40;

const LIMIT_FILTERS: readonly AlertLimitFilter[] = [
  "all",
  "credit_over",
  "safety",
  "out",
  "negative",
  "expiring",
  "stagnant",
  "cash_alert",
  "invoice_audit",
];

const LIMIT_FILTER_LABELS: Record<AlertLimitFilter, [string, string]> = {
  all: ["كل الحدود", "All limits"],
  credit_over: ["تجاوز الحد الائتماني", "Over credit limit"],
  safety: ["تحت حد الأمان", "Below safety stock"],
  out: ["نفاد المخزون", "Out of stock"],
  negative: ["رصيد سالب", "Negative stock"],
  expiring: ["قرب انتهاء الصلاحية", "Expiring batches"],
  stagnant: ["أصناف راكدة", "Stagnant items"],
  cash_alert: ["فروقات أو انخفاض الصندوق", "Cashbox alerts"],
  invoice_audit: ["تعديلات وإلغاء الفواتير", "Invoice audit"],
};

const SORT_LABELS: Record<AlertSortKey, [string, string]> = {
  severity_desc: ["الأكثر خطورة", "Most critical"],
  date_desc: ["الأحدث أولاً", "Newest first"],
  date_asc: ["الأقدم أولاً", "Oldest first"],
  amount_desc: ["الأعلى قيمة", "Highest value"],
  title_asc: ["أبجدياً (أ - ي)", "Alphabetical"],
};

const BUCKET_LABELS: Record<TimelineBucket, [string, string]> = {
  today: ["اليوم", "Today"],
  yesterday: ["أمس", "Yesterday"],
  week: ["هذا الأسبوع", "This week"],
  month: ["هذا الشهر", "This month"],
  older: ["أقدم", "Older"],
  undated: ["بدون تاريخ", "Undated"],
};

function formatSnoozeUntil(iso: string, isAr: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleString(isAr ? "ar-EG" : "en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

function NotificationsPage() {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const { user, roles } = useAuth();
  const { tab: initialTab } = Route.useSearch();
  const [channel, setChannel] = useState<NotificationChannel>(initialTab ?? "all");
  useEffect(() => {
    if (initialTab) setChannel(initialTab);
  }, [initialTab]);

  const isWide = useMediaQuery("(min-width: 1280px)");
  const isLg = useMediaQuery("(min-width: 1024px)");

  /* ---------------------------- حالة المستخدم ---------------------------- */
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearch = useDeferredValue(searchQuery);
  const [filters, setFilters] = useState<FilterValues>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [sortKey, setSortKey] = useState<AlertSortKey>("severity_desc");
  const [visibilityView, setVisibilityView] = useState<AlertVisibilityView>("active");
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [prefsOpen, setPrefsOpen] = useState(false);

  const [alertState, setAlertState] = useState(() =>
    typeof window !== "undefined"
      ? loadAlertState(window.localStorage, user?.id)
      : loadAlertState(null),
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    setAlertState(loadAlertState(window.localStorage, user?.id));
  }, [user?.id]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    saveAlertState(window.localStorage, user?.id, alertState);
  }, [alertState, user?.id]);
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const { settings: batchSettings } = useBatchSettings();
  const defaultBatchDays = batchSettings.warning_days || 30;
  const rolesKey = roles.join(",");
  const [alertPrefs, setAlertPrefs] = useState<AlertPreferences>(() =>
    typeof window !== "undefined"
      ? loadAlertPreferences(window.localStorage, user?.id, roles, defaultBatchDays)
      : defaultPreferencesForRoles(roles, defaultBatchDays),
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    setAlertPrefs(loadAlertPreferences(window.localStorage, user?.id, roles, defaultBatchDays));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, rolesKey, defaultBatchDays]);

  const handleUpdatePrefs = (next: AlertPreferences) => {
    setAlertPrefs(next);
    if (typeof window !== "undefined") saveAlertPreferences(window.localStorage, user?.id, next);
  };
  const handleResetPrefs = () => {
    handleUpdatePrefs(defaultPreferencesForRoles(roles, defaultBatchDays));
    toast.success(
      isAr ? "تمت استعادة الإعدادات الافتراضية لدورك" : "Restored default settings for your role",
    );
  };

  /* -------------------------------- البيانات ------------------------------- */
  const feed = useNotificationFeed(alertPrefs, isAr);
  const dueStats = useDueReminderStats();
  const backupHealth = useBackupHealth();

  const alerts = useMemo(() => {
    const backupAlert = buildBackupAlert(backupHealth, isAr);
    return backupAlert ? [backupAlert, ...feed.alerts] : feed.alerts;
  }, [backupHealth, feed.alerts, isAr]);

  /* -------------------------------- الفلترة -------------------------------- */
  const period = useMemo(() => {
    const p = filters.period;
    return typeof p === "object" && p
      ? { from: p.from ?? "", to: p.to ?? "" }
      : { from: "", to: "" };
  }, [filters.period]);
  const limitFilter = (
    typeof filters.limit === "string" && filters.limit ? filters.limit : "all"
  ) as AlertLimitFilter;
  const severityFilter = (typeof filters.severity === "string" ? filters.severity : "") as
    AlertSeverity | "";

  const baseScopedAlerts = useMemo(
    () =>
      alerts.filter(
        (a) =>
          matchesAlertPreferences(a, alertPrefs) &&
          matchesAlertPeriod(a, period) &&
          matchesAlertLimit(a, limitFilter) &&
          (!severityFilter || a.severity === severityFilter) &&
          (matchesAlertSearch(a, deferredSearch) ||
            Boolean(
              a.sku &&
              deferredSearch &&
              a.sku.toLowerCase().includes(deferredSearch.trim().toLowerCase()),
            )),
      ),
    [alerts, alertPrefs, period, limitFilter, severityFilter, deferredSearch],
  );

  const stateCounts = useMemo(
    () =>
      computeAlertStateCounts(
        baseScopedAlerts.map((a) => a.id),
        alertState,
        nowMs,
      ),
    [baseScopedAlerts, alertState, nowMs],
  );

  const scopedAlerts = useMemo(
    () =>
      baseScopedAlerts.filter((a) =>
        matchesAlertVisibilityView(a.id, alertState, visibilityView, nowMs),
      ),
    [baseScopedAlerts, alertState, visibilityView, nowMs],
  );

  const isReadFn = useCallback((id: string) => isAlertRead(alertState, id), [alertState]);
  const channelCounts = useMemo(
    () => computeChannelCounts(scopedAlerts, isReadFn),
    [scopedAlerts, isReadFn],
  );

  const filteredAlerts = useMemo(
    () =>
      sortAlerts(
        scopedAlerts.filter((a) => matchesChannel(a, channel)),
        sortKey,
      ),
    [scopedAlerts, channel, sortKey],
  );

  // إعادة ضبط العرض التدريجي عند تغيير نطاق القائمة.
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [channel, sortKey, deferredSearch, filters, visibilityView]);

  const pageAlerts = useMemo(
    () => filteredAlerts.slice(0, visibleCount),
    [filteredAlerts, visibleCount],
  );

  /** تجميع بصري: حسب الخطورة أو حسب الزمن بحسب الترتيب المختار. */
  const sections = useMemo(() => {
    const today = dateKey(new Date());
    const groups: Array<{ key: string; label: string; dot?: string; items: AlertItem[] }> = [];
    const byKey = new Map<string, (typeof groups)[number]>();
    for (const a of pageAlerts) {
      let key: string;
      let label: string;
      let dot: string | undefined;
      if (sortKey === "severity_desc") {
        key = a.severity;
        label = isAr ? SEVERITY_META[a.severity].ar : SEVERITY_META[a.severity].en;
        dot =
          a.severity === "danger"
            ? "bg-rose-500"
            : a.severity === "warn"
              ? "bg-amber-500"
              : "bg-sky-500";
      } else if (sortKey === "date_desc" || sortKey === "date_asc") {
        key = timelineBucket(a.date, today);
        label = isAr
          ? BUCKET_LABELS[key as TimelineBucket][0]
          : BUCKET_LABELS[key as TimelineBucket][1];
      } else {
        key = "all";
        label = "";
      }
      let g = byKey.get(key);
      if (!g) {
        g = { key, label, dot, items: [] };
        byKey.set(key, g);
        groups.push(g);
      }
      g.items.push(a);
    }
    return groups;
  }, [pageAlerts, sortKey, isAr]);

  const selectedAlert = useMemo(
    () => (selectedId ? (alerts.find((a) => a.id === selectedId) ?? null) : null),
    [alerts, selectedId],
  );

  const topAlerts = useMemo(
    () =>
      [...filteredAlerts]
        .sort((a, b) => severityRank(b.severity) - severityRank(a.severity))
        .slice(0, 6),
    [filteredAlerts],
  );

  const unreadFilteredIds = useMemo(
    () => filteredAlerts.filter((a) => !isAlertRead(alertState, a.id)).map((a) => a.id),
    [filteredAlerts, alertState],
  );

  const visibleSelectableProductIds = useMemo(
    () =>
      Array.from(
        new Set(filteredAlerts.filter(isSelectableStockAlert).map((a) => a.productId as string)),
      ),
    [filteredAlerts],
  );
  const selectedSet = useMemo(() => new Set(selectedProductIds), [selectedProductIds]);
  const allVisibleSelected =
    visibleSelectableProductIds.length > 0 &&
    visibleSelectableProductIds.every((id) => selectedSet.has(id));

  const severityTotals = useMemo(() => {
    let danger = 0;
    let warn = 0;
    let info = 0;
    for (const a of scopedAlerts) {
      if (a.severity === "danger") danger += 1;
      else if (a.severity === "warn") warn += 1;
      else info += 1;
    }
    return { danger, warn, info };
  }, [scopedAlerts]);

  const healthScore = useMemo(
    () => computeHealthScore({ ...severityTotals, dueUrgent: dueStats.urgent }),
    [severityTotals, dueStats.urgent],
  );

  const receivablesTotal = useMemo(
    () => scopedAlerts.reduce((s, a) => (a.kind === "debt_c" ? s + (a.balanceAmount ?? 0) : s), 0),
    [scopedAlerts],
  );

  /* -------------------------------- الأفعال -------------------------------- */
  const toggleProductSelection = useCallback((productId: string) => {
    setSelectedProductIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId],
    );
  }, []);
  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedProductIds((prev) =>
        prev.filter((id) => !visibleSelectableProductIds.includes(id)),
      );
    } else {
      setSelectedProductIds((prev) =>
        Array.from(new Set([...prev, ...visibleSelectableProductIds])),
      );
    }
  };

  const handleWhatsAppReminder = useCallback(
    (alert: AlertItem) => {
      const message = buildCustomerReminderMessage({
        customerName: alert.title,
        balanceText: alert.meta ?? money(alert.balanceAmount ?? 0),
        creditLimitText:
          alert.creditLimitAmount && alert.creditLimitAmount > 0
            ? money(alert.creditLimitAmount)
            : undefined,
        overLimit: alert.overLimit,
        isAr,
      });
      if (!openWhatsAppDirect(alert.customerPhone, message)) {
        toast.warning(
          isAr
            ? "لا يوجد رقم واتساب صالح مسجل لهذا العميل"
            : "No valid WhatsApp number is registered for this customer",
        );
      }
    },
    [isAr],
  );

  const handleToggleRead = useCallback((id: string) => {
    setAlertState((prev) =>
      isAlertRead(prev, id) ? markAlertUnread(prev, id) : markAlertRead(prev, id),
    );
  }, []);

  const handleSelect = useCallback((id: string) => {
    setSelectedId((cur) => (cur === id ? null : id));
    // فتح التنبيه يعني قراءته.
    setAlertState((prev) => (isAlertRead(prev, id) ? prev : markAlertRead(prev, id)));
  }, []);

  const handleMarkAllRead = () => {
    if (unreadFilteredIds.length === 0) return;
    setAlertState((prev) => markAllAlertsRead(prev, unreadFilteredIds));
    toast.success(
      isAr
        ? `تم تحديد ${num(unreadFilteredIds.length)} تنبيه كمقروء`
        : `Marked ${num(unreadFilteredIds.length)} alert(s) as read`,
    );
  };

  const handleSnooze = useCallback(
    (id: string, preset: SnoozePreset, label: string) => {
      const now = Date.now();
      setNowMs(now);
      setAlertState((prev) => snoozeAlert(prev, id, preset, now));
      setSelectedId((cur) => (cur === id ? null : cur));
      toast.success(isAr ? `تم تأجيل التنبيه لمدة ${label}` : `Alert snoozed for ${label}`);
    },
    [isAr],
  );

  const handleUnsnooze = useCallback(
    (id: string) => {
      setAlertState((prev) => unsnoozeAlert(prev, id));
      toast.success(isAr ? "تم إلغاء تأجيل التنبيه" : "Alert unsnoozed");
    },
    [isAr],
  );

  const handleRefresh = async () => {
    await feed.refetch();
    toast.success(isAr ? "تم تحديث قائمة التنبيهات" : "Alerts refreshed");
  };

  const getKindLabel = (kind: AlertKind) => (isAr ? KIND_META[kind].ar : KIND_META[kind].en);
  const getSeverityLabel = (s: AlertSeverity) => (isAr ? SEVERITY_META[s].ar : SEVERITY_META[s].en);

  const handleExport = (format: "csv" | "html") => {
    if (filteredAlerts.length === 0) {
      toast.warning(isAr ? "لا توجد تنبيهات لتصديرها" : "No alerts to export");
      return;
    }
    const payload = buildAlertExportPayload(filteredAlerts, {
      isAr,
      getKindLabel,
      getSeverityLabel,
      getStatusLabel: (id) => {
        if (getAlertSnoozeUntil(alertState, id, nowMs)) return isAr ? "مؤجّل" : "Snoozed";
        return isAlertRead(alertState, id) ? (isAr ? "مقروء" : "Read") : isAr ? "جديد" : "Unread";
      },
    });
    const options = {
      filename: `vortex-alerts-${dateKey(new Date())}`,
      title: isAr ? "تقرير التنبيهات والإشعارات" : "Vortex Alerts Report",
      sheetName: isAr ? "التنبيهات" : "Alerts",
      columns: payload.columns,
      rows: payload.rows,
      rtl: isAr,
    };
    if (format === "csv") exportToCSV(options);
    else exportToHTMLTable(options);
    toast.success(
      isAr
        ? `تم تصدير ${num(filteredAlerts.length)} تنبيه`
        : `Exported ${num(filteredAlerts.length)} alert(s)`,
    );
  };

  const changeChannel = useCallback((c: NotificationChannel) => {
    setChannel(c);
    setSelectedId(null);
  }, []);

  /* --------------------------- تعريفات أدوات السجل -------------------------- */
  const filterDefinitions = useMemo<FilterDefinition[]>(
    () => [
      {
        key: "severity",
        label: isAr ? "الخطورة" : "Severity",
        type: "select",
        options: (["danger", "warn", "info"] as const).map((s) => ({
          value: s,
          label: isAr ? SEVERITY_META[s].ar : SEVERITY_META[s].en,
        })),
      },
      {
        key: "limit",
        label: isAr ? "الحد المتجاوز" : "Exceeded limit",
        type: "select",
        options: LIMIT_FILTERS.filter((l) => l !== "all").map((l) => ({
          value: l,
          label: isAr ? LIMIT_FILTER_LABELS[l][0] : LIMIT_FILTER_LABELS[l][1],
        })),
      },
      { key: "period", label: isAr ? "فترة آخر نشاط" : "Last activity period", type: "date-range" },
    ],
    [isAr],
  );
  const activeFilterCount = Object.values(filters).filter((v) =>
    typeof v === "string" ? v !== "" : Boolean(v && (v.from || v.to)),
  ).length;

  const hiddenChannels = useMemo(() => {
    const cats = alertPrefs.enabledCategories;
    const set = new Set<NotificationChannel>(["finance"]);
    if (!cats.stock) set.add("stock");
    if (!cats.stagnant) set.add("stagnant");
    if (!cats.expiry) set.add("expiry");
    if (!cats.debts) {
      set.add("receivables");
      set.add("payables");
    }
    if (!cats.cash) set.add("cash");
    if (!cats.audit) set.add("audit");
    return set;
  }, [alertPrefs.enabledCategories]);

  const lastCheckedLabel = formatLastCheckedLabel(feed.updatedAt, isAr);
  const stockCounts = feed.stockCounts;
  const stockShortTotal = stockCounts
    ? stockCounts.negative + stockCounts.out + stockCounts.low
    : channelCounts.stock.total;
  const erroredSources = Object.values(feed.sources).filter((s) => s.status === "error");

  const inspectorProps = {
    isAr,
    read: selectedAlert ? isAlertRead(alertState, selectedAlert.id) : false,
    snoozedUntilLabel: (() => {
      if (!selectedAlert) return null;
      const until = getAlertSnoozeUntil(alertState, selectedAlert.id, nowMs);
      return until ? formatSnoozeUntil(until, isAr) : null;
    })(),
    onToggleRead: handleToggleRead,
    onSnooze: handleSnooze,
    onUnsnooze: handleUnsnooze,
    onWhatsApp: handleWhatsAppReminder,
    channel,
    topAlerts,
    onPick: handleSelect,
    stockCounts,
    stockLimit: STOCK_SIGNAL_LIMIT,
  };

  const isDue = channel === "due";

  return (
    <div className="space-y-4 pb-12">
      <PageHeader
        title={t("notifications.title")}
        subtitle={
          isAr
            ? "مركز قيادة التنبيهات: المخزون والصلاحية، الذمم ومواعيد السداد، الصناديق، التدقيق والنسخ الاحتياطي"
            : "Alert command center: stock & expiry, debts & due dates, cashboxes, audit and backups"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {lastCheckedLabel && (
              <span className="hidden items-center gap-1 rounded-full bg-muted/60 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground sm:inline-flex">
                <Clock className="size-3" />
                {toSystemDigits(lastCheckedLabel)}
              </span>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleRefresh()}
              disabled={feed.isFetching}
              className="h-9 rounded-full px-3 text-xs"
            >
              <RefreshCw className={cn("size-3.5", feed.isFetching && "animate-spin")} />
              <span className="hidden sm:inline">{isAr ? "تحديث" : "Refresh"}</span>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="h-9 rounded-full px-3 text-xs">
                  <Download className="size-3.5" />
                  <span className="hidden sm:inline">{isAr ? "تصدير" : "Export"}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => handleExport("csv")} className="gap-2 text-xs">
                  <FileSpreadsheet className="size-3.5" /> Excel (CSV)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => handleExport("html")} className="gap-2 text-xs">
                  <Printer className="size-3.5" /> {isAr ? "طباعة / PDF" : "Print / PDF"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <AlertPreferencesSheet
              open={prefsOpen}
              onOpenChange={setPrefsOpen}
              preferences={alertPrefs}
              roles={roles}
              isAr={isAr}
              onChange={handleUpdatePrefs}
              onResetDefaults={handleResetPrefs}
            />
          </div>
        }
      />

      {/* ------------------------------ النبض ------------------------------ */}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <HealthPulse
          isAr={isAr}
          score={healthScore}
          {...severityTotals}
          sources={feed.sources}
          loading={feed.isInitialLoading}
        />
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <PulseTile
            icon={<ShieldAlert />}
            tone="rose"
            label={isAr ? "تنبيهات حرجة" : "Critical alerts"}
            value={toSystemDigits(num(severityTotals.danger))}
            hint={isAr ? "تتطلب تدخلًا فوريًا" : "Need action now"}
            active={channel === "danger"}
            onClick={() => changeChannel("danger")}
          />
          <PulseTile
            icon={<CalendarClock />}
            tone="sky"
            label={isAr ? "مواعيد السداد" : "Due dates"}
            value={dueStats.isLoading ? "…" : toSystemDigits(num(dueStats.open))}
            hint={
              dueStats.urgent > 0
                ? isAr
                  ? `${num(dueStats.urgent)} اليوم أو متأخر`
                  : `${num(dueStats.urgent)} today or overdue`
                : isAr
                  ? "لا شيء متأخر"
                  : "Nothing overdue"
            }
            active={channel === "due"}
            onClick={() => changeChannel("due")}
          />
          <PulseTile
            icon={<PackageX />}
            tone="orange"
            label={isAr ? "نواقص المخزون" : "Stock shortages"}
            value={toSystemDigits(num(stockShortTotal))}
            hint={
              stockCounts
                ? isAr
                  ? `سالب ${num(stockCounts.negative)} · نفاد ${num(stockCounts.out)}`
                  : `Neg ${stockCounts.negative} · Out ${stockCounts.out}`
                : undefined
            }
            active={channel === "stock"}
            onClick={() => changeChannel("stock")}
          />
          <PulseTile
            icon={<Hourglass />}
            tone="violet"
            label={isAr ? "صلاحية قريبة" : "Expiring soon"}
            value={toSystemDigits(num(channelCounts.expiry.total))}
            active={channel === "expiry"}
            onClick={() => changeChannel("expiry")}
          />
          <PulseTile
            icon={<Users />}
            tone="indigo"
            label={isAr ? "ذمم العملاء" : "Receivables"}
            value={toSystemDigits(money(receivablesTotal))}
            hint={
              feed.partyTotals
                ? isAr
                  ? `${num(feed.partyTotals.customers)} عميل مدين`
                  : `${num(feed.partyTotals.customers)} debtors`
                : undefined
            }
            active={channel === "receivables"}
            onClick={() => changeChannel("receivables")}
          />
          <PulseTile
            icon={<BellRing />}
            tone="primary"
            label={isAr ? "غير مقروءة" : "Unread"}
            value={toSystemDigits(num(stateCounts.unread))}
            hint={
              stateCounts.snoozed > 0
                ? isAr
                  ? `${num(stateCounts.snoozed)} مؤجّل`
                  : `${num(stateCounts.snoozed)} snoozed`
                : undefined
            }
            active={channel === "all" && visibilityView === "unread"}
            onClick={() => {
              changeChannel("all");
              setVisibilityView("unread");
            }}
          />
        </div>
      </div>

      {erroredSources.length > 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/[0.06] px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          <AlertCircle className="size-4 shrink-0" />
          <span className="flex-1">
            {isAr
              ? "تعذّر تحميل بعض المصادر؛ بقية الإشعارات معروضة بشكل طبيعي."
              : "Some sources failed to load; the remaining alerts are shown normally."}
          </span>
          <button
            type="button"
            onClick={() => void feed.refetch()}
            className="font-semibold underline-offset-2 hover:underline"
          >
            {isAr ? "إعادة المحاولة" : "Retry"}
          </button>
        </div>
      )}

      {/* ---------------------- تبويبات القنوات للجوال --------------------- */}
      {!isLg && (
        <ChannelTabs
          isAr={isAr}
          value={channel}
          onChange={changeChannel}
          counts={channelCounts}
          dueOpen={dueStats.open}
          dueUrgent={dueStats.urgent}
          hidden={hiddenChannels}
        />
      )}

      {/* ----------------------------- الشبكة ----------------------------- */}
      <div
        className={cn(
          "grid items-start gap-3",
          "lg:grid-cols-[260px_minmax(0,1fr)]",
          !isDue && "xl:grid-cols-[264px_minmax(0,1fr)_340px]",
        )}
      >
        {isLg && (
          <ChannelNavigator
            isAr={isAr}
            value={channel}
            onChange={changeChannel}
            counts={channelCounts}
            dueOpen={dueStats.open}
            dueUrgent={dueStats.urgent}
            hidden={hiddenChannels}
          />
        )}

        {isDue ? (
          <div className="min-w-0">
            <DueRemindersPanel isAr={isAr} />
          </div>
        ) : (
          <section className="min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
            <div className="space-y-2 border-b border-border/50 p-3">
              <RecordsToolbar
                sticky={false}
                searchValue={searchQuery}
                onSearchChange={setSearchQuery}
                searchPlaceholder={
                  isAr
                    ? "ابحث باسم الصنف، العميل، الرمز أو التفاصيل…"
                    : "Search item, customer, SKU or details…"
                }
                resultCount={filteredAlerts.length}
                searchLoading={feed.isFetching && !feed.isInitialLoading}
                filterLabel={isAr ? "فلترة" : "Filter"}
                activeFilterCount={activeFilterCount}
                onFilterOpen={() => setFiltersOpen(true)}
                onClearFilters={() => {
                  setFilters({});
                  setSearchQuery("");
                  setVisibilityView("active");
                }}
                sortActive={sortKey !== "severity_desc"}
                sortLabel={isAr ? "ترتيب" : "Sort"}
                onSortOpen={() => setSortOpen(true)}
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleMarkAllRead}
                    disabled={unreadFilteredIds.length === 0}
                    className="h-9 rounded-full px-3 text-xs"
                  >
                    <CheckCheck className="size-3.5" />
                    <span className="hidden md:inline">
                      {isAr ? "تحديد الكل كمقروء" : "Mark all read"}
                    </span>
                  </Button>
                }
              >
                <QuickFilterBar
                  ariaLabel={isAr ? "حالة التنبيه" : "Alert state"}
                  value={visibilityView}
                  onChange={(id) => setVisibilityView(id as AlertVisibilityView)}
                  items={[
                    {
                      id: "active",
                      label: isAr ? "النشطة" : "Active",
                      tone: "primary",
                      count: stateCounts.active,
                    },
                    {
                      id: "unread",
                      label: isAr ? "غير مقروءة" : "Unread",
                      tone: "danger",
                      count: stateCounts.unread,
                    },
                    {
                      id: "snoozed",
                      label: isAr ? "مؤجّلة" : "Snoozed",
                      tone: "warning",
                      count: stateCounts.snoozed,
                    },
                    {
                      id: "all",
                      label: isAr ? "الكل" : "All",
                      tone: "info",
                      count: stateCounts.active + stateCounts.snoozed,
                    },
                  ]}
                />
              </RecordsToolbar>

              {visibleSelectableProductIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/40 px-2.5 py-2">
                  <button
                    type="button"
                    onClick={toggleSelectAllVisible}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-foreground transition hover:bg-card"
                  >
                    {allVisibleSelected ? (
                      <CheckSquare className="size-4 text-primary" />
                    ) : (
                      <Square className="size-4" />
                    )}
                    {isAr
                      ? `تحديد نواقص العرض (${num(visibleSelectableProductIds.length)})`
                      : `Select visible shortages (${num(visibleSelectableProductIds.length)})`}
                  </button>
                  {selectedProductIds.length > 0 && (
                    <div className="ms-auto flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedProductIds([])}
                        className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-muted-foreground transition hover:bg-card hover:text-foreground"
                      >
                        <X className="size-3.5" />
                        {isAr ? "إلغاء" : "Clear"}
                      </button>
                      <Link
                        to="/purchase-invoice"
                        search={{ productIds: serializeProductIdsParam(selectedProductIds) }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90"
                      >
                        <ShoppingCart className="size-3.5" />
                        {isAr
                          ? `فاتورة شراء مجمّعة (${num(selectedProductIds.length)})`
                          : `Batch purchase (${num(selectedProductIds.length)})`}
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>

            {feed.isInitialLoading ? (
              <FeedSkeleton />
            ) : filteredAlerts.length === 0 ? (
              <EmptyFeed
                isAr={isAr}
                channel={channel}
                filtered={
                  activeFilterCount > 0 ||
                  Boolean(searchQuery.trim()) ||
                  visibilityView !== "active"
                }
                onReset={() => {
                  setFilters({});
                  setSearchQuery("");
                  setVisibilityView("active");
                }}
              />
            ) : (
              <div>
                {sections.map((section) => (
                  <div key={section.key}>
                    {section.label ? (
                      <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-border/40 bg-muted/70 px-4 py-1.5 text-[11.5px] font-bold text-foreground backdrop-blur">
                        {section.dot ? (
                          <span className={cn("size-2 rounded-full", section.dot)} />
                        ) : null}
                        <span className="flex-1">{section.label}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {toSystemDigits(num(section.items.length))}
                        </span>
                      </div>
                    ) : null}
                    <ul className="divide-y divide-border/40">
                      {section.items.map((alert) => {
                        const until = getAlertSnoozeUntil(alertState, alert.id, nowMs);
                        const selectable = isSelectableStockAlert(alert);
                        return (
                          <AlertRow
                            key={alert.id}
                            alert={alert}
                            isAr={isAr}
                            read={isAlertRead(alertState, alert.id)}
                            snoozedUntilLabel={until ? formatSnoozeUntil(until, isAr) : null}
                            selected={selectedId === alert.id}
                            selectable={selectable}
                            checked={selectable && selectedSet.has(alert.productId as string)}
                            onSelect={handleSelect}
                            onToggleCheck={toggleProductSelection}
                            onToggleRead={handleToggleRead}
                            onSnooze={handleSnooze}
                            onUnsnooze={handleUnsnooze}
                            onWhatsApp={handleWhatsAppReminder}
                          />
                        );
                      })}
                    </ul>
                  </div>
                ))}
                <div className="flex flex-col items-center gap-1.5 border-t border-border/50 px-4 py-3 text-[11.5px] text-muted-foreground">
                  <span className="tabular-nums">
                    {isAr
                      ? `عرض ${num(pageAlerts.length)} من ${num(filteredAlerts.length)}`
                      : `Showing ${num(pageAlerts.length)} of ${num(filteredAlerts.length)}`}
                  </span>
                  {pageAlerts.length < filteredAlerts.length && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 rounded-full px-4 text-xs"
                      onClick={() => setVisibleCount((n) => n + PAGE_SIZE * 2)}
                    >
                      {isAr ? "عرض المزيد" : "Show more"}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {!isDue && isWide && (
          <AlertInspector
            {...inspectorProps}
            alert={selectedAlert}
            className="xl:sticky xl:top-3"
          />
        )}
      </div>

      {!isDue && !isWide && (
        <VortexDrawerDialog
          open={Boolean(selectedAlert)}
          onOpenChange={(open) => !open && setSelectedId(null)}
          title={isAr ? "تفاصيل التنبيه" : "Alert details"}
          size="md"
          bodyClassName="p-0"
        >
          {selectedAlert ? <Detail {...inspectorProps} alert={selectedAlert} /> : null}
        </VortexDrawerDialog>
      )}

      <RecordsFilterPanel
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        definitions={filterDefinitions}
        values={filters}
        onSubmit={(next) => {
          setFilters(next);
          setFiltersOpen(false);
        }}
      />
      <RecordsSortPanel
        open={sortOpen}
        onClose={() => setSortOpen(false)}
        options={ALERT_SORT_KEYS.filter((k) => k !== "severity_desc").map((k) => ({
          value: k,
          label: isAr ? SORT_LABELS[k][0] : SORT_LABELS[k][1],
        }))}
        value={sortKey === "severity_desc" ? "" : sortKey}
        onSubmit={(v) => {
          setSortKey((v || "severity_desc") as AlertSortKey);
          setSortOpen(false);
        }}
      />
    </div>
  );
}

function FeedSkeleton() {
  return (
    <ul className="divide-y divide-border/40" aria-busy>
      {Array.from({ length: 7 }).map((_, i) => (
        <li key={i} className="flex items-start gap-3 px-4 py-3.5">
          <span className="size-10 shrink-0 animate-pulse rounded-2xl bg-muted" />
          <span className="flex-1 space-y-2">
            <span className="block h-3.5 w-2/5 animate-pulse rounded bg-muted" />
            <span className="block h-3 w-4/5 animate-pulse rounded bg-muted/70" />
            <span className="block h-3 w-1/4 animate-pulse rounded bg-muted/60" />
          </span>
          <span className="h-5 w-14 animate-pulse rounded-lg bg-muted" />
        </li>
      ))}
      <li className="flex items-center justify-center gap-2 py-3 text-[11px] text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" />
      </li>
    </ul>
  );
}

function EmptyFeed({
  isAr,
  channel,
  filtered,
  onReset,
}: {
  isAr: boolean;
  channel: NotificationChannel;
  filtered: boolean;
  onReset: () => void;
}) {
  const meta = CHANNEL_META[channel];
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <span className="relative grid size-16 place-items-center rounded-3xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
        <Sparkles className="size-7" />
        <span className="absolute inset-0 animate-ping rounded-3xl bg-emerald-500/10 [animation-duration:2.5s]" />
      </span>
      <h3 className="mt-4 text-sm font-bold text-foreground">
        {filtered
          ? isAr
            ? "لا توجد نتائج مطابقة"
            : "No matching alerts"
          : isAr
            ? `لا توجد تنبيهات في «${meta.ar}»`
            : `Nothing in “${meta.en}”`}
      </h3>
      <p className="mt-1 max-w-xs text-xs leading-5 text-muted-foreground">
        {filtered
          ? isAr
            ? "جرّب تعديل البحث أو الفلاتر."
            : "Try adjusting the search or filters."
          : isAr
            ? "كل شيء تحت السيطرة في هذه القناة."
            : "Everything in this channel is under control."}
      </p>
      {filtered && (
        <Button
          size="sm"
          variant="outline"
          className="mt-3 h-8 rounded-full text-xs"
          onClick={onReset}
        >
          {isAr ? "مسح الفلاتر" : "Clear filters"}
        </Button>
      )}
    </div>
  );
}

function buildBackupAlert(health: ProtectionState | null, isAr: boolean): AlertItem | null {
  if (!health?.alert) return null;
  const since = formatRelative(health.lastSuccessAt, isAr);
  const copy: Record<
    string,
    { title: [string, string]; sub: [string, string]; severity: "danger" | "warn" }
  > = {
    setup: {
      title: ["نسخ احتياطي", "Backup"],
      sub: ["أنشئ نسخة احتياطية لحماية بياناتك.", "Create a backup to protect your data."],
      severity: "warn",
    },
    offline: {
      title: ["عامل النسخ الاحتياطي متوقف", "The backup worker is offline"],
      sub: [
        "توقفت إشارة الحاوية؛ لن تُنفَّذ النسخ المجدولة حتى تعود.",
        "Its heartbeat stopped; scheduled backups will not run until it is back.",
      ],
      severity: "danger",
    },
    failing: {
      title: ["فشلت آخر نسخة احتياطية", "The last backup failed"],
      sub: [
        `آخر نسخة ناجحة ${since}. راجع السبب وأعد المحاولة.`,
        `Last success ${since}. Check the cause and retry.`,
      ],
      severity: "danger",
    },
    stale: {
      title: ["النسخ الاحتياطي متأخر", "Backups are overdue"],
      sub: [`آخر نسخة ناجحة ${since}.`, `Last success ${since}.`],
      severity: "warn",
    },
    never: {
      title: ["لا توجد نسخة احتياطية ناجحة بعد", "No successful backup yet"],
      sub: [
        "العامل جاهز؛ أنشئ أول نسخة الآن.",
        "The worker is ready; create the first backup now.",
      ],
      severity: "warn",
    },
  };
  const entry = copy[health.level];
  if (!entry) return null;
  return {
    id: `backup-health-${health.level}`,
    kind: "backup_due",
    title: isAr ? entry.title[0] : entry.title[1],
    sub: isAr ? entry.sub[0] : entry.sub[1],
    severity: entry.severity,
    actionUrl: "/settings",
    actionLabel: isAr ? "فتح النسخ الاحتياطي" : "Open backups",
    isBackupReminder: true,
    date: normalizeAlertDay(health.lastSuccessAt, dateKey),
  };
}
