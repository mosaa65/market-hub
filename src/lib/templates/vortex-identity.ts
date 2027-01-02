/**
 * قالب «هوية فورتكس» — المستندات التجارية والمحاسبية (A4 / A5).
 *
 * يطبع الفواتير والمردودات وعروض الأسعار وأذون المخزون وسندات القبض والصرف
 * بنفس محرك التقارير الموحّد (`luxury-document.ts`)، فتحمل كل مستندات النظام
 * هوية واحدة: الرأس المركزي، شارة العنوان، تاريخ الإصدار أعلى الصفحة،
 * بطاقات الإجماليات، الجدول الكحلي بتكرار الرأس، التوقيعات — بلا فوتر.
 *
 * ⚠️ عرض فقط: كل الأرقام تأتي جاهزة من UnifiedDocumentData كما تمرّرها
 * الشاشات؛ لا يُعاد حساب أي مجموع أو رصيد هنا. (مجموع الكميات في تذييل
 * الجدول جمع عرضي للأسطر المطبوعة كما في القوالب السابقة.)
 */
import {
  escapeHtml,
  formatMoney,
  formatPrintQuantity,
  productNameWithoutUnit,
  type InvoiceLabels,
  type TemplateRendererOptions,
  type UnifiedDocumentData,
} from "./types";
import {
  renderCurrencyRows,
  renderPaymentRows,
  renderSettlementRows,
  type FinancialRowRenderer,
} from "./financial-blocks";
import { numberToArabicWords } from "./tafqeet";
import { getCachedCompanyProfile } from "@/lib/printing/company-profile";
import { generateBarcodeSvg, generateQrCodeSvg } from "@/lib/printing/barcode-qr";
import {
  bidiText,
  companyFromProfile,
  luxuryDocument,
  num,
  renderKpis,
  renderLuxuryHeader,
  renderMetaRibbon,
  renderSectionTitle,
  renderSignatures,
  type LuxuryKpi,
  type LuxuryLang,
  type LuxuryMetaItem,
} from "@/lib/print/luxury-document";

const RECEIPT_TYPES = new Set(["payment_receipt"]);
const STOCK_TYPES = new Set([
  "inventory_document",
  "stock_transfer",
  "stock_receipt",
  "stock_issue",
  "delivery_note",
]);

function kickerFor(doc: UnifiedDocumentData, ar: boolean): string {
  const t = doc.docType ?? "customer_invoice";
  if (RECEIPT_TYPES.has(t)) return ar ? "السندات المالية" : "Financial vouchers";
  if (STOCK_TYPES.has(t)) return ar ? "مستندات المخزون" : "Inventory documents";
  if (t === "purchase_invoice" || t === "purchase_return") return ar ? "المشتريات" : "Purchases";
  if (t === "quotation") return ar ? "عروض الأسعار" : "Quotations";
  if (t === "mill_document" || t === "daily_ticket") return ar ? "مستندات التشغيل" : "Operations";
  return ar ? "المبيعات" : "Sales";
}

/** يفصل «سند قبض مالي (Receipt Voucher)» إلى عنوان عربي فقط في الواجهة العربية. */
function cleanTitle(title: string, ar: boolean): string {
  const t = (title ?? "").trim();
  if (!ar) return t;
  const stripped = t.replace(/\s*\((?=[^)]*[A-Za-z])[^)]*\)\s*$/, "").trim();
  return stripped || t;
}

