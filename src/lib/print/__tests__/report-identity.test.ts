/**
 * هوية التقارير الموحّدة — تشغيل: npm run test:report-identity
 */
import { cacheCompanyProfile, clearCompanyProfileCache } from "@/lib/printing/company-profile";
import {
  DEFAULT_REPORT_IDENTITY,
  normalizeReportIdentity,
  reportIdentityFromRow,
} from "../report-identity";
import {
  luxuryDocument,
  renderLuxuryHeader,
  renderSignatures,
  renderLuxuryFooter,
} from "../luxury-document";
import { buildPrintReportHtml, getDefaultArabicLabels } from "@/lib/pdf";
import { renderVortexIdentityTemplate } from "@/lib/templates";
import { buildPayslipsHtml } from "@/lib/hr/payslip-print";

const failures: string[] = [];
const check = (name: string, ok: boolean) => {
  if (!ok) failures.push(name);
};

// ── Settings normalisation ──────────────────────────────────────
check(
  "empty input gives defaults",
  JSON.stringify(normalizeReportIdentity(null)) === JSON.stringify(DEFAULT_REPORT_IDENTITY),
);
const broken = normalizeReportIdentity({
  primaryColor: "red",
  accentColor: "#abc",
  showLogo: "yes",
  signatureLabels: ["", "", ""],
});
check("invalid colour falls back", broken.primaryColor === DEFAULT_REPORT_IDENTITY.primaryColor);
check("short hex accepted", broken.accentColor === "#abc");
check("non-boolean toggle falls back", broken.showLogo === true);
check("blank signature labels dropped", broken.signatureLabels.length === 0);
check(
  "reads catalog_modules.reportIdentity",
  reportIdentityFromRow({ catalog_modules: { reportIdentity: { showSignatures: false } } })
    .showSignatures === false,
);

// ── Company + identity from the cached profile ──────────────────
const row = {
  id: 1,
  name: "مؤسسة الاختبار للتجارة",
  address: "صنعاء - شارع الزبيري",
  phone: "777000111",
  contact_numbers: "733000222",
  logo_url: "https://example.com/logo.png",
  tax_number: "300-123",
  currency: "YER",
  currency_symbol: "ر.ي",
  catalog_modules: {
    reportIdentity: { primaryColor: "#123456", accentColor: "#c9a25a", tagline: "للتجارة العامة" },
  },
};
cacheCompanyProfile(row);

const report = buildPrintReportHtml({
  title: "دفتر الأستاذ",
  columns: [
    { key: "date", header: "التاريخ" },
    { key: "desc", header: "البيان" },
    { key: "debit", header: "مدين", format: "money" },
    { key: "credit", header: "دائن", format: "money" },
  ],
  rows: Array.from({ length: 60 }, (_, i) => ({
    date: "2027-01-01",
    desc: `قيد رقم ${i + 1}`,
    debit: 1000 + i,
    credit: 0,
  })),
  totalsRow: { desc: "الإجمالي", debit: 61770, credit: 0 },
  summaryCards: [{ label: "الرصيد", value: "61,770 ر.ي" }],
  currency: "ر.ي",
});
check("report uses identity primary colour", report.includes("--ink:#123456"));
check(
  "report centres company logo",
  report.includes('class="lx-brandc"') && report.includes("https://example.com/logo.png"),
);
check(
  "company name under logo",
  report.indexOf("lx-logo") < report.indexOf("مؤسسة الاختبار للتجارة", report.indexOf("lx-logo")),
);
check("tagline printed", report.includes("للتجارة العامة"));
check(
  "address and contacts in header",
  report.includes("شارع الزبيري") && report.includes("777000111") && report.includes("733000222"),
);
check(
  "issue date/time at the top",
  report.includes("lx-issue") && report.indexOf("lx-issue") < report.indexOf("lx-title"),
);
check("no developer credit line", !report.includes("إنما سوفت"));
check("no old footer", !report.includes("lx-foot"));
check(
  "table header repeats on each page",
  report.includes("thead { display:table-header-group; }"),
);
check("rows do not split across pages", report.includes("tr { page-break-inside:avoid"));
check("page counter in margin", report.includes("counter(pages)"));
check(
  "page frame band on every page by default",
  report.includes("@bottom-center") && report.includes("@top-center"),
);
check("first page has no top band", report.includes("@page :first"));
check("totals row kept", report.includes("61,770"));
check("signatures shown by default", report.includes("lx-sigs"));
check("rtl document", report.includes('dir="rtl"'));

