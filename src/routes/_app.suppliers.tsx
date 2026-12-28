import { buildSearchIndex, fuzzySearch } from "@/design/fuzzy";
import { PrimaryAction } from "@/components/ui/primary-action";
import { ModuleGuard } from "@/lib/modules";
import { createFileRoute, useNavigate, Outlet, useRouterState } from "@tanstack/react-router";
import { UserRound, CreditCard, DollarSign } from "lucide-react";
import {
  loadSupplierMovements,
  type SupplierMovement,
  type SupplierMovementsResult,
} from "@/lib/statements/adapters/supplier-movements";
import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  Plus,
  Pencil,
  Trash2,
  Wallet,
  Truck,
  Lock,
  Phone,
  Mail,
  FileText,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { Ltr } from "@/components/ltr-value";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { openWhatsAppGated } from "@/lib/communication/send-policy";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { supplierMessage } from "@/lib/whatsapp-templates";
import {
  SupplierFormDialog,
  isSystemCashSupplierName,
  type SupplierRecord,
} from "@/components/contacts/supplier-form-dialog";
import { SupplierPaymentVoucherDialog } from "@/components/suppliers/supplier-payment-voucher-dialog";
import {
  VortexMetricCard,
  VortexSupplierDetailsSheet,
  VortexInvoiceDetailsSheet,
} from "@/components/vortex-ui";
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
import { RecordsView, type RecordsViewMode } from "@/components/ui/records-view";
import { IconButton } from "@/components/ui/icon-button";
import { useBreakpoint } from "@/design/breakpoints";
import { useSuppliersRealtime } from "@/domains/customers/realtime/customers-realtime";
import { supplierKeys } from "@/lib/query-keys";
import { useDebtIndex } from "@/hooks/use-debts-overview";
import { toast } from "@/components/ui/sonner";
import { confirmAction } from "@/components/ui/confirm-host";

export const Route = createFileRoute("/_app/suppliers")({
  head: () => ({ meta: [{ title: "الموردون — فورتيكس ERP" }] }),
  component: SuppliersRouteContent,
});

function SuppliersRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== "/suppliers") return <Outlet />;
  return (
    <ModuleGuard moduleId="purchases">
      <SuppliersPage />
    </ModuleGuard>
  );
}

type Supplier = SupplierRecord & {
  balance: number;
  is_active: boolean;
  created_at: string;
};

type ViewMode = RecordsViewMode;
type FilterType = "all" | "payable" | "advance" | "active";

