import { buildSearchIndex, fuzzySearch } from "@/design/fuzzy";
import { PrimaryAction } from "@/components/ui/primary-action";
import { useModules } from "@/lib/modules";
import { createFileRoute, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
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
  HandCoins,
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
  UserRound,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits, formatSystemNumber } from "@/lib/format-preferences";
import { useDebtIndex } from "@/hooks/use-debts-overview";
import { statementKeys } from "@/hooks/use-statement";
import { StatementIntegrityBadge } from "@/components/statements/statement-integrity-badge";
import {
  VortexCollectionSheet,
  VortexMetricCard,
  VortexCustomerDetailsSheet,
  VortexInvoiceDetailsSheet,
} from "@/components/vortex-ui";
import { toast } from "@/components/ui/sonner";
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
import { useCustomersRealtime } from "@/domains/customers/realtime/customers-realtime";
import { QUERY_KEYS } from "@/lib/query-keys";
import {
  CustomerFormDialog,
  isSystemCashCustomerName,
} from "@/components/contacts/customer-form-dialog";
import {
  fetchCustodyBalances,
  fetchCustodyServiceMoney,
  type CustodyBalance,
  type CustodyMoneyRow,
} from "@/lib/milling";
import {
  loadCustomerMovements,
  type CustomerMovement,
} from "@/lib/statements/adapters/customer-movements";
import { confirmAction } from "@/components/ui/confirm-host";

/** تسمية موحّدة لسطر حركة داخل بطاقة العميل — تُستخدم في صفحة القائمة. */
function movementLabel(row: CustomerMovement, lang: "ar" | "en"): string {
  const ar = lang === "ar";
  switch (row.kind) {
    case "invoice":
      return ar ? "فاتورة بيع" : "Sales invoice";
    case "receipt":
      return ar ? "سند قبض" : "Receipt";
    case "opening":
      return ar ? "رصيد افتتاحي" : "Opening balance";
    case "refund":
      return ar ? "استرداد نقدي" : "Refund";
    default:
      return ar ? "تسوية" : "Adjustment";
  }
}

export const Route = createFileRoute("/_app/customers")({
  head: () => ({ meta: [{ title: "العملاء — فورتيكس ERP" }] }),
  component: CustomersRouteContent,
});

function CustomersRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== "/customers") return <Outlet />;
  return <CustomersPage />;
}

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
  /** حقول اختيارية تُقرأ من قاعدة البيانات عند توفرها (عرض فقط). */
  notes?: string | null;
  commercial_reg?: string | null;
  tax_number?: string | null;
}

type FilterType = "all" | "debt" | "credit" | "active";
type ViewMode = "cards" | "list" | "table";
interface CustomerActivityItem {
  id: string;
  label: string;
  date: string;
  amount: number;
  kind: "sale" | "payment";
  movementKind: CustomerMovement["kind"];
  debit: number;
  credit: number;
  invoiceNumber?: string;
  paid?: number;
  remaining?: number;
  paymentStatus?: "paid" | "partial" | "unpaid" | "zero";
  appliedInvoices?: Array<{
    invoiceNumber: string;
    amount: number;
  }>;
  tenderBreakdown?: string | null;
  retainedCredit?: number;
  description?: string | null;
}

/**
 * `ledgerBalance` هو رصيد الدفتر (مصدر الحقيقة)؛ رصيد `customers.balance`
 * المخزّن قد يتأخر عن الحركات فلا يُستعمل إلا احتياطيًا.
 */
