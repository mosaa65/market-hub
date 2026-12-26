/**
 * عملة الفواتير المطبوعة: الرمز يسار المبلغ، تحويل الفاتورة الأجنبية من الأساسية،
 * أرجل الدفع بعملاتها، والتفقيط بعملة المستند.
 */
import { formatMoney, formatMoneyText } from "@/lib/templates/types";
import { normalizePrintDocument } from "@/lib/printing/document-money";
import { applyInvoiceSettlement } from "@/lib/printing/document-settlement";
import { renderUnifiedDocument } from "@/lib/printing/engine";
import { numberToArabicWords } from "@/lib/templates/tafqeet";

const failures: string[] = [];
const check = (name: string, ok: boolean) => {
  if (!ok) failures.push(name);
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/[\u2066-\u2069]/g, "");

const m = formatMoney(1500, "ر.ي");
check("symbol renders before the number", m.indexOf("ر.ي") < m.indexOf("1,500"));
check("money is an LTR isolate", m.includes('dir="ltr"'));
check("negative sign sits inside the number", text(formatMoney(3, "$", "-")).includes("−3"));
check("plain-text money puts the symbol first", formatMoneyText(25, "US$").startsWith("US$"));

const normalized = normalizePrintDocument({
  docType: "customer_invoice",
  currency: "USD",
  total: 10,
} as any);
check("ISO passed as symbol is resolved to a code", normalized.currencyCode === "USD");
check(
  "paid that includes credit is not subtracted twice",
  normalizePrintDocument({
    docType: "customer_invoice",
    total: 100,
    paid: 100,
    advanceApplied: 30,
  } as any).balance === 0,
);

const settled = applyInvoiceSettlement(
  {
    total: 53000,
    paid: 26500,
    subtotal: 53000,
    lines: [{ product: "x", qty: 1, price: 100, total: 100 }],
  } as any,
  {
    currencyCode: "USD",
    exchangeRate: 530,
    baseCurrencyCode: "YER",
    advanceAppliedBase: 0,
    payments: [
      {
        method: "نقدًا",
        amount: 15900,
        currencyCode: "USD",
        originalAmount: 30,
        exchangeRate: 530,
      },
      {
        method: "تحويل",
        amount: 10600,
        currencyCode: "YER",
        originalAmount: null,
        exchangeRate: 1,
      },
    ],
  },
  { linesInDocumentCurrency: true },
);
check("foreign header converted from base", settled.total === 100 && settled.paid === 50);
check("lines already in document currency are kept", settled.lines[0].price === 100);
check("same-currency leg drops its original amount", settled.payments[0].originalAmount === null);
check("base-currency leg keeps its base original", settled.payments[1].originalAmount === 10600);
check("leg amount printed in document currency", settled.payments[1].amount === 20);

const html = renderUnifiedDocument({
  doc: {
    ...settled,
    docType: "customer_invoice",
    number: "INV-1",
    date: "2026-12-25T10:00:00Z",
    title: "فاتورة",
  } as any,
  documentType: "customer_invoice",
  templateId: "standard",
  paperId: "a4",
  rtl: true,
});
check("A4 shows the exchange rate", text(html).includes("530"));
check("A4 shows base equivalent", text(html).includes("53,000"));

check("tafqeet uses the document currency", numberToArabicWords(25, "USD").includes("دولار"));

if (failures.length)
  throw new Error(`Invoice currency tests failed:\n - ${failures.join("\n - ")}`);
console.log("Invoice currency tests passed");
