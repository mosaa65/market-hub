import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";
import { Badge } from "@/components/ui/badge";
import { money, num } from "@/lib/format";
import {
  AlertTriangle,
  PackageX,
  Users,
  Truck,
  Bell,
  CheckCircle2,
  Search,
  ArrowUpRight,
  Filter,
  RefreshCw,
  ShieldAlert,
  HardDriveDownload,
  Download,
  Database,
  Loader2,
  CalendarClock,
  TrendingDown,
  Check,
  CheckCheck,
  Clock,
  BellOff,
  RotateCcw,
  ShoppingCart,
  CheckSquare,
  Square,
  X,
  Hourglass,
  Archive,
  Wallet,
  FileWarning,
  ArrowUpDown,
  FileSpreadsheet,
  Printer,
} from "lucide-react";
import { PeriodControl } from "@/components/ui/period-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/lib/auth";
import { dateKey } from "@/components/dashboard/dashboard-period";
import { toSystemDigits } from "@/lib/format-preferences";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import { useBackupHealth } from "@/lib/backup/use-backup-center";
import { formatRelative, type ProtectionState } from "@/lib/backup/control-plane";
import { toast } from "@/components/ui/sonner";
import {
  DueRemindersPanel,
  useDueReminderStats,
} from "@/components/payment-reminders/due-reminders-panel";
import {
  type AlertKind,
  type AlertLimitFilter,
  type NotificationsTab,
  computeAlertCounts,
  matchesAlertLimit,
  matchesAlertPeriod,
  matchesAlertSearch,
  matchesAlertTab,
  normalizeAlertDay,
} from "@/lib/notifications/alert-filters";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { buildWhatsAppLink, openWhatsAppDirect } from "@/lib/communication/phone";
import {
  buildCustomerReminderMessage,
  isSelectableStockAlert,
  serializeProductIdsParam,
} from "@/lib/notifications/alert-actions";
import { useBatchSettings } from "@/hooks/use-batch-settings";
import { chartOfAccountsFn } from "@/functions/reports/accounting-reads";
import {
  buildBatchExpiryAlerts,
  buildCashAlerts,
  buildSensitiveInvoiceAuditAlerts,
  buildStagnantProductAlerts,
} from "@/lib/notifications/smart-alerts";
import { AlertPreferencesSheet } from "@/components/notifications/alert-preferences-sheet";
import { exportToCSV, exportToHTMLTable } from "@/lib/excel-export";
import {
  ALERT_SORT_KEYS,
  type AlertSortKey,
  buildAlertExportPayload,
  formatLastCheckedLabel,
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

const NOTIFICATION_TABS: readonly NotificationsTab[] = [
  "all",
  "danger",
  "stock",
  "finance",
  "audit",
  "backup",
  "due",
];

export const Route = createFileRoute("/_app/notifications")({
  head: () => ({ meta: [{ title: "Notifications — Vortex ERP" }] }),
  validateSearch: (search: Record<string, unknown>): { tab?: NotificationsTab } =>
    typeof search.tab === "string" && (NOTIFICATION_TABS as readonly string[]).includes(search.tab)
      ? { tab: search.tab as NotificationsTab }
      : {},
  component: NotificationsPage,
});

/** فلتر الحدود: يحصر التنبيهات بحسب الحد الذي تجاوزته. */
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

/** يوم آخر تحديث بالتوقيت المحلي (YYYY-MM-DD) لمقارنته بالفترة المختارة. */
const dayOf = (value: string | null | undefined): string | undefined =>
  normalizeAlertDay(value, dateKey);

interface AlertItem {
  id: string;
  kind: AlertKind;
  title: string;
  sub: string;
  meta?: string;
  severity: "danger" | "warn" | "info";
  actionUrl: string;
  /** معاملات الرابط، مثل الصنف المطلوب شراؤه في فاتورة المشتريات. */
  actionSearch?: Record<string, string>;
  actionLabel: string;
  isBackupReminder?: boolean;
  /** يوم آخر حركة أو تحديث مرتبط بالتنبيه (YYYY-MM-DD). */
  date?: string;
  /** العميل تجاوز حده الائتماني. */
  overLimit?: boolean;
  /** معرّف الصنف لتحديد عدة نواقص وإنشاء مسودة فاتورة شراء مجمّعة. */
  productId?: string;
  /** بيانات العميل لإرسال تذكير واتساب مباشر. */
  customerPhone?: string | null;
  balanceAmount?: number;
  creditLimitAmount?: number;
}

const SORT_LABELS: Record<AlertSortKey, [string, string]> = {
  severity_desc: ["الأكثر خطورة", "Most critical"],
  date_desc: ["الأحدث أولاً", "Newest first"],
  date_asc: ["الأقدم أولاً", "Oldest first"],
  amount_desc: ["الأعلى قيمة", "Highest value"],
  title_asc: ["أبجدياً (أ - ي)", "Alphabetical"],
};

const SNOOZE_OPTIONS: Array<{ preset: SnoozePreset; ar: string; en: string }> = [
  { preset: "24h", ar: "24 ساعة", en: "24 hours" },
  { preset: "3d", ar: "3 أيام", en: "3 days" },
  { preset: "7d", ar: "أسبوع (7 أيام)", en: "1 week (7 days)" },
];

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
  const [activeTab, setActiveTab] = useState<NotificationsTab>(initialTab ?? "all");
  // الانتقال من تلميح الجرس أثناء فتح الصفحة يغيّر التبويب مباشرة.
  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);
  const dueStats = useDueReminderStats();
  const [searchQuery, setSearchQuery] = useState("");
  const [period, setPeriod] = useState<{ from: string; to: string }>({ from: "", to: "" });
  const [limitFilter, setLimitFilter] = useState<AlertLimitFilter>("all");
  const [sortKey, setSortKey] = useState<AlertSortKey>("severity_desc");
  const [visibilityView, setVisibilityView] = useState<AlertVisibilityView>("active");
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [alertState, setAlertState] = useState(() =>
    typeof window !== "undefined"
      ? loadAlertState(window.localStorage, user?.id)
      : loadAlertState(null),
  );

  // تحميل حالة القراءة والتأجيل الخاصة بالمستخدم الحالي عند تغيّر الحساب.
  useEffect(() => {
    if (typeof window === "undefined") return;
    setAlertState(loadAlertState(window.localStorage, user?.id));
  }, [user?.id]);

  // حفظ أي تغيير مباشرة في التخزين المحلي المرتبط بالمستخدم.
  useEffect(() => {
    if (typeof window === "undefined") return;
    saveAlertState(window.localStorage, user?.id, alertState);
  }, [alertState, user?.id]);

  // إعادة التقييم دوريًا لإعادة إظهار التنبيهات التي انتهت فترة تأجيلها.
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const backupHealth = useBackupHealth();
  const { settings: batchSettings } = useBatchSettings();
  const defaultBatchDays = batchSettings.warning_days || 30;
  const rolesKey = roles.join(",");
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [alertPrefs, setAlertPrefs] = useState<AlertPreferences>(() =>
    typeof window !== "undefined"
      ? loadAlertPreferences(window.localStorage, user?.id, roles, defaultBatchDays)
      : defaultPreferencesForRoles(roles, defaultBatchDays),
  );

  // تحميل تفضيلات الإشعارات الخاصة بالمستخدم ودوره عند تغيّر الحساب أو الدور.
  useEffect(() => {
    if (typeof window === "undefined") return;
    setAlertPrefs(loadAlertPreferences(window.localStorage, user?.id, roles, defaultBatchDays));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, rolesKey, defaultBatchDays]);

  const handleUpdatePrefs = (next: AlertPreferences) => {
    setAlertPrefs(next);
    if (typeof window !== "undefined") {
      saveAlertPreferences(window.localStorage, user?.id, next);
    }
  };

  const handleResetPrefs = () => {
    const next = defaultPreferencesForRoles(roles, defaultBatchDays);
    handleUpdatePrefs(next);
    toast.success(
      isAr ? "تمت استعادة الإعدادات الافتراضية لدورك" : "Restored default settings for your role",
    );
  };

  const batchWarningDays = alertPrefs.batchWarningDays;
  const stagnantDays = alertPrefs.stagnantDays;
  const cashLowThreshold = alertPrefs.cashLowThreshold;

  // Ultra-fast cached React Query with 60s stale time
  const {
    data: queryAlerts = [],
    isLoading,
    isFetching,
    dataUpdatedAt,
    refetch,
  } = useQuery({
    queryKey: [
      "vortex-system-notifications",
      lang,
      batchWarningDays,
      stagnantDays,
      cashLowThreshold,
    ],
    staleTime: 60_000,
    gcTime: 300_000,
    queryFn: async (): Promise<AlertItem[]> => {
      const db = supabase as any;
      const [
        prodsRes,
        invRes,
        custsRes,
        suppsRes,
        batchesRes,
        movementsRes,
        sessionsRes,
        cashboxesRes,
        accountsRes,
        auditRes,
      ] = await Promise.all([
        supabase
          .from("products")
          .select("id,name,name_ar,min_stock,updated_at,created_at")
          .eq("is_active", true)
          .limit(300),
        supabase.from("inventory").select("product_id,quantity,updated_at"),
        supabase
          .from("customers")
          .select("id,name,phone,balance,credit_limit,updated_at,created_at")
          .gt("balance", 0)
          .order("balance", { ascending: false })
          .limit(50),
        supabase
          .from("suppliers")
          .select("id,name,balance,updated_at,created_at")
          .gt("balance", 0)
          .order("balance", { ascending: false })
          .limit(50),
        supabase
          .from("product_batches")
          .select("id,product_id,batch_number,expiry_date,quantity,updated_at")
          .gt("quantity", 0)
          .not("expiry_date", "is", null)
          .order("expiry_date", { ascending: true })
          .limit(100),
        supabase
          .from("stock_movements")
          .select("product_id,created_at,movement_type")
          .order("created_at", { ascending: false })
          .limit(500),
        db
          .from("cashier_sessions")
          .select(
            "id,session_number,opened_at,closed_at,cashbox:cashboxes(id,name_ar,code),variances:cashier_session_variances(currency_code,expected,counted,variance)",
          )
          .order("opened_at", { ascending: false })
          .limit(30),
        // E4: قراءة الأوعية من الخادم (عقد treasury/vessels) لا من Supabase مباشرةً.
        nestApi.treasuryVessels
          .listCashboxes({ includeInactive: false })
          .then((r) => ({ data: (r.cashboxes ?? []) as any[], error: null }))
          .catch(() => ({ data: [], error: null })),
        chartOfAccountsFn().catch(() => []),
        supabase
          .from("audit_logs")
          .select("id,action,entity_type,entity_id,created_at,payload")
          .order("created_at", { ascending: false })
          .limit(120),
      ]);

      const stock = new Map<string, number>();
      const lastMove = new Map<string, string>();
      (invRes.data ?? []).forEach((i: any) => {
        stock.set(i.product_id, (stock.get(i.product_id) ?? 0) + Number(i.quantity));
        const prev = lastMove.get(i.product_id);
        if (i.updated_at && (!prev || i.updated_at > prev))
          lastMove.set(i.product_id, i.updated_at);
      });

      const items: AlertItem[] = [];

      // 1) Stock alerts
      (prodsRes.data ?? []).forEach((p: any) => {
        const q = stock.get(p.id) ?? 0;
        const min = Number(p.min_stock ?? 0);
        const name = isAr ? (p.name_ar ?? p.name) : p.name;
        const date = dayOf(lastMove.get(p.id) ?? p.updated_at ?? p.created_at);
        if (q < 0) {
          // بيع تمّ والرصيد غير كافٍ: الكمية المباعة تجاوزت المتوفر في المخزون.
          items.push({
            id: `neg-${p.id}`,
            productId: p.id,
            date,
            kind: "negative",
            title: name,
            sub: isAr
              ? `تم البيع برصيد سالب — الرصيد الحالي (${num(q)})، يلزم شراء ${num(Math.abs(q))} على الأقل لتسويته`
              : `Sold below zero — current balance (${q}); buy at least ${Math.abs(q)} to settle it`,
            severity: "danger",
            actionUrl: "/purchase-invoice",
            actionSearch: { productId: p.id },
            actionLabel: isAr ? "شراء" : "Purchase",
          });
        } else if (q === 0) {
          items.push({
            id: `out-${p.id}`,
            productId: p.id,
            date,
            kind: "out",
            title: name,
            sub: isAr ? "نفد رصيد المخزون تماماً (0 متوفر)" : "Completely out of stock (0 on hand)",
            severity: "danger",
            actionUrl: "/purchase-invoice",
            actionSearch: { productId: p.id },
            actionLabel: isAr ? "شراء" : "Purchase",
          });
        } else if (q <= min && min > 0) {
          items.push({
            id: `low-${p.id}`,
            productId: p.id,
            date,
            kind: "low",
            title: name,
            sub: isAr
              ? `الكمية الحالية (${num(q)}) أقل من أو تساوي حد الأمان (${num(min)})`
              : `Quantity (${q}) ≤ safety limit (${min})`,
            severity: "warn",
            actionUrl: "/inventory",
            actionLabel: isAr ? "معاينة المخزون" : "Check stock",
          });
        }
      });

      // 2) Customer debts
      (custsRes.data ?? []).forEach((c: any) => {
        const over = Number(c.credit_limit) > 0 && Number(c.balance) > Number(c.credit_limit);
        items.push({
          id: `cust-${c.id}`,
          date: dayOf(c.updated_at ?? c.created_at),
          overLimit: over,
          customerPhone: c.phone ?? null,
          balanceAmount: Number(c.balance),
          creditLimitAmount: Number(c.credit_limit ?? 0),
          kind: "debt_c",
          title: c.name,
          sub: over
            ? isAr
              ? `تجاوز الحد الائتماني المسموح (${money(Number(c.credit_limit))})`
              : `Exceeded credit limit (${money(Number(c.credit_limit))})`
            : isAr
              ? "مستحقات ذمم مدينة غير مسددة"
              : "Outstanding customer debt",
          meta: money(Number(c.balance)),
          severity: over ? "danger" : "info",
          actionUrl: "/debts",
          actionLabel: isAr ? "تحصيل الآن" : "Collect",
        });
      });

      // 3) Supplier payables
      (suppsRes.data ?? []).forEach((s: any) => {
        items.push({
          id: `supp-${s.id}`,
          date: dayOf(s.updated_at ?? s.created_at),
          balanceAmount: Number(s.balance),
          kind: "debt_s",
          title: s.name,
          sub: isAr ? "مستحقات للمورد واجبة السداد" : "Payable balance due to supplier",
          meta: money(Number(s.balance)),
          severity: "warn",
          actionUrl: "/settlements",
          actionLabel: isAr ? "سداد المورد" : "Settle",
        });
      });

      // 4) Smart alerts: batch expiry, stagnant items, cashbox variances/low balance, sensitive invoice audit
      const todayDay = dateKey(new Date());
      const productsList = (prodsRes.data ?? []) as any[];
      const productsById = new Map(productsList.map((p) => [String(p.id), p]));

      if (!batchesRes.error && batchesRes.data) {
        items.push(
          ...buildBatchExpiryAlerts(batchesRes.data as any[], productsById, {
            today: todayDay,
            warningDays: batchWarningDays,
            isAr,
            formatNum: num,
          }),
        );
      }

      const latestMovementDay = new Map<string, string>();
      if (!movementsRes.error && movementsRes.data) {
        for (const m of movementsRes.data as any[]) {
          if (!m.product_id || !m.created_at) continue;
          const prev = latestMovementDay.get(m.product_id);
          if (!prev || m.created_at > prev) latestMovementDay.set(m.product_id, m.created_at);
        }
      }
      // دمج آخر حركة من جدول inventory عند توفرها
      for (const [pid, dt] of lastMove.entries()) {
        const prev = latestMovementDay.get(pid);
        if (!prev || dt > prev) latestMovementDay.set(pid, dt);
      }
      items.push(
        ...buildStagnantProductAlerts(productsList, stock, latestMovementDay, {
          today: todayDay,
          stagnantDays,
          isAr,
          formatNum: num,
        }),
      );

      const accountBalances = new Map<string, number>();
      for (const raw of (accountsRes ?? []) as any[]) {
        if (raw && raw.id) {
          accountBalances.set(String(raw.id), Number(raw.current_balance) || 0);
        }
      }
      items.push(
        ...buildCashAlerts(
          !sessionsRes.error && sessionsRes.data ? (sessionsRes.data as any[]) : [],
          !cashboxesRes.error && cashboxesRes.data ? (cashboxesRes.data as any[]) : [],
          accountBalances,
          {
            lowBalanceThreshold: cashLowThreshold,
            isAr,
            formatMoney: money,
            today: todayDay,
            toLocalDay: dateKey,
          },
        ),
      );

      if (!auditRes.error && auditRes.data) {
        items.push(
          ...buildSensitiveInvoiceAuditAlerts(auditRes.data as any[], {
            isAr,
            toLocalDay: dateKey,
          }),
        );
      }

      return items;
    },
  });

  // Backup health comes from the server worker heartbeat, not the browser.
  const alerts = useMemo(() => {
    const backupAlert = buildBackupAlert(backupHealth, isAr);
    return backupAlert ? [backupAlert, ...queryAlerts] : queryAlerts;
  }, [backupHealth, queryAlerts, isAr]);

  // تطبيق تفضيلات المستخدم/الدور والفترة والحدود والبحث أولًا لحساب عدّادات القراءة والتأجيل.
  const baseScopedAlerts = useMemo(() => {
    return alerts.filter(
      (alert) =>
        matchesAlertPreferences(alert, alertPrefs) &&
        matchesAlertPeriod(alert, period) &&
        matchesAlertLimit(alert, limitFilter) &&
        matchesAlertSearch(alert, searchQuery),
    );
  }, [alerts, alertPrefs, period, limitFilter, searchQuery]);

  const stateCounts = useMemo(
    () =>
      computeAlertStateCounts(
        baseScopedAlerts.map((a) => a.id),
        alertState,
        nowMs,
      ),
    [baseScopedAlerts, alertState, nowMs],
  );

  // ثم تطبيق وضع العرض (نشطة / غير مقروءة / مؤجّلة / الكل) لتنعكس الأرقام في البطاقات والتبويبات.
  const scopedAlerts = useMemo(() => {
    return baseScopedAlerts.filter((alert) =>
      matchesAlertVisibilityView(alert.id, alertState, visibilityView, nowMs),
    );
  }, [baseScopedAlerts, alertState, visibilityView, nowMs]);

  const counts = useMemo(() => computeAlertCounts(scopedAlerts), [scopedAlerts]);

  const filteredAlerts = useMemo(() => {
    const tabFiltered = scopedAlerts.filter((alert) => matchesAlertTab(alert, activeTab));
    return sortAlerts(tabFiltered, sortKey);
  }, [scopedAlerts, activeTab, sortKey]);

  const unreadFilteredIds = useMemo(
    () => filteredAlerts.filter((a) => !isAlertRead(alertState, a.id)).map((a) => a.id),
    [filteredAlerts, alertState],
  );

  const visibleSelectableProductIds = useMemo(
    () =>
      Array.from(
        new Set(
          filteredAlerts.filter((a) => isSelectableStockAlert(a)).map((a) => a.productId as string),
        ),
      ),
    [filteredAlerts],
  );

  const allVisibleSelected =
    visibleSelectableProductIds.length > 0 &&
    visibleSelectableProductIds.every((id) => selectedProductIds.includes(id));

  const toggleProductSelection = (productId: string) => {
    setSelectedProductIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId],
    );
  };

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

  const handleWhatsAppReminder = (alert: AlertItem) => {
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
    const opened = openWhatsAppDirect(alert.customerPhone, message);
    if (!opened) {
      toast.warning(
        isAr
          ? "لا يوجد رقم واتساب صالح مسجل لهذا العميل"
          : "No valid WhatsApp number is registered for this customer",
      );
    }
  };

  const handleToggleRead = (id: string) => {
    const read = isAlertRead(alertState, id);
    setAlertState((prev) => (read ? markAlertUnread(prev, id) : markAlertRead(prev, id)));
  };

  const handleMarkAllRead = () => {
    if (unreadFilteredIds.length === 0) return;
    setAlertState((prev) => markAllAlertsRead(prev, unreadFilteredIds));
    toast.success(
      isAr
        ? `تم تحديد ${num(unreadFilteredIds.length)} تنبيه كمقروء`
        : `Marked ${num(unreadFilteredIds.length)} alert(s) as read`,
    );
  };

  const handleSnooze = (id: string, preset: SnoozePreset, label: string) => {
    const now = Date.now();
    setNowMs(now);
    setAlertState((prev) => snoozeAlert(prev, id, preset, now));
    toast.success(isAr ? `تم تأجيل التنبيه لمدة ${label}` : `Alert snoozed for ${label}`);
  };

  const handleUnsnooze = (id: string) => {
    setAlertState((prev) => unsnoozeAlert(prev, id));
    toast.success(isAr ? "تم إلغاء تأجيل التنبيه" : "Alert unsnoozed");
  };

  const getKindLabel = (kind: AlertKind): string => {
    switch (kind) {
      case "backup_due":
        return isAr ? "النسخ الاحتياطي" : "Backups";
      case "negative":
        return isAr ? "رصيد سالب" : "Negative stock";
      case "out":
        return isAr ? "نفاد مخزون" : "Out of stock";
      case "low":
        return isAr ? "حد أمان" : "Low stock";
      case "expiry":
        return isAr ? "صلاحية دفعة" : "Batch expiry";
      case "stagnant":
        return isAr ? "صنف راكد" : "Stagnant";
      case "cash_variance":
        return isAr ? "فرق صندوق" : "Cash variance";
      case "cash_low":
        return isAr ? "رصيد صندوق" : "Cashbox balance";
      case "invoice_audit":
        return isAr ? "تدقيق فواتير" : "Invoice audit";
      case "debt_c":
        return isAr ? "ذمم عملاء" : "Customer Debt";
      default:
        return isAr ? "ذمم موردين" : "Supplier Payable";
    }
  };

  const getSeverityLabel = (severity: AlertItem["severity"]): string =>
    severity === "danger"
      ? isAr
        ? "حرج"
        : "Critical"
      : severity === "warn"
        ? isAr
          ? "تحذير"
          : "Warning"
        : isAr
          ? "معلومة"
          : "Info";

  const handleRefresh = async () => {
    await refetch();
    toast.success(isAr ? "تم تحديث قائمة التنبيهات" : "Alerts refreshed");
  };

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
    const stamp = dateKey(new Date());
    const options = {
      filename: `vortex-alerts-${stamp}`,
      title: isAr ? "تقرير التنبيهات والإشعارات" : "Vortex Alerts Report",
      sheetName: isAr ? "التنبيهات" : "Alerts",
      columns: payload.columns,
      rows: payload.rows,
      rtl: isAr,
    };
    if (format === "csv") {
      exportToCSV(options);
    } else {
      exportToHTMLTable(options);
    }
    toast.success(
      isAr
        ? `تم تصدير ${num(filteredAlerts.length)} تنبيه`
        : `Exported ${num(filteredAlerts.length)} alert(s)`,
    );
  };

  const lastCheckedLabel = formatLastCheckedLabel(dataUpdatedAt, isAr);

  const hasPeriodFilter = Boolean(period.from || period.to);
  const hasExtraFilters = Boolean(
    hasPeriodFilter || limitFilter !== "all" || searchQuery.trim() || visibilityView !== "active",
  );
  const resetFilters = () => {
    setPeriod({ from: "", to: "" });
    setLimitFilter("all");
    setSearchQuery("");
    setVisibilityView("active");
  };

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title={t("notifications.title")}
        subtitle={
          isAr
            ? "مركز التنبيهات الذكي لرصد المخزون والصلاحية والركود، الذمم والصناديق، تدقيق الفواتير، والنسخ الاحتياطي"
            : "Smart alert hub for stock, expiry, stagnant items, debts, cashboxes, invoice audits, and backups"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {lastCheckedLabel && (
              <span className="hidden sm:inline-flex items-center gap-1 rounded-xl bg-surface-2/70 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
                <Clock className="size-3" />
                {toSystemDigits(lastCheckedLabel)}
              </span>
            )}
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isFetching}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border/80 bg-card px-3 text-xs font-semibold text-foreground shadow-xs hover:bg-surface-2 transition disabled:opacity-60"
            >
              <RefreshCw className={`size-3.5 text-primary ${isFetching ? "animate-spin" : ""}`} />
              <span>{isAr ? "تحديث" : "Refresh"}</span>
            </button>
            {activeTab !== "due" && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border/80 bg-card px-3 text-xs font-semibold text-foreground shadow-xs hover:bg-surface-2 transition"
                  >
                    <Download className="size-3.5 text-primary" />
                    <span>{isAr ? "تصدير" : "Export"}</span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-[175px]">
                  <DropdownMenuItem
                    onSelect={() => handleExport("csv")}
                    className="text-xs gap-2"
                  >
                    <FileSpreadsheet className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>{isAr ? "تصدير CSV (Excel)" : "Export CSV (Excel)"}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => handleExport("html")}
                    className="text-xs gap-2"
                  >
                    <Printer className="size-3.5 text-sky-600 dark:text-sky-400" />
                    <span>{isAr ? "جدول قابل للطباعة" : "Printable HTML table"}</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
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

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-5">
        <div
          onClick={() => setActiveTab("due")}
          className="col-span-2 cursor-pointer lg:col-span-1"
        >
          <VortexMetricCard
            title={isAr ? "مواعيد السداد" : "Payment Due Dates"}
            value={num(dueStats.open)}
            currency=""
            subtitle={
              dueStats.urgent > 0
                ? isAr
                  ? `${num(dueStats.urgent)} مستحقة اليوم أو متأخرة`
                  : `${num(dueStats.urgent)} due today or overdue`
                : isAr
                  ? "وعود سداد العملاء"
                  : "Customer payment promises"
            }
            badge={dueStats.urgent > 0 ? (isAr ? "مستحق" : "Due") : undefined}
            icon={<CalendarClock className="size-5" />}
            iconClassName="bg-sky-500/10 text-sky-600 dark:text-sky-400"
            highlight={activeTab === "due"}
          />
        </div>

        <div onClick={() => setActiveTab("danger")} className="cursor-pointer">
          <VortexMetricCard
            title={isAr ? "تنبيهات حرجة" : "Critical Alerts"}
            value={num(counts.danger)}
            currency=""
            subtitle={isAr ? "تحتاج تدخل فوري" : "Requires urgent action"}
            badge={isAr ? "عاجل" : "Urgent"}
            icon={<ShieldAlert className="size-5" />}
            iconClassName="bg-rose-500/10 text-rose-600 dark:text-rose-400"
            highlight={activeTab === "danger"}
          />
        </div>

        <div onClick={() => setActiveTab("stock")} className="cursor-pointer">
          <VortexMetricCard
            title={isAr ? "نواقص المخزون" : "Stock Warnings"}
            value={num(counts.stock)}
            currency=""
            subtitle={isAr ? "أصناف نفدت أو قاربت أو بيعت بالسالب" : "Low, out or negative stock"}
            icon={<PackageX className="size-5" />}
            iconClassName="bg-amber-500/10 text-amber-600 dark:text-amber-400"
            highlight={activeTab === "stock"}
          />
        </div>

        <div onClick={() => setActiveTab("finance")} className="cursor-pointer">
          <VortexMetricCard
            title={isAr ? "الذمم والديون" : "Financial Debts"}
            value={num(counts.finance)}
            currency=""
            subtitle={isAr ? "مستحقات عملاء وموردين" : "Receivables & payables"}
            icon={<Users className="size-5" />}
            iconClassName="bg-primary/10 text-primary"
            highlight={activeTab === "finance"}
          />
        </div>

        <div onClick={() => setActiveTab("backup")} className="cursor-pointer">
          <VortexMetricCard
            title={isAr ? "النسخ الاحتياطي" : "Backups"}
            value={num(counts.backup)}
            currency=""
            subtitle={isAr ? "مواعيد التحميل للجهاز" : "Device download schedule"}
            icon={<HardDriveDownload className="size-5" />}
            iconClassName="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
            highlight={activeTab === "backup"}
          />
        </div>
      </div>

      {activeTab === "due" ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <CalendarClock className="size-4 text-sky-600" />
              {isAr ? "تذكيرات مواعيد السداد" : "Payment due reminders"}
            </h2>
            <button
              type="button"
              onClick={() => setActiveTab("all")}
              className="rounded-xl px-2.5 py-1 text-xs font-semibold text-muted-foreground hover:bg-surface-2 hover:text-foreground"
            >
              {isAr ? "عودة لكل التنبيهات" : "Back to all alerts"}
            </button>
          </div>
          <DueRemindersPanel isAr={isAr} />
        </>
      ) : (
        <>
          {/* Filter and Search Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card p-3 shadow-xs">
            {/* Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => setActiveTab("all")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                  activeTab === "all"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                }`}
              >
                <span>{isAr ? "الكل" : "All"}</span>
                <span className="rounded-full bg-black/10 dark:bg-white/10 px-1.5 py-0.2 text-[10px] font-mono">
                  {num(counts.total)}
                </span>
              </button>

              <button
                onClick={() => setActiveTab("due")}
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold text-muted-foreground transition-all hover:bg-surface-2 hover:text-foreground"
              >
                <span>{isAr ? "مواعيد السداد" : "Due dates"}</span>
                {dueStats.urgent > 0 && (
                  <span className="rounded-full bg-sky-500/15 px-1.5 py-0.2 font-mono text-[10px] text-sky-600 dark:text-sky-300">
                    {num(dueStats.urgent)}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab("danger")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                  activeTab === "danger"
                    ? "bg-rose-600 text-white shadow-sm"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                }`}
              >
                <span>{isAr ? "حرجة وعاجلة" : "Critical"}</span>
                {counts.danger > 0 && (
                  <span className="rounded-full bg-rose-500/20 text-rose-500 dark:text-rose-300 px-1.5 py-0.2 text-[10px] font-mono">
                    {num(counts.danger)}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab("backup")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                  activeTab === "backup"
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                }`}
              >
                <span>{isAr ? "النسخ الاحتياطي" : "Backup"}</span>
                {counts.backup > 0 && (
                  <span className="rounded-full bg-white/20 text-white px-1.5 py-0.2 text-[10px] font-mono">
                    {num(counts.backup)}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab("stock")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                  activeTab === "stock"
                    ? "bg-amber-600 text-white shadow-sm"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                }`}
              >
                <span>{isAr ? "المخزون" : "Stock"}</span>
                <span className="rounded-full bg-black/10 dark:bg-white/10 px-1.5 py-0.2 text-[10px] font-mono">
                  {num(counts.stock)}
                </span>
              </button>

              <button
                onClick={() => setActiveTab("finance")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                  activeTab === "finance"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                }`}
              >
                <span>{isAr ? "المالية والديون" : "Finance"}</span>
                <span className="rounded-full bg-black/10 dark:bg-white/10 px-1.5 py-0.2 text-[10px] font-mono">
                  {num(counts.finance)}
                </span>
              </button>

              <button
                onClick={() => setActiveTab("audit")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                  activeTab === "audit"
                    ? "bg-violet-600 text-white shadow-sm"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                }`}
              >
                <span>{isAr ? "التدقيق والفواتير" : "Invoice audit"}</span>
                <span className="rounded-full bg-black/10 dark:bg-white/10 px-1.5 py-0.2 text-[10px] font-mono">
                  {num(counts.audit)}
                </span>
              </button>
            </div>

            {/* Quick Search */}
            <div className="relative min-w-[200px] sm:min-w-[260px]">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isAr ? "بحث في التنبيهات..." : "Search alerts..."}
                className="w-full rounded-xl border border-border/80 bg-surface-2/60 ps-8 pe-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/30 transition"
              />
            </div>
          </div>

          {/* الفترة والحدود */}
          <div className="flex flex-wrap items-center gap-2">
            <PeriodControl
              from={period.from}
              to={period.to}
              lang={lang}
              onChange={(next) => setPeriod({ from: next.from, to: next.to })}
            />
            {hasPeriodFilter && (
              <span className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-primary/25 bg-primary/5 px-2.5 text-[11px] font-bold text-primary">
                <span className="font-mono">
                  {toSystemDigits(period.from || "...")} — {toSystemDigits(period.to || "...")}
                </span>
                <span className="text-muted-foreground">·</span>
                <span className="font-mono">
                  {isAr
                    ? `${num(scopedAlerts.length)} من ${num(alerts.length)}`
                    : `${num(scopedAlerts.length)} of ${num(alerts.length)}`}
                </span>
              </span>
            )}
            <Select
              value={limitFilter}
              onValueChange={(v) => setLimitFilter(v as AlertLimitFilter)}
            >
              <SelectTrigger className="h-9 w-auto min-w-[160px] rounded-xl text-xs font-semibold">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LIMIT_FILTERS.map((key) => (
                  <SelectItem key={key} value={key} className="text-xs">
                    {isAr ? LIMIT_FILTER_LABELS[key][0] : LIMIT_FILTER_LABELS[key][1]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={sortKey} onValueChange={(v) => setSortKey(v as AlertSortKey)}>
              <SelectTrigger className="h-9 w-auto min-w-[145px] rounded-xl text-xs font-semibold">
                <div className="flex items-center gap-1.5">
                  <ArrowUpDown className="size-3.5 text-muted-foreground" />
                  <SelectValue />
                </div>
              </SelectTrigger>
              <SelectContent>
                {ALERT_SORT_KEYS.map((key) => (
                  <SelectItem key={key} value={key} className="text-xs">
                    {isAr ? SORT_LABELS[key][0] : SORT_LABELS[key][1]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border/70 bg-surface-2/50 p-1">
              {(
                [
                  { key: "active", ar: "النشطة", en: "Active", count: stateCounts.active },
                  { key: "unread", ar: "غير مقروءة", en: "Unread", count: stateCounts.unread },
                  { key: "snoozed", ar: "المؤجّلة", en: "Snoozed", count: stateCounts.snoozed },
                  { key: "all", ar: "الكل", en: "All", count: baseScopedAlerts.length },
                ] as Array<{ key: AlertVisibilityView; ar: string; en: string; count: number }>
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setVisibilityView(item.key)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                    visibilityView === item.key
                      ? "bg-card text-foreground shadow-xs border border-border/60"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{isAr ? item.ar : item.en}</span>
                  <span className="font-mono text-[10px] opacity-80">{num(item.count)}</span>
                </button>
              ))}
            </div>
            {unreadFilteredIds.length > 0 && visibilityView !== "snoozed" && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-3 text-xs font-semibold text-foreground hover:bg-surface-2 transition"
              >
                <CheckCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>{isAr ? "تحديد الكل كمقروء" : "Mark all read"}</span>
              </button>
            )}
            {hasExtraFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-xl px-2.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              >
                {isAr ? "مسح الفلاتر" : "Clear filters"}
              </button>
            )}
          </div>

          {/* شريط الإجراءات المجمّعة للأصناف الناقصة */}
          {(visibleSelectableProductIds.length > 0 || selectedProductIds.length > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/80 bg-card px-3.5 py-2.5 shadow-xs">
              <div className="flex flex-wrap items-center gap-2">
                {visibleSelectableProductIds.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleSelectAllVisible}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-surface-2 transition"
                  >
                    {allVisibleSelected ? (
                      <CheckSquare className="size-3.5 text-primary" />
                    ) : (
                      <Square className="size-3.5 text-muted-foreground" />
                    )}
                    <span>
                      {allVisibleSelected
                        ? isAr
                          ? "إلغاء تحديد المعروض"
                          : "Unselect visible"
                        : isAr
                          ? `تحديد نواقص المخزون (${num(visibleSelectableProductIds.length)})`
                          : `Select low-stock items (${num(visibleSelectableProductIds.length)})`}
                    </span>
                  </button>
                )}
                {selectedProductIds.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary">
                    {isAr
                      ? `محدد: ${num(selectedProductIds.length)} صنف`
                      : `Selected: ${num(selectedProductIds.length)} item(s)`}
                  </span>
                )}
              </div>

              {selectedProductIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedProductIds([])}
                    className="inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-muted-foreground hover:bg-surface-2 hover:text-foreground transition"
                  >
                    <X className="size-3.5" />
                    <span>{isAr ? "إلغاء" : "Clear"}</span>
                  </button>
                  <Link
                    to="/purchase-invoice"
                    search={{ productIds: serializeProductIdsParam(selectedProductIds) }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-primary px-3 text-xs font-bold text-primary-foreground shadow-sm hover:bg-primary/90 transition"
                  >
                    <ShoppingCart className="size-3.5" />
                    <span>
                      {isAr
                        ? `إنشاء فاتورة شراء مجمّعة (${num(selectedProductIds.length)})`
                        : `Create batch purchase (${num(selectedProductIds.length)})`}
                    </span>
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* Notifications List Container */}
          <div className="overflow-hidden rounded-3xl border border-border/80 bg-card shadow-sm">
            {isLoading ? (
              <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-3">
                <RefreshCw className="size-6 animate-spin text-primary" />
                <span className="text-xs font-medium">
                  {isAr ? "جاري فحص مؤشرات النظام والتنبيهات..." : "Checking system alerts..."}
                </span>
              </div>
            ) : filteredAlerts.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div
                  className={`grid size-14 place-items-center rounded-2xl mb-3 shadow-inner ${
                    hasExtraFilters
                      ? "bg-muted/60 text-muted-foreground"
                      : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  }`}
                >
                  {hasExtraFilters ? (
                    <Filter className="size-6" />
                  ) : (
                    <CheckCircle2 className="size-7" />
                  )}
                </div>
                <h3 className="text-base font-bold text-foreground">
                  {hasExtraFilters
                    ? isAr
                      ? "لا توجد تنبيهات مطابقة للفترة أو الفلتر"
                      : "No alerts match the selected period or filter"
                    : isAr
                      ? "لا توجد تنبيهات في هذا القسم"
                      : "All clear in this section"}
                </h3>
                <p className="mt-1 text-xs text-muted-foreground max-w-sm">
                  {hasExtraFilters
                    ? hasPeriodFilter
                      ? isAr
                        ? `لا توجد تنبيهات بآخر حركة ضمن الفترة (${toSystemDigits(period.from || "...")} — ${toSystemDigits(period.to || "...")}).`
                        : `No alerts have activity within (${period.from || "..."} — ${period.to || "..."}).`
                      : visibilityView === "snoozed"
                        ? isAr
                          ? "لا توجد تنبيهات مؤجّلة حاليًا."
                          : "No alerts are currently snoozed."
                        : visibilityView === "unread"
                          ? isAr
                            ? "رائع! تمت مراجعة جميع التنبيهات الحالية."
                            : "All current alerts have been reviewed."
                          : isAr
                            ? "جرّب تعديل عوامل التصفية أو مسح البحث لعرض جميع التنبيهات."
                            : "Try adjusting the filters or clearing search to view all alerts."
                    : isAr
                      ? "كافة مؤشرات المخزون والذمم والنسخ الاحتياطي ضمن الحدود المستقرة."
                      : "All indicators are operating within normal limits."}
                </p>
                {hasExtraFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="mt-3 rounded-xl border border-border/80 bg-surface px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-surface-2 transition"
                  >
                    {isAr ? "مسح الفلاتر" : "Clear filters"}
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-border/60">
                {filteredAlerts.map((alert) => {
                  const isDanger = alert.severity === "danger";
                  const isWarn = alert.severity === "warn";
                  const isBackup = alert.kind === "backup_due";
                  const isRead = isAlertRead(alertState, alert.id);
                  const snoozeUntil = getAlertSnoozeUntil(alertState, alert.id, nowMs);
                  const isSnoozed = snoozeUntil !== null;

                  return (
                    <div
                      key={alert.id}
                      className={`group flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 sm:p-4 transition-all duration-150 ${
                        isBackup
                          ? "bg-amber-500/5 hover:bg-amber-500/10 border-s-4 border-s-amber-500"
                          : isRead
                            ? "bg-muted/20 hover:bg-surface-2/50 opacity-80"
                            : "hover:bg-surface-2/50"
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {/* Batch checkbox for stock alerts */}
                        {isSelectableStockAlert(alert) && alert.productId && (
                          <button
                            type="button"
                            onClick={() => toggleProductSelection(alert.productId!)}
                            aria-label={
                              isAr ? "تحديد الصنف للشراء المجمّع" : "Select for batch purchase"
                            }
                            className="mt-2.5 shrink-0 text-muted-foreground hover:text-primary transition"
                          >
                            {selectedProductIds.includes(alert.productId) ? (
                              <CheckSquare className="size-4 text-primary" />
                            ) : (
                              <Square className="size-4" />
                            )}
                          </button>
                        )}
                        {/* Severity Icon */}
                        <div
                          className={`grid size-10 shrink-0 place-items-center rounded-2xl shadow-xs transition-transform duration-200 group-hover:scale-105 ${
                            isBackup
                              ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30"
                              : isDanger
                                ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20"
                                : isWarn
                                  ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
                                  : "bg-primary/10 text-primary border border-primary/20"
                          }`}
                        >
                          {isBackup ? (
                            <HardDriveDownload className="size-5" />
                          ) : alert.kind === "negative" ? (
                            <TrendingDown className="size-5" />
                          ) : alert.kind === "out" ? (
                            <PackageX className="size-5" />
                          ) : alert.kind === "low" ? (
                            <AlertTriangle className="size-5" />
                          ) : alert.kind === "expiry" ? (
                            <Hourglass className="size-5" />
                          ) : alert.kind === "stagnant" ? (
                            <Archive className="size-5" />
                          ) : alert.kind === "cash_variance" || alert.kind === "cash_low" ? (
                            <Wallet className="size-5" />
                          ) : alert.kind === "invoice_audit" ? (
                            <FileWarning className="size-5" />
                          ) : alert.kind === "debt_c" ? (
                            <Users className="size-5" />
                          ) : (
                            <Truck className="size-5" />
                          )}
                        </div>

                        {/* Alert Text Details */}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs sm:text-sm font-bold text-foreground truncate">
                              {alert.title}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[9px] sm:text-[10px] font-bold ${
                                isBackup
                                  ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                                  : isDanger
                                    ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                    : isWarn
                                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                      : "bg-primary/15 text-primary"
                              }`}
                            >
                              {getKindLabel(alert.kind)}
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground leading-relaxed">
                            {alert.sub}
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            {alert.date && (
                              <span className="text-[10px] text-muted-foreground/80">
                                {isAr ? "آخر حركة: " : "Last activity: "}
                                {toSystemDigits(alert.date)}
                              </span>
                            )}
                            {isRead && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                <Check className="size-2.5" />
                                {isAr ? "تمت المراجعة" : "Reviewed"}
                              </span>
                            )}
                            {isSnoozed && snoozeUntil && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                                <Clock className="size-2.5" />
                                {isAr
                                  ? `مؤجّل حتى ${toSystemDigits(formatSnoozeUntil(snoozeUntil, true))}`
                                  : `Snoozed until ${formatSnoozeUntil(snoozeUntil, false)}`}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Right side: Amount Meta, State Controls & Action Button */}
                      <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-border/40 shrink-0">
                        {alert.meta && (
                          <span className="font-mono font-bold text-xs sm:text-sm text-foreground bg-surface-2 px-2.5 py-1 rounded-xl border border-border/70">
                            {alert.meta}
                          </span>
                        )}

                        {alert.kind === "debt_c" && (
                          <button
                            type="button"
                            onClick={() => handleWhatsAppReminder(alert)}
                            disabled={!buildWhatsAppLink(alert.customerPhone, "hi")}
                            title={
                              buildWhatsAppLink(alert.customerPhone, "hi")
                                ? isAr
                                  ? "إرسال تذكير واتساب مباشر"
                                  : "Send direct WhatsApp reminder"
                                : isAr
                                  ? "لا يوجد رقم واتساب صالح"
                                  : "No valid WhatsApp number"
                            }
                            aria-label={isAr ? "إرسال تذكير واتساب" : "Send WhatsApp reminder"}
                            className={`inline-flex h-8 items-center gap-1 rounded-xl border px-2.5 text-[11px] font-semibold transition ${
                              buildWhatsAppLink(alert.customerPhone, "hi")
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                                : "border-border/50 bg-muted/40 text-muted-foreground/60 cursor-not-allowed"
                            }`}
                          >
                            <WhatsAppIcon className="size-3.5" />
                            <span className="hidden md:inline">{isAr ? "واتساب" : "WhatsApp"}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleToggleRead(alert.id)}
                          title={
                            isRead
                              ? isAr
                                ? "إلغاء التحديد كمقروء"
                                : "Mark as unread"
                              : isAr
                                ? "تحديد كمقروء"
                                : "Mark as read"
                          }
                          aria-label={
                            isRead
                              ? isAr
                                ? "إلغاء التحديد كمقروء"
                                : "Mark as unread"
                              : isAr
                                ? "تحديد كمقروء"
                                : "Mark as read"
                          }
                          className={`inline-flex h-8 items-center gap-1 rounded-xl border px-2.5 text-[11px] font-semibold transition ${
                            isRead
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                              : "border-border/80 bg-surface text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                          }`}
                        >
                          <Check className="size-3.5" />
                          <span className="hidden md:inline">
                            {isRead ? (isAr ? "مقروء" : "Read") : isAr ? "مراجعة" : "Review"}
                          </span>
                        </button>

                        {isSnoozed ? (
                          <button
                            type="button"
                            onClick={() => handleUnsnooze(alert.id)}
                            title={isAr ? "إلغاء التأجيل" : "Unsnooze"}
                            aria-label={isAr ? "إلغاء التأجيل" : "Unsnooze"}
                            className="inline-flex h-8 items-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/10 px-2.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 transition"
                          >
                            <RotateCcw className="size-3.5" />
                            <span className="hidden md:inline">{isAr ? "إظهار" : "Unsnooze"}</span>
                          </button>
                        ) : (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                title={isAr ? "تأجيل التنبيه" : "Snooze alert"}
                                aria-label={isAr ? "تأجيل التنبيه" : "Snooze alert"}
                                className="inline-flex h-8 items-center gap-1 rounded-xl border border-border/80 bg-surface px-2.5 text-[11px] font-semibold text-muted-foreground hover:bg-surface-2 hover:text-foreground transition"
                              >
                                <BellOff className="size-3.5" />
                                <span className="hidden md:inline">
                                  {isAr ? "تأجيل" : "Snooze"}
                                </span>
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="min-w-[150px]">
                              {SNOOZE_OPTIONS.map((opt) => (
                                <DropdownMenuItem
                                  key={opt.preset}
                                  onSelect={() =>
                                    handleSnooze(alert.id, opt.preset, isAr ? opt.ar : opt.en)
                                  }
                                  className="text-xs gap-2"
                                >
                                  <Clock className="size-3.5 text-muted-foreground" />
                                  <span>{isAr ? opt.ar : opt.en}</span>
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}

                        {isBackup ? (
                          <Link
                            to="/settings"
                            search={{ section: "backup" }}
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-3.5 text-xs font-bold transition-all shadow-md active:scale-95"
                          >
                            <span>{alert.actionLabel}</span>
                            <ArrowUpRight className="size-3.5" />
                          </Link>
                        ) : (
                          <Link
                            to={alert.actionUrl}
                            search={alert.actionSearch}
                            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-3 text-xs font-semibold text-foreground hover:bg-primary hover:text-primary-foreground hover:border-primary transition-all active:scale-95 shadow-xs"
                          >
                            <span>{alert.actionLabel}</span>
                            <ArrowUpRight className="size-3.5" />
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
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