// ── Toggles ─────────────────────────────────────────────────────
cacheCompanyProfile({
  ...row,
  catalog_modules: {
    reportIdentity: {
      showSignatures: false,
      showLogo: false,
      showAddress: false,
      showPageNumbers: false,
      showIssuedAt: false,
    },
  },
});
const lean = buildPrintReportHtml({
  title: "ميزان المراجعة",
  columns: [{ key: "a", header: "الحساب" }],
  rows: [{ a: "1101" }],
});
check("signatures hidden when off", !lean.includes('class="lx-sigs"'));
check("logo hidden when off", !lean.includes("example.com/logo.png"));
check("address hidden when off", !lean.includes("شارع الزبيري"));
check("page numbers hidden when off", !lean.includes("counter(pages)"));
check("issue stamp hidden when off", !lean.includes('class="lx-issue"'));
check(
  "table currency defaults to last column and rejects bad values",
  normalizeReportIdentity({}).tableCurrency === "last" &&
    normalizeReportIdentity({ tableCurrency: "bogus" }).tableCurrency === "last" &&
    normalizeReportIdentity({ tableCurrency: "none" }).tableCurrency === "none",
);
check(
  "page frame can be turned off",
  !luxuryDocument({
    lang: "ar",
    title: "x",
    body: "",
    identity: normalizeReportIdentity({ showPageFrame: false, showPageNumbers: false }),
  }).includes("@bottom-center"),
);

cacheCompanyProfile({
  ...row,
  catalog_modules: { reportIdentity: { signatureLabels: ["أمين الصندوق"] } },
});
check("custom signature title applied", renderSignatures("ar").includes("أمين الصندوق"));
check("legacy footer renders nothing without a note", renderLuxuryFooter({ lang: "ar" }) === "");
check(
  "landscape documents set A4 landscape",
  luxuryDocument({ lang: "ar", title: "x", body: "", orientation: "landscape" }).includes(
    "size: A4 landscape",
  ),
);
check(
  "header accepts explicit identity",
  renderLuxuryHeader({
    lang: "ar",
    company: { name: "س" },
    title: "ت",
    identity: { ...DEFAULT_REPORT_IDENTITY, showCompanyName: false },
  }).includes('class="lx-co"') === false,
);

// ── Commercial documents ────────────────────────────────────────
cacheCompanyProfile(row);
const labels = getDefaultArabicLabels();
const invoice = renderVortexIdentityTemplate(
  {
    docType: "customer_invoice",
    title: "فاتورة مبيعات",
    number: "INV-2027-0001",
    date: "2027-01-02",
    partyName: "عميل تجريبي",
    currency: "ر.ي",
    currencyCode: "YER",
    subtotal: 15000,
    tax: 0,
    discount: 500,
    total: 14500,
    paid: 10000,
    balance: 4500,
    lines: [
      { product: "دقيق 50 كجم", qty: 2, unit: "كيس", price: 5000, total: 10000 },
      { product: "سكر", qty: 1, unit: "كيس", price: 5000, total: 5000 },
    ],
  },
  labels,
  true,
);
check("invoice keeps grand total", invoice.includes("14,500"));
check("invoice keeps balance", invoice.includes("4,500"));
check("invoice in identity colours", invoice.includes("--ink:#123456"));
check("invoice has no credit line", !invoice.includes("إنما سوفت"));
check("invoice A4 by default", invoice.includes("size: A4 portrait"));
const a5 = renderVortexIdentityTemplate(
  { title: "فاتورة", number: "1", date: "2027-01-02", lines: [] },
  labels,
  true,
  { paperProfileId: "a5" },
);
check("A5 supported", a5.includes("size: A5 portrait"));

const voucher = renderVortexIdentityTemplate(
  {
    docType: "payment_receipt",
    title: "سند قبض مالي (Receipt Voucher)",
    number: "REC-0009",
    date: "2027-01-02",
    partyLabel: "استلمنا من العميل:",
    partyName: "عميل تجريبي",
    currency: "ر.ي",
    currencyCode: "YER",
    total: 250000,
    lines: [{ product: "دفعة من الحساب", qty: 1, price: 250000, total: 250000 }],
  },
  labels,
  true,
);
check("voucher title cleaned to Arabic", voucher.includes(">سند قبض مالي<"));
check("voucher amount in words", voucher.includes("المبلغ كتابة"));
check("voucher amount", voucher.includes("250,000"));

const payslips = buildPayslipsHtml({
  run: { run_number: "PR-2027-01" } as never,
  payslips: [
    {
      line: {
        employee_name: "موظف",
        payable_days: 30,
        absent_days: 0,
        earnings: 120000,
        deductions: 20000,
        social_employee: 5000,
        tax_amount: 0,
        loans_recovered: 0,
        employer_contributions: 7000,
        net_pay: 100000,
      },
      employee: null,
      components: [],
    } as never,
  ],
  currencySymbol: "ر.ي",
});
check(
  "payslip uses identity engine",
  payslips.includes("lx-titlebar") && payslips.includes("كشف راتب"),
);
check("payslip net pay kept", payslips.includes("100,000"));

clearCompanyProfileCache();
if (failures.length) {
  throw new Error(`Report identity tests failed:\n - ${failures.join("\n - ")}`);
}
console.log("Report identity tests passed");
