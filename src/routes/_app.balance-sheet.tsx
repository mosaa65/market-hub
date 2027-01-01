import { ModuleGuard } from "@/lib/modules";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { getCompanyCurrencySymbol, money } from "@/lib/format";
import { useDisplayCurrency } from "@/hooks/use-display-currency";
import { DisplayCurrencyToggle } from "@/components/currency/display-currency-toggle";
import { formatFormalDate } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { printFinancialStatement } from "@/lib/pdf";
import { exportToCSV } from "@/lib/excel-export";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Printer, Landmark, Wallet, FileSpreadsheet } from "lucide-react";
import { useToastSetter } from "@/hooks/use-toast-message";
import { VortexMetricCard } from "@/components/vortex-ui";
import {
  computeBalanceSheet,
  fetchAllPagedRows,
  type BalanceSheetAccountNode,
  type BalanceSheetJournalLine,
} from "@/lib/accounting/financial-statements";

/**
 * T-15: الميزانية العمومية من دفتر الأستاذ.
 *
 * المصدر الوحيد: عرض trial_balance (من journal_lines للقيود POSTED).
 * حقوق الملكية **مجموع فعلي من حسابات EQUITY في الدليل** (3111، 3911، 3921…)
 * لا الطرح المُشتق `assets − liabilities` الذي كان يجعل الميزانية متوازنة
 * بالتعريف. الفارق بين الطرفين يظهر كسطر «فارق غير مطابق» يحتاج تدقيقًا —
 * لا يُدفن في حقوق الملكية.
 * النقدية من الحسابات الفعلية (1101، 1111، 1131-1139) لا Math.max(0,...).
 *
 * T-18: أساس تقييم المخزون معروض صراحةً في الميزانية.
 * قيد المخزون في الدفتر يقابل 131x بالتكلفة التي رُحّل بها البيع/التسوية
 * (الطبقات الفعلية `item_cost_layers` عبر عرض `item_valuation`).
 * الفرق بين القيمة الدفترية وقيمة الطبقات الفعلية يُعرض كبند مطابقة منفصل
 * بدل أن يُدفن، وبجانبه أساس التقييم ACTUAL/REFERENCE_ONLY لكل صنف.
 */

