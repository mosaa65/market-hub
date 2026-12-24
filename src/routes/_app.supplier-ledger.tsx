import { ModuleGuard } from "@/lib/modules";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/page-header";
import type { Supplier, LedgerMovement, PaymentVoucher } from "@/lib/records/supplier-ledger-types";
import { PartyPicker, type PartyOption } from "@/components/commerce/party-picker";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import {
  SUPPLIER_LEDGER_COLUMNS,
  SUPPLIER_LEDGER_COLUMN_DEFINITIONS,
  SUPPLIER_VOUCHER_COLUMNS,
  SUPPLIER_VOUCHER_COLUMN_DEFINITIONS,
  createSupplierLedgerColumns,
  createSupplierVoucherColumns,
  type SupplierLedgerRenderers,
} from "@/lib/records/supplier-ledger-columns";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { supplierStatementFn } from "@/functions/reports/accounting-reads";
import { money } from "@/lib/format";
import { formatFormalDate } from "@/lib/format-preferences";
import { VortexDateBadge } from "@/components/vortex-ui";
import { SupplierPaymentVoucherDialog } from "@/components/suppliers/supplier-payment-voucher-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BookOpen, Plus, Loader2, Receipt, User, RefreshCw } from "lucide-react";
import { defaultAccountName } from "@/lib/payments/payment-methods";
import { toast } from "@/components/ui/sonner";

export const Route = createFileRoute("/_app/supplier-ledger")({
  head: () => ({
    meta: [{ title: "دفتر أستاذ الموردين وسندات الصرف — Vortex ERP" }],
  }),
  component: () => (
    <ModuleGuard moduleId="advanced_accounting">
      <SupplierLedgerPage />
    </ModuleGuard>
  ),
});

