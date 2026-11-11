import { PrimaryAction } from "@/components/ui/primary-action";
import { useModules } from "@/lib/modules";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Users,
  Plus,
  Search,
  Pencil,
  Trash2,
  X,
  MoreVertical,
  Wallet,
  AlertTriangle,
  FileText,
  ShoppingCart,
  Star,
  Receipt,
  Printer,
  CreditCard,
  Calendar,
  MapPin,
  Mail,
  User,
  Phone,
  CheckCircle2,
  Sparkles,
  MessageSquareText,
  LayoutGrid,
  List,
  TableProperties,
  ChevronLeft,
  DollarSign,
  TrendingUp,
  ShieldCheck,
  Wheat,
  Lock,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits, formatSystemNumber } from "@/lib/format-preferences";
import { useDebtIndex } from "@/hooks/use-debts-overview";
import { statementKeys } from "@/hooks/use-statement";
import { StatementIntegrityBadge } from "@/components/statements/statement-integrity-badge";
import { VortexCollectionSheet, VortexMetricCard } from "@/components/vortex-ui";
import { toast } from "sonner";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { Ltr } from "@/components/ltr-value";
import { CustomerCommunicationMenu } from "@/components/communication/customer-communication-menu";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import {
  TableToolbar,
  ToolbarAction,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { RecordsView } from "@/components/ui/records-view";
import { StatusBadge } from "@/components/ui/status-badge";
import { IconButton } from "@/components/ui/icon-button";
import { useBreakpoint } from "@/design/breakpoints";
import { useRealtimeTable } from "@/lib/realtime";
import { QUERY_KEYS } from "@/lib/query-keys";
import {
  CustomerFormDialog,
  isSystemCashCustomerName,
} from "@/components/contacts/customer-form-dialog";
import { CustomerQuickViewSheet } from "@/components/contacts/customer-detail-sheet";
import {
  fetchCustodyBalances,
  fetchCustodyServiceMoney,
  type CustodyBalance,
  type CustodyMoneyRow,
} from "@/lib/milling";

export const Route = createFileRoute("/_app/customers")({
  head: () => ({ meta: [{ title: "العملاء — فورتيكس ERP" }] }),
  component: CustomersPage,
});

interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  credit_limit: number;
  balance: number;
  loyalty_points: number;
  is_active: boolean;
  created_at: string;
}

type FilterType = "all" | "debt" | "credit" | "active";
type ViewMode = "cards" | "list" | "table";
interface CustomerActivityItem {
  id: string;
  label: string;
  date: string;
  amount: number;
  kind: "sale" | "payment";
  invoiceNumber?: string;
  paid?: number;
  remaining?: number;
  paymentStatus?: "paid" | "partial" | "unpaid" | "zero";
  appliedInvoices?: Array<{
    invoiceNumber: string;
    amount: number;
  }>;
}

function handleCustomerSMS(customer: Customer, lang: "ar" | "en") {
  if (!customer.phone) {
    toast.warning(
      lang === "ar"
        ? "لا يوجد رقم هاتف مسجل لهذا العميل."
        : "No phone number is registered for this customer.",
    );
    return;
  }
  const ctx = buildUnifiedContext({
    event: Number(customer.balance) > 0 ? "debt_reminder" : "general_customer_notice",
    customer: {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      balance: Number(customer.balance),
    },
    language: lang,
  });
  const rendered = renderMessage(ctx);
  if (!rendered.canSendSms || !rendered.smsUrl) {
    toast.warning(
      lang === "ar"
        ? "الرسائل النصية أو هذا النوع من الرسائل متوقف من الإعدادات."
        : "SMS or this message type is disabled in settings.",
    );
    return;
  }
  window.open(rendered.smsUrl, "_blank", "noopener,noreferrer");
}