export function renderVortexIdentityTemplate(
  doc: UnifiedDocumentData,
  L: InvoiceLabels,
  rtl: boolean,
  options?: TemplateRendererOptions,
): string {
  const lang: LuxuryLang = rtl ? "ar" : "en";
  const ar = rtl;
  const esc = escapeHtml;
  const c = doc.currency ?? "";
  const money = (n?: number, sign?: "-" | "+") => formatMoney(n, c, sign);
  const profile = options?.company ?? getCachedCompanyProfile();
  const opts = {
    showLogo: true,
    showCompanyInfo: true,
    showCustomerInfo: true,
    showDocNumberDate: true,
    showMovementInfo: true,
    showFinancialDetails: true,
    showPaymentInfo: true,
    showNotes: true,
    showSignatures: true,
    showFooter: true,
    showBarcode: false,
    showQrCode: false,
    ...doc.options,
    ...options,
  };
  const paper = opts.paperProfileId === "a5" || opts.paperSize === "A5" ? "A5" : "A4";

  const company = companyFromProfile(profile);
  if (!company.name) company.name = doc.company?.arabicName || doc.company?.name || "";
  if (!company.logoUrl) company.logoUrl = doc.company?.logoUrl || doc.company?.logo || null;
  if (!company.address) company.address = doc.company?.address || null;
  if (!company.phone) company.phone = doc.company?.phone || null;
  if (!company.taxNumber) company.taxNumber = doc.company?.vat || null;

  const isReceipt = RECEIPT_TYPES.has(doc.docType ?? "");
  const isStock = STOCK_TYPES.has(doc.docType ?? "");
  const title = cleanTitle(doc.title || (ar ? "فاتورة" : "Invoice"), ar);
  const revision =
    doc.revision && doc.revision > 1 ? ` · ${ar ? "نسخة" : "Rev."} ${doc.revision}` : "";

  const header = renderLuxuryHeader({
    lang,
    company,
    title,
    kicker: kickerFor(doc, ar),
    showLogo: opts.showLogo,
    showCompanyInfo: opts.showCompanyInfo,
    docLine:
      opts.showDocNumberDate && doc.number
        ? `${ar ? "رقم المستند" : "No."}: ${doc.number}${revision}`
        : undefined,
  });

  // ── Meta ribbon ─────────────────────────────────────────────────
  const meta: LuxuryMetaItem[] = [];
  if (opts.showDocNumberDate) {
    meta.push({
      label:
        isReceipt || isStock
          ? ar
            ? "رقم المستند"
            : "Document No."
          : L.invoice || (ar ? "الرقم" : "Number"),
      html: num(doc.number),
      icon: "doc",
    });
    meta.push({ label: L.date || (ar ? "التاريخ" : "Date"), value: doc.date, icon: "calendar" });
    if (doc.dueDate)
      meta.push({
        label: L.dueDate || (ar ? "تاريخ الاستحقاق" : "Due"),
        value: doc.dueDate,
        icon: "calendar",
      });
    if (doc.relatedRef)
      meta.push({ label: ar ? "المرجع" : "Reference", value: doc.relatedRef, icon: "tag" });
  }
  if (opts.showMovementInfo) {
    if (doc.movementType)
      meta.push({
        label: L.movementType || (ar ? "نوع الحركة" : "Movement"),
        value: doc.movementType,
        icon: "box",
      });
    if (doc.warehouse)
      meta.push({
        label: L.warehouse || (ar ? "المستودع" : "Warehouse"),
        value: doc.warehouse,
        icon: "box",
      });
    if (doc.destinationWarehouse)
      meta.push({
        label: L.destinationWarehouse || (ar ? "إلى مستودع" : "To"),
        value: doc.destinationWarehouse,
        icon: "box",
      });
    if (doc.operatorName)
      meta.push({
        label: L.operator || (ar ? "المنفّذ" : "Operator"),
        value: doc.operatorName,
        icon: "user",
      });
  }
  if (opts.showPaymentInfo && doc.payment)
    meta.push({
      label: L.payment || (ar ? "طريقة الدفع" : "Payment"),
      value: doc.payment,
      icon: "wallet",
    });
  if (doc.status)
    meta.push({ label: L.status || (ar ? "الحالة" : "Status"), value: doc.status, icon: "shield" });

  // ── Party card ──────────────────────────────────────────────────
  const kv = (k: string, v: string, cls = "") =>
    `<div class="lx-kv ${cls}"><span class="k">${esc(k)}</span><span class="v">${v}</span></div>`;
  const partyRows = [
    doc.partyName ? kv(ar ? "الاسم" : "Name", bidiText(doc.partyName, lang), "accent") : "",
    doc.partyPhone ? kv(ar ? "الهاتف" : "Phone", num(doc.partyPhone)) : "",
    doc.partyVat ? kv(ar ? "الرقم الضريبي" : "Tax No", num(doc.partyVat)) : "",
    doc.partyAddress ? kv(ar ? "العنوان" : "Address", bidiText(doc.partyAddress, lang)) : "",
  ].filter(Boolean);
  const partyLabel = (doc.partyLabel || L.billTo || (ar ? "بيانات الطرف" : "Party")).replace(
    /[:：]\s*$/,
    "",
  );
  const partyCard =
    opts.showCustomerInfo && partyRows.length
      ? `<div class="lx-card"><div class="lx-card-h">${esc(partyLabel)}</div><div class="lx-card-b">${partyRows.join("")}</div></div>`
      : "";

  // ── Financial summary (from the document's own figures) ─────────
  const finRow: FinancialRowRenderer = (label, valueHtml, tone = "default") =>
    kv(
      label,
      valueHtml,
      tone === "positive"
        ? "pos"
        : tone === "negative"
          ? "neg"
          : tone === "accent"
            ? "accent"
            : tone === "muted"
              ? "muted"
              : "",
    );
  const finRows: string[] = [];
  if (doc.subtotal !== undefined && !isReceipt)
    finRows.push(kv(L.subtotal || (ar ? "المجموع الفرعي" : "Subtotal"), money(doc.subtotal)));
  if ((doc.tax || 0) > 0) finRows.push(kv(L.tax || (ar ? "الضريبة" : "Tax"), money(doc.tax, "+")));
  if ((doc.discount || 0) > 0)
    finRows.push(kv(L.discount || (ar ? "الخصم" : "Discount"), money(doc.discount, "-"), "pos"));
  if (doc.total !== undefined)
    finRows.push(kv(L.grandTotal || (ar ? "الإجمالي" : "Total"), money(doc.total), "strong"));
  if (opts.showPaymentInfo) finRows.push(renderPaymentRows(doc, rtl, finRow));
  if (doc.paid !== undefined && !isReceipt)
    finRows.push(kv(L.paid || (ar ? "المدفوع" : "Paid"), money(doc.paid), "pos"));
  finRows.push(renderSettlementRows(doc, rtl, finRow));
  finRows.push(renderCurrencyRows(doc, rtl, finRow, { compact: true }));
  if ((doc.balance || 0) > 0 && !isReceipt)
    finRows.push(kv(L.balance || (ar ? "المتبقي" : "Balance"), money(doc.balance), "neg"));
  const finBody = finRows.filter(Boolean).join("");
  const summaryCard =
    opts.showFinancialDetails && finBody && !isStock
      ? `<div class="lx-card"><div class="lx-card-h">${ar ? "الملخص المالي" : "Financial summary"}</div><div class="lx-card-b">${finBody}</div></div>`
      : "";

  // ── KPI cards ───────────────────────────────────────────────────
  const kpis: LuxuryKpi[] = [];
  if (opts.showFinancialDetails && !isStock && doc.total !== undefined) {
    if (isReceipt) {
      kpis.push({
        label: ar ? "المبلغ" : "Amount",
        html: money(doc.total),
        tone: "ink",
        icon: "coins",
      });
      if (doc.partyBalanceAfter !== undefined)
        kpis.push({
          label: ar ? "رصيد الحساب بعد السند" : "Balance after",
          html: money(doc.partyBalanceAfter),
          icon: "scale",
        });
    } else {
      kpis.push({
        label: L.grandTotal || (ar ? "الإجمالي" : "Total"),
        html: money(doc.total),
        tone: "ink",
        icon: "coins",
      });
      if (doc.paid !== undefined)
        kpis.push({
          label: L.paid || (ar ? "المدفوع" : "Paid"),
          html: money(doc.paid),
          tone: "pos",
          icon: "wallet",
        });
      if (doc.balance !== undefined)
        kpis.push({
          label: L.balance || (ar ? "المتبقي" : "Balance"),
          html: money(doc.balance),
          tone: (doc.balance || 0) > 0 ? "neg" : undefined,
          icon: "scale",
        });
      kpis.push({ label: ar ? "عدد البنود" : "Lines", html: num(doc.lines.length), icon: "list" });
    }
  } else if (isStock) {
    const qty = doc.lines.reduce((s, l) => s + Number(l.qty || 0), 0);
    kpis.push({
      label: ar ? "عدد الأصناف" : "Items",
      html: num(doc.lines.length),
      tone: "ink",
      icon: "list",
    });
    kpis.push({
      label: ar ? "إجمالي الكميات" : "Total qty",
      html: num(formatPrintQuantity(qty)),
      icon: "box",
    });
    if (opts.showFinancialDetails && doc.total !== undefined && doc.total !== 0)
      kpis.push({
        label: ar ? "إجمالي القيمة" : "Total value",
        html: money(doc.total),
        tone: "gold",
        icon: "coins",
      });
  }

  // ── Lines table ─────────────────────────────────────────────────
  const hasPrice =
    !isStock ||
    doc.lines.some((l) => l.price !== undefined && l.price !== null && Number(l.price) !== 0);
  const showPrices = hasPrice && opts.showFinancialDetails;
  const hasCode = doc.lines.some((l) => l.code);
  const hasDiscount = doc.lines.some((l) => Number(l.discount || 0) !== 0);
  const hasTax = doc.lines.some((l) => Number(l.tax || 0) !== 0);
  const s = rtl ? "right" : "left";
  const e = rtl ? "left" : "right";
  const head = [
    `<th style="text-align:center;width:1%">#</th>`,
    hasCode ? `<th style="text-align:${s}">${esc(L.code || (ar ? "الكود" : "Code"))}</th>` : "",
    `<th style="text-align:${s}">${esc(isReceipt ? (ar ? "البيان" : "Description") : L.product || (ar ? "الصنف" : "Item"))}</th>`,
    isReceipt ? "" : `<th style="text-align:center">${esc(L.qty || (ar ? "الكمية" : "Qty"))}</th>`,
    showPrices && !isReceipt
      ? `<th style="text-align:${e}">${esc(L.price || (ar ? "السعر" : "Price"))}</th>`
      : "",
    showPrices && hasDiscount
      ? `<th style="text-align:${e}">${esc(L.discount || (ar ? "الخصم" : "Discount"))}</th>`
      : "",
    showPrices && hasTax
      ? `<th style="text-align:${e}">${esc(L.tax || (ar ? "الضريبة" : "Tax"))}</th>`
      : "",
    showPrices
      ? `<th style="text-align:${e}">${esc(isReceipt ? (ar ? "المبلغ" : "Amount") : L.total || (ar ? "الإجمالي" : "Total"))}</th>`
      : "",
  ].filter(Boolean);
  const rows = doc.lines
    .map((l, i) => {
      const name = productNameWithoutUnit(l.product, l.unit);
      const note = l.note
        ? `<div style="font-size:.86em;color:var(--muted);font-weight:500">${bidiText(l.note, lang)}</div>`
        : "";
      return `<tr>${[
        `<td class="idx">${num(i + 1)}</td>`,
        hasCode ? `<td style="text-align:${s}">${l.code ? num(l.code) : "—"}</td>` : "",
        `<td class="strong" style="text-align:${s}">${bidiText(name, lang)}${note}</td>`,
        isReceipt
          ? ""
          : `<td class="n" style="text-align:center">${num(formatPrintQuantity(Number(l.qty) || 0))}${l.unit ? ` <span class="lx-badge">${esc(l.unit)}</span>` : ""}</td>`,
        showPrices && !isReceipt
          ? `<td class="n" style="text-align:${e}">${money(l.price)}</td>`
          : "",
        showPrices && hasDiscount
          ? `<td class="n" style="text-align:${e}">${Number(l.discount || 0) ? money(l.discount, "-") : "—"}</td>`
          : "",
        showPrices && hasTax
          ? `<td class="n" style="text-align:${e}">${Number(l.tax || 0) ? money(l.tax) : "—"}</td>`
          : "",
        showPrices
          ? `<td class="n strong" style="text-align:${e}">${money(l.total ?? Number(l.qty || 0) * Number(l.price || 0))}</td>`
          : "",
      ].join("")}</tr>`;
    })
    .join("");
  const colCount = head.length;
  let foot = "";
  if (doc.lines.length > 1 && !isReceipt) {
    const qty = doc.lines.reduce((sum, l) => sum + Number(l.qty || 0), 0);
    const lead = 1 + (hasCode ? 1 : 0) + 1;
    const lineTotal = doc.lines.reduce(
      (sum, l) => sum + Number(l.total ?? Number(l.qty || 0) * Number(l.price || 0)),
      0,
    );
    const tail = colCount - lead - 1;
    foot = `<tfoot><tr class="lx-total"><td colspan="${lead}" class="lx-total-label" style="text-align:${s}">${ar ? "الإجمالي" : "Totals"}</td><td class="n" style="text-align:center">${num(formatPrintQuantity(qty))}</td>${
      showPrices
        ? `${tail > 1 ? `<td colspan="${tail - 1}"></td>` : ""}<td class="n" style="text-align:${e}">${money(lineTotal)}</td>`
        : tail > 0
          ? `<td colspan="${tail}"></td>`
          : ""
    }</tr></tfoot>`;
  }
  const table = `<table class="lx-table"><thead><tr>${head.join("")}</tr></thead><tbody>${
    rows ||
    `<tr><td class="empty" colspan="${colCount}">${ar ? "لا توجد بنود" : "No lines"}</td></tr>`
  }</tbody>${foot}</table>`;

  // ── Amount in words / notes / codes ─────────────────────────────
  const words =
    ar && opts.showFinancialDetails && !isStock && doc.total
      ? `<div class="lx-notice"><b>${ar ? "المبلغ كتابة:" : "Amount in words:"}</b> ${esc(numberToArabicWords(doc.total, doc.currencyCode || c))}</div>`
      : "";
  const notes =
    opts.showNotes && (doc.notes || doc.terms)
      ? `<div class="lx-notes">${doc.notes ? `<b>${esc(L.notes || (ar ? "ملاحظات" : "Notes"))}:</b> ${bidiText(doc.notes, lang)}` : ""}${
          doc.terms
            ? `${doc.notes ? "<br>" : ""}<b>${ar ? "الشروط" : "Terms"}:</b> ${bidiText(doc.terms, lang)}`
            : ""
        }</div>`
      : "";
  const codes =
    (opts.showBarcode || opts.showQrCode) && doc.number
      ? `<div style="display:flex;justify-content:center;align-items:center;gap:22px;margin-top:10px;break-inside:avoid">${
          opts.showBarcode ? `<div>${generateBarcodeSvg(doc.number, 38)}</div>` : ""
        }${opts.showQrCode ? `<div>${generateQrCodeSvg(doc.id || doc.number, 84)}</div>` : ""}</div>`
      : "";

  // ── Signatures ──────────────────────────────────────────────────
  const sigLabels = isStock
    ? [
        L.warehouseKeeperSignature || (ar ? "أمين المستودع" : "Storekeeper"),
        L.recipientSignature || (ar ? "المستلم" : "Recipient"),
        L.authorizedSignature || (ar ? "المعتمد" : "Authorized"),
      ]
    : isReceipt
      ? [
          ar ? "المستلم / الدافع" : "Payer / Payee",
          ar ? "أمين الصندوق" : "Cashier",
          ar ? "المدير المالي" : "Finance manager",
        ]
      : [
          L.recipientSignature || (ar ? "توقيع العميل / المستلم" : "Customer"),
          L.authorizedSignature || (ar ? "المسؤول المالي" : "Authorized"),
        ];

  const grid =
    partyCard && summaryCard
      ? `<div class="lx-grid2">${partyCard}${summaryCard}</div>`
      : partyCard || summaryCard
        ? `<div style="margin-bottom:11px">${partyCard || summaryCard}</div>`
        : "";

  const body = `
  ${header}
  ${renderMetaRibbon(meta, lang)}
  ${renderKpis(kpis, lang)}
  ${grid}
  ${renderSectionTitle(isReceipt ? (ar ? "تفاصيل السند" : "Voucher details") : ar ? "تفاصيل البنود" : "Line items", lang)}
  ${table}
  ${words}
  ${notes}
  ${codes}
  ${opts.showSignatures ? renderSignatures(lang, sigLabels) : ""}
  ${opts.showFooter && L.thanks && !isStock && !isReceipt ? `<div class="lx-endnote">${esc(L.thanks)}</div>` : ""}`;

  return luxuryDocument({
    lang,
    title: `${title} ${doc.number ?? ""}`.trim(),
    body,
    paper,
    density: paper === "A5" ? "compact" : doc.lines.length > 18 ? "compact" : "regular",
  });
}