function SupplierLedgerPage() {
  const { dir } = useI18n();
  const isRtl = dir === "rtl";
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>("");
  const [movements, setMovements] = useState<LedgerMovement[]>([]);
  const [openingBalance, setOpeningBalance] = useState<number>(0);
  const [recentVouchers, setRecentVouchers] = useState<PaymentVoucher[]>([]);
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [voucherSearch, setVoucherSearch] = useState("");
  const ledgerColumns = useColumnVisibility("supplier-ledger", SUPPLIER_LEDGER_COLUMNS);
  const voucherColumns = useColumnVisibility("supplier-ledger-vouchers", SUPPLIER_VOUCHER_COLUMNS);
  const [loading, setLoading] = useState(false);
  const [loadingMovements, setLoadingMovements] = useState(false);
  const statementReqIdRef = useRef(0);
  const [ledgerSort, setLedgerSort] = useState<{ key: string; direction: "asc" | "desc" } | null>({
    key: "occurred_at",
    direction: "desc",
  });
  const [voucherSort, setVoucherSort] = useState<{ key: string; direction: "asc" | "desc" } | null>(
    { key: "payment_date", direction: "desc" },
  );
  // رسائل العمليات تمر عبر محرك الإشعارات الموحد بدل لافتة داخل الصفحة.
  const setActionMessage = useCallback(
    (message: { type: "success" | "error"; text: string } | null) => {
      if (!message) return;
      if (message.type === "success") toast.success(message.text);
      else toast.error(message.text);
    },
    [],
  );
  // يجب تعريف getEntryBadge قبل columnRenderers لأن useMemo يستدعيها أثناء الرندر الأول.
  const getEntryBadge = (type: string) => {
    switch (type) {
      case "PURCHASE_INVOICE":
        return (
          <Badge
            variant="outline"
            className="bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30 font-semibold px-2.5 py-0.5 rounded-full"
          >
            فاتورة مشتريات
          </Badge>
        );
      case "PAYMENT":
        return (
          <Badge variant="default" className="bg-emerald-600 text-white">
            سند صرف / سداد
          </Badge>
        );
      case "PURCHASE_RETURN":
        return (
          <Badge variant="secondary" className="border-amber-500 text-amber-700">
            مرتجع مشتريات
          </Badge>
        );
      case "OPENING_BALANCE":
        return <Badge variant="outline">رصيد افتتاحي</Badge>;
      default:
        return <Badge variant="outline">{type}</Badge>;
    }
  };

  const columnRenderers = useMemo<SupplierLedgerRenderers>(
    () => ({
      getEntryBadge,
      money,
      formatDate: (date, rtl) => formatFormalDate(date, { isRtl: rtl }),
      dateBadge: (date) => <VortexDateBadge date={date} variant="subtle" size="sm" />,
      paymentMethodBadge: (method) => (
        <Badge variant="outline" className="text-xs">
          {method}
        </Badge>
      ),
      accountName: (code) => defaultAccountName(code, isRtl ? "ar" : "en"),
    }),
    [isRtl],
  );

  // Filters
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);

  // Read URL query params on initial mount
  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const urlSupplierId = sp.get("supplierId");
      if (urlSupplierId) {
        setSelectedSupplierId(urlSupplierId);
        if (sp.get("action") === "payment") {
          setPaymentDialogOpen(true);
        }
      }
    }
  }, []);

  // 1. Fetch Suppliers
  const fetchSuppliers = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("suppliers")
        .select("id, name, phone, balance")
        .order("name");

      if (error) throw error;
      const list = (data || []).map((s) => ({
        id: s.id,
        name: s.name,
        phone: s.phone,
        balance: Number(s.balance) || 0,
      }));
      setSuppliers(list);
      if (list.length > 0 && !selectedSupplierId) {
        const urlSupplierId =
          typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("supplierId")
            : null;
        if (urlSupplierId && list.some((s) => s.id === urlSupplierId)) {
          setSelectedSupplierId(urlSupplierId);
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setActionMessage({
        type: "error",
        text: `فشل تحميل قائمة الموردين: ${msg}`,
      });
    } finally {
      setLoading(false);
    }
  }, [selectedSupplierId, setActionMessage]);

  // 2. Fetch Recent Vouchers
  const fetchRecentVouchers = useCallback(async () => {
    try {
      const { data, error } = await (supabase as any)
        .from("supplier_payments")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(20);

      if (error) {
        setActionMessage({
          type: "error",
          text: `فشل تحميل سندات الصرف الأخيرة: ${error.message}`,
        });
        return;
      }
      if (data) {
        setRecentVouchers(data);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setActionMessage({
        type: "error",
        text: `فشل تحميل سندات الصرف الأخيرة: ${msg}`,
      });
    }
  }, [setActionMessage]);

  // 3. Fetch Supplier Ledger Statement (مع حارس منع استبدال بيانات مورد بآخر)
  const fetchStatement = useCallback(
    async (supplierId: string, options?: { silent?: boolean }) => {
      const reqId = ++statementReqIdRef.current;
      if (!supplierId) {
        setMovements([]);
        setOpeningBalance(0);
        setLoadingMovements(false);
        return;
      }
      // التحديث اللحظي يبقي الكشف الحالي ظاهراً حتى تصل النسخة الجديدة.
      if (!options?.silent) {
        setMovements([]);
        setOpeningBalance(0);
        setLoadingMovements(true);
      }
      try {
        // كشف المورد عبر الباك اند (get_supplier_statement المنقولة — المرحلة 12).
        const data = await supplierStatementFn({
          data: {
            supplierId,
            startDate: startDate || null,
            endDate: endDate || null,
          },
        });
        if (reqId !== statementReqIdRef.current) return;
        const rows = (data || []).map((r: any) => ({
          id: r.id,
          occurred_at: r.occurred_at,
          entry_type: r.entry_type,
          debit: Number(r.debit ?? 0) || 0,
          credit: Number(r.credit ?? 0) || 0,
          running_balance: Number(r.running_balance ?? 0) || 0,
          reference_type: r.reference_type,
          reference_id: r.reference_id,
          due_date: r.due_date,
          note: r.note,
        }));
        const firstRaw = (data || [])[0] as any;
        const derivedOpening =
          firstRaw && firstRaw.opening_balance != null
            ? Number(firstRaw.opening_balance)
            : rows.length > 0 && startDate
              ? rows[0].running_balance - (rows[0].credit - rows[0].debit)
              : 0;
        setOpeningBalance(Math.round((derivedOpening + Number.EPSILON) * 100) / 100);
        setMovements(rows);
      } catch (err: unknown) {
        if (reqId !== statementReqIdRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        setActionMessage({
          type: "error",
          text: `فشل جلب كشف حساب المورد: ${msg}`,
        });
      } finally {
        if (reqId === statementReqIdRef.current) {
          setLoadingMovements(false);
        }
      }
    },
    [startDate, endDate, setActionMessage],
  );

  useEffect(() => {
    fetchSuppliers();
    fetchRecentVouchers();
  }, [fetchSuppliers, fetchRecentVouchers]);

  // تحديث لحظي: حركات حساب المورد وسندات الصرف وأرصدة الموردين.
  useRealtimeRefresh("supplier-ledger", ["supplier_ledger", "supplier_payments"], () => {
    void fetchRecentVouchers();
    if (selectedSupplierId) void fetchStatement(selectedSupplierId, { silent: true });
  });
  useRealtimeRefresh("supplier-ledger", ["suppliers"], () => {
    void fetchSuppliers();
  });

  useEffect(() => {
    if (selectedSupplierId) {
      fetchStatement(selectedSupplierId);
    } else {
      statementReqIdRef.current += 1;
      setMovements([]);
      setOpeningBalance(0);
    }
  }, [selectedSupplierId, fetchStatement]);

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === selectedSupplierId),
    [suppliers, selectedSupplierId],
  );
  const partyOptions = useMemo<PartyOption[]>(
    () =>
      suppliers.map((supplier) => ({
        id: supplier.id,
        name: supplier.name,
        phone: supplier.phone,
        balance: supplier.balance,
      })),
    [suppliers],
  );
  const filteredMovements = useMemo(() => {
    const query = ledgerSearch.trim().toLocaleLowerCase();
    return query
      ? movements.filter((movement) =>
          [movement.note, movement.entry_type, movement.reference_id, movement.reference_type]
            .filter(Boolean)
            .some((value) => String(value).toLocaleLowerCase().includes(query)),
        )
      : movements;
  }, [movements, ledgerSearch]);
  const filteredVouchers = useMemo(() => {
    const query = voucherSearch.trim().toLocaleLowerCase();
    return query
      ? recentVouchers.filter((voucher) => {
          const supplierName = suppliers.find(
            (supplier) => supplier.id === voucher.supplier_id,
          )?.name;
          return [
            voucher.voucher_number,
            supplierName,
            voucher.payment_method,
            voucher.account_code,
            voucher.notes,
          ]
            .filter(Boolean)
            .some((value) => String(value).toLocaleLowerCase().includes(query));
        })
      : recentVouchers;
  }, [recentVouchers, suppliers, voucherSearch]);

  // Summary figures
  const totalDebits = useMemo(() => movements.reduce((acc, m) => acc + m.debit, 0), [movements]);
  const totalCredits = useMemo(() => movements.reduce((acc, m) => acc + m.credit, 0), [movements]);

  const dialogSupplier = useMemo(
    () =>
      selectedSupplier
        ? {
            id: selectedSupplier.id,
            name: selectedSupplier.name,
            phone: selectedSupplier.phone,
            balance: Number(selectedSupplier.balance) || 0,
          }
        : null,
    [selectedSupplier],
  );

  const dialogSuppliers = useMemo(
    () =>
      suppliers.map((sup) => ({
        id: sup.id,
        name: sup.name,
        phone: sup.phone,
        balance: Number(sup.balance) || 0,
      })),
    [suppliers],
  );
  const ledgerColumnRenderers = useMemo(
    () => createSupplierLedgerColumns(isRtl, columnRenderers),
    [columnRenderers, isRtl],
  );
  const voucherColumnRenderers = useMemo(
    () => createSupplierVoucherColumns(isRtl, columnRenderers, suppliers),
    [columnRenderers, isRtl, suppliers],
  );
  const visibleLedgerColumns = useMemo(
    () => ledgerColumnRenderers.filter((column) => ledgerColumns.visibility[column.key]),
    [ledgerColumnRenderers, ledgerColumns.visibility],
  );
  const visibleVoucherColumns = useMemo(
    () => voucherColumnRenderers.filter((column) => voucherColumns.visibility[column.key]),
    [voucherColumnRenderers, voucherColumns.visibility],
  );
  const ledgerColumnDefinitions = SUPPLIER_LEDGER_COLUMN_DEFINITIONS;
  const voucherColumnDefinitions = SUPPLIER_VOUCHER_COLUMN_DEFINITIONS;

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto" dir={isRtl ? "rtl" : "ltr"}>
      <PageHeader
        title="دفتر أستاذ الموردين وسندات الصرف"
        subtitle="كشف حساب تفصيلي لكل مورد، وسندات الصرف النقدية والبنكية مع الترحيل المحاسبي الذري المزدوج (Dr 2111 / Cr 1101/1111)."
        actions={
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                fetchSuppliers();
                fetchRecentVouchers();
                if (selectedSupplierId) fetchStatement(selectedSupplierId);
              }}
              disabled={loading}
            >
              <RefreshCw className={`h-4 w-4 ml-1.5 ${loading ? "animate-spin" : ""}`} />
              تحديث
            </Button>
            <Button
              size="sm"
              onClick={() => setPaymentDialogOpen(true)}
              disabled={suppliers.length === 0}
              className="bg-emerald-600 hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4 ml-1.5" />
              سند صرف مورد جديد
            </Button>
          </div>
        }
      />

      {/* Supplier Selector & Summary Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <Card className="shadow-sm md:col-span-1">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <User className="size-4 text-primary" />
              اختيار المورد
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <PartyPicker
              kind="supplier"
              options={partyOptions}
              value={selectedSupplierId}
              onChange={setSelectedSupplierId}
              lang={isRtl ? "ar" : "en"}
              label="المورد"
              emptyLabel="اختر المورد..."
              className="w-full"
            />
            {selectedSupplier && (
              <div className="text-xs space-y-1 bg-muted/40 p-2.5 rounded border">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">الهاتف:</span>
                  <span className="font-mono">{selectedSupplier.phone || "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">الرصيد الدفتري:</span>
                  <span className="font-bold text-primary">{money(selectedSupplier.balance)}</span>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Current Balance Card */}
        <Card className="shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs text-muted-foreground">
              الرصيد المستحق الحالي للمورد
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-primary">
              {money(selectedSupplier?.balance || 0)}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              الالتزام القائم في ذمم الموردين (حساب 2111)
            </p>
          </CardContent>
        </Card>

        {/* Total Invoices (Credits) */}
        <Card className="shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs text-muted-foreground">
              إجمالي فواتير التوريد (دائن)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-blue-600">{money(totalCredits)}</div>
            <p className="text-xs text-muted-foreground mt-1">
              إجمالي المشتريات المفوترة خلال الفترة
            </p>
          </CardContent>
        </Card>

        {/* Total Payments (Debits) */}
        <Card className="shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs text-muted-foreground">
              إجمالي المدفوعات والمرتجعات (مدين)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-emerald-600">{money(totalDebits)}</div>
            <p className="text-xs text-muted-foreground mt-1">
              إجمالي سندات الصرف والمرتجعات المسجلة
            </p>
          </CardContent>
        </Card>
      </div>

      {/* مرشحات الفترة متجاوبة وتظل موصولة باستعلام الكشف. */}
      <Card className="shadow-sm">
        <CardContent className="pt-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[150px] flex-1 space-y-1.5 sm:flex-none">
              <Label className="text-xs" htmlFor="supplier-ledger-start-date">
                من تاريخ
              </Label>
              <Input
                id="supplier-ledger-start-date"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-10 w-full sm:w-44"
              />
            </div>
            <div className="min-w-[150px] flex-1 space-y-1.5 sm:flex-none">
              <Label className="text-xs" htmlFor="supplier-ledger-end-date">
                إلى تاريخ
              </Label>
              <Input
                id="supplier-ledger-end-date"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-10 w-full sm:w-44"
              />
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-10"
              disabled={!startDate && !endDate}
              onClick={() => {
                setStartDate("");
                setEndDate("");
              }}
            >
              إلغاء تصفية التاريخ
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="min-w-0 overflow-hidden shadow-sm">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <BookOpen className="size-5 text-primary" />
            كشف الحساب التفصيلي: {selectedSupplier?.name || "لم يُحدَّد مورد"}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            {startDate && selectedSupplierId && (
              <Badge variant="secondary" className="text-xs font-mono">
                رصيد افتتاحي قبل {startDate}: {money(openingBalance)}
              </Badge>
            )}
            <Badge variant="outline" className="text-xs">
              {filteredMovements.length} / {movements.length} حركة
            </Badge>
          </div>
        </CardHeader>
        <RecordsToolbar
          sticky={false}
          searchValue={ledgerSearch}
          onSearchChange={setLedgerSearch}
          searchPlaceholder="ابحث في البيان أو نوع الحركة أو المرجع"
          resultCount={filteredMovements.length}
          hideFilter
          columns={ledgerColumns.available}
          columnVisibility={ledgerColumns.visibility}
          onToggleColumn={ledgerColumns.toggle}
          onResetColumns={ledgerColumns.reset}
          sortActive={Boolean(ledgerSort)}
          onSortOpen={() => {
            const next = ledgerSort?.direction === "desc" ? "asc" : "desc";
            setLedgerSort({ key: ledgerSort?.key ?? "occurred_at", direction: next });
          }}
          sortLabel={isRtl ? "ترتيب" : "Sort"}
          className="px-3 py-2"
        />
        <DataTable
          columns={visibleLedgerColumns}
          rows={filteredMovements}
          rowKey={(movement) => movement.id}
          sort={ledgerSort}
          onSortChange={setLedgerSort}
          loading={loadingMovements}
          initialLoading={loadingMovements}
          minWidth={1020}
          horizontalScroll
          empty={{
            icon: <BookOpen />,
            title: ledgerSearch ? "لا توجد نتائج مطابقة" : "لا توجد حركات مسجلة",
            description: ledgerSearch
              ? "جرّب كلمة بحث أخرى."
              : "لا توجد حركات لهذا المورد ضمن الفترة المحددة.",
          }}
        />
      </Card>

      <Card className="min-w-0 overflow-hidden shadow-sm">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Receipt className="size-5 text-primary" />
            آخر سندات الصرف المعتمدة
          </CardTitle>
          <Badge variant="outline" className="text-xs">
            {filteredVouchers.length} / {recentVouchers.length} سند
          </Badge>
        </CardHeader>
        <RecordsToolbar
          sticky={false}
          searchValue={voucherSearch}
          onSearchChange={setVoucherSearch}
          searchPlaceholder="ابحث برقم السند أو المورد أو طريقة الدفع"
          resultCount={filteredVouchers.length}
          hideFilter
          columns={voucherColumns.available}
          columnVisibility={voucherColumns.visibility}
          onToggleColumn={voucherColumns.toggle}
          onResetColumns={voucherColumns.reset}
          sortActive={Boolean(voucherSort)}
          onSortOpen={() => {
            const next = voucherSort?.direction === "desc" ? "asc" : "desc";
            setVoucherSort({ key: voucherSort?.key ?? "payment_date", direction: next });
          }}
          sortLabel={isRtl ? "ترتيب" : "Sort"}
          className="px-3 py-2"
        />
        <DataTable
          columns={visibleVoucherColumns}
          rows={filteredVouchers}
          rowKey={(voucher) => voucher.id}
          sort={voucherSort}
          onSortChange={setVoucherSort}
          minWidth={1050}
          horizontalScroll
          empty={{
            icon: <Receipt />,
            title: voucherSearch ? "لا توجد نتائج مطابقة" : "لم يتم تسجيل سندات صرف مستقلة بعد",
            description: voucherSearch ? "جرّب كلمة بحث أخرى." : undefined,
          }}
        />
      </Card>

      {/* ── سند صرف مورد: النموذج الموحّد نفسه المستخدم في صفحة سندات الصرف ── */}
      <SupplierPaymentVoucherDialog
        open={paymentDialogOpen}
        onOpenChange={setPaymentDialogOpen}
        supplier={dialogSupplier}
        suppliers={dialogSuppliers}
        onSuccess={() => {
          void fetchSuppliers();
          void fetchRecentVouchers();
          if (selectedSupplierId) void fetchStatement(selectedSupplierId);
        }}
      />
    </div>
  );
}