function CustomersPage() {
  const { t, lang } = useI18n();
  const [, setDigitPreferenceVersion] = useState(0);
  const { isModuleEnabled } = useModules();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState<FilterType>("all");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState<string>("name_asc");
  const [viewMode, setViewMode] = usePersistedViewMode("customers", "cards");

  /*
   * Column-header sorting for the classic table, kept separate from the
   * toolbar preset (`sortKey`). `filtered` decides precedence so a header
   * click always wins over a stale dropdown value.
   */
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";
  const [edit, setEdit] = useState<Partial<Customer> | null>(null);
  const [selected, setSelected] = useState<Customer | null>(null);
  const [quickViewCustomer, setQuickViewCustomer] = useState<Customer | null>(null);
  const [collectionCustomer, setCollectionCustomer] = useState<Customer | null>(null);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [activity, setActivity] = useState<CustomerActivityItem[]>([]);
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [hoveredRow, setHoveredRow] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<"all" | "invoices" | "payments">("all");
  const [custodyBalances, setCustodyBalances] = useState<CustodyBalance[]>([]);
  const [custodyMoney, setCustodyMoney] = useState<CustodyMoneyRow[]>([]);

  useEffect(() => {
    const sync = () => setDigitPreferenceVersion((version) => version + 1);
    window.addEventListener("vortex_digit_preference_changed", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("vortex_digit_preference_changed", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const menuRef = useRef<HTMLDivElement>(null);

  // أرصدة مؤكَّدة من الدفتر
  const { index: ledgerIndex } = useDebtIndex("customer");

  const {
    data: rows = [],
    isLoading: loading,
    refetch: load,
  } = useQuery({
    queryKey: QUERY_KEYS.customers,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("customers")
        .select("*")
        .order("name")
        .limit(1000);
      if (error) throw error;
      /*
       * «عميل نقدي» شريك نظامي حقيقي (Essential Reference) تزرعه
       * seeds/01_system/09_essential_partners.sql — يظهر هنا كأي عميل لأن
       * النظام واحد: بيع نقطة البيع الفوري يُسجَّل عليه فعلاً، وإخفاؤه كان
       * سيقطع تتبعه في كشف الحساب. (ب1 في 05_خطة_التكامل_الشامل.md)
       */
      return (data ?? []) as Customer[];
    },
    staleTime: 60_000,
  });

  useRealtimeTable<Customer>(
    {
      table: "customers",
      queryKey: QUERY_KEYS.customers,
      debounceMs: 100,
    },
    qc,
  );

  // أرصدة البطاقات مشتقة من دفتر الذمم؛ تحديث صف customers وحده لا يحدّثها.
  // استمع لحركة الدفتر ثم أعد جلب ملخص الذمم في الخلفية مع إبقاء البطاقات ظاهرة.
  useRealtimeTable<{ id: string }>(
    {
      table: "customer_ledger",
      queryKey: statementKeys.debts("customer"),
      mode: "invalidate",
      debounceMs: 80,
    },
    qc,
  );

  // Close menu on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(null);
      }
    }
    if (menuOpen) {
      document.addEventListener("mousedown", handleClick);
      return () => document.removeEventListener("mousedown", handleClick);
    }
  }, [menuOpen]);

  const customerFilterDefinitions: FilterDefinition[] = useMemo(
    () => [
      {
        key: "created_at",
        label: lang === "ar" ? "تاريخ التسجيل" : "Registration Date",
        type: "date-range",
      },
      {
        key: "is_active",
        label: lang === "ar" ? "حالة النشاط" : "Status",
        type: "select",
        options: [
          { value: "true", label: lang === "ar" ? "نشط فقط" : "Active only" },
          { value: "false", label: lang === "ar" ? "غير نشط فقط" : "Inactive only" },
        ],
      },
      {
        key: "debt_type",
        label: lang === "ar" ? "حالة الرصيد" : "Balance Type",
        type: "select",
        options: [
          { value: "debt", label: lang === "ar" ? "مدين (عليه مبالغ)" : "Debtor (owes)" },
          { value: "credit", label: lang === "ar" ? "دائن (له رصيد)" : "Creditor (advance)" },
          { value: "zero", label: lang === "ar" ? "متزن (صفر)" : "Zero balance" },
        ],
      },
      {
        key: "has_limit",
        label: lang === "ar" ? "الحد الائتماني" : "Credit Limit",
        type: "select",
        options: [
          { value: "yes", label: lang === "ar" ? "له حد ائتماني" : "Has credit limit" },
          { value: "no", label: lang === "ar" ? "بدون حد ائتماني" : "No credit limit" },
        ],
      },
    ],
    [lang],
  );

  const customerSortOptions: SortOption[] = useMemo(
    () => [
      { value: "name_asc", label: lang === "ar" ? "الاسم (أ - ي)" : "Name (A - Z)" },
      { value: "name_desc", label: lang === "ar" ? "الاسم (ي - أ)" : "Name (Z - A)" },
      { value: "debt_desc", label: lang === "ar" ? "الأعلى مديونية (عليه)" : "Highest Debt" },
      {
        value: "credit_desc",
        label: lang === "ar" ? "الأعلى رصيداً دائناً (له)" : "Highest Credit",
      },
      { value: "limit_desc", label: lang === "ar" ? "أعلى حد ائتماني" : "Highest Credit Limit" },
      {
        value: "points_desc",
        label: lang === "ar" ? "الأعلى نقاط ولاء" : "Highest Loyalty Points",
      },
      { value: "date_desc", label: lang === "ar" ? "الأحدث تسجيلاً" : "Newest Registered" },
      { value: "date_asc", label: lang === "ar" ? "الأقدم تسجيلاً" : "Oldest Registered" },
    ],
    [lang],
  );

  /*
   * Classic table columns.
   *
   * Same contract as the products table: each column is independently
   * sortable on its *displayed* value, values stay on one line and truncate,
   * and money is rendered through `<Ltr>` so a number never gets mangled by
   * bidi reordering inside an RTL layout.
   */
  const columns = useMemo<DataTableColumn<Customer>[]>(() => {
    const cols: DataTableColumn<Customer>[] = [
      {
        key: "name",
        header: t("common.name"),
        sortable: true,
        width: "w-[260px]",
        sortValue: (r) => r.name,
        cell: (r) => {
          const meta = getRecordIndicator(r);
          return (
            <div className="flex items-center gap-3 py-0.5">
              <span aria-hidden className={`h-9 w-1.5 shrink-0 rounded-full ${meta.barClass}`} />
              <PartyAvatar name={r.name} className="size-9 text-xs" />
              <div className="min-w-0">
                <span className="block truncate text-xs font-bold text-foreground">{r.name}</span>
              </div>
            </div>
          );
        },
      },
      {
        key: "phone",
        header: t("common.phone"),
        sortable: true,
        width: "w-[180px]",
        sortValue: (r) => r.phone ?? "",
        cell: (r) =>
          r.phone ? (
            <div
              className="flex items-center gap-1.5"
              dir="ltr"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="truncate font-mono text-xs text-muted-foreground">{r.phone}</span>
              <CustomerCommunicationMenu
                customer={{
                  id: r.id,
                  name: r.name,
                  phone: r.phone,
                  balance: Number(r.balance),
                  hasLedgerActivity: Boolean(
                    ledgerIndex.get(r.id)?.lastMovementAt || Number(r.balance) !== 0,
                  ),
                }}
                onSelectStatementPdf={() => goStatement(r)}
                onSelectStatementExcel={() => goStatement(r)}
                trigger={
                  <button
                    type="button"
                    className="shrink-0 rounded-full p-1 text-emerald-400 transition hover:bg-emerald-500/10 hover:text-emerald-300"
                    title={lang === "ar" ? "إجراءات المراسلة والتواصل" : "Communication actions"}
                  >
                    <WhatsAppIcon className="size-3.5" />
                  </button>
                }
              />
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          ),
      },
      {
        key: "email",
        header: t("common.email"),
        sortable: true,
        width: "w-[200px]",
        sortValue: (r) => r.email ?? "",
        cell: (r) => (
          <Ltr className="block truncate text-xs text-muted-foreground">{r.email ?? "—"}</Ltr>
        ),
      },
      {
        key: "balance",
        header: t("common.balance"),
        align: "end",
        sortable: true,
        width: "w-[130px]",
        sortValue: (r) => Number(r.balance),
        cell: (r) => {
          const bal = Number(r.balance);
          return (
            <span
              className={`font-mono text-sm font-bold tabular-nums ${
                bal > 0 ? "text-amber-400" : bal < 0 ? "text-emerald-400" : "text-muted-foreground"
              }`}
            >
              <Ltr>{money(bal)}</Ltr>
            </span>
          );
        },
      },
      {
        key: "credit_limit",
        header: lang === "ar" ? "حد الائتمان" : "Credit Limit",
        align: "end",
        sortable: true,
        width: "w-[124px]",
        sortValue: (r) => Number(r.credit_limit),
        cell: (r) => (
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            <Ltr>{money(Number(r.credit_limit))}</Ltr>
          </span>
        ),
      },
      {
        key: "loyalty_points",
        header: lang === "ar" ? "نقاط الولاء" : "Loyalty",
        align: "end",
        sortable: true,
        width: "w-[110px]",
        sortValue: (r) => Number(r.loyalty_points),
        cell: (r) => (
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {Number(r.loyalty_points) || 0}
          </span>
        ),
      },
      {
        key: "is_active",
        header: t("common.status"),
        sortable: true,
        width: "w-[130px]",
        sortValue: (r) => Number(r.is_active),
        cell: (r) => {
          const meta = getRecordIndicator(r);
          return (
            <span
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${meta.toneClass}`}
            >
              <span className={`size-1.5 rounded-full ${meta.barClass}`} />
              {meta.label}
            </span>
          );
        },
      },
      {
        key: "actions",
        header: t("common.actions"),
        align: "end",
        width: "w-[150px]",
        cell: (r) => (
          <div className="inline-flex items-center gap-1.5 pe-2">
            {isModuleEnabled("payments") && (
              <IconButton
                size="sm"
                variant="outline"
                tooltip
                ariaLabel={lang === "ar" ? "تحصيل دفعة" : "Collect payment"}
                icon={<Wallet />}
                round
                onClick={(event) => {
                  event.stopPropagation();
                  goPayment(r);
                }}
              />
            )}
            <IconButton
              size="sm"
              variant="outline"
              tooltip
              ariaLabel={lang === "ar" ? "كشف حساب" : "Statement"}
              icon={<FileText />}
              round
              onClick={(event) => {
                event.stopPropagation();
                goStatement(r);
              }}
            />
            {isSystemCashCustomerName(r.name) ? (
              <span
                title={
                  lang === "ar"
                    ? "حساب نظامي رسمي (نقدي) — محمي من التعديل والحذف"
                    : "Official system entity (Cash) — protected from edit/delete"
                }
                className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] font-bold text-amber-700 dark:text-amber-300"
              >
                <Lock className="size-3" />
                {lang === "ar" ? "حساب رسمي" : "Official"}
              </span>
            ) : (
              <>
                <IconButton
                  size="sm"
                  variant="outline"
                  tooltip
                  ariaLabel={t("common.edit")}
                  icon={<Pencil />}
                  round
                  onClick={(event) => {
                    event.stopPropagation();
                    setEdit(r);
                  }}
                />
                <IconButton
                  size="sm"
                  variant="danger"
                  tooltip
                  ariaLabel={t("common.delete")}
                  icon={<Trash2 />}
                  round
                  onClick={(event) => {
                    event.stopPropagation();
                    void remove(r.id);
                  }}
                />
              </>
            )}
          </div>
        ),
      },
    ];

    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, lang, ledgerIndex, isModuleEnabled]);

  const filtered = useMemo(() => {
    let list = rows.filter((r) => {
      // P1-6: الكيان النظامي (العميل النقدي) ليس عميلاً تجارياً — لا يظهر
      // في الدليل، ويُختار تلقائياً فقط في نقطة البيع.
      if ((r as { is_system?: boolean }).is_system) return false;
      // Search match
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const matches =
          r.name.toLowerCase().includes(q) ||
          (r.phone ?? "").includes(q) ||
          (r.email ?? "").toLowerCase().includes(q) ||
          (r.address ?? "").toLowerCase().includes(q);
        if (!matches) return false;
      }

      // Quick filter tabs
      const bal = Number(r.balance);
      if (filterType === "debt" && bal <= 0) return false;
      if (filterType === "credit" && bal >= 0) return false;
      if (filterType === "active" && !r.is_active) return false;

      // Advanced filters
      if (filters.is_active && String(r.is_active) !== filters.is_active) return false;
      if (filters.debt_type) {
        if (filters.debt_type === "debt" && bal <= 0) return false;
        if (filters.debt_type === "credit" && bal >= 0) return false;
        if (filters.debt_type === "zero" && bal !== 0) return false;
      }
      if (filters.has_limit) {
        const hasLimit = Number(r.credit_limit) > 0;
        if (filters.has_limit === "yes" && !hasLimit) return false;
        if (filters.has_limit === "no" && hasLimit) return false;
      }
      if (filters.created_at && typeof filters.created_at === "object") {
        const rowTime = new Date(r.created_at).getTime();
        if (filters.created_at.from && rowTime < new Date(filters.created_at.from).getTime())
          return false;
        if (filters.created_at.to) {
          const toDate = new Date(filters.created_at.to);
          toDate.setHours(23, 59, 59, 999);
          if (rowTime > toDate.getTime()) return false;
        }
      }

      return true;
    });

    list = [...list].sort((a, b) => {
      const aBal = Number(a.balance);
      const bBal = Number(b.balance);

      /*
       * A column-header click (classic table) takes precedence over the
       * toolbar preset, so the two controls can never disagree about the
       * order the operator asked for.
       */
      if (sort) {
        const dir = sort.direction === "asc" ? 1 : -1;
        switch (sort.key) {
          case "name":
            return a.name.localeCompare(b.name, "ar") * dir;
          case "phone":
            return (a.phone ?? "").localeCompare(b.phone ?? "") * dir;
          case "email":
            return (a.email ?? "").localeCompare(b.email ?? "") * dir;
          case "balance":
            return (aBal - bBal) * dir;
          case "credit_limit":
            return (Number(a.credit_limit) - Number(b.credit_limit)) * dir;
          case "loyalty_points":
            return (Number(a.loyalty_points) - Number(b.loyalty_points)) * dir;
          case "created_at":
            return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * dir;
          case "is_active":
            return (Number(a.is_active) - Number(b.is_active)) * dir;
          default:
            break;
        }
      }

      switch (sortKey) {
        case "name_asc":
          return a.name.localeCompare(b.name, "ar");
        case "name_desc":
          return b.name.localeCompare(a.name, "ar");
        case "debt_desc":
          return Number(b.balance) - Number(a.balance);
        case "credit_desc":
          return Number(a.balance) - Number(b.balance);
        case "limit_desc":
          return Number(b.credit_limit) - Number(a.credit_limit);
        case "points_desc":
          return Number(b.loyalty_points) - Number(a.loyalty_points);
        case "date_desc":
          return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        case "date_asc":
          return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        default:
          return 0;
      }
    });

    return list;
  }, [rows, search, filterType, filters, sortKey, sort]);

  // Balance summaries
  const { totalOwed, totalCredit, activeCount, debtCount } = useMemo(() => {
    let owed = 0;
    let credit = 0;
    let active = 0;
    let debts = 0;
    for (const r of rows) {
      const bal = Number(r.balance);
      if (bal > 0) {
        owed += bal;
        debts++;
      } else if (bal < 0) {
        credit += Math.abs(bal);
      }
      if (r.is_active) active++;
    }
    return {
      totalOwed: owed,
      totalCredit: credit,
      activeCount: active,
      debtCount: debts,
    };
  }, [rows]);

  const remove = useCallback(
    async (id: string) => {
      const target = rows.find((r) => r.id === id);
      if (target && isSystemCashCustomerName(target.name)) {
        toast.error(
          lang === "ar"
            ? "لا يمكن حذف «العميل النقدي» — هذا حساب نظامي رسمي معتمد للمبيعات الفورية."
            : "Cannot delete Cash Customer — this is an official system entity.",
        );
        return;
      }
      if (!confirm(t("common.confirm_delete"))) return;
      const { error } = await supabase.from("customers").delete().eq("id", id);
      if (error) return toast.error(error.message);
      toast.success(t("common.deleted"));
      await load();
    },
    [t, rows, lang, load],
  );

  async function openCustomer(customer: Customer) {
    setSelected(customer);
    setActivity([]);
    setDetailTab("all");
    const [sales, payments] = await Promise.all([
      supabase
        .from("sales_invoices")
        .select("id,invoice_number,created_at,total,paid,payment_status,status")
        .eq("customer_id", customer.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("customer_payments")
        .select("id,payment_date,amount,invoice_id,note")
        .eq("customer_id", customer.id)
        .order("payment_date", { ascending: false }),
    ]);

    if (sales.error || payments.error) {
      toast.error(
        lang === "ar"
          ? "تعذر تحميل تفاصيل الفواتير والقبوضات. أعد فتح بطاقة العميل للمحاولة."
          : "Could not load invoice and receipt details. Reopen the customer card to retry.",
      );
      return;
    }

    const invoiceById = new Map((sales.data ?? []).map((invoice) => [invoice.id, invoice]));

    // إعادة محاكاة توزيع الدفعات العامة على الفواتير (FIFO: الأقدم أولًا)
    // حتى تظهر أرقام الفواتير التي سددها هذا السند داخل حاويته
    const sortedSalesAsc = [...(sales.data ?? [])]
      .filter((s) => s.status !== "cancelled" && s.status !== "returned")
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
      .map((s) => ({
        id: s.id,
        invoiceNumber: s.invoice_number || "—",
        remaining: Math.max(0, Number(s.total) || 0),
      }));

    const sortedPaymentsAsc = [...(payments.data ?? [])].sort(
      (a, b) => new Date(a.payment_date).getTime() - new Date(b.payment_date).getTime(),
    );

    const paymentAppliedMap = new Map<string, Array<{ invoiceNumber: string; amount: number }>>();

    for (const p of sortedPaymentsAsc) {
      let rem = Number(p.amount) || 0;
      const applied: Array<{ invoiceNumber: string; amount: number }> = [];

      if (p.invoice_id) {
        const target = sortedSalesAsc.find((s) => s.id === p.invoice_id);
        if (target) {
          const take = Math.min(rem, target.remaining);
          if (take > 0.005) {
            target.remaining = Math.round((target.remaining - take) * 100) / 100;
            rem = Math.round((rem - take) * 100) / 100;
            applied.push({ invoiceNumber: target.invoiceNumber, amount: take });
          }
        }
      }

      // الفائض أو الدفعات العامة توزع FIFO على أقدم الفواتير المتبقية
      for (const inv of sortedSalesAsc) {
        if (rem <= 0.005) break;
        if (inv.remaining <= 0.005) continue;
        const take = Math.min(rem, inv.remaining);
        if (take <= 0.005) continue;
        inv.remaining = Math.round((inv.remaining - take) * 100) / 100;
        rem = Math.round((rem - take) * 100) / 100;
        applied.push({ invoiceNumber: inv.invoiceNumber, amount: take });
      }

      paymentAppliedMap.set(p.id, applied);
    }

    setActivity(
      [
        ...(sales.data ?? []).map((s) => ({
          id: `invoice:${s.id}`,
          label: `${lang === "ar" ? "فاتورة" : "Invoice"} ${s.invoice_number || "—"}`,
          date: s.created_at,
          amount: Number(s.total),
          kind: "sale" as const,
          invoiceNumber: s.invoice_number || undefined,
          paid: Math.max(0, Number(s.paid) || 0),
          remaining: Math.max(0, (Number(s.total) || 0) - (Number(s.paid) || 0)),
          paymentStatus:
            (Number(s.total) || 0) <= 0
              ? ("zero" as const)
              : (Number(s.total) || 0) <= (Number(s.paid) || 0)
                ? ("paid" as const)
                : (Number(s.paid) || 0) > 0
                  ? ("partial" as const)
                  : ("unpaid" as const),
        })),
        ...(payments.data ?? []).map((p) => {
          const invoice = p.invoice_id ? invoiceById.get(p.invoice_id) : undefined;
          const appliedInvoices = paymentAppliedMap.get(p.id) ?? [];
          return {
            id: `payment:${p.id}`,
            label: invoice
              ? `${lang === "ar" ? "سداد فاتورة" : "Payment for invoice"} ${invoice.invoice_number || "—"}`
              : lang === "ar"
                ? p.note?.includes("مقدمة")
                  ? "دفعة مقدمة للعميل"
                  : appliedInvoices.length > 0
                    ? `سداد مجمع (${appliedInvoices.length} فواتير)`
                    : "تحصيل نقدي عام"
                : p.note?.toLowerCase().includes("advance")
                  ? "Customer advance"
                  : appliedInvoices.length > 0
                    ? `Batch payment (${appliedInvoices.length} invoices)`
                    : "General receipt",
            date: p.payment_date,
            amount: Number(p.amount),
            kind: "payment" as const,
            invoiceNumber: invoice?.invoice_number || undefined,
            appliedInvoices: appliedInvoices.length > 0 ? appliedInvoices : undefined,
          };
        }),
      ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
    );

    // أمانات المطحنة: الرصيد العيني + فواتير الأجور — تظهر في التفاصيل فقط
    // لمن يملك وحدة الطحن (مصدرها views الأمانات المشتقة — لا حساب محلي).
    if (isModuleEnabled("milling_operations")) {
      const [bal, money] = await Promise.all([
        fetchCustodyBalances(customer.id),
        fetchCustodyServiceMoney(customer.id),
      ]);
      setCustodyBalances(bal.filter((b) => b.bags_balance > 0 || b.kg_balance > 0));
      setCustodyMoney(money.slice(0, 5));
    }
  }

  // ─── Quick actions navigation ───
  const goPayment = useCallback((c: Customer) => {
    setCollectionCustomer(c);
    setCollectionOpen(true);
  }, []);

  const goDebts = useCallback(
    (c: Customer) => {
      navigate({ to: "/debts", search: { customerId: c.id } as any });
    },
    [navigate],
  );
  const goPOS = useCallback(
    (c: Customer) => {
      navigate({ to: "/pos", search: { customerId: c.id } as any });
    },
    [navigate],
  );
  const goSales = useCallback(
    (c: Customer) => {
      navigate({ to: "/sales", search: { customerId: c.id } as any });
    },
    [navigate],
  );
  const goStatement = useCallback(
    (c: Customer) => {
      const hasMovement = Boolean(ledgerIndex.get(c.id)?.lastMovementAt || Number(c.balance) !== 0);
      if (!hasMovement) {
        toast.warning(
          lang === "ar"
            ? "لا توجد أي حركات مالية أو فواتير مسجلة لهذا العميل حتى الآن"
            : "No financial transactions recorded for this customer yet",
        );
        return;
      }
      void navigate({
        to: "/statements/$entityType",
        params: { entityType: "customer" },
        search: { customerId: c.id } as never,
      });
    },
    [navigate, ledgerIndex, lang],
  );

  // ─── Keyboard shortcuts ───
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      )
        return;
      if (edit) return;

      const active = (hoveredRow ? rows.find((r) => r.id === hoveredRow) : null) || selected;

      switch (e.key) {
        case "F1":
          e.preventDefault();
          setEdit({});
          break;
        case "F2":
          if (active) {
            e.preventDefault();
            if (isSystemCashCustomerName(active.name)) {
              toast.info(
                lang === "ar"
                  ? "«العميل النقدي» حساب نظامي رسمي محمي من التعديل."
                  : "Cash Customer is an official system entity and cannot be edited.",
              );
            } else {
              setEdit(active);
            }
          } else {
            toast.info(
              lang === "ar"
                ? "حدد أو مرر المؤشر على عميل للتعديل (F2)"
                : "Select a customer to edit (F2)",
            );
          }
          break;
        case "F3":
          if (active) {
            e.preventDefault();
            goPayment(active);
          } else {
            toast.info(
              lang === "ar"
                ? "حدد عميلاً للتحصيل (F3)"
                : "Select a customer to collect payment (F3)",
            );
          }
          break;
        case "F4":
          if (active) {
            e.preventDefault();
            void remove(active.id);
          }
          break;
        case "F5":
          if (active) {
            e.preventDefault();
            goStatement(active);
          } else {
            toast.info(
              lang === "ar"
                ? "حدد عميلاً لكشف الحساب (F5)"
                : "Select a customer for statement (F5)",
            );
          }
          break;
        case "F6":
          if (active) {
            if (Number(active.balance) > 0) {
              e.preventDefault();
              goDebts(active);
            } else {
              toast.info(
                lang === "ar"
                  ? "هذا العميل ليس عليه ديون"
                  : "This customer has no outstanding debt",
              );
            }
          }
          break;
        case "Escape":
          setMenuOpen(null);
          setSelected(null);
          setEdit(null);
          break;
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [hoveredRow, selected, rows, edit, lang, goPayment, goDebts, goStatement, remove]);

  const detailStats = useMemo(() => {
    if (!selected) return null;
    const invoiceItems = activity.filter((a) => a.kind === "sale");
    const paymentItems = activity.filter((a) => a.kind === "payment");
    const totalPurchases = invoiceItems.reduce((s, a) => s + a.amount, 0);
    const totalPayments = paymentItems.reduce((s, a) => s + a.amount, 0);
    const lastActivity = activity.length > 0 ? activity[0].date : null;
    return {
      invoiceItems,
      paymentItems,
      totalPurchases,
      totalPayments,
      invoiceCount: invoiceItems.length,
      paymentCount: paymentItems.length,
      lastActivity,
    };
  }, [selected, activity]);

  const selectedLedgerRow = selected ? ledgerIndex.get(selected.id) : undefined;
  const selectedBalance = selectedLedgerRow
    ? selectedLedgerRow.ledgerBalance
    : Number(selected?.balance ?? 0);

  // Status indicators logic helper (Mullak signature)
  const getRecordIndicator = (customer: Customer) => {
    const bal = Number(customer.balance);
    const limit = Number(customer.credit_limit);
    if (!customer.is_active) {
      return {
        barClass: "bg-muted-foreground/40",
        label: lang === "ar" ? "غير نشط" : "Inactive",
        toneClass: "bg-muted text-muted-foreground border-border",
      };
    }
    if (limit > 0 && bal > limit) {
      return {
        barClass: "bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.4)]",
        label: lang === "ar" ? "تجاوز الائتمان" : "Limit Exceeded",
        toneClass: "bg-rose-500/10 text-rose-400 border-rose-500/20",
      };
    }
    if (bal > 0) {
      return {
        barClass: "bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.3)]",
        label: lang === "ar" ? "مستحق عليه" : "Owed",
        toneClass: "bg-amber-500/10 text-amber-400 border-amber-500/20",
      };
    }
    if (bal < 0) {
      return {
        barClass: "bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.3)]",
        label: lang === "ar" ? "رصيد دائن" : "Credit Balance",
        toneClass: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
      };
    }
    return {
      barClass: "bg-primary shadow-[0_0_10px_rgba(59,130,246,0.3)]",
      label: lang === "ar" ? "خالص" : "Settled",
      toneClass: "bg-primary/10 text-primary border-primary/20",
    };
  };

  return (
    <div className="space-y-5">
      <PageHeader title={t("customers.title")} subtitle={t("customers.subtitle")} />

      {/* ─── Standard VORTEX KPI Metric Cards (2 on Mobile, 4 on Desktop) ─── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <VortexMetricCard
          title={lang === "ar" ? "إجمالي العملاء" : "Total Customers"}
          value={rows.length}
          type="count"
          currency=""
          subtitle={`${activeCount} ${lang === "ar" ? "عميل نشط" : "active"}`}
          icon={<Users className="size-4 text-primary" />}
          tone="default"
        />
        <VortexMetricCard
          title={lang === "ar" ? "المبالغ عليهم (ديون)" : "Receivables (Owed)"}
          value={totalOwed}
          type="currency"
          subtitle={`${debtCount} ${lang === "ar" ? "عميل عليه مبالغ" : "with debt"}`}
          icon={<Wallet className="size-4 text-amber-500" />}
          tone="warning"
        />
        <VortexMetricCard
          title={lang === "ar" ? "المبالغ لهم (رصيد دائن)" : "Credits (Advance)"}
          value={totalCredit}
          type="currency"
          subtitle={lang === "ar" ? "أرصدة مدفوعة مقدماً" : "prepaid credits"}
          icon={<CreditCard className="size-4 text-emerald-500" />}
          tone="success"
        />
        <VortexMetricCard
          title={lang === "ar" ? "صافي المستحقات" : "Net Receivables"}
          value={totalOwed - totalCredit}
          type="currency"
          subtitle={lang === "ar" ? "الرصيد الصافي للدفتر" : "Net ledger position"}
          icon={<DollarSign className="size-4 text-sky-500" />}
          tone={totalOwed - totalCredit >= 0 ? "warning" : "success"}
        />
      </div>

      {/* ─── Standard VORTEX TableToolbar: Search + Filters + Sort + View Toggle + New Customer ─── */}
      <TableToolbar
        sticky
        search={{
          value: search,
          onValueChange: setSearch,
          placeholder:
            lang === "ar"
              ? "ابحث بالاسم، رقم الهاتف، البريد أو العنوان..."
              : "Search by name, phone, email, address…",
          resultCount: filtered.length,
        }}
        filters={{
          definitions: customerFilterDefinitions,
          values: filters,
          onValueChange: setFilters,
        }}
        sort={{
          options: customerSortOptions,
          value: sortKey,
          onValueChange: (value) => {
            setSortKey(value);
            // A preset replaces whatever the table header had selected.
            setSort(null);
          },
          label: lang === "ar" ? "ترتيب" : "Sort",
        }}
        viewToggle={<RecordsViewToggle value={viewMode} onChange={(mode) => setViewMode(mode)} />}
        action={
          <PrimaryAction
            label={lang === "ar" ? "عميل جديد" : "New Customer"}
            icon={<Plus />}

            onClick={() => setEdit({})}
          />
        }
      >
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-x-none">
          {[
            {
              id: "all",
              label: lang === "ar" ? "الكل" : "All",
              count: rows.length,
              active: "border-primary bg-primary text-primary-foreground",
              idle: "border-border/70 bg-surface/70 text-muted-foreground hover:bg-primary/10 hover:text-primary",
              badge: "bg-primary/10 text-primary",
            },
            {
              id: "debt",
              label: lang === "ar" ? "عليهم مبالغ" : "With Debt",
              count: debtCount,
              active: "border-rose-600 bg-rose-600 text-white",
              idle: "border-rose-500/25 bg-rose-500/5 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300",
              badge: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
            },
            {
              id: "credit",
              label: lang === "ar" ? "لهم رصيد" : "With Credit",
              active: "border-emerald-600 bg-emerald-600 text-white",
              idle: "border-emerald-500/25 bg-emerald-500/5 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300",
              badge: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
            },
            {
              id: "active",
              label: lang === "ar" ? "النشطين" : "Active",
              count: activeCount,
              active: "border-sky-600 bg-sky-600 text-white",
              idle: "border-sky-500/25 bg-sky-500/5 text-sky-700 hover:bg-sky-500/10 dark:text-sky-300",
              badge: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
            },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterType(f.id as FilterType)}
              className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition ${filterType === f.id ? `${f.active} shadow-xs` : f.idle}`}
            >
              <span>{f.label}</span>
              {f.count !== undefined && (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-mono ${filterType === f.id ? "bg-white/20 text-white" : f.badge}`}
                >
                  {f.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </TableToolbar>

      {/* ─── Records: cards / list / classic table — shared scaffold ─── */}
      <RecordsView<Customer>
        rows={filtered}
        getRowId={(r) => r.id}
        viewMode={viewMode}
        cardsGridClassName="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-2.5 sm:gap-4"
        loading={loading}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        minWidth={1260}
        horizontalScroll={tableUsesHorizontalScroll}
        onRowClick={(r) => setQuickViewCustomer(r)}
        tableRowProps={(r) => ({
          onMouseEnter: () => setHoveredRow(r.id),
          onMouseLeave: () => setHoveredRow(null),
        })}
        empty={{
          icon: <Users />,
          title: lang === "ar" ? "لا توجد سجلات مطابقة" : "No matching customers",
          description: search
            ? lang === "ar"
              ? `لا توجد نتائج تطابق "${search}". جرب البحث بكلمة أخرى.`
              : `No results found for "${search}".`
            : lang === "ar"
              ? "ابدأ بتسجيل العميل الأول لإصدار الفواتير ومتابعة الأرصدة والديون."
              : "Register your first customer to start tracking invoices and balances.",
          action: (
            <Button size="sm" icon={<Plus />} onClick={() => setEdit({})}>
              {lang === "ar" ? "عميل جديد" : "New Customer"}
            </Button>
          ),
        }}
        renderCard={(r, i) => {
          const meta = getRecordIndicator(r);
          const bal = Number(r.balance);
          const limit = Number(r.credit_limit);
          // Accent border color mirrors the products grid: a 4px right strip,
          // not an inner element, so the card silhouette stays identical.
          const accentClass = !r.is_active
            ? "border-r-4 border-r-muted-foreground/40 hover:border-border"
            : bal > 0
              ? "border-r-4 border-r-amber-500 hover:border-amber-500/50"
              : bal < 0
                ? "border-r-4 border-r-emerald-500 hover:border-emerald-500/50"
                : "border-r-4 border-r-primary hover:border-primary/50";

          return (
            <div
              role="button"
              tabIndex={0}
              aria-label={lang === "ar" ? `عرض ملخص العميل ${r.name}` : `View ${r.name} summary`}
              onClick={() => setQuickViewCustomer(r)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setQuickViewCustomer(r);
                }
              }}
              onMouseEnter={() => setHoveredRow(r.id)}
              onMouseLeave={() => setHoveredRow(null)}
              style={{ animationDelay: `${i * 30}ms` }}
              className={`card-mullak group relative overflow-hidden rounded-2xl p-3 sm:p-4.5 flex h-full min-w-0 flex-col justify-between cursor-pointer border border-border/80 transition-all duration-200 hover:shadow-md animate-in fade-in slide-in-from-bottom-2 ${accentClass}`}
            >
              {/* Top Badges Row — same silhouette as the products card */}
              <div className="flex items-center justify-between gap-1.5 mb-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] sm:text-[11px] font-bold ${meta.toneClass}`}
                >
                  <span className={`size-1.5 rounded-full ${meta.barClass}`} />
                  {meta.label}
                </span>

                <span
                  className={`size-2 shrink-0 rounded-full ${
                    r.is_active
                      ? "bg-emerald-500 ring-2 ring-emerald-500/20"
                      : "bg-muted-foreground/40"
                  }`}
                  title={
                    r.is_active
                      ? lang === "ar"
                        ? "نشط"
                        : "Active"
                      : lang === "ar"
                        ? "غير نشط"
                        : "Inactive"
                  }
                />
              </div>

              {/* Customer Name — same title style as the products card */}
              <div className="mb-2 flex min-w-0 items-center gap-2">
                <PartyAvatar name={r.name} className="size-9 shrink-0 text-xs" />
                <h4
                  className="min-w-0 font-bold text-foreground text-xs sm:text-sm leading-snug line-clamp-2 group-hover:text-primary transition-colors"
                  dir={lang === "ar" ? "rtl" : "ltr"}
                >
                  {r.name}
                </h4>
              </div>

              {/* Attribute Pills: Phone, Credit Limit, Loyalty */}
              <div className="flex flex-wrap items-center gap-1 mb-2.5 text-[10px] text-muted-foreground">
                {r.phone && (
                  <span
                    className="inline-flex items-center gap-1 rounded-md bg-surface-2/70 px-1.5 py-0.5 border border-border/50 font-mono truncate max-w-[120px]"
                    dir="ltr"
                  >
                    <Phone className="size-2 shrink-0" />
                    <span className="truncate">{toSystemDigits(r.phone)}</span>
                  </span>
                )}
                {limit > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/10 text-rose-500 border border-rose-500/20 px-1.5 py-0.5 font-mono">
                    <Lock className="size-2" />
                    <span>
                      {lang === "ar" ? "حد ≤ " : "Limit ≤ "}
                      <Ltr>{money(limit)}</Ltr>
                    </span>
                  </span>
                )}
                {Number(r.loyalty_points) > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 text-amber-500 border border-amber-500/20 px-1.5 py-0.5 font-mono">
                    <Star className="size-2" />
                    <span>{toSystemDigits(String(r.loyalty_points))}</span>
                  </span>
                )}
              </div>

              {/* Balance & Action Row — same footer contract as products */}
              <div
                className="pt-2 border-t border-border/60 flex items-center justify-between gap-1.5 mt-auto"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="min-w-0">
                  <p className="text-[9px] sm:text-[10px] text-muted-foreground font-medium">
                    {bal > 0
                      ? lang === "ar"
                        ? "عليه"
                        : "Owed"
                      : bal < 0
                        ? lang === "ar"
                          ? "له"
                          : "Credit"
                        : lang === "ar"
                          ? "الرصيد"
                          : "Balance"}
                  </p>
                  <p
                    className={`font-mono font-bold text-sm sm:text-base tracking-tight truncate ${
                      bal > 0 ? "text-amber-400" : bal < 0 ? "text-emerald-400" : "text-foreground"
                    }`}
                  >
                    <Ltr>{money(bal)}</Ltr>
                  </p>
                </div>

                {/* Quick Action Buttons — same IconButton stack as products */}
                <div className="flex items-center gap-1 shrink-0">
                  <CustomerCommunicationMenu
                    customer={{
                      id: r.id,
                      name: r.name,
                      phone: r.phone,
                      balance: bal,
                      hasLedgerActivity: Boolean(
                        ledgerIndex.get(r.id)?.lastMovementAt || bal !== 0,
                      ),
                    }}
                    onSelectStatementPdf={() => goStatement(r)}
                    onSelectStatementExcel={() => goStatement(r)}
                    trigger={
                      <IconButton
                        size="sm"
                        variant="ghost"
                        tooltip
                        ariaLabel={lang === "ar" ? "إجراءات المراسلة" : "Communication"}
                        icon={
                          <WhatsAppIcon
                            className={`size-3.5 ${r.phone ? "text-emerald-500" : "text-muted-foreground"}`}
                          />
                        }
                        round
                      />
                    }
                  />
                  {isModuleEnabled("payments") && (
                    <IconButton
                      size="sm"
                      variant="outline"
                      tooltip
                      ariaLabel={lang === "ar" ? "تحصيل دفعة (F3)" : "Collect payment (F3)"}
                      icon={<Wallet className="size-3.5" />}
                      round
                      onClick={(event) => {
                        event.stopPropagation();
                        goPayment(r);
                      }}
                    />
                  )}
                  <IconButton
                    size="sm"
                    variant="outline"
                    tooltip
                    ariaLabel={lang === "ar" ? "كشف حساب (F5)" : "Statement (F5)"}
                    icon={<FileText className="size-3.5" />}
                    round
                    onClick={(event) => {
                      event.stopPropagation();
                      goStatement(r);
                    }}
                  />
                  {isSystemCashCustomerName(r.name) ? (
                    <span
                      title={
                        lang === "ar"
                          ? "حساب نظامي رسمي (نقدي) — محمي من التعديل والحذف"
                          : "Official system entity (Cash) — protected"
                      }
                      className="grid size-8 place-items-center rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                    >
                      <Lock className="size-3.5" />
                    </span>
                  ) : (
                    <IconButton
                      size="sm"
                      variant="outline"
                      tooltip
                      ariaLabel={t("common.edit")}
                      icon={<Pencil className="size-3.5" />}
                      round
                      onClick={(event) => {
                        event.stopPropagation();
                        setEdit(r);
                      }}
                    />
                  )}
                </div>
              </div>
            </div>
          );
        }}
        renderListRow={(r) => {
          const meta = getRecordIndicator(r);
          const bal = Number(r.balance);
          const limit = Number(r.credit_limit);

          return (
            <div
              onMouseEnter={() => setHoveredRow(r.id)}
              onMouseLeave={() => setHoveredRow(null)}
              className="card-mullak group relative flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 sm:px-4 sm:py-3 cursor-pointer hover:border-primary/40 transition-all rounded-2xl"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  aria-hidden
                  className={`h-10 w-1.5 shrink-0 rounded-full transition-all duration-300 ${meta.barClass}`}
                />
                <PartyAvatar name={r.name} className="size-10 text-sm shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="font-bold text-foreground group-hover:text-primary transition-colors text-sm truncate">
                      {r.name}
                    </h4>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[9px] font-bold border shrink-0 ${meta.toneClass}`}
                    >
                      {meta.label}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    {r.phone && (
                      <span
                        className="flex items-center gap-1 truncate font-mono text-[11px]"
                        dir="ltr"
                      >
                        <Phone className="size-3 shrink-0 text-muted-foreground" />
                        <span className="truncate">{r.phone}</span>
                      </span>
                    )}
                    {r.email && (
                      <span className="flex max-w-[150px] items-center gap-1 truncate text-[11px]">
                        <Mail className="size-3 shrink-0 text-muted-foreground" />
                        <span className="truncate">{r.email}</span>
                      </span>
                    )}
                    {limit > 0 && (
                      <span className="truncate font-mono text-[10px] text-rose-400">
                        {lang === "ar" ? "الحد:" : "Limit:"} <Ltr>{money(limit)}</Ltr>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 border-t pt-2 border-border/50 sm:justify-end sm:border-t-0 sm:pt-0 shrink-0">
                <div className="text-start sm:text-end">
                  <span className="block text-[10px] text-muted-foreground">
                    {bal > 0
                      ? lang === "ar"
                        ? "عليه"
                        : "Owed"
                      : bal < 0
                        ? lang === "ar"
                          ? "له"
                          : "Credit"
                        : lang === "ar"
                          ? "الرصيد"
                          : "Balance"}
                  </span>
                  <span
                    className={`font-mono text-sm sm:text-base font-bold tracking-tight ${
                      bal > 0
                        ? "text-amber-400"
                        : bal < 0
                          ? "text-emerald-400"
                          : "text-muted-foreground"
                    }`}
                  >
                    <Ltr>{money(bal)}</Ltr>
                  </span>
                </div>

                <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                  {isModuleEnabled("payments") && (
                    <button
                      onClick={() => goPayment(r)}
                      title={`${lang === "ar" ? "تحصيل" : "Payment"} (F3)`}
                      className="flex h-8 items-center gap-1 rounded-lg border border-primary/20 bg-primary/10 px-2.5 text-xs font-semibold text-primary transition hover:bg-primary hover:text-primary-foreground active:scale-95"
                    >
                      <Wallet className="size-3.5" />
                      <span className="hidden md:inline">{lang === "ar" ? "تحصيل" : "Pay"}</span>
                    </button>
                  )}
                  <button
                    onClick={() => goStatement(r)}
                    title={`${lang === "ar" ? "كشف حساب" : "Statement"} (F5)`}
                    className="grid size-8 place-items-center rounded-lg border border-border bg-surface text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                  >
                    <FileText className="size-3.5" />
                  </button>
                  {isSystemCashCustomerName(r.name) ? (
                    <span
                      title={
                        lang === "ar"
                          ? "حساب نظامي رسمي (نقدي) — محمي من التعديل والحذف"
                          : "Official system entity (Cash) — protected"
                      }
                      className="grid size-8 place-items-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                    >
                      <Lock className="size-3.5" />
                    </span>
                  ) : (
                    <button
                      onClick={() => setEdit(r)}
                      title={`${lang === "ar" ? "تعديل" : "Edit"} (F2)`}
                      className="grid size-8 place-items-center rounded-lg border border-border bg-surface text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        }}
      />

      {quickViewCustomer && (
        <CustomerQuickViewSheet
          customer={quickViewCustomer}
          balance={Number(
            ledgerIndex.get(quickViewCustomer.id)?.ledgerBalance ?? quickViewCustomer.balance,
          )}
          lang={lang}
          onClose={() => setQuickViewCustomer(null)}
          onOpenProfile={() => {
            const customerId = quickViewCustomer.id;
            setQuickViewCustomer(null);
            void navigate({ to: "/customers/$customerId", params: { customerId } });
          }}
        />
      )}

      {/* ─── Mullak-Style Customer Detail Sheet (Drawer) ─── */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-end bg-black/65 backdrop-blur-xs animate-in fade-in duration-200"
          onClick={() => setSelected(null)}
        >
          <div
            className="relative h-full w-full max-w-2xl border-s border-border/80 bg-background/95 backdrop-blur-md p-5 sm:p-6 shadow-2xl overflow-y-auto animate-in slide-in-from-left duration-200"
            onClick={(e) => e.stopPropagation()}
            dir={lang === "ar" ? "rtl" : "ltr"}
          >
            {/* Ambient decorative blur */}
            <div className="absolute -top-10 -right-10 size-40 rounded-full bg-primary/20 blur-3xl pointer-events-none" />

            {/* Header with Close */}
            <div className="flex items-start justify-between pb-4 border-b border-border/60">
              <div className="flex items-center gap-3.5">
                <div className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary font-bold text-xl border border-primary/20 shadow-sm">
                  {selected.name.slice(0, 1)}
                </div>
                <div>
                  <h3 className="text-lg font-bold text-foreground">{selected.name}</h3>
                  <div className="mt-0.5 flex items-center gap-2">
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        selected.is_active
                          ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-400"
                          : "border-border bg-muted text-muted-foreground"
                      }`}
                    >
                      {selected.is_active ? t("common.active") : t("common.inactive")}
                    </span>
                  </div>
                </div>
              </div>
              <button
                onClick={() => setSelected(null)}
                className="grid size-9 place-items-center rounded-full bg-surface-2 text-muted-foreground hover:text-foreground transition"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Financial Overview Cards */}
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <MiniStat
                label={
                  selectedBalance > 0
                    ? lang === "ar"
                      ? "المستحق على العميل"
                      : "Amount due"
                    : selectedBalance < 0
                      ? lang === "ar"
                        ? "رصيد دائن للعميل"
                        : "Customer credit"
                      : lang === "ar"
                        ? "الرصيد الحالي"
                        : "Current balance"
                }
                value={toSystemDigits(money(Math.abs(selectedBalance)))}
                color={
                  selectedBalance > 0
                    ? "text-amber-400"
                    : selectedBalance < 0
                      ? "text-emerald-400"
                      : undefined
                }
              />
              <MiniStat
                label={lang === "ar" ? "حد الائتمان" : "Credit Limit"}
                value={toSystemDigits(money(Number(selected.credit_limit)))}
                color={Number(selected.credit_limit) > 0 ? "text-rose-400" : undefined}
              />
              {detailStats && (
                <>
                  <MiniStat
                    label={lang === "ar" ? "إجمالي المشتريات" : "Total Purchases"}
                    value={toSystemDigits(money(detailStats.totalPurchases))}
                  />
                  <MiniStat
                    label={lang === "ar" ? "إجمالي المدفوعات" : "Total Payments"}
                    value={toSystemDigits(money(detailStats.totalPayments))}
                    color="text-emerald-400"
                  />
                </>
              )}
            </div>

            {selectedBalance < 0 && (
              <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-sky-500/20 bg-sky-500/5 px-3.5 py-3 text-xs leading-5 text-sky-800 dark:text-sky-200">
                <Wallet className="mt-0.5 size-4 shrink-0" />
                <p>
                  {lang === "ar"
                    ? "هذا رصيد دائن للعميل. يُستخدم تلقائيًا لتسديد أقدم الفواتير المفتوحة عند تسجيل التحصيل؛ وإذا لم توجد فاتورة مفتوحة يبقى رصيدًا على الحساب، ولا يعني وحده أن فاتورة جديدة سُددت. راجع خانة المسدد والمتبقي داخل كل فاتورة."
                    : "This is customer credit. Receipts are applied to the oldest open invoices; any unused amount remains on account and does not by itself mark a new invoice as paid. Check each invoice's paid and remaining amounts."}
                </p>
              </div>
            )}

            {/* Quick Actions Strip */}
            <div className="mt-5 rounded-2xl border border-border/70 bg-card/70 p-3 flex items-center gap-2 flex-wrap">
              <CustomerCommunicationMenu
                customer={{
                  id: selected.id,
                  name: selected.name,
                  phone: selected.phone,
                  balance: selectedBalance,
                  hasLedgerActivity: Boolean(
                    ledgerIndex.get(selected.id)?.lastMovementAt ||
                    selectedBalance !== 0 ||
                    activity.length > 0,
                  ),
                }}
                onSelectStatementPdf={() => goStatement(selected)}
                onSelectStatementExcel={() => goStatement(selected)}
                trigger={
                  <button
                    type="button"
                    className="flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3.5 py-1.5 text-xs font-bold text-emerald-400 hover:bg-emerald-500/25 transition active:scale-95 cursor-pointer"
                  >
                    <WhatsAppIcon className="size-3.5" />
                    <span>{lang === "ar" ? "إجراءات المراسلة" : "Messaging"}</span>
                  </button>
                }
              />
              {selected.phone && (
                <button
                  type="button"
                  onClick={() => handleCustomerSMS(selected, lang)}
                  className="flex items-center gap-1.5 rounded-full bg-sky-500/15 border border-sky-500/30 px-3.5 py-1.5 text-xs font-bold text-sky-400 hover:bg-sky-500/25 transition active:scale-95"
                >
                  <MessageSquareText className="size-3.5" />
                  <span>{lang === "ar" ? "رسالة نصية" : "Text message"}</span>
                </button>
              )}
              {isModuleEnabled("payments") && (
                <DetailActionBtn
                  icon={<Wallet className="size-3.5" />}
                  label={lang === "ar" ? "تحصيل دفعة" : "Payment"}
                  onClick={() => goPayment(selected)}
                />
              )}
              <DetailActionBtn
                icon={<FileText className="size-3.5" />}
                label={lang === "ar" ? "كشف حساب" : "Statement"}
                onClick={() => goStatement(selected)}
              />
              <DetailActionBtn
                icon={<ShoppingCart className="size-3.5" />}
                label={lang === "ar" ? "فاتورة جديدة" : "New Sale"}
                onClick={() => goPOS(selected)}
              />
            </div>

            {/* ─── أمانات المطحنة (عند تفعيل الوحدة) ─── */}
            {isModuleEnabled("milling_operations") &&
              (custodyBalances.length > 0 || custodyMoney.length > 0) && (
                <div className="mt-6 rounded-2xl border border-amber-500/25 bg-amber-500/5 p-4">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wheat className="h-4 w-4 text-amber-500" />
                      <p className="text-xs font-bold text-foreground">أمانات الطحن</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void navigate({
                          to: "/milling/customer-statement" as never,
                          search: { customerId: selected.id } as never,
                        })
                      }
                      className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11px] font-bold text-amber-600 hover:bg-amber-500/20 dark:text-amber-300"
                    >
                      {lang === "ar" ? "كشف الأمانات الكامل" : "Full custody statement"}
                    </button>
                  </div>
                  {custodyBalances.length > 0 && (
                    <div className="space-y-1.5">
                      {custodyBalances.map((b) => (
                        <div
                          key={`${b.item_id}-${b.warehouse_id}`}
                          className="flex items-center justify-between rounded-xl border border-border/60 bg-surface/60 px-3 py-2 text-xs"
                        >
                          <span className="font-bold text-foreground">{b.name_ar}</span>
                          <span className="flex items-center gap-2 font-mono text-[11px]">
                            {b.bags_balance > 0 && (
                              <span className="text-foreground">
                                {toSystemDigits(
                                  formatSystemNumber(b.bags_balance, { decimals: 0 }),
                                )}{" "}
                                كيس
                              </span>
                            )}
                            {b.kg_balance > 0 && (
                              <span className="text-muted-foreground">
                                {toSystemDigits(formatSystemNumber(b.kg_balance, { decimals: 2 }))}{" "}
                                كجم
                              </span>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {custodyMoney.length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      <p className="text-[11px] font-semibold text-muted-foreground">
                        {lang === "ar" ? "أحدث فواتير الأجور" : "Latest service invoices"}
                      </p>
                      {custodyMoney.map((m) => (
                        <div
                          key={m.custody_entry_id}
                          className="flex items-center justify-between rounded-xl border border-border/60 bg-surface/60 px-3 py-2 text-xs"
                        >
                          <span className="font-bold text-foreground">
                            {m.invoice_number}
                            <span className="ms-2 text-[10px] font-normal text-muted-foreground">
                              {m.status}
                            </span>
                          </span>
                          <span className="font-mono text-[11px] text-foreground">
                            {toSystemDigits(formatSystemNumber(Number(m.total), { decimals: 2 }))}
                            {m.outstanding > 0 && (
                              <span className="ms-2 text-amber-600 dark:text-amber-300">
                                (
                                {toSystemDigits(
                                  formatSystemNumber(Number(m.outstanding), { decimals: 2 }),
                                )}{" "}
                                متبقٍ)
                              </span>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

            {/* Activity Tabs */}
            <div className="mt-6 flex items-center gap-1 rounded-xl border border-border/70 bg-card/60 p-1">
              {(["all", "invoices", "payments"] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setDetailTab(tab)}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                    detailTab === tab
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tab === "all"
                    ? (lang === "ar" ? "الكل" : "All") + ` (${activity.length})`
                    : tab === "invoices"
                      ? (lang === "ar" ? "فواتير" : "Invoices") +
                        ` (${detailStats?.invoiceCount ?? 0})`
                      : (lang === "ar" ? "دفعات" : "Payments") +
                        ` (${detailStats?.paymentCount ?? 0})`}
                </button>
              ))}
            </div>

            {/* Activity List */}
            <div className="mt-3 space-y-3 max-h-[430px] overflow-y-auto pe-1">
              {(() => {
                const items =
                  detailTab === "all"
                    ? activity
                    : detailTab === "invoices"
                      ? (detailStats?.invoiceItems ?? [])
                      : (detailStats?.paymentItems ?? []);

                return items.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    {lang === "ar" ? "لا توجد حركات مسجلة" : "No activity recorded"}
                  </p>
                ) : (
                  items.map((item) => {
                    const statusTone =
                      item.paymentStatus === "paid"
                        ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                        : item.paymentStatus === "partial"
                          ? "border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                          : item.paymentStatus === "zero"
                            ? "border-border bg-muted text-muted-foreground"
                            : "border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-300";
                    const statusText =
                      item.paymentStatus === "paid"
                        ? lang === "ar"
                          ? "مسددة"
                          : "Paid"
                        : item.paymentStatus === "partial"
                          ? lang === "ar"
                            ? "مسدد جزئيًا"
                            : "Partially paid"
                          : item.paymentStatus === "zero"
                            ? lang === "ar"
                              ? "بلا قيمة"
                              : "No value"
                            : lang === "ar"
                              ? "غير مسددة"
                              : "Unpaid";

                    return (
                      <article
                        key={item.id}
                        className={`overflow-hidden rounded-xl border bg-card shadow-2xs ${
                          item.kind === "sale" ? "border-border/80" : "border-emerald-500/25"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2.5 px-3 py-2 sm:px-3.5 sm:py-2.5">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div
                              className={`grid size-7.5 shrink-0 place-items-center rounded-lg ${
                                item.kind === "sale"
                                  ? "bg-primary/10 text-primary"
                                  : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                              }`}
                            >
                              {item.kind === "sale" ? (
                                <Receipt className="size-3.5" />
                              ) : (
                                <CreditCard className="size-3.5" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-bold text-foreground">
                                {item.label}
                              </p>
                              <p className="text-[10px] text-muted-foreground">
                                <Ltr>{new Date(item.date).toLocaleDateString()}</Ltr>
                              </p>
                            </div>
                          </div>
                          {item.kind === "sale" ? (
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold ${statusTone}`}
                            >
                              {statusText}
                            </span>
                          ) : (
                            <span className="font-mono text-xs font-black tabular-nums text-emerald-600 dark:text-emerald-300">
                              <Ltr>{money(item.amount)}</Ltr>
                            </span>
                          )}
                        </div>

                        <div className="border-t border-border/50 bg-muted/15 px-3 py-2 sm:px-3.5 sm:py-2">
                          {item.kind === "sale" ? (
                            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                              <div className="flex items-center gap-1.5">
                                <span className="text-muted-foreground text-[10px]">
                                  {lang === "ar" ? "الإجمالي:" : "Total:"}
                                </span>
                                <span className="font-mono font-bold text-foreground">
                                  <Ltr>{money(item.amount)}</Ltr>
                                </span>
                              </div>
                              <div className="flex items-center gap-2 font-mono text-[10px]">
                                <span className="text-emerald-600 dark:text-emerald-300">
                                  {lang === "ar" ? "مسدد:" : "Paid:"}{" "}
                                  <b>
                                    <Ltr>{money(item.paid ?? 0)}</Ltr>
                                  </b>
                                </span>
                                <span className="text-muted-foreground">|</span>
                                <span className="text-amber-600 dark:text-amber-300">
                                  {lang === "ar" ? "متبقي:" : "Rem:"}{" "}
                                  <b>
                                    <Ltr>{money(item.remaining ?? 0)}</Ltr>
                                  </b>
                                </span>
                              </div>
                            </div>
                          ) : item.appliedInvoices && item.appliedInvoices.length > 0 ? (
                            <div className="space-y-1.5">
                              <p className="text-[10px] font-semibold text-muted-foreground">
                                {lang === "ar"
                                  ? "الفواتير المسددة بهذا السند:"
                                  : "Invoices settled by this receipt:"}
                              </p>
                              <div className="space-y-1 rounded-lg border border-border/60 bg-background/80 p-2">
                                {item.appliedInvoices.map((inv, idx) => (
                                  <div
                                    key={idx}
                                    className="flex items-center justify-between text-[11px]"
                                  >
                                    <span className="font-mono font-medium text-foreground">
                                      {lang === "ar" ? "فاتورة" : "Invoice"} {inv.invoiceNumber}
                                    </span>
                                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-300">
                                      <Ltr>{money(inv.amount)}</Ltr>
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-muted-foreground text-[10px]">
                                {item.invoiceNumber
                                  ? lang === "ar"
                                    ? `فاتورة ${item.invoiceNumber}`
                                    : `Invoice ${item.invoiceNumber}`
                                  : lang === "ar"
                                    ? "سند قبض نقدي"
                                    : "Cash receipt"}
                              </span>
                              <span className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-300">
                                <Ltr>{money(item.amount)}</Ltr>
                              </span>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ─── Customer form — shared with POS (same fields, validation & save) ─── */}
      <CustomerFormDialog
        open={edit !== null}
        initial={edit}
        onClose={() => setEdit(null)}
        onSavedComplete={() => void load()}
      />

      <VortexCollectionSheet
        open={collectionOpen}
        onOpenChange={setCollectionOpen}
        customer={collectionCustomer}
        onSuccess={() => {
          void load();
          if (selected) void openCustomer(selected);
        }}
      />
    </div>
  );
}

/* ─── Sub-components ─── */

function MiniStat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="rounded-2xl border border-border/70 bg-card/80 p-3 text-center shadow-xs">
      <div className="text-[10px] font-semibold text-muted-foreground">{label}</div>
      <div
        className={`font-mono text-base tabular-nums font-black mt-1 ${color ?? "text-foreground"}`}
      >
        <Ltr>{value}</Ltr>
      </div>
    </div>
  );
}

function DetailActionBtn({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 rounded-full border border-border/80 bg-surface px-3.5 py-1.5 text-xs font-bold text-muted-foreground hover:bg-surface-2 hover:text-foreground transition active:scale-95"
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