export const Route = createFileRoute("/_app/balance-sheet")({
  head: () => ({ meta: [{ title: "الميزانية العمومية — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="advanced_accounting">
      <BalanceSheetPage />
    </ModuleGuard>
  ),
});

interface ValuationRow {
  product_id: string;
  sku: string | null;
  name_ar: string | null;
  on_hand_qty: number;
  valuation: number;
  actual_unit_cost: number;
  valuation_basis: string;
}

function BalanceSheetPage() {
  const { t, lang } = useI18n();
  const displayCurrency = useDisplayCurrency();
  const fmt = (v: number) => money(displayCurrency.convert(v));
  const [asOfDate, setAsOfDate] = useState(() => todayKey());
  const [loading, setLoading] = useState(true);
  // كانت أخطاء التحميل تُخزَّن هنا دون أن تُعرض؛ الآن تظهر عبر محرك الإشعارات.
  const setError = useToastSetter("error");
  const [, setValuation] = useState<ValuationRow[]>([]);
  const [bs, setBs] = useState({
    cashOnHand: 0,
    receivables: 0,
    otherReceivables: 0,
    inventoryValue: 0,
    otherCurrentAssets: 0,
    fixedAssets: 0,
    otherAssets: 0,
    totalAssets: 0,
    payables: 0,
    customerAdvances: 0,
    accruedLiabilities: 0,
    vatPayable: 0,
    otherLiabilities: 0,
    totalLiabilities: 0,
    capital: 0,
    retainedEarnings: 0,
    otherEquity: 0,
    currentNetProfit: 0,
    equity: 0,
    totalLiabilitiesAndEquity: 0,
    difference: 0,
    inactiveWithBalanceCount: 0,
    inventoryActualValue: 0,
    inventoryActualCount: 0,
    inventoryReferenceCount: 0,
    inventoryValuationGap: 0,
  });

  useEffect(() => {
    void loadBalanceSheet();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadBalanceSheet يقرأ asOfDate
  }, [asOfDate]);

  async function loadBalanceSheet() {
    setLoading(true);
    setError(null);

    try {
      const [accountsRes, linesRes, valRes] = await Promise.all([
        fetchAllPagedRows<BalanceSheetAccountNode>((from, to) =>
          supabase
            .from("accounts" as never)
            .select("id,code,name_ar,account_type,parent_id,is_active")
            .order("id", { ascending: true })
            .range(from, to),
        ),
        fetchAllPagedRows<BalanceSheetJournalLine>((from, to) =>
          supabase
            .from("journal_lines" as never)
            .select("id,account_id,debit,credit,journal_entries!inner(status,entry_date)")
            .in("journal_entries.status", ["POSTED", "REVERSED"])
            .lte("journal_entries.entry_date", asOfDate)
            .order("id", { ascending: true })
            .range(from, to),
        ),
        /* T-18 + M5: طبقات التكلفة الفعلية لكل صنف مقروءة على صفحات. */
        fetchAllPagedRows<ValuationRow>((from, to) =>
          supabase
            .from("item_valuation" as never)
            .select("product_id,sku,name_ar,on_hand_qty,valuation,actual_unit_cost,valuation_basis")
            .gt("on_hand_qty", 0)
            .order("product_id", { ascending: true })
            .range(from, to),
        ),
      ]);

      if (linesRes.truncated) {
        setError(
          lang === "ar"
            ? "تجاوزت سطور القيود الحد الأقصى للقراءة (250,000 سطر) — قد تكون الأرصدة غير مكتملة."
            : "Journal lines exceeded maximum read cap (250,000 rows).",
        );
      }

      const valuationRows = valRes.rows;
      setValuation(valuationRows);

      const summary = computeBalanceSheet(accountsRes.rows, linesRes.rows);

      /* T-18: قيمة الطبقات الفعلية وأساس التقييم — تُعرض صراحةً لا تُدفن. */
      const inventoryActualValue =
        Math.round(
          valuationRows
            .filter((v) => v.valuation_basis === "ACTUAL")
            .reduce((a, v) => a + Number(v.valuation), 0) * 100,
        ) / 100;
      const inventoryActualCount = valuationRows.filter(
        (v) => v.valuation_basis === "ACTUAL",
      ).length;
      const inventoryReferenceCount = valuationRows.filter(
        (v) => v.valuation_basis !== "ACTUAL",
      ).length;

      setBs({
        ...summary,
        inventoryActualValue,
        inventoryActualCount,
        inventoryReferenceCount,
        inventoryValuationGap:
          Math.round((summary.inventoryValue - inventoryActualValue) * 100) / 100,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function handlePrintPDF() {
    printFinancialStatement({
      title: lang === "ar" ? "الميزانية العمومية والمركز المالي" : "Balance Sheet Statement",
      subtitle:
        lang === "ar"
          ? "تجميع وتقييم الأصول مقابل الخصوم وحقوق الملكية للمؤسسة"
          : "Assets, Liabilities, and Owner's Equity",
      periodLabel:
        lang === "ar"
          ? `بتاريخ: ${formatFormalDate(asOfDate, { isRtl: true })}`
          : `As of ${formatFormalDate(asOfDate, { isRtl: false })}`,
      currency: getCompanyCurrencySymbol(),
      twoColumn: true,
      columnTitles: [
        lang === "ar" ? "الأصول والموجودات (Assets)" : "Assets",
        lang === "ar" ? "الخصوم وحقوق الملكية (Liabilities & Equity)" : "Liabilities & Equity",
      ],
      sections: [
        {
          title: lang === "ar" ? "الأصول المتداولة والثابتة" : "Assets",
          items: [
            {
              label: lang === "ar" ? "النقدية بالصندوق والبنوك والمحافظ" : "Cash, Banks & Wallets",
              value: bs.cashOnHand,
            },
            {
              label: lang === "ar" ? "ذمم مدينة (العملاء)" : "Accounts Receivable",
              value: bs.receivables,
            },
            ...(bs.otherReceivables !== 0
              ? [
                  {
                    label:
                      lang === "ar"
                        ? "ذمم مدينة أخرى وسلف وشيكات تحت التحصيل"
                        : "Other Receivables, Advances & Cheques",
                    value: bs.otherReceivables,
                  },
                ]
              : []),
            {
              label: lang === "ar" ? "مخزون المنشأة" : "Company Inventory",
              value: bs.inventoryValue,
            },
            ...(bs.otherCurrentAssets !== 0
              ? [
                  {
                    label:
                      lang === "ar"
                        ? "ضريبة مدخلات وحسابات وسيطة وأمانات"
                        : "Input VAT, Clearing & Custody",
                    value: bs.otherCurrentAssets,
                  },
                ]
              : []),
            {
              label: lang === "ar" ? "الأصول الثابتة والمؤجلة" : "Fixed & Deferred Assets",
              value: bs.fixedAssets,
            },
            ...(bs.otherAssets !== 0
              ? [
                  {
                    label: lang === "ar" ? "أصول أخرى" : "Other Assets",
                    value: bs.otherAssets,
                  },
                ]
              : []),
          ],
          total: {
            label: lang === "ar" ? "إجمالي الأصول (Total Assets)" : "Total Assets",
            value: bs.totalAssets,
            color: "#10b981",
          },
        },
        {
          title: lang === "ar" ? "أولاً: الخصوم (الالتزامات)" : "1. Liabilities",
          items: [
            {
              label: lang === "ar" ? "ذمم الموردين" : "Accounts Payable",
              value: bs.payables,
              color: "#f43f5e",
            },
            ...(bs.customerAdvances !== 0
              ? [
                  {
                    label: lang === "ar" ? "دفعات مقدمة من العملاء" : "Customer Advances",
                    value: bs.customerAdvances,
                  },
                ]
              : []),
            {
              label: lang === "ar" ? "قروض ومصروفات مستحقة" : "Loans & Accrued Liabilities",
              value: bs.accruedLiabilities,
            },
            {
              label: lang === "ar" ? "ضريبة القيمة المضافة المستحقة" : "VAT Payable",
              value: bs.vatPayable,
            },
            ...(bs.otherLiabilities !== 0
              ? [
                  {
                    label: lang === "ar" ? "التزامات أخرى" : "Other Liabilities",
                    value: bs.otherLiabilities,
                  },
                ]
              : []),
          ],
        },
        {
          title: lang === "ar" ? "ثانياً: حقوق الملكية" : "2. Owner's Equity",
          items: [
            {
              label: lang === "ar" ? "رأس المال (ومسحوباته)" : "Capital (net of drawings)",
              value: bs.capital,
              color: "#10b981",
            },
            {
              label: lang === "ar" ? "الأرباح المحتجزة" : "Retained Earnings",
              value: bs.retainedEarnings,
            },
            ...(bs.otherEquity !== 0
              ? [
                  {
                    label: lang === "ar" ? "حسابات ملكية أخرى" : "Other Equity",
                    value: bs.otherEquity,
                  },
                ]
              : []),
            {
              label:
                lang === "ar" ? "صافي ربح / خسارة الفترة الجارية" : "Current Period Net Profit",
              value: bs.currentNetProfit,
              color: bs.currentNetProfit >= 0 ? "#10b981" : "#f43f5e",
            },
          ],
          total: {
            label: lang === "ar" ? "إجمالي الخصوم وحقوق الملكية" : "Total Liabilities & Equity",
            value: bs.totalLiabilitiesAndEquity,
            color: "#b8935a",
          },
        },
      ],
      rtl: lang === "ar",
    });
  }

  function handleExportExcel() {
    exportToCSV({
      filename: `الميزانية_العمومية_${asOfDate}`,
      title: `بيان الميزانية العمومية والمركز المالي حتى ${asOfDate}`,
      currency: getCompanyCurrencySymbol(),
      columns: [
        { key: "category", header: "التصنيف المحاسبي" },
        { key: "item", header: "بند الميزانية العمومية" },
        { key: "amount", header: "القيمة المالية بالعملة المحددة", format: "money" },
      ],
      rows: [
        { category: "الأصول", item: "النقدية بالصندوق والبنوك والمحافظ", amount: bs.cashOnHand },
        { category: "الأصول", item: "ذمم مدينة (العملاء)", amount: bs.receivables },
        {
          category: "الأصول",
          item: "ذمم مدينة أخرى وسلف وشيكات تحت التحصيل",
          amount: bs.otherReceivables,
        },
        { category: "الأصول", item: "مخزون المنشأة", amount: bs.inventoryValue },
        {
          category: "الأصول",
          item: "ضريبة مدخلات وحسابات وسيطة وأمانات",
          amount: bs.otherCurrentAssets,
        },
        { category: "الأصول", item: "الأصول الثابتة والمؤجلة", amount: bs.fixedAssets },
        ...(bs.otherAssets !== 0
          ? [{ category: "الأصول", item: "أصول أخرى", amount: bs.otherAssets }]
          : []),
        { category: "الخصوم", item: "ذمم الموردين", amount: bs.payables },
        { category: "الخصوم", item: "دفعات مقدمة من العملاء", amount: bs.customerAdvances },
        { category: "الخصوم", item: "قروض ومصروفات مستحقة", amount: bs.accruedLiabilities },
        { category: "الخصوم", item: "ضريبة القيمة المضافة المستحقة", amount: bs.vatPayable },
        ...(bs.otherLiabilities !== 0
          ? [{ category: "الخصوم", item: "التزامات أخرى", amount: bs.otherLiabilities }]
          : []),
        { category: "حقوق الملكية", item: "رأس المال (ومسحوباته)", amount: bs.capital },
        { category: "حقوق الملكية", item: "الأرباح المحتجزة", amount: bs.retainedEarnings },
        ...(bs.otherEquity !== 0
          ? [{ category: "حقوق الملكية", item: "حسابات ملكية أخرى", amount: bs.otherEquity }]
          : []),
        {
          category: "حقوق الملكية",
          item: "صافي ربح / خسارة الفترة الجارية",
          amount: bs.currentNetProfit,
        },
      ],
      totalsRow: {
        category: "التوازن",
        item:
          bs.difference === 0
            ? "متوازنة — إجمالي الأصول = إجمالي الخصوم وحقوق الملكية"
            : `فارق غير مطابق: ${bs.difference} — يحتاج تدقيقًا`,
        amount: bs.totalAssets,
      },
      rtl: lang === "ar",
    });
  }

  return (
    <>
      <PageHeader
        title={lang === "ar" ? "الميزانية العمومية والمركز المالي" : "Balance Sheet Statement"}
        subtitle={
          lang === "ar"
            ? "تجميع وتقييم الأصول والخصوم وحقوق الملكية للمؤسسة"
            : "Assets, Liabilities, and Owner's Equity statement"
        }
        actions={
          <div className="flex items-center gap-2">
            <DisplayCurrencyToggle
              displayCurrency={displayCurrency.displayCurrency}
              baseCurrency={displayCurrency.baseCurrency}
              onChange={displayCurrency.setDisplayCurrency}
              isSameCurrency={displayCurrency.isSameCurrency}
              rate={displayCurrency.rate}
              rateReady={displayCurrency.rateReady}
              isAr={lang === "ar"}
            />
            <Button
              onClick={handleExportExcel}
              variant="outline"
              className="gap-2 text-emerald-500 border-emerald-500/30 hover:bg-emerald-500/10"
            >
              <FileSpreadsheet className="h-4 w-4" />
              {lang === "ar" ? "تصدير Excel" : "Export Excel"}
            </Button>
            <Button onClick={handlePrintPDF} className="gap-2 bg-primary">
              <Printer className="h-4 w-4" />
              {lang === "ar" ? "طباعة PDF فاخر" : "Print PDF"}
            </Button>
          </div>
        }
      />

      <div className="space-y-4">
        <div className="panel-elevated p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid gap-1">
              <Label className="text-xs">{lang === "ar" ? "حتى تاريخ" : "As of date"}</Label>
              <Input
                type="date"
                value={asOfDate}
                onChange={(e) => setAsOfDate(e.target.value || todayKey())}
                className="h-9 w-44"
              />
            </div>
          </div>
          {bs.inactiveWithBalanceCount > 0 && (
            <p className="text-xs text-amber-400">
              {lang === "ar"
                ? `تم تضمين ${bs.inactiveWithBalanceCount} حساب غير نشط ما زال يحمل رصيداً لضمان توازن الميزانية.`
                : `${bs.inactiveWithBalanceCount} inactive account(s) with balance are included to keep the sheet balanced.`}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <VortexMetricCard
            title={lang === "ar" ? "إجمالي الأصول" : "Total assets"}
            value={bs.totalAssets}
            type="currency"
            tone="success"
            tinted
            loading={loading}
          />
          <VortexMetricCard
            title={lang === "ar" ? "إجمالي الخصوم" : "Total liabilities"}
            value={bs.totalLiabilities}
            type="currency"
            tone="danger"
            tinted
            loading={loading}
          />
          <VortexMetricCard
            title={lang === "ar" ? "حقوق الملكية" : "Equity"}
            value={bs.equity}
            type="currency"
            tone="info"
            tinted
            loading={loading}
          />
          <VortexMetricCard
            title={lang === "ar" ? "فارق المطابقة" : "Reconciliation gap"}
            value={Math.abs(bs.difference)}
            type="currency"
            tone={bs.difference === 0 ? "success" : "danger"}
            tinted
            highlight
            loading={loading}
          />
        </div>

        {/* Main Grid: Assets vs Liabilities & Equity */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* ASSETS */}
          <div className="panel-elevated p-6 space-y-4 border-t-4 border-t-emerald-500">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-bold text-base flex items-center gap-2 text-emerald-400">
                <Wallet className="h-5 w-5" />
                {lang === "ar" ? "الأصول والموجودات (Assets)" : "Assets"}
              </h3>
              <span className="text-xs text-muted-foreground">
                {lang === "ar" ? "الموجودات الحالية" : "Current Assets"}
              </span>
            </div>

            <div className="space-y-3 text-sm">
              <div className="flex justify-between py-2 border-b border-border/40">
                <span>
                  {lang === "ar" ? "النقدية بالصندوق والبنوك والمحافظ" : "Cash, Banks & Wallets"}
                </span>
                <span className="font-mono font-semibold">{fmt(bs.cashOnHand)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-border/40">
                <span>
                  {lang === "ar" ? "ذمم مدينة (العملاء)" : "Accounts Receivable (Customers)"}
                </span>
                <span className="font-mono font-semibold">{fmt(bs.receivables)}</span>
              </div>
              {bs.otherReceivables !== 0 && (
                <div className="flex justify-between py-2 border-b border-border/40">
                  <span>
                    {lang === "ar"
                      ? "ذمم مدينة أخرى وسلف وشيكات تحت التحصيل"
                      : "Other Receivables, Advances & Cheques"}
                  </span>
                  <span className="font-mono font-semibold">{fmt(bs.otherReceivables)}</span>
                </div>
              )}
              <div className="flex justify-between py-2 border-b border-border/40">
                <span>{lang === "ar" ? "مخزون المنشأة" : "Company Inventory"}</span>
                <span className="font-mono font-semibold">{fmt(bs.inventoryValue)}</span>
              </div>
              {bs.otherCurrentAssets !== 0 && (
                <div className="flex justify-between py-2 border-b border-border/40">
                  <span>
                    {lang === "ar"
                      ? "ضريبة مدخلات وحسابات وسيطة وأمانات"
                      : "Input VAT, Clearing & Custody"}
                  </span>
                  <span className="font-mono font-semibold">{fmt(bs.otherCurrentAssets)}</span>
                </div>
              )}
              <div className="flex justify-between py-2 border-b border-border/40">
                <span>{lang === "ar" ? "الأصول الثابتة والمؤجلة" : "Fixed & Deferred Assets"}</span>
                <span className="font-mono font-semibold">{fmt(bs.fixedAssets)}</span>
              </div>
              {bs.otherAssets !== 0 && (
                <div className="flex justify-between py-2 border-b border-border/40">
                  <span>{lang === "ar" ? "أصول أخرى" : "Other Assets"}</span>
                  <span className="font-mono font-semibold">{fmt(bs.otherAssets)}</span>
                </div>
              )}

              <div className="pt-4">
                <div className="flex justify-between py-3 px-4 rounded-xl bg-emerald-500/15 border border-emerald-500/30 font-bold text-base text-emerald-400">
                  <span>{lang === "ar" ? "إجمالي الأصول (Total Assets)" : "Total Assets"}</span>
                  <span className="font-mono">{fmt(bs.totalAssets)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* LIABILITIES & EQUITY */}
          <div className="panel-elevated p-6 space-y-4 border-t-4 border-t-amber-500">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-bold text-base flex items-center gap-2 text-amber-400">
                <Landmark className="h-5 w-5" />
                {lang === "ar"
                  ? "الخصوم وحقوق الملكية (Liabilities & Equity)"
                  : "Liabilities & Equity"}
              </h3>
              <span className="text-xs text-muted-foreground">
                {lang === "ar" ? "الالتزامات وحقوق التاجر" : "Claims & Equity"}
              </span>
            </div>

            <div className="space-y-3 text-sm">
              <div className="font-semibold text-xs text-muted-foreground uppercase">
                {lang === "ar" ? "أولاً: الخصوم (الالتزامات)" : "1. Liabilities"}
              </div>
              <div className="flex justify-between py-2 border-b border-border/40 text-rose-400">
                <span>{lang === "ar" ? "ذمم الموردين" : "Accounts Payable (Suppliers)"}</span>
                <span className="font-mono font-semibold">{fmt(bs.payables)}</span>
              </div>
              {bs.customerAdvances !== 0 && (
                <div className="flex justify-between py-2 border-b border-border/40 text-rose-400">
                  <span>{lang === "ar" ? "دفعات مقدمة من العملاء" : "Customer Advances"}</span>
                  <span className="font-mono font-semibold">{fmt(bs.customerAdvances)}</span>
                </div>
              )}
              <div className="flex justify-between py-2 border-b border-border/40 text-rose-400">
                <span>
                  {lang === "ar" ? "قروض ومصروفات مستحقة" : "Loans & Accrued Liabilities"}
                </span>
                <span className="font-mono font-semibold">{fmt(bs.accruedLiabilities)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-border/40 text-rose-400">
                <span>{lang === "ar" ? "ضريبة القيمة المضافة المستحقة" : "VAT Payable"}</span>
                <span className="font-mono font-semibold">{fmt(bs.vatPayable)}</span>
              </div>
              {bs.otherLiabilities !== 0 && (
                <div className="flex justify-between py-2 border-b border-border/40 text-rose-400">
                  <span>{lang === "ar" ? "التزامات أخرى" : "Other Liabilities"}</span>
                  <span className="font-mono font-semibold">{fmt(bs.otherLiabilities)}</span>
                </div>
              )}

              <div className="pt-2 font-semibold text-xs text-muted-foreground uppercase">
                {lang === "ar" ? "ثانياً: حقوق الملكية" : "2. Owner's Equity"}
              </div>
              <div className="flex justify-between py-2 border-b border-border/40 text-emerald-400">
                <span>{lang === "ar" ? "رأس المال (ومسحوباته)" : "Capital (net of drawings)"}</span>
                <span className="font-mono font-semibold">{fmt(bs.capital)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-border/40 text-emerald-400">
                <span>{lang === "ar" ? "الأرباح المحتجزة" : "Retained Earnings"}</span>
                <span className="font-mono font-semibold">{fmt(bs.retainedEarnings)}</span>
              </div>
              {bs.otherEquity !== 0 && (
                <div className="flex justify-between py-2 border-b border-border/40 text-emerald-400">
                  <span>{lang === "ar" ? "حسابات ملكية أخرى" : "Other Equity"}</span>
                  <span className="font-mono font-semibold">{fmt(bs.otherEquity)}</span>
                </div>
              )}
              <div
                className={`flex justify-between py-2 border-b border-border/40 ${bs.currentNetProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}
              >
                <span>
                  {lang === "ar" ? "صافي ربح / خسارة الفترة الجارية" : "Current Period Net Profit"}
                </span>
                <span className="font-mono font-semibold">{fmt(bs.currentNetProfit)}</span>
              </div>

              <div className="pt-4">
                <div className="flex justify-between py-3 px-4 rounded-xl bg-amber-500/15 border border-amber-500/30 font-bold text-base text-amber-400">
                  <span>
                    {lang === "ar" ? "إجمالي الخصوم وحقوق الملكية" : "Total Liabilities & Equity"}
                  </span>
                  <span className="font-mono">{fmt(bs.totalLiabilitiesAndEquity)}</span>
                </div>
              </div>

              {bs.difference !== 0 && (
                <div className="pt-2">
                  <div className="flex justify-between py-3 px-4 rounded-xl bg-rose-500/15 border border-rose-500/40 font-bold text-sm text-rose-400">
                    <span>
                      {lang === "ar"
                        ? "⚠️ فارق غير مطابق — الأصول لا تساوي الخصوم وحقوق الملكية"
                        : "⚠️ Unbalanced — assets ≠ liabilities + equity"}
                    </span>
                    <span className="font-mono">{fmt(bs.difference)}</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* T-18: أساس تقييم المخزون — معروض صراحةً */}
        <div className="panel-elevated p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
            <h3 className="font-semibold text-sm">
              {lang === "ar"
                ? "أساس تقييم المخزون (الطبقات الفعلية مقابل المرجعي)"
                : "Inventory valuation basis (actual layers vs reference)"}
            </h3>
            <span className="text-xs text-muted-foreground">
              {lang === "ar"
                ? "قيمة المخزون الدفترية مشتقة من قيود 131x المرحّلة"
                : "Book inventory value is derived from posted 131x entries"}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            <div className="rounded-xl border border-border/60 p-3">
              <div className="text-xs text-muted-foreground">
                {lang === "ar" ? "قيمة الطبقات الفعلية (ACTUAL)" : "Actual layer value (ACTUAL)"}
              </div>
              <div className="font-mono font-bold text-emerald-400">
                {fmt(bs.inventoryActualValue)}
              </div>
            </div>
            <div className="rounded-xl border border-border/60 p-3">
              <div className="text-xs text-muted-foreground">
                {lang === "ar" ? "الفارق عن القيمة الدفترية" : "Gap vs book value"}
              </div>
              <div
                className={`font-mono font-bold ${bs.inventoryValuationGap === 0 ? "text-emerald-400" : "text-amber-400"}`}
              >
                {fmt(bs.inventoryValuationGap)}
              </div>
            </div>
            <div className="rounded-xl border border-border/60 p-3">
              <div className="text-xs text-muted-foreground">
                {lang === "ar"
                  ? "أصناف بطبقات فعلية / مرجعية"
                  : "Items with actual / reference basis"}
              </div>
              <div className="font-mono font-bold">
                {bs.inventoryActualCount} / {bs.inventoryReferenceCount}
              </div>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            {lang === "ar"
              ? bs.inventoryReferenceCount > 0
                ? `يوجد ${bs.inventoryReferenceCount} صنف بلا طبقات تكلفة فعلية (أساس REFERENCE_ONLY) — تُقيَّد بالتكلفة المرجعية حتى تنتج حركة تكلفة حقيقية، وتظهر هنا شفافيةً لا تُخفى.`
                : "كل الأصناف ذات رصيد لها طبقات تكلفة فعلية (ACTUAL) — لا فرق تقييم مفتوح."
              : bs.inventoryReferenceCount > 0
                ? `${bs.inventoryReferenceCount} item(s) have no actual cost layer yet (REFERENCE_ONLY basis) — valued at reference cost until a real cost movement occurs; shown here for transparency.`
                : "Every stocked item has actual cost layers (ACTUAL) — no open valuation gap."}
          </p>
        </div>
      </div>
    </>
  );
}