function handleCustomerSMS(customer: Customer, lang: "ar" | "en", ledgerBalance?: number) {
  if (!customer.phone) {
    toast.warning(
      lang === "ar"
        ? "لا يوجد رقم هاتف مسجل لهذا العميل."
        : "No phone number is registered for this customer.",
    );
    return;
  }
  const balance =
    ledgerBalance != null && Number.isFinite(ledgerBalance)
      ? ledgerBalance
      : Number(customer.balance ?? 0);
  const ctx = buildUnifiedContext({
    event: balance > 0.005 ? "debt_reminder" : "general_customer_notice",
    customer: {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      balance,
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
  const [viewMode, setViewMode] = usePersistedViewMode("customers", "table");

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
  const [collectionCustomer, setCollectionCustomer] = useState<Customer | null>(null);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [collectionKind, setCollectionKind] = useState<"receipt" | "payout">("receipt");
  const [activity, setActivity] = useState<CustomerActivityItem[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [hoveredRow, setHoveredRow] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<"all" | "invoices" | "payments">("all");
  const [custodyBalances, setCustodyBalances] = useState<CustodyBalance[]>([]);
  const [custodyMoney, setCustodyMoney] = useState<CustodyMoneyRow[]>([]);

  // معاينة تفاصيل الفاتورة عند النقر عليها من سجل حركات العميل
  const [viewingInvoice, setViewingInvoice] = useState<any | null>(null);
  const [viewingInvoiceLines, setViewingInvoiceLines] = useState<any[]>([]);
  const [loadingInvoiceLines, setLoadingInvoiceLines] = useState(false);

  const handleOpenInvoiceByNumber = useCallback(
    async (invoiceNumber: string) => {
      try {
        const { data: inv, error } = await supabase
          .from("sales_invoices")
          .select("*, customers(name, phone), warehouses(name, name_ar)")
          .eq("invoice_number", invoiceNumber)
          .maybeSingle();

        if (error || !inv) {
          toast.error(lang === "ar" ? "تعذر العثور على الفاتورة" : "Invoice not found");
          return;
        }

        setViewingInvoice(inv);
        setLoadingInvoiceLines(true);
        const { data: lines } = await supabase
          .from("sales_invoice_items")
          .select(
            "id,quantity,unit_price,tax,total,line_type,stock_effect,entered_quantity,entered_unit_price,uom_id,uom_conversion_factor,products(name,name_ar,sku),uom:units!sales_invoice_items_uom_id_fkey(name,name_ar)",
          )
          .eq("invoice_id", inv.id);

        setViewingInvoiceLines(lines ?? []);
      } catch {
        toast.error(
          lang === "ar" ? "حدث خطأ أثناء تحميل تفاصيل الفاتورة" : "Error loading invoice details",
        );
      } finally {
        setLoadingInvoiceLines(false);
      }
    },
    [lang],
  );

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

  // Centralized Customers & Ledger Realtime subscriptions via RealtimeManager
  useCustomersRealtime({ queryKey: QUERY_KEYS.customers });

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
            <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
              {/* الرقم نفسه LTR، لكن الخلية تبقى بمحاذاة اليمين كبقية الأعمدة. */}
              <span className="truncate font-mono text-xs text-muted-foreground" dir="ltr">
                {r.phone}
              </span>
              <CustomerCommunicationMenu
                customer={{
                  id: r.id,
                  name: r.name,
                  phone: r.phone,
                  balance: ledgerIndex.get(r.id)?.ledgerBalance ?? Number(r.balance),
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
      // البريد الإلكتروني لا يُعرض في الجدول — يبقى في البطاقة والملف الكامل.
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
        width: "w-[190px]",
        cell: (r) => (
          <div className="inline-flex items-center gap-1.5 pe-2">
            <IconButton
              size="sm"
              variant="outline"
              tooltip
              ariaLabel={lang === "ar" ? "الملف الشخصي" : "Profile"}
              icon={<UserRound />}
              round
              onClick={(event) => {
                event.stopPropagation();
                navigate({ to: "/customers/$customerId", params: { customerId: r.id } });
              }}
            />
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
            {isModuleEnabled("payments") && Number(r.balance) < 0 && (
              <IconButton
                size="sm"
                variant="outline"
                tooltip
                ariaLabel={lang === "ar" ? "سند صرف عميل" : "Customer payment voucher"}
                icon={<HandCoins />}
                round
                onClick={(event) => {
                  event.stopPropagation();
                  goPayout(r);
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

  const searchIndex = useMemo(
    () =>
      buildSearchIndex(rows, (r) => [
        r.name,
        r.phone,
        r.email,
        r.address,
        r.notes,
        r.commercial_reg,
        r.tax_number,
      ]),
    [rows],
  );

  const searched = useMemo(() => {
    const q = search.trim();
    if (!q) return rows;
    return fuzzySearch(searchIndex, q, { threshold: 0.5, requireAll: true }).map((m) => m.item);
  }, [rows, search, searchIndex]);

  const filtered = useMemo(() => {
    let list = searched.filter((r) => {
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
  }, [searched, filterType, filters, sortKey, sort]);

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
      if (!(await confirmAction(t("common.confirm_delete")))) return;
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
    setActivityLoading(true);
    setDetailTab("all");
    /*
     * نفس مصدر بطاقة العميل الكاملة: الدفتر للفواتير والسندات والرصيد
     * الافتتاحي معاً. جدول customer_payments وحده يفوّت الدفع الفوري.
     */
    try {
      const { movements } = await loadCustomerMovements(customer.id);
      setActivity(
        movements.map((row) => ({
          id: row.id,
          label: movementLabel(row, lang),
          date: row.occurredAt,
          amount: row.amount,
          kind: row.kind === "invoice" ? "sale" : "payment",
          movementKind: row.kind,
          debit: row.debit,
          credit: row.credit,
          invoiceNumber: row.reference ?? undefined,
          paid: row.invoice?.paid,
          remaining: row.invoice?.remaining,
          paymentStatus: row.paymentStatus ?? undefined,
          appliedInvoices: row.appliedInvoices?.map((inv) => ({
            invoiceNumber: inv.invoiceNumber,
            amount: inv.amount,
          })),
          tenderBreakdown: row.tenderBreakdown,
          retainedCredit: row.retainedCredit,
          description: row.description,
        })),
      );
    } catch {
      toast.error(
        lang === "ar"
          ? "تعذر تحميل حركات العميل. أعد فتح البطاقة للمحاولة."
          : "Could not load customer movements. Reopen the card to retry.",
      );
      return;
    } finally {
      setActivityLoading(false);
    }

    // أمانات المطحنة: الرصيد العيني + فواتير الأجور — تظهر في التفاصيل فقط
    // لمن يملك وحدة الطحن (مصدرها views الأمانات المشتقة — لا حساب محلي).
    if (isModuleEnabled("milling_operations")) {
      const [bal, money] = await Promise.all([
        fetchCustodyBalances(customer.id),
        fetchCustodyServiceMoney(customer.id),
      ]);
      setCustodyBalances(
        bal.filter((b) => Math.abs(b.bags_balance) > 0.0005 || Math.abs(b.kg_balance) > 0.0005),
      );
      setCustodyMoney(money.slice(0, 5));
    }
  }

  // ─── Quick actions navigation ───
  const goPayment = useCallback((c: Customer) => {
    setCollectionKind("receipt");
    setCollectionCustomer(c);
    setCollectionOpen(true);
  }, []);
  /** سند صرف عميل: متاح فقط لعميل له رصيد دائن. */
  const goPayout = useCallback((c: Customer) => {
    if (!(Number(c.balance) < 0)) return;
    setCollectionKind("payout");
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
    const lastActivity = activity.length > 0 ? activity[activity.length - 1].date : null;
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
      <RecordsView<Customer>
        toolbar={
          <TableToolbar
            sticky={false}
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
            viewToggle={
              <RecordsViewToggle value={viewMode} onChange={(mode) => setViewMode(mode)} />
            }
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
        }
        rows={filtered}
        getRowId={(r) => r.id}
        viewMode={viewMode}
        cardsGridClassName="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-4"
        loading={loading}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        minWidth={1260}
        horizontalScroll={tableUsesHorizontalScroll}
        onRowClick={(r) => void openCustomer(r)}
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
              aria-label={lang === "ar" ? `عرض تفاصيل العميل ${r.name}` : `View ${r.name} details`}
              onClick={() => void openCustomer(r)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  void openCustomer(r);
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

                {/* Keep the card footer focused so the balance remains readable. */}
                <div className="flex items-center gap-1 shrink-0">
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
                  {isModuleEnabled("payments") && bal < 0 && (
                    <IconButton
                      size="sm"
                      variant="outline"
                      tooltip
                      ariaLabel={lang === "ar" ? "سند صرف عميل" : "Customer payment voucher"}
                      icon={<HandCoins className="size-3.5" />}
                      round
                      onClick={(event) => {
                        event.stopPropagation();
                        goPayout(r);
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
                  {isModuleEnabled("payments") && bal < 0 && (
                    <button
                      onClick={() => goPayout(r)}
                      title={lang === "ar" ? "سند صرف عميل" : "Customer payment voucher"}
                      className="flex h-8 items-center gap-1 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-600 hover:text-white active:scale-95 dark:text-rose-300"
                    >
                      <HandCoins className="size-3.5" />
                      <span className="hidden md:inline">{lang === "ar" ? "صرف" : "Pay out"}</span>
                    </button>
                  )}
                  <button
                    onClick={() =>
                      navigate({ to: "/customers/$customerId", params: { customerId: r.id } })
                    }
                    title={lang === "ar" ? "الملف الشخصي" : "Profile"}
                    className="grid size-8 place-items-center rounded-lg border border-border bg-surface text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                  >
                    <UserRound className="size-3.5" />
                  </button>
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

      {/* ─── Luxury Executive Customer Details Sheet ─── */}
      <VortexCustomerDetailsSheet
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        customer={selected}
        balance={selectedBalance}
        activity={activity}
        loadingActivity={activityLoading}
        custodyBalances={custodyBalances}
        custodyMoney={custodyMoney}
        onPayment={() => selected && goPayment(selected)}
        onPayout={() => selected && goPayout(selected)}
        onStatement={() => selected && goStatement(selected)}
        onNewSale={() => {
          if (selected)
            void navigate({
              to: "/sales-invoice/new" as never,
              search: { customerId: selected.id } as never,
            });
        }}
        onViewProfile={() => {
          if (selected) {
            const targetId = selected.id;
            setSelected(null);
            void navigate({
              to: "/customers/$customerId" as never,
              params: { customerId: targetId } as never,
            });
          }
        }}
        onEdit={() => {
          if (selected) setEdit(selected);
        }}
        onSendSMS={() => {
          if (selected) void handleCustomerSMS(selected, lang, selectedBalance);
        }}
        onOpenMillingStatement={
          isModuleEnabled("milling_operations")
            ? () => {
                if (selected)
                  void navigate({
                    to: "/milling/customer-statement" as never,
                    search: { customerId: selected.id } as never,
                  });
              }
            : undefined
        }
        onOpenInvoice={handleOpenInvoiceByNumber}
      />

      {/* ─── Luxury Invoice Details Sheet (Preview from Customer Movements) ─── */}
      <VortexInvoiceDetailsSheet
        open={Boolean(viewingInvoice)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setViewingInvoice(null);
        }}
        type="sale"
        invoice={
          viewingInvoice
            ? {
                id: viewingInvoice.id,
                invoice_number: viewingInvoice.invoice_number,
                created_at: viewingInvoice.created_at,
                status: viewingInvoice.status,
                subtotal: viewingInvoice.subtotal,
                discount: viewingInvoice.discount,
                tax: viewingInvoice.tax,
                total: viewingInvoice.total,
                paid: viewingInvoice.paid,
                payment_method: viewingInvoice.payment_method,
                note: viewingInvoice.note,
                warehouseName:
                  viewingInvoice.warehouses?.name_ar || viewingInvoice.warehouses?.name || null,
              }
            : null
        }
        party={{
          name:
            viewingInvoice?.customers?.name ||
            selected?.name ||
            (lang === "ar" ? "العميل" : "Customer"),
          phone: viewingInvoice?.customers?.phone || selected?.phone,
          roleLabel: lang === "ar" ? "العميل" : "Customer",
        }}
        items={viewingInvoiceLines.map((l) => ({
          id: l.id,
          name: l.products?.name || "—",
          name_ar: l.products?.name_ar,
          sku: l.products?.sku,
          quantity: l.entered_quantity ?? l.quantity,
          unit: (l as any).uom?.name_ar || (l as any).uom?.name || null,
          unitPrice: l.entered_unit_price ?? l.unit_price,
          total: l.total,
          line_type: l.line_type,
        }))}
        loadingItems={loadingInvoiceLines}
      />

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
        voucherKind={collectionKind}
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