function SuppliersPage() {
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const qc = useQueryClient();
  const navigate = useNavigate();

  const [search, setSearch] = useState("");
  /* رصيد الدفتر لكل مورد (مصدر الحقيقة) لرسائل الحساب؛ المخزّن احتياطي فقط. */
  const { index: supplierLedgerIndex } = useDebtIndex("supplier");
  const supplierLedgerBalance = useCallback(
    (r: { id: string; balance?: number | string | null }) =>
      supplierLedgerIndex.get(r.id)?.ledgerBalance ?? Number(r.balance ?? 0),
    [supplierLedgerIndex],
  );
  const [filterType, setFilterType] = useState<FilterType>("all");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState<string>("name_asc");
  const [viewMode, setViewMode] = usePersistedViewMode("suppliers", "table");
  const [edit, setEdit] = useState<Partial<Supplier> | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
  const [paymentSupplier, setPaymentSupplier] = useState<Supplier | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [supplierActivity, setSupplierActivity] = useState<SupplierMovement[]>([]);
  const [movementsSummary, setMovementsSummary] = useState<SupplierMovementsResult | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityFilter, setActivityFilter] = useState<
    "all" | "purchases" | "payments" | "returns"
  >("all");

  /*
   * Column-header sorting for the classic table, kept separate from the
   * toolbar preset (`sortKey`). `filtered` decides precedence so a header
   * click always wins over a stale dropdown value.
   */
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";

  /*
   * The directory is loaded through the shared QueryClient (it used to be a
   * `useState` + manual `load()`), which is what lets sign-out drop it, lets
   * Realtime patch it, and lets a save/edit invalidate exactly this key
   * instead of re-reading whatever happens to be mounted.
   *
   * The read itself is unchanged: same table, same ordering, same 1000-row cap
   * that the previous `.limit(1000)` used.
   */
  const {
    data: rows = [],
    isLoading: loading,
    isFetching,
    error: loadError,
    refetch: load,
  } = useQuery({
    queryKey: supplierKeys.list(),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("suppliers")
        .select("*")
        .order("name")
        .limit(1000);
      if (error) throw error;
      /*
       * «مورد نقدي» شريك نظامي حقيقي (Essential Reference) تزرعه
       * seeds/01_system/09_essential_partners.sql — يظهر هنا كأي مورد لأن
       * النظام واحد: المشتريات الفورية المدفوعة حالاً تُسجَّل عليه فعلاً.
       * (ب1 في 05_خطة_التكامل_الشامل.md)
       */
      return (data ?? []) as Supplier[];
    },
    staleTime: 60_000,
  });

  /*
   * Live updates for the supplier ledger.
   *
   * `mode: "invalidate"` is deliberate: the rows here are the raw table rows,
   * but the screen sorts and filters them client-side and every row shows a
   * balance. Re-reading the key gives the authoritative list for one extra
   * request per burst, and a supplier row can never be displayed half-built.
   */
  // Centralized Suppliers Realtime subscription via RealtimeManager
  useSuppliersRealtime({ queryKey: supplierKeys.list() });

  const [viewingPurchaseInvoice, setViewingPurchaseInvoice] = useState<any | null>(null);
  const [viewingPurchaseLines, setViewingPurchaseLines] = useState<any[]>([]);
  const [loadingPurchaseLines, setLoadingPurchaseLines] = useState(false);

  async function handleOpenPurchaseInvoice(invoiceNumber: string) {
    try {
      const { data: inv, error } = await supabase
        .from("purchase_invoices")
        .select("*, suppliers(name, phone), warehouses(name, name_ar)")
        .eq("invoice_number", invoiceNumber)
        .maybeSingle();

      if (error || !inv) {
        toast.error(isRtl ? "تعذر العثور على فاتورة المشتريات" : "Purchase invoice not found");
        return;
      }

      setViewingPurchaseInvoice(inv);
      setLoadingPurchaseLines(true);
      const { data: lines } = await supabase
        .from("purchase_invoice_items")
        .select(
          "id,quantity,unit_cost,tax,total,products(name,name_ar,sku),uom:units!purchase_invoice_items_uom_id_fkey(name,name_ar)",
        )
        .eq("invoice_id", inv.id);

      setViewingPurchaseLines(lines ?? []);
    } catch {
      toast.error(isRtl ? "حدث خطأ أثناء تحميل تفاصيل الفاتورة" : "Error loading invoice");
    } finally {
      setLoadingPurchaseLines(false);
    }
  }

  const searchIndex = useMemo(
    () =>
      buildSearchIndex(rows, (r) => [r.name, r.phone, r.email, r.address, r.notes, r.tax_number]),
    [rows],
  );

  const searched = useMemo(() => {
    const q = search.trim();
    if (!q) return rows;
    return fuzzySearch(searchIndex, q, { threshold: 0.5, requireAll: true }).map((m) => m.item);
  }, [rows, search, searchIndex]);

  const filtered = useMemo(() => {
    let list = searched.filter((r) => {
      const bal = Number(r.balance);
      if (filterType === "payable" && bal <= 0) return false;
      if (filterType === "advance" && bal >= 0) return false;
      if (filterType === "active" && !r.is_active) return false;

      if (filters.is_active && String(r.is_active) !== filters.is_active) return false;
      if (filters.balance_type) {
        if (filters.balance_type === "payable" && bal <= 0) return false;
        if (filters.balance_type === "advance" && bal >= 0) return false;
        if (filters.balance_type === "zero" && bal !== 0) return false;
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

      // A column-header click (classic table) takes precedence over the preset.
      if (sort) {
        const dir = sort.direction === "asc" ? 1 : -1;
        switch (sort.key) {
          case "name":
            return (a.name ?? "").localeCompare(b.name ?? "", "ar") * dir;
          case "phone":
            return (a.phone ?? "").localeCompare(b.phone ?? "") * dir;
          case "email":
            return (a.email ?? "").localeCompare(b.email ?? "") * dir;
          case "balance":
            return (aBal - bBal) * dir;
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
          return (a.name ?? "").localeCompare(b.name ?? "", "ar");
        case "name_desc":
          return (b.name ?? "").localeCompare(a.name ?? "", "ar");
        case "balance_desc":
          return bBal - aBal;
        case "balance_asc":
          return aBal - bBal;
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

  // Balance summaries — payable (we owe) vs advance (prepaid) vs settled.
  const { totalPayable, totalAdvance, activeCount, payableCount } = useMemo(() => {
    let payable = 0;
    let advance = 0;
    let active = 0;
    let owed = 0;
    for (const r of rows) {
      const bal = Number(r.balance);
      if (bal > 0) {
        payable += bal;
        owed++;
      } else if (bal < 0) {
        advance += Math.abs(bal);
      }
      if (r.is_active) active++;
    }
    return {
      totalPayable: payable,
      totalAdvance: advance,
      activeCount: active,
      payableCount: owed,
    };
  }, [rows]);

  /*
   * Open the form for editing.
   *
   * Memoised on purpose: the card/list renderers receive it as a prop, and an
   * inline arrow here would change identity on every render — re-rendering
   * every visible card on each keystroke in the search box.
   */
  const openEdit = useCallback((supplier: Supplier) => setEdit(supplier), []);

  /*
   * The delete guard is a ref-like latch, not `deleting` alone: the state
   * update is asynchronous, so two fast clicks on the same row could both pass
   * the check before either had set it.
   */
  const remove = useCallback(
    async (id: string) => {
      if (deleting) return;
      const target = rows.find((s) => s.id === id);
      if (target && isSystemCashSupplierName(target.name)) {
        toast.error(
          lang === "ar"
            ? "لا يمكن حذف «المورد النقدي» — هذا حساب نظامي رسمي معتمد للمشتريات النقدية."
            : "Cannot delete Cash Supplier — this is an official system entity.",
        );
        return;
      }
      if (!(await confirmAction(t("suppliers.delete_confirm")))) return;
      setDeleting(id);
      try {
        const { error } = await supabase.from("suppliers").delete().eq("id", id);
        if (error) {
          toast.error(error.message);
          return;
        }
        toast.success(t("common.deleted"));
        // Only the supplier directory is affected — the lookups behind the
        // screen (warehouses, units, tax) must not be re-read for this.
        await qc.invalidateQueries({ queryKey: supplierKeys.all });
      } finally {
        setDeleting(null);
      }
    },
    [deleting, t, qc, rows, lang],
  );

  /* Stable per-row handlers so a card is not re-created on every parent render. */
  const removeRow = useCallback((id: string) => void remove(id), [remove]);

  const supplierFilterDefinitions: FilterDefinition[] = useMemo(
    () => [
      {
        key: "created_at",
        label: isRtl ? "تاريخ التسجيل" : "Registration Date",
        type: "date-range",
      },
      {
        key: "is_active",
        label: isRtl ? "حالة النشاط" : "Status",
        type: "select",
        options: [
          { value: "true", label: isRtl ? "نشط فقط" : "Active only" },
          { value: "false", label: isRtl ? "غير نشط فقط" : "Inactive only" },
        ],
      },
      {
        key: "balance_type",
        label: isRtl ? "حالة الرصيد" : "Balance Type",
        type: "select",
        options: [
          { value: "payable", label: isRtl ? "مستحق للمورد (له)" : "Payable (we owe)" },
          { value: "advance", label: isRtl ? "دفعة مقدمة (علينا)" : "Advance (prepaid)" },
          { value: "zero", label: isRtl ? "متزن (صفر)" : "Zero balance" },
        ],
      },
    ],
    [isRtl],
  );

  const supplierSortOptions: SortOption[] = useMemo(
    () => [
      { value: "name_asc", label: isRtl ? "الاسم (أ - ي)" : "Name (A - Z)" },
      { value: "name_desc", label: isRtl ? "الاسم (ي - أ)" : "Name (Z - A)" },
      { value: "balance_desc", label: isRtl ? "الأعلى رصيداً" : "Highest Balance" },
      { value: "balance_asc", label: isRtl ? "الأقل رصيداً" : "Lowest Balance" },
      { value: "date_desc", label: isRtl ? "الأحدث تسجيلاً" : "Newest Registered" },
      { value: "date_asc", label: isRtl ? "الأقدم تسجيلاً" : "Oldest Registered" },
    ],
    [isRtl],
  );

  // Status indicator (mirrors the customers "Mullak" signature colours).
  const getRecordIndicator = (supplier: Supplier) => {
    const bal = Number(supplier.balance);
    if (!supplier.is_active) {
      return {
        barClass: "bg-muted-foreground/40",
        label: isRtl ? "غير نشط" : "Inactive",
        toneClass: "bg-muted text-muted-foreground border-border",
      };
    }
    if (bal > 0) {
      return {
        barClass: "bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.3)]",
        label: isRtl ? "مستحق للمورد" : "Payable",
        toneClass: "bg-amber-500/10 text-amber-400 border-amber-500/20",
      };
    }
    if (bal < 0) {
      return {
        barClass: "bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.3)]",
        label: isRtl ? "دفعة مقدمة" : "Advance",
        toneClass: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
      };
    }
    return {
      barClass: "bg-primary shadow-[0_0_10px_rgba(59,130,246,0.3)]",
      label: isRtl ? "خالص" : "Settled",
      toneClass: "bg-primary/10 text-primary border-primary/20",
    };
  };

  const whatsAppFor = (r: Supplier) =>
    supplierMessage({
      name: r.name,
      balance: supplierLedgerBalance(r),
      lang,
    });

  const supplierNoticesDisabled = false; // الحالة تُحتسب داخل بوابة الإرسال الموحدة

  const goPayment = useCallback(
    (supplier: Supplier) => {
      if (isSystemCashSupplierName(supplier.name)) {
        toast.error(
          isRtl
            ? "لا يمكن إصدار سند صرف للمورد النقدي؛ معاملاته فورية ورصيده دائمًا صفر"
            : "Cannot issue payment voucher for cash supplier",
        );
        return;
      }
      setPaymentSupplier(supplier);
      setPaymentOpen(true);
    },
    [isRtl],
  );

  const goStatement = useCallback(
    (supplier: Supplier) => {
      void navigate({
        to: "/statements/supplier" as never,
        search: { entityId: supplier.id } as never,
      });
    },
    [navigate],
  );

  const openSupplier = useCallback(
    async (supplier: Supplier) => {
      setSelectedSupplier(supplier);
      setSupplierActivity([]);
      setMovementsSummary(null);
      setActivityFilter("all");
      setActivityLoading(true);
      try {
        const result = await loadSupplierMovements(supplier.id);
        setSupplierActivity(result.movements);
        setMovementsSummary(result);
      } catch (cause) {
        console.error("Failed to load supplier activity", cause);
        toast.error(isRtl ? "تعذر تحميل حركات المورد" : "Could not load supplier activity");
      } finally {
        setActivityLoading(false);
      }
    },
    [isRtl],
  );

  const supplierActivityTotals = useMemo(() => {
    const totalPurchases =
      movementsSummary?.totalPurchases ??
      supplierActivity
        .filter((entry) => entry.kind === "invoice")
        .reduce((sum, entry) => sum + entry.amount, 0);
    const totalPaid =
      movementsSummary?.totalPaid ??
      supplierActivity
        .filter((entry) => entry.kind === "payment")
        .reduce((sum, entry) => sum + entry.amount, 0);
    const totalRemaining =
      movementsSummary?.totalRemaining ??
      supplierActivity
        .filter((entry) => entry.kind === "invoice")
        .reduce((sum, entry) => sum + (entry.invoice?.remaining ?? 0), 0);
    const totalReturns =
      movementsSummary?.totalReturns ??
      supplierActivity
        .filter((entry) => entry.kind === "return")
        .reduce((sum, entry) => sum + entry.amount, 0);

    return {
      purchases: totalPurchases,
      payments: totalPaid,
      remaining: totalRemaining,
      returns: totalReturns,
    };
  }, [supplierActivity, movementsSummary]);

  /*
   * Classic table columns.
   *
   * Same contract as the products/customers tables: each column is
   * independently sortable on its *displayed* value, values stay on one line
   * and truncate, and money is rendered through `<Ltr>` so a number never gets
   * mangled by bidi reordering inside an RTL layout.
   */
  const columns = useMemo<DataTableColumn<Supplier>[]>(() => {
    return [
      {
        key: "name",
        header: t("common.name"),
        sortable: true,
        width: "w-[260px]",
        sortValue: (r) => r.name ?? "",
        cell: (r) => {
          const meta = getRecordIndicator(r);
          return (
            <div className="flex items-center gap-3 py-0.5">
              <span aria-hidden className={`h-9 w-1.5 shrink-0 rounded-full ${meta.barClass}`} />
              <PartyAvatar name={r.name} className="size-9 text-xs font-bold shadow-xs shrink-0" />
              <div className="min-w-0">
                <span className="block truncate text-xs font-bold text-foreground">
                  {r.name || "—"}
                </span>
                {r.address && (
                  <span className="block truncate text-[10px] text-muted-foreground">
                    {r.address}
                  </span>
                )}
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
            <div className="flex items-center gap-1.5">
              {/* الرقم نفسه LTR، لكن الخلية تبقى بمحاذاة اليمين كبقية الأعمدة. */}
              <span className="truncate font-mono text-xs text-muted-foreground" dir="ltr">
                {toSystemDigits(r.phone)}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openWhatsAppGated({
                    phone: r.phone,
                    message: whatsAppFor(r),
                    eventKey: "supplier_notice",
                  });
                }}
                className="shrink-0 rounded-full p-1 text-emerald-400 transition hover:bg-emerald-500/10 hover:text-emerald-300"
                title={
                  lang === "ar"
                    ? supplierNoticesDisabled
                      ? "تم إيقاف إشعارات الموردين من إعدادات المراسلات"
                      : "مراسلة واتساب"
                    : supplierNoticesDisabled
                      ? "Supplier notices are disabled in settings"
                      : "WhatsApp"
                }
              >
                <WhatsAppIcon className="size-3.5" />
              </button>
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
        width: "w-[140px]",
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
              ariaLabel={isRtl ? "الملف الشخصي" : "Profile"}
              icon={<UserRound />}
              round
              onClick={(event) => {
                event.stopPropagation();
                navigate({ to: "/suppliers/$supplierId", params: { supplierId: r.id } });
              }}
            />
            {!isSystemCashSupplierName(r.name) && (
              <IconButton
                size="sm"
                variant="outline"
                tooltip
                ariaLabel={isRtl ? "سند صرف دفعة" : "Issue payment voucher"}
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
              ariaLabel={isRtl ? "كشف حساب" : "Statement"}
              icon={<FileText />}
              round
              onClick={(event) => {
                event.stopPropagation();
                goStatement(r);
              }}
            />
            {isSystemCashSupplierName(r.name) ? (
              <span
                title={
                  isRtl
                    ? "مورد نظامي رسمي (نقدي) — محمي من التعديل والحذف"
                    : "Official system supplier (Cash) — protected"
                }
                className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] font-bold text-amber-700 dark:text-amber-300"
              >
                <Lock className="size-3" />
                {isRtl ? "مورد رسمي" : "Official"}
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, isRtl, lang, deleting, goPayment, goStatement, supplierLedgerBalance]);

  return (
    <div className="space-y-5 pb-12">
      <PageHeader title={t("suppliers.title")} subtitle={t("suppliers.subtitle")} />

      {/* ─── Standard VORTEX KPI Metric Cards (2 on Mobile, 4 on Desktop) ─── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <VortexMetricCard
          title={isRtl ? "إجمالي الموردين" : "Total Suppliers"}
          value={rows.length}
          type="count"
          currency=""
          subtitle={`${toSystemDigits(activeCount.toString())} ${isRtl ? "مورد نشط" : "active"}`}
          icon={<Truck className="size-4 text-primary" />}
          tone="default"
        />
        <VortexMetricCard
          title={isRtl ? "المبالغ المستحقة لهم" : "Payables (Owed)"}
          value={totalPayable}
          type="currency"
          subtitle={`${toSystemDigits(payableCount.toString())} ${isRtl ? "مورد له مبالغ" : "with balance"}`}
          icon={<Wallet className="size-4 text-amber-500" />}
          tone="warning"
        />
        <VortexMetricCard
          title={isRtl ? "الدفعات المقدمة" : "Advances Paid"}
          value={totalAdvance}
          type="currency"
          subtitle={isRtl ? "مبالغ مدفوعة مقدماً" : "prepaid to vendors"}
          icon={<CreditCard className="size-4 text-emerald-500" />}
          tone="success"
        />
        <VortexMetricCard
          title={isRtl ? "صافي الموقف" : "Net Position"}
          value={totalPayable - totalAdvance}
          type="currency"
          subtitle={isRtl ? "الرصيد الصافي للدفتر" : "Net ledger position"}
          icon={<DollarSign className="size-4 text-sky-500" />}
          tone={totalPayable - totalAdvance >= 0 ? "warning" : "success"}
        />
      </div>

      {/* ─── Standard VORTEX TableToolbar: Search + Filters + Sort + View T */}
      <RecordsView<Supplier>
        toolbar={
          <TableToolbar
            sticky={false}
            lang={lang}
            search={{
              value: search,
              onValueChange: setSearch,
              placeholder:
                lang === "ar"
                  ? "ابحث بالاسم، رقم الهاتف، البريد أو العنوان..."
                  : "Search by name, phone, email, address…",
              resultCount: filtered.length,
              loading: isFetching && !loading,
            }}
            filters={{
              definitions: supplierFilterDefinitions,
              values: filters,
              onValueChange: setFilters,
            }}
            sort={{
              options: supplierSortOptions,
              value: sortKey,
              onValueChange: (value) => {
                setSortKey(value);
                // A preset replaces whatever the table header had selected.
                setSort(null);
              },
              label: isRtl ? "ترتيب" : "Sort",
            }}
            viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
            action={
              <PrimaryAction
                label={t("suppliers.new")}
                icon={<Plus />}

                onClick={() => setEdit({})}
              />
            }
          >
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-x-none">
              {[
                {
                  id: "all",
                  label: isRtl ? "الكل" : "All",
                  count: rows.length,
                  active: "border-primary bg-primary text-primary-foreground",
                  idle: "border-border/70 bg-surface/70 text-muted-foreground hover:bg-primary/10 hover:text-primary",
                  badge: "bg-primary/10 text-primary",
                },
                {
                  id: "payable",
                  label: isRtl ? "مستحق لهم" : "Payable",
                  count: payableCount,
                  active: "border-amber-600 bg-amber-600 text-white",
                  idle: "border-amber-500/25 bg-amber-500/5 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300",
                  badge: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                },
                {
                  id: "advance",
                  label: isRtl ? "دفعات مقدمة" : "Advance",
                  active: "border-emerald-600 bg-emerald-600 text-white",
                  idle: "border-emerald-500/25 bg-emerald-500/5 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300",
                  badge: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                },
                {
                  id: "active",
                  label: isRtl ? "النشطين" : "Active",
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
                      {toSystemDigits(f.count.toString())}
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
        refreshing={isFetching && !loading}
        error={loadError}
        onRetry={() => void load()}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        onRowClick={(supplier) => void openSupplier(supplier)}
        minWidth={1260}
        horizontalScroll={tableUsesHorizontalScroll}
        renderCard={(r, i) => (
          <SupplierCard
            supplier={r}
            index={i}
            isRtl={isRtl}
            meta={getRecordIndicator(r)}
            moneyOf={money}
            onEdit={openEdit}
            onPayment={goPayment}
            onStatement={goStatement}
            onOpen={openSupplier}
            onProfile={(sup) =>
              navigate({ to: "/suppliers/$supplierId", params: { supplierId: sup.id } })
            }
          />
        )}
        renderListRow={(r) => (
          <SupplierListRow
            supplier={r}
            isRtl={isRtl}
            meta={getRecordIndicator(r)}
            moneyOf={money}
            onEdit={openEdit}
            onPayment={goPayment}
            onStatement={goStatement}
            onOpen={openSupplier}
            onProfile={(sup) =>
              navigate({ to: "/suppliers/$supplierId", params: { supplierId: sup.id } })
            }
          />
        )}
        empty={{
          icon: <Building2 />,
          title: isRtl ? "لا توجد سجلات مطابقة" : "No matching suppliers",
          description: search
            ? isRtl
              ? `لا توجد نتائج تطابق "${search}". جرب البحث بكلمة أخرى.`
              : `No results found for "${search}".`
            : isRtl
              ? "ابدأ بتسجيل المورد الأول لمتابعة المشتريات والأرصدة."
              : "Register your first supplier to start tracking purchases and balances.",
          action: (
            <Button size="sm" icon={<Plus />} onClick={() => setEdit({})}>
              {t("suppliers.new")}
            </Button>
          ),
        }}
      />

      <VortexSupplierDetailsSheet
        open={selectedSupplier !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setSelectedSupplier(null);
        }}
        supplier={selectedSupplier}
        balance={selectedSupplier ? supplierLedgerBalance(selectedSupplier) : 0}
        activity={supplierActivity}
        loadingActivity={activityLoading}
        totals={supplierActivityTotals}
        onPayment={
          selectedSupplier && !isSystemCashSupplierName(selectedSupplier.name)
            ? () => goPayment(selectedSupplier)
            : undefined
        }
        onStatement={() => {
          if (selectedSupplier) {
            void navigate({
              to: "/statements/supplier" as never,
              search: { entityId: selectedSupplier.id } as never,
            });
          }
        }}
        onLedger={() => {
          if (selectedSupplier) {
            void navigate({
              to: "/statements/supplier" as never,
              search: { entityId: selectedSupplier.id } as never,
            });
          }
        }}
        onNewPurchase={() => {
          if (selectedSupplier) {
            void navigate({
              to: "/purchase-invoice" as never,
              search: { supplierId: selectedSupplier.id } as never,
            });
          }
        }}
        onViewProfile={() => {
          if (selectedSupplier) {
            const targetId = selectedSupplier.id;
            setSelectedSupplier(null);
            void navigate({
              to: "/suppliers/$supplierId" as never,
              params: { supplierId: targetId } as never,
            });
          }
        }}
        onEdit={() => {
          if (selectedSupplier) {
            const current = selectedSupplier;
            setSelectedSupplier(null);
            setEdit(current);
          }
        }}
        onOpenInvoice={(ref) => {
          void handleOpenPurchaseInvoice(ref);
        }}
      />

      <VortexInvoiceDetailsSheet
        open={Boolean(viewingPurchaseInvoice)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setViewingPurchaseInvoice(null);
        }}
        type="purchase"
        invoice={
          viewingPurchaseInvoice
            ? {
                id: viewingPurchaseInvoice.id,
                invoice_number: viewingPurchaseInvoice.invoice_number,
                created_at: viewingPurchaseInvoice.created_at,
                status: viewingPurchaseInvoice.status,
                subtotal: viewingPurchaseInvoice.subtotal,
                discount: viewingPurchaseInvoice.discount,
                tax: viewingPurchaseInvoice.tax,
                total: viewingPurchaseInvoice.total,
                paid: viewingPurchaseInvoice.paid,
                payment_method: viewingPurchaseInvoice.payment_method,
                note: viewingPurchaseInvoice.note,
                warehouseName:
                  viewingPurchaseInvoice.warehouses?.name_ar ||
                  viewingPurchaseInvoice.warehouses?.name ||
                  null,
              }
            : null
        }
        party={{
          name:
            viewingPurchaseInvoice?.suppliers?.name ||
            selectedSupplier?.name ||
            (isRtl ? "المورد" : "Supplier"),
          phone: viewingPurchaseInvoice?.suppliers?.phone || selectedSupplier?.phone,
          roleLabel: isRtl ? "المورد" : "Supplier",
        }}
        items={viewingPurchaseLines.map((l) => ({
          id: l.id,
          name: l.products?.name || "—",
          name_ar: l.products?.name_ar,
          sku: l.products?.sku,
          quantity: l.quantity,
          unit: (l as any).uom?.name_ar || (l as any).uom?.name || null,
          unitPrice: l.unit_cost,
          total: l.total,
        }))}
        loadingItems={loadingPurchaseLines}
      />

      <SupplierFormDialog
        open={edit !== null}
        initial={edit}
        onClose={() => setEdit(null)}
        onSavedComplete={() => void load()}
      />

      <SupplierPaymentVoucherDialog
        open={paymentOpen}
        onOpenChange={setPaymentOpen}
        supplier={paymentSupplier}
        suppliers={rows}
        onSuccess={() => {
          void load();
          if (selectedSupplier) void openSupplier(selectedSupplier);
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Supplier renderers                                                 */
/*                                                                     */
/*  These own the supplier's own fields, wording and permissions. The   */
/*  shared `RecordsView` only provides the grid/rows, the interaction   */
/*  contract and the states — it never learns what `balance` means.     */
/* ------------------------------------------------------------------ */

interface SupplierIndicator {
  barClass: string;
  label: string;
  toneClass: string;
}

interface SupplierRendererProps {
  supplier: Supplier;
  index?: number;
  isRtl: boolean;
  meta: SupplierIndicator;
  moneyOf: (value: number) => string;
  onEdit: (supplier: Supplier) => void;
  onPayment: (supplier: Supplier) => void;
  onStatement: (supplier: Supplier) => void;
  onOpen: (supplier: Supplier) => void;
  onProfile?: (supplier: Supplier) => void;
}

/** Balance phrasing + colour, shared by both presentations. */
function balanceTone(balance: number): string {
  if (balance > 0) return "text-amber-400";
  if (balance < 0) return "text-emerald-400";
  return "text-muted-foreground";
}

function balanceLabel(balance: number, isRtl: boolean, suffix = false): string {
  const colon = suffix ? ":" : "";
  if (balance > 0) return (isRtl ? "مستحق له" : "Payable") + colon;
  if (balance < 0) return (isRtl ? "دفعة مقدمة" : "Advance") + colon;
  return (isRtl ? "الرصيد" : "Balance") + colon;
}

function SupplierCard({
  supplier: r,
  index = 0,
  isRtl,
  meta,
  moneyOf,
  onPayment,
  onOpen,
  onProfile,
}: SupplierRendererProps) {
  const bal = Number(r.balance);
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
      aria-label={isRtl ? `عرض تفاصيل المورد ${r.name}` : `View ${r.name} details`}
      onClick={() => onOpen(r)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(r);
        }
      }}
      style={{ animationDelay: `${index * 30}ms` }}
      className={`card-mullak group relative overflow-hidden rounded-2xl p-3 sm:p-4.5 flex h-full min-w-0 flex-col justify-between cursor-pointer border border-border/80 transition-all duration-200 hover:shadow-md animate-in fade-in slide-in-from-bottom-2 ${accentClass}`}
    >
      {/* Top Badges Row — matches Customers card silhouette */}
      <div className="flex items-center justify-between gap-1.5 mb-2">
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] sm:text-[11px] font-bold ${meta.toneClass}`}
        >
          <span className={`size-1.5 rounded-full ${meta.barClass}`} />
          {meta.label}
        </span>

        <span
          className={`size-2 shrink-0 rounded-full ${
            r.is_active ? "bg-emerald-500 ring-2 ring-emerald-500/20" : "bg-muted-foreground/40"
          }`}
          title={r.is_active ? (isRtl ? "نشط" : "Active") : isRtl ? "غير نشط" : "Inactive"}
        />
      </div>

      {/* Supplier Name */}
      <div className="mb-2 flex min-w-0 items-center gap-2">
        <PartyAvatar name={r.name} className="size-9 shrink-0 text-xs" />
        <h4
          className="min-w-0 font-bold text-foreground text-xs sm:text-sm leading-snug line-clamp-2 group-hover:text-primary transition-colors"
          dir={isRtl ? "rtl" : "ltr"}
        >
          {r.name || "—"}
        </h4>
      </div>

      {/* Attribute Pills: Phone */}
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
      </div>

      {/* Balance & Action Row — matches Customers card footer */}
      <div
        className="pt-2 border-t border-border/60 flex items-center justify-between gap-1.5 mt-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0">
          <p className="text-[9px] sm:text-[10px] text-muted-foreground font-medium">
            {balanceLabel(bal, isRtl)}
          </p>
          <p
            className={`font-mono font-bold text-sm sm:text-base tracking-tight truncate ${
              bal > 0 ? "text-amber-400" : bal < 0 ? "text-emerald-400" : "text-foreground"
            }`}
          >
            <Ltr>{moneyOf(bal)}</Ltr>
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {onProfile && (
            <IconButton
              size="sm"
              variant="outline"
              tooltip
              ariaLabel={isRtl ? "الملف الشخصي" : "Profile"}
              icon={<UserRound className="size-3.5" />}
              round
              onClick={(event) => {
                event.stopPropagation();
                onProfile(r);
              }}
            />
          )}
          {!isSystemCashSupplierName(r.name) && (
            <IconButton
              size="sm"
              variant="outline"
              tooltip
              ariaLabel={isRtl ? "سند صرف دفعة" : "Issue payment voucher"}
              icon={<Wallet className="size-3.5" />}
              round
              onClick={(event) => {
                event.stopPropagation();
                onPayment(r);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function SupplierListRow({
  supplier: r,
  isRtl,
  meta,
  moneyOf,
  onEdit,
  onPayment,
  onStatement,
  onOpen,
  onProfile,
}: SupplierRendererProps) {
  const bal = Number(r.balance);

  return (
    <div
      onClick={() => onOpen(r)}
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
              {r.name || "—"}
            </h4>
            <span
              className={`rounded-full px-2 py-0.5 text-[9px] font-bold border shrink-0 ${meta.toneClass}`}
            >
              {meta.label}
            </span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            {r.phone && (
              <span className="flex items-center gap-1 truncate font-mono text-[11px]" dir="ltr">
                <Phone className="size-3 shrink-0 text-muted-foreground" />
                <span className="truncate">{toSystemDigits(r.phone)}</span>
              </span>
            )}
            {r.email && (
              <span className="flex max-w-[150px] items-center gap-1 truncate text-[11px]">
                <Mail className="size-3 shrink-0 text-muted-foreground" />
                <span className="truncate">{r.email}</span>
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-4 border-t pt-2 border-border/50 sm:justify-end sm:border-t-0 sm:pt-0 shrink-0">
        <div className="text-start sm:text-end">
          <span className="block text-[10px] text-muted-foreground">
            {balanceLabel(bal, isRtl, true)}
          </span>
          <span
            className={`font-mono text-sm sm:text-base font-bold tracking-tight ${balanceTone(bal)}`}
          >
            <Ltr>{moneyOf(bal)}</Ltr>
          </span>
        </div>

        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          {!isSystemCashSupplierName(r.name) && (
            <button
              type="button"
              onClick={() => onPayment(r)}
              title={isRtl ? "سند صرف دفعة" : "Issue payment voucher"}
              className="flex h-8 items-center gap-1 rounded-lg border border-primary/20 bg-primary/10 px-2.5 text-xs font-semibold text-primary transition hover:bg-primary hover:text-primary-foreground active:scale-95"
            >
              <Wallet className="size-3.5" />
              <span className="hidden md:inline">{isRtl ? "صرف" : "Pay"}</span>
            </button>
          )}
          {onProfile && (
            <button
              type="button"
              onClick={() => onProfile(r)}
              title={isRtl ? "الملف الشخصي" : "Profile"}
              className="grid size-8 place-items-center rounded-lg border border-border bg-surface text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
            >
              <UserRound className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onStatement(r)}
            title={isRtl ? "كشف حساب" : "Statement"}
            className="grid size-8 place-items-center rounded-lg border border-border bg-surface text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
          >
            <FileText className="size-3.5" />
          </button>
          {isSystemCashSupplierName(r.name) ? (
            <span
              title={
                isRtl
                  ? "مورد نظامي رسمي (نقدي) — محمي من التعديل والحذف"
                  : "Official system supplier (Cash) — protected"
              }
              className="grid size-8 place-items-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
            >
              <Lock className="size-3.5" />
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onEdit(r)}
              title={isRtl ? "تعديل" : "Edit"}
              className="grid size-8 place-items-center rounded-lg border border-border bg-surface text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
            >
              <Pencil className="size-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
