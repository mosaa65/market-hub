import {
  UnifiedDocumentData,
  InvoiceLabels,
  escapeHtml,
  formatMoney,
  formatPrintQuantity,
  formatMoneyText,
  productNameWithoutUnit,
  CustomFieldOptions,
  type DocumentLine,
} from "./types";
import {
  renderCurrencyRows,
  renderPaymentRows,
  renderSettlementRows,
  type FinancialRowRenderer,
} from "./financial-blocks";
import { getCachedCompanyProfile } from "@/lib/printing/company-profile";
import {
  COMPANY_RIGHTS_TEXT,
  renderUniversalFooter,
  UNIVERSAL_FOOTER_CSS,
} from "@/lib/printing/footer";
import { formatPrintedDateTime } from "@/lib/printing/date-time";
import {
  buildDocumentQrPayload,
  generateBarcodeSvg,
  generateQrCodeSvg,
} from "@/lib/printing/barcode-qr";
import { numberToArabicWords } from "./tafqeet";

/**
 * Milling Service Master Template (A4 / A5 Luxury Format)
 * القالب الرسمي الأنيق لخدمات المطحنة، الاستلام، الفواتير، وسندات التسليم.
 * مستعاد من النسخة المعتمدة والمطورة بفواصل Hairline أنيقة وصندوق بيانات مالي وهيكل توقيع معتمد.
 */
export function renderMillingMasterTemplate(
  doc: UnifiedDocumentData,
  L: InvoiceLabels,
  rtl: boolean,
  options?: CustomFieldOptions,
): string {
  const c = doc.currency ?? "";
  const esc = escapeHtml;
  const money = (n?: number) => formatMoney(n, c);
  const qty = (n?: number) =>
    n === undefined || n === null ? "—" : formatPrintQuantity(Number(n));
  const isCustodyLine = (l: DocumentLine) =>
    l.kind === "grain_intake" ||
    l.kind === "grain_milled" ||
    l.kind === "milling_output" ||
    l.kind === "delivery" ||
    ((l.price === 0 || l.price === undefined) && (l.total === 0 || l.total === undefined));
  /** «20 كيس × 50 كجم · 1,000 كجم» لبنود الحبوب، وإلا الملاحظة. */
  const custodyDetail = (l: DocumentLine) => {
    const bags = l.bags ?? (l.unit === "كجم" ? undefined : l.qty);
    const kg = l.kg ?? l.currentKg ?? l.remainingKg;
    const size =
      l.bagSizeKg && l.bagSizeKg > 0 ? l.bagSizeKg : bags && kg ? Number(kg) / Number(bags) : 0;
    const parts = [
      bags ? `${qty(bags)} كيس${size > 0 ? ` × ${formatPrintQuantity(size)} كجم` : ""}` : "",
      kg ? `${qty(kg)} كجم` : "",
    ].filter(Boolean);
    return parts.join(" · ") || l.note || "—";
  };
  const companyProfile = getCachedCompanyProfile();

  const opts = {
    showLogo: true,
    showCompanyInfo: true,
    showCustomerInfo: true,
    showDocNumberDate: true,
    showMovementInfo: true,
    showFinancialDetails: true,
    showPaymentInfo: true,
    showNotes: true,
    showSignatures: false,
    showFooter: true,
    showBarcode: true,
    showQrCode: false,
    ...doc.options,
    ...options,
  };

  const isDelivery = doc.docType === "delivery_note";
  const title = esc(doc.title || (isDelivery ? "فاتورة تسليم" : "فاتورة استلام"));

  const compName = esc(
    doc.company?.arabicName ||
      doc.company?.name ||
      companyProfile.arabicName ||
      companyProfile.name ||
      "",
  );
  const compAddress = esc(doc.company?.address || companyProfile.address || "");
  const compPhone = esc(
    doc.company?.phone || companyProfile.phone || companyProfile.contacts[0] || "",
  );
  const compVat = esc(doc.company?.vat || companyProfile.taxNumber || "");
  const logoUrl = doc.company?.logo || companyProfile.logoUrl;
  const logoHtml =
    opts.showLogo && logoUrl
      ? `<img class="company-logo" src="${esc(logoUrl)}" alt="${compName}" />`
      : "";

  // Barcode & QR Svg
  const barcodeSvg = opts.showBarcode && doc.number ? generateBarcodeSvg(doc.number, 42) : "";
  const qrSvg =
    opts.showQrCode && doc.number
      ? generateQrCodeSvg(
          `${compName}\nرقم: ${doc.number}\nالتاريخ: ${formatPrintedDateTime(doc.date)}\nالإجمالي: ${formatMoneyText(doc.total || 0, c)}`,
          75,
        )
      : "";

  // Build table lines or item rows with hairline dividers
  const hasLines = doc.lines && doc.lines.length > 0;
  const lineRowsHtml = hasLines
    ? doc.lines
        .map(
          (l, i) => `
        <tr style="${i < doc.lines.length - 1 ? "border-bottom: 1px solid rgba(0, 0, 0, 0.08);" : ""}">
          <td style="padding: 10px 8px; font-weight: bold; color: #0f172a;">${esc(productNameWithoutUnit(l.product, l.unit))}</td>
          ${
            isDelivery
              ? `<td style="padding: 10px 8px; text-align: center; font-weight: 800; color: #059669;">${qty(l.qty)}${l.unit ? ` ${esc(l.unit)}` : ""}${l.currentKg ? ` <small style="color:#64748b">(${qty(l.currentKg)} كجم)</small>` : ""}</td>
                 <td style="padding: 10px 8px; text-align: left; font-size: 11px; color: #64748b;">${esc(l.note && !/^\d[\d.,]*\s*كجم$/.test(l.note.trim()) ? l.note : "—")}</td>`
              : `<td style="padding: 10px 8px; color: #475569;">${esc(isCustodyLine(l) ? custodyDetail(l) : l.note || l.unit || "—")}</td>
                 <td style="padding: 10px 8px; text-align: center; font-weight: 700; color: #0f172a;">${qty(l.qty)} ${esc(l.unit || "")}</td>
                 <td style="padding: 10px 8px; text-align: left; font-weight: 600; color: #0f172a;">${isCustodyLine(l) ? `<span style="color:#94a3b8">—</span>` : money(l.price)}</td>
                 <td style="padding: 10px 8px; text-align: left; font-weight: bold; color: #0f172a;">${isCustodyLine(l) ? `<span style="color:#059669;font-size:11px">أمانة العميل</span>` : money(l.total)}</td>`
          }
        </tr>`,
        )
        .join("")
    : "";

  const tafqeetText = doc.total ? numberToArabicWords(doc.total, doc.currencyCode || c) : "";
  const finRow: FinancialRowRenderer = (label, valueHtml, tone = "default") =>
    `<div class="totals-row" style="${
      tone === "muted"
        ? "color:#64748b;font-size:12px;"
        : tone === "accent"
          ? "color:#4338ca;font-weight:700;"
          : tone === "positive"
            ? "color:#047857;font-weight:700;"
            : tone === "negative"
              ? "color:#dc2626;font-weight:700;"
              : ""
    }"><span>${esc(label)}:</span><span>${valueHtml}</span></div>`;

  return `<!DOCTYPE html>
<html dir="${rtl ? "rtl" : "ltr"}" lang="${rtl ? "ar" : "en"}">
<head>
  <meta charset="utf-8" />
  <title>${esc(doc.number)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
      font-size: 13px;
      color: #1e293b;
      background: #fff;
      margin: 0;
      padding: 16px;
    }
    .milling-card {
      max-width: 820px;
      margin: 0 auto;
      border: 1px solid #cbd5e1;
      border-radius: 14px;
      padding: 24px;
      background: #ffffff;
      box-shadow: 0 1px 3px rgba(0,0,0,0.04);
    }
    .header-bar {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 16px;
      margin-bottom: 18px;
    }
    .company-title { font-size: 21px; font-weight: 900; color: #0f172a; margin: 0; }
    .company-sub { font-size: 12px; color: #64748b; margin-top: 4px; }
    .company-logo { display:block; max-width:32mm; max-height:18mm; object-fit:contain; margin:0 auto 6px; }
    .doc-badge {
      text-align: ${rtl ? "left" : "right"};
    }
    .doc-badge h2 {
      margin: 0;
      font-size: 18px;
      font-weight: 800;
      color: #d97706;
    }
    .doc-badge .doc-num {
      font-family: monospace;
      font-weight: 800;
      font-size: 15px;
      margin-top: 4px;
      color: #0f172a;
    }
    .meta-box {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 12px 16px;
      margin-bottom: 20px;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 12px;
    }
    .meta-item {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding-bottom: 4px;
      border-bottom: 1px solid rgba(0, 0, 0, 0.06);
    }
    .meta-label { font-size: 11px; color: #64748b; font-weight: 600; }
    .meta-val { font-size: 13px; color: #0f172a; font-weight: 800; }

    .hairline-table {
      width: 100%;
      border-collapse: collapse;
      margin: 16px 0;
    }
    .hairline-table th {
      background: #f1f5f9;
      color: #334155;
      font-weight: 700;
      text-align: ${rtl ? "right" : "left"};
      padding: 10px 8px;
      font-size: 12px;
      border-bottom: 2px solid #cbd5e1;
    }
    .hairline-table td {
      border-bottom: 1px solid rgba(0, 0, 0, 0.08);
    }

    .milling-details-box {
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      overflow: hidden;
      margin-bottom: 20px;
    }
    .hairline-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 10px 14px;
      border-bottom: 1px solid rgba(0, 0, 0, 0.08);
    }
    .hairline-row:last-child {
      border-bottom: none;
    }
    .hairline-row-label { color: #475569; font-weight: 500; }
    .hairline-row-val { font-weight: 700; color: #0f172a; }

    .totals-wrapper {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-top: 16px;
      gap: 16px;
    }
    .tafqeet-box {
      flex: 1;
      padding: 10px 14px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      font-size: 12px;
      color: #334155;
    }
    .totals-box {
      width: 300px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 12px 16px;
    }
    .totals-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 4px 0;
      font-size: 12.5px;
    }
    .totals-row.grand {
      font-size: 14.5px;
      font-weight: 900;
      color: #0f172a;
      border-top: 2px solid #cbd5e1;
      border-bottom: 2px solid #cbd5e1;
      padding: 6px 0;
      margin: 6px 0;
    }

    .sig-section {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 32px;
      margin-top: 36px;
      padding-top: 16px;
      border-top: 1px dashed #cbd5e1;
      text-align: center;
    }
    .sig-line {
      margin-top: 40px;
      border-bottom: 1px solid #94a3b8;
    }

    .inama-footer {
      margin-top: 24px;
      padding-top: 12px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11px;
      color: #64748b;
    }
    .inama-badge {
      display: inline-block;
      font-weight: 700;
      color: #0284c7;
      letter-spacing: 0.2px;
    }
  </style>
</head>
<body onload="window.print()">
  <div class="milling-card">
    <!-- Header -->
    <div class="header-bar">
      <div>
        ${logoHtml}
        ${opts.showCompanyInfo ? `<h1 class="company-title">${compName}</h1>` : ""}
        ${opts.showCompanyInfo && compAddress ? `<div class="company-sub">${compAddress}</div>` : ""}
        ${opts.showCompanyInfo && compPhone ? `<div class="company-sub">هاتف: ${compPhone}</div>` : ""}
        ${opts.showCompanyInfo && compVat ? `<div class="company-sub">الرقم الضريبي: ${compVat}</div>` : ""}
      </div>
      <div class="doc-badge">
        <h2>${title}</h2>
        ${opts.showDocNumberDate ? `<div class="doc-num">${esc(doc.number)}</div>` : ""}
        ${qrSvg ? `<div style="margin-top: 6px;">${qrSvg}</div>` : ""}
      </div>
    </div>

    <!-- Metadata Box -->
    <div class="meta-box">
      ${
        opts.showDocNumberDate
          ? `
      <div class="meta-item">
        <span class="meta-label">تاريخ ووقت المعاملة:</span>
        <span class="meta-val">${esc(formatPrintedDateTime(doc.date))}</span>
      </div>`
          : ""
      }
      ${
        opts.showCustomerInfo && doc.partyName
          ? `
      <div class="meta-item">
        <span class="meta-label">${esc(doc.partyLabel || "العميل المستفيد")}:</span>
        <span class="meta-val">${esc(doc.partyName)}</span>
      </div>
      ${
        doc.partyPhone
          ? `
      <div class="meta-item">
        <span class="meta-label">هاتف العميل:</span>
        <span class="meta-val">${esc(doc.partyPhone)}</span>
      </div>`
          : ""
      }`
          : ""
      }
      ${
        doc.warehouse
          ? `
      <div class="meta-item">
        <span class="meta-label">المستودع / الصالة:</span>
        <span class="meta-val">${esc(doc.warehouse)}</span>
      </div>`
          : ""
      }
      ${
        doc.payment
          ? `
      <div class="meta-item">
        <span class="meta-label">طريقة الدفع:</span>
        <span class="meta-val">${esc(doc.payment)}</span>
      </div>`
          : ""
      }
      ${doc.operatorName ? `<div class="meta-item"><span class="meta-label">البائع / المستخدم:</span><span class="meta-val">${esc(doc.operatorName)}</span></div>` : ""}
    </div>

    <!-- Table of Lines -->
    ${
      hasLines
        ? `
    <table class="hairline-table">
      <thead>
        <tr>
          <th>الصنف / بيان الخدمة</th>
          ${
            isDelivery
              ? `<th style="text-align: center;">الكمية</th>
                 <th style="text-align: left;">الملاحظات</th>`
              : `<th>المواصفات</th>
                  <th style="text-align: center;">العدد</th>
                 <th style="text-align: left;">سعر الوحدة</th>
                 <th style="text-align: left;">الإجمالي</th>`
          }
        </tr>
      </thead>
      <tbody>
        ${lineRowsHtml}
      </tbody>
    </table>`
        : `
    <div class="milling-details-box">
      <div class="hairline-row">
        <span class="hairline-row-label">نوع الحركة:</span>
        <span class="hairline-row-val">${esc(doc.movementType || "طحن وخدمات العملاء")}</span>
      </div>
      <div class="hairline-row">
        <span class="hairline-row-label">إجمالي العمليات:</span>
        <span class="hairline-row-val">${money(doc.total)}</span>
      </div>
    </div>`
    }

    <!-- Financial Totals (Hidden if delivery without charges) -->
    ${
      opts.showFinancialDetails && !isDelivery
        ? `
    <div class="totals-wrapper">
      <div class="tafqeet-box">
        <strong>المبلغ كتابة:</strong>
        <p style="margin: 4px 0 0; font-weight: 600; color: #0f172a;">${tafqeetText || "—"}</p>
        ${barcodeSvg ? `<div style="margin-top: 10px;">${barcodeSvg}</div>` : ""}
      </div>

      <div class="totals-box">
        <div class="totals-row">
          <span>${esc(L.subtotal)}:</span>
          <span>${money(doc.subtotal || doc.total)}</span>
        </div>
        ${
          (doc.discount || 0) > 0
            ? `
        <div class="totals-row" style="color: #16a34a; font-weight: 600;">
          <span>${esc(L.discount)}:</span>
          <span>${formatMoney(doc.discount, c, "-")}</span>
        </div>`
            : ""
        }
        ${
          (doc.tax || 0) > 0
            ? `
        <div class="totals-row">
          <span>${esc(L.tax)}:</span>
          <span>${money(doc.tax)}</span>
        </div>`
            : ""
        }
        <div class="totals-row grand">
          <span>${esc(L.grandTotal)}:</span>
          <span>${money(doc.total)}</span>
        </div>
        ${
          doc.paid !== undefined
            ? `
        <div class="totals-row" style="color: #0284c7; font-weight: 700;">
          <span>المدفوع:</span>
          <span>${money(doc.paid)}</span>
        </div>`
            : ""
        }
        ${renderPaymentRows(doc, rtl, finRow)}
        ${renderSettlementRows(doc, rtl, finRow)}
        ${renderCurrencyRows(doc, rtl, finRow, { compact: true })}
        ${
          (doc.balance || 0) > 0
            ? `
        <div class="totals-row" style="color: #dc2626; font-weight: 800;">
          <span>المتبقي ذمة (آجل):</span>
          <span>${money(doc.balance)}</span>
        </div>`
            : ""
        }
      </div>
    </div>`
        : ""
    }

    <!-- Notes -->
    ${
      opts.showNotes && doc.notes
        ? `
    <div style="margin-top: 16px; padding: 10px 14px; background: #fffbeb; border: 1px solid #fef3c7; border-radius: 8px; font-size: 12px; color: #92400e;">
      <strong>ملاحظات وبيان العملية:</strong> ${esc(doc.notes)}
    </div>`
        : ""
    }

    <!-- Signatures -->
    ${
      opts.showSignatures
        ? `
    <div class="sig-section">
      <div>
        <p style="margin: 0; font-weight: 700; color: #0f172a;">توقيع العميل / المستلم</p>
        <div class="sig-line"></div>
      </div>
      <div>
        <p style="margin: 0; font-weight: 700; color: #0f172a;">مشرف صالة المطحنة والتسليم</p>
        <div class="sig-line"></div>
      </div>
    </div>`
        : ""
    }

    ${
      opts.showFooter
        ? `
    <div class="inama-footer">
      <span>تاريخ الطباعة: ${formatPrintedDateTime(new Date())}</span>
      ${L.poweredBy ? `<span class="inama-badge">${esc(L.poweredBy)}</span>` : ""}
    </div>`
        : ""
    }
    <div style="text-align:center;font-size:7.5px;color:#9ca3af;padding:2px 0">${COMPANY_RIGHTS_TEXT}</div>
  </div>
</body>
</html>`;
}

/**
 * Milling Thermal Template (POS 80mm / 58mm)
 * إيصال المطحنة الحراري الموحد: استلام الحبوب، تشغيل الطحن، وتسليم النواتج.
 *
 * التصميم:
 *  - هوية لونية هادئة لكل نوع (قمحي للاستلام، نيلي للطحن، زمردي للتسليم) تُطبع
 *    بتدرّج رمادي واضح على الطابعات الحرارية أحادية اللون.
 *  - كل بند حبوب يعرض: العدد × سعة الكيس، الوزن الصافي، والمتبقي — من حقول
 *    `kind/bags/kg/bagSizeKg` الصريحة، مع رجوع للبادئات النصية للمستندات القديمة.
 *  - البيانات المالية من الكتل المشتركة: العملة، سعر الصرف، أرجل السداد، الرصيد.
 *  - المبالغ برمز العملة يسار الرقم دائمًا.
 */
type MillingKind = "grain_intake" | "milling_output" | "delivery" | "service" | "item";

function resolveMillingKind(line: DocumentLine, docType: string): MillingKind {
  if (line.kind === "grain_intake" || line.kind === "grain_milled") return "grain_intake";
  if (line.kind === "milling_output") return "milling_output";
  if (line.kind === "delivery") return "delivery";
  if (line.kind === "service") return "service";
  if (line.kind === "item") return "item";
  const name = String(line.product ?? "").trim();
  if (name.startsWith("حبوب مستلمة:")) return "grain_intake";
  if (name.startsWith("ناتج طحن:"))
    return docType === "delivery_note" ? "delivery" : "milling_output";
  const custody =
    (line.price === 0 || line.price === undefined) &&
    (line.total === 0 || line.total === undefined);
  if (docType === "delivery_note" && custody) return "delivery";
  return custody && docType === "mill_document" ? "milling_output" : "item";
}

const stripMillingPrefix = (name: string) =>
  String(name ?? "")
    .replace(/^\s*(حبوب مستلمة|ناتج طحن)\s*:\s*/i, "")
    .trim();

export function renderMillingThermalTemplate(
  doc: UnifiedDocumentData,
  L: InvoiceLabels,
  rtl: boolean,
  options?: CustomFieldOptions,
): string {
  void L;
  const c = doc.currency ?? "";
  const esc = escapeHtml;
  const money = (n?: number, sign?: "-" | "+") => formatMoney(n, c, sign);
  const qtyText = (n?: number) =>
    n === undefined || n === null ? "—" : formatPrintQuantity(Number(n));
  const kgText = (n?: number) =>
    n === undefined || n === null || !Number.isFinite(Number(n))
      ? "—"
      : `${formatPrintQuantity(Number(n))} كجم`;
  const companyProfile = getCachedCompanyProfile();

  const opts = {
    showLogo: true,
    showCompanyInfo: true,
    showCustomerInfo: true,
    showDocNumberDate: true,
    showFinancialDetails: true,
    showPaymentInfo: true,
    showMovementInfo: true,
    showNotes: true,
    showSignatures: false,
    showFooter: false,
    showBarcode: true,
    showQrCode: false,
    ...doc.options,
    ...options,
  };

  const docType = String(doc.docType ?? "");
  const lines = doc.lines ?? [];
  const classified = lines.map((line) => ({ line, kind: resolveMillingKind(line, docType) }));
  const grains = classified.filter((x) => x.kind === "grain_intake").map((x) => x.line);
  const outputs = classified.filter((x) => x.kind === "milling_output").map((x) => x.line);
  const deliveries = classified.filter((x) => x.kind === "delivery").map((x) => x.line);
  const services = classified.filter((x) => x.kind === "service").map((x) => x.line);
  const items = classified.filter((x) => x.kind === "item").map((x) => x.line);

  const variant: "intake" | "milling" | "delivery" | "invoice" =
    docType === "delivery_note" || deliveries.length > 0
      ? "delivery"
      : outputs.length > 0
        ? "milling"
        : grains.length > 0
          ? "intake"
          : "invoice";
  const theme = {
    intake: { accent: "#a15c07", soft: "#fdf8ee", line: "#e9d5aa", label: "حبوب العميل (أمانة)" },
    milling: { accent: "#3f3cbb", soft: "#f4f5fe", line: "#cfd2fb", label: "" },
    delivery: { accent: "#047857", soft: "#f0fdf7", line: "#b7ebd3", label: "" },
    invoice: { accent: "#1f2937", soft: "#f6f7f9", line: "#e3e6ea", label: "" },
  }[variant];
  const defaultTitle = {
    intake: "سند استلام حبوب",
    milling: "سند تشغيل الطحن",
    delivery: "سند تسليم نواتج الطحن",
    invoice: "فاتورة",
  }[variant];
  const title = esc(doc.title || defaultTitle);
  const rawStatus = String(doc.status ?? "").trim();
  const normalizedStatus = variant === "delivery" && rawStatus === "تم التسليم" ? "" : rawStatus;
  const sublineParts = [theme.label, normalizedStatus].filter(Boolean);
  const subline = sublineParts.join(" · ");

  const rawCompanyName =
    doc.company?.arabicName ||
    doc.company?.name ||
    companyProfile.arabicName ||
    companyProfile.name ||
    "";
  const compName = esc(rawCompanyName);
  const compAddress = esc(doc.company?.address || companyProfile.address || "");
  const compPhone = esc(
    doc.company?.phone || companyProfile.phone || companyProfile.contacts[0] || "",
  );
  const logoUrl = doc.company?.logo || companyProfile.logoUrl;
  const barcodeHtml = opts.showBarcode && doc.number ? generateBarcodeSvg(doc.number, 34) : "";
  const qrPayload = buildDocumentQrPayload({
    id: doc.id,
    number: doc.number,
    date: formatPrintedDateTime(doc.date),
    total: doc.total ?? 0,
  });
  const qrHtml = opts.showQrCode && doc.number ? generateQrCodeSvg(qrPayload, 72) : "";

  const meta = (label: string, value: string | undefined, dir = "auto") =>
    value && String(value).trim()
      ? `<div class="mt-meta-row"><span>${esc(label)}</span><strong dir="${dir}">${esc(String(value))}</strong></div>`
      : "";
  const relatedInvoice = doc.relatedRef?.replace(/^\s*فاتورة\s+(?:رسمية|الأجور)\s*/i, "").trim();

  const bagsOf = (line: DocumentLine) =>
    line.bags !== undefined
      ? Number(line.bags) || 0
      : line.unit === "كجم"
        ? 0
        : Number(line.qty) || 0;
  const kgOf = (line: DocumentLine, fallback?: number) =>
    line.kg !== undefined ? Number(line.kg) : fallback !== undefined ? fallback : undefined;
  const bagSizeOf = (line: DocumentLine) => {
    if (line.bagSizeKg && line.bagSizeKg > 0) return Number(line.bagSizeKg);
    const bags = bagsOf(line);
    const kg = kgOf(line, line.currentKg ?? line.remainingKg);
    return bags > 0 && kg && kg > 0 ? kg / bags : 0;
  };
  // أصناف الأمانات تُطبع بعدد مجرد بلا نص وحدة (قرار سابق)، مع سعة الكيس توضيحًا.
  const bagsCell = (line: DocumentLine) => {
    const bags = bagsOf(line);
    if (bags <= 0) return "—";
    const size = bagSizeOf(line);
    const unit =
      line.unit && line.unit !== "كجم" && line.unit !== "كيس" ? ` ${esc(line.unit)}` : "";
    return `${qtyText(bags)}${unit}${size > 0 ? ` <small>(سعة ${formatPrintQuantity(size)} كجم)</small>` : ""}`;
  };

  const metric = (label: string, value: string, strong = false) =>
    `<div class="mt-metric${strong ? " strong" : ""}"><span>${esc(label)}</span><b>${value}</b></div>`;

  const grainCard = (line: DocumentLine) => {
    const bags = bagsOf(line);
    const kg = kgOf(line, line.remainingKg ?? line.currentKg);
    const remainingBags = line.remainingQty;
    const showRemaining =
      remainingBags !== undefined && remainingBags !== null && remainingBags !== bags;
    return `<article class="mt-card">
      <header><strong>${esc(stripMillingPrefix(line.product))}</strong>${
        line.code ? `<em dir="ltr">${esc(line.code)}</em>` : ""
      }</header>
      <div class="mt-metrics${bags > 0 ? "" : " single"}">
        ${bags > 0 ? metric("العدد", bagsCell(line)) : ""}
        ${metric("الوزن الصافي", kgText(kg), true)}
      </div>
      ${
        showRemaining
          ? `<div class="mt-card-foot"><span>غير المطحون</span><b>${
              remainingBags === 0 ? "تم الطحن بالكامل" : qtyText(remainingBags)
            }</b></div>`
          : ""
      }
    </article>`;
  };

  const outputCard = (line: DocumentLine) => {
    const produced = line.previousQty;
    const delivered =
      produced !== undefined && line.remainingQty !== undefined
        ? Math.max(0, produced - line.remainingQty)
        : undefined;
    return `<article class="mt-card">
      <header><strong>${esc(stripMillingPrefix(line.product))}</strong></header>
      <div class="mt-metrics">
        ${metric("المنتَج", bagsCell(line))}
        ${metric("الوزن", kgText(kgOf(line, line.previousKg)), true)}
        ${delivered !== undefined ? metric("المسلَّم", qtyText(delivered)) : ""}
        ${line.remainingQty !== undefined ? metric("المتبقي", `${qtyText(line.remainingQty)}${line.remainingKg !== undefined ? `<small> / ${kgText(line.remainingKg)}</small>` : ""}`) : ""}
      </div>
    </article>`;
  };

  const deliveryCard = (line: DocumentLine) => {
    const bags = bagsOf(line);
    const deliveredKg = kgOf(line, line.currentKg);
    return `<article class="mt-card">
      <header><strong>${esc(stripMillingPrefix(line.product))}</strong>${
        line.code ? `<em dir="ltr">${esc(line.code)}</em>` : ""
      }</header>
      <div class="mt-metrics${bags > 0 ? "" : " single"}">
        ${bags > 0 ? metric("العدد", bagsCell(line)) : ""}
        ${metric("الوزن", kgText(deliveredKg), true)}
      </div>
      ${opts.showNotes && line.note && !/^\d[\d.,]*\s*كجم$/.test(line.note.trim()) ? `<p class="mt-note">${esc(line.note)}</p>` : ""}
    </article>`;
  };

  const itemRow = (line: DocumentLine) => {
    const lineTotal = line.total ?? (Number(line.qty) || 0) * (Number(line.price) || 0);
    return `<div class="mt-item">
      <div class="mt-item-head"><strong>${esc(productNameWithoutUnit(line.product, line.unit))}</strong><b>${money(lineTotal)}</b></div>
      <div class="mt-item-sub"><span dir="auto">${qtyText(line.qty)}${line.unit ? ` ${esc(line.unit)}` : ""}${
        line.price !== undefined ? ` × ${money(line.price)}` : ""
      }</span>${(line.discount || 0) > 0 ? `<span>خصم ${money(line.discount)}</span>` : ""}</div>
      ${opts.showNotes && line.note ? `<p class="mt-note">${esc(line.note)}</p>` : ""}
    </div>`;
  };

  const sumBy = (arr: DocumentLine[], pick: (l: DocumentLine) => number | undefined) =>
    arr.reduce((acc, l) => acc + (Number(pick(l)) || 0), 0);
  const summaryStrip = (
    arr: DocumentLine[],
    kgPick: (l: DocumentLine) => number | undefined,
    label: string,
  ) => {
    if (arr.length < 2) return "";
    const bags = sumBy(arr, bagsOf);
    const kg = sumBy(arr, kgPick);
    return `<div class="mt-strip"><span>${esc(label)}</span><b>${bags > 0 ? `${qtyText(bags)} كيس` : ""}${bags > 0 && kg > 0 ? " · " : ""}${kg > 0 ? kgText(kg) : ""}</b></div>`;
  };

  const section = (heading: string, body: string, extra = "") =>
    body
      ? `<section class="mt-section"><h2><i></i>${esc(heading)}</h2>${body}${extra}</section>`
      : "";

  const bodyHtml = [
    section(
      "الحبوب المستلمة",
      grains.map(grainCard).join(""),
      summaryStrip(grains, (l) => kgOf(l, l.remainingKg ?? l.currentKg), "إجمالي المستلم"),
    ),
    section(
      "نواتج الطحن",
      outputs.map(outputCard).join(""),
      summaryStrip(outputs, (l) => kgOf(l, l.previousKg), "إجمالي النواتج"),
    ),
    section(
      "الكميات المسلَّمة",
      deliveries.map(deliveryCard).join(""),
      summaryStrip(deliveries, (l) => kgOf(l, l.currentKg), "إجمالي المسلَّم"),
    ),
    section("البنود", items.map(itemRow).join("")),
    section("أجور الخدمة", services.map(itemRow).join("")),
  ].join("");

  const finRow: FinancialRowRenderer = (label, valueHtml, tone = "default") =>
    `<div class="mt-fin-row tone-${tone}"><span>${esc(label)}</span><b>${valueHtml}</b></div>`;
  const hasMoney =
    opts.showFinancialDetails &&
    (services.length > 0 || items.length > 0 || (Number(doc.total) || 0) > 0);
  const balance =
    doc.balance !== undefined && doc.balance !== null
      ? Number(doc.balance)
      : doc.paid !== undefined
        ? Math.max(0, (Number(doc.total) || 0) - (Number(doc.paid) || 0))
        : 0;
  const financialHtml = hasMoney
    ? `<section class="mt-fin">
        ${doc.subtotal !== undefined && Math.abs((doc.subtotal ?? 0) - (doc.total ?? 0)) > 0.0001 ? finRow("المجموع", money(doc.subtotal)) : ""}
        ${(doc.discount || 0) > 0 ? finRow("الخصم", money(doc.discount, "-"), "negative") : ""}
        ${(doc.tax || 0) > 0 ? finRow("الضريبة", money(doc.tax, "+")) : ""}
        <div class="mt-total"><span>الإجمالي</span><b>${money(doc.total)}</b></div>
        ${renderCurrencyRows(doc, true, finRow, { compact: true })}
        ${renderSettlementRows({ ...doc, partyBalanceAfter: undefined, change: undefined }, true, finRow)}
        ${doc.paid !== undefined ? finRow("المدفوع", money(doc.paid), "positive") : ""}
        ${renderPaymentRows(doc, true, finRow)}
        ${(doc.change || 0) > 0 ? finRow("الباقي للعميل", money(doc.change), "muted") : ""}
        ${balance > 0.0001 ? `<div class="mt-due"><span>المتبقي على العميل</span><b>${money(balance)}</b></div>` : ""}
        ${doc.partyBalanceAfter !== undefined && doc.partyBalanceAfter !== null ? renderSettlementRows({ ...doc, advanceApplied: undefined, change: undefined }, true, finRow) : ""}
      </section>`
    : "";

  const signatures =
    opts.showSignatures && variant !== "invoice"
      ? `<div class="mt-signs"><div><span></span>${variant === "delivery" ? "المستلم" : "العميل"}</div><div><span></span>أمين المستودع</div></div>`
      : "";

  return `<!doctype html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8" />
  <title>${esc(doc.number || title)}</title>
  <style>
    @page { size: var(--print-paper-width, 80mm) auto; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin:0; padding:0; background:#fff; color:#111827; font-family:'IBM Plex Sans Arabic','Cairo','Segoe UI',Tahoma,sans-serif; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
    .mt { --a:${theme.accent}; --soft:${theme.soft}; --ln:${theme.line}; width:var(--print-paper-width, 80mm); margin:0 auto; padding:4.5mm 3.6mm 3.5mm; font-size:10.5px; line-height:1.45; font-variant-numeric:tabular-nums; }
    .mt-head { text-align:center; padding-bottom:7px; }
    .mt-logo { display:block; max-width:28mm; max-height:13mm; object-fit:contain; margin:0 auto 4px; }
    .mt-company { display:block; font-size:14.5px; font-weight:900; color:#0f172a; letter-spacing:-.01em; }
    .mt-contact { color:#4b5563; font-size:9.5px; margin-top:1px; }
    .mt-title { margin-top:7px; }
    .mt-title strong { display:block; width:100%; padding:5px 10px; border-radius:7px; background:var(--a); color:#fff; font-size:12px; font-weight:900; letter-spacing:.01em; }
    .mt-subline { margin-top:5px; font-size:9.3px; color:#475569; font-weight:700; }
    .mt-meta { border-top:2px solid var(--a); border-bottom:1px solid #cbd5e1; padding:4px 1px; }
    .mt-meta-row { display:flex; justify-content:space-between; align-items:baseline; gap:8px; padding:2.5px 0; border-bottom:1px dotted #e5e7eb; }
    .mt-meta-row:last-child { border-bottom:0; }
    .mt-meta-row span { color:#64748b; font-size:9.6px; font-weight:600; flex:0 0 auto; }
    .mt-meta-row strong { font-weight:800; color:#0f172a; text-align:left; overflow-wrap:anywhere; min-width:0; }
    .mt-section { margin-top:8px; }
    .mt-section h2 { display:flex; align-items:center; gap:5px; margin:0 0 5px; font-size:10.8px; font-weight:900; color:#0f172a; }
    .mt-section h2 i { width:3px; height:11px; border-radius:2px; background:var(--a); display:inline-block; flex:0 0 auto; }
    .mt-card { border:1px solid var(--ln); border-inline-start:3px solid var(--a); background:var(--soft); border-radius:7px; padding:6px 8px; margin:4px 0; break-inside:avoid; }
    .mt-card header { display:flex; justify-content:space-between; align-items:center; gap:6px; padding-bottom:4px; margin-bottom:5px; border-bottom:1px dashed var(--ln); }
    .mt-card header strong { font-size:11.5px; font-weight:900; color:#0f172a; line-height:1.35; }
    .mt-card header em { font-style:normal; font-size:9px; color:#64748b; }
    .mt-metrics { display:grid; grid-template-columns:1fr 1fr; gap:4px 10px; }
    .mt-metrics.single { grid-template-columns:1fr; }
    .mt-metric { display:flex; flex-direction:column; align-items:flex-start; gap:1px; min-width:0; }
    .mt-metric span { color:#64748b; font-size:8.8px; font-weight:600; }
    .mt-metric b { font-size:11px; font-weight:800; color:#0f172a; text-align:start; overflow-wrap:anywhere; }
    .mt-metric.strong b { color:var(--a); font-size:11.8px; font-weight:900; }
    .mt-metric small, .mt-item small { font-size:8.8px; color:#64748b; font-weight:700; }
    .mt-card-foot { display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:5px; padding-top:4px; border-top:1px dashed var(--ln); font-size:9.3px; }
    .mt-card-foot span { color:#64748b; font-weight:600; }
    .mt-card-foot b { color:var(--a); font-weight:800; }
    .mt-strip { display:flex; justify-content:space-between; align-items:center; gap:6px; margin-top:5px; padding:4.5px 8px; border-radius:6px; background:var(--soft); border:1.2px solid var(--a); color:#0f172a; font-weight:800; font-size:10px; }
    .mt-strip b { color:var(--a); font-weight:900; }
    .mt-item { padding:4px 0; border-bottom:1px dashed #e5e7eb; }
    .mt-item:last-child { border-bottom:0; }
    .mt-item-head { display:flex; justify-content:space-between; gap:8px; font-weight:800; }
    .mt-item-sub { display:flex; justify-content:space-between; gap:8px; color:#4b5563; font-size:9.5px; margin-top:1px; }
    .mt-note { margin:3px 0 0; color:#4b5563; font-size:9px; overflow-wrap:anywhere; }
    .mt-fin { margin-top:8px; padding-top:5px; border-top:1px dashed #cbd5e1; }
    .mt-fin-row { display:flex; justify-content:space-between; align-items:flex-start; gap:8px; padding:1.5px 0; }
    .mt-fin-row span { color:#4b5563; }
    .mt-fin-row b { font-weight:800; text-align:left; }
    .mt-fin-row.tone-muted span, .mt-fin-row.tone-muted b { color:#6b7280; font-weight:700; font-size:9.8px; }
    .mt-fin-row.tone-accent b { color:var(--a); }
    .mt-fin-row.tone-positive b { color:#047857; }
    .mt-fin-row.tone-negative b { color:#b42318; }
    .mt-total { display:flex; justify-content:space-between; align-items:center; margin:4px 0; padding:5px 8px; border-radius:8px; background:#111827; color:#fff; font-size:12.5px; font-weight:900; }
    .mt-due { display:flex; justify-content:space-between; margin-top:4px; padding:4px 8px; border-radius:8px; border:1.2px solid #b42318; color:#b42318; font-weight:900; }
    .mt-notes { margin-top:7px; padding:5px 8px; border-radius:6px; background:#f8fafc; border:1px solid #e2e8f0; border-inline-start:2.5px solid var(--ln); color:#334155; font-size:9px; line-height:1.45; }
    .mt-signs { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:12px; text-align:center; font-size:9px; color:#4b5563; }
    .mt-signs span { display:block; height:16px; border-bottom:1px solid #9ca3af; margin-bottom:2px; }
    .code-wrap { margin:7px auto 2px; text-align:center; max-width:100%; overflow:hidden; }
    .mt-rights { text-align:center; font-size:7.5px; color:#9ca3af; padding:4px 0 0; }
    ${UNIVERSAL_FOOTER_CSS}
    @media screen { body { background:#eef1f5; padding:14px 0; } .mt { background:#fff; box-shadow:0 2px 18px rgba(16,24,40,.12); border-radius:4px; } }
  </style>
</head>
<body>
  <main class="mt mt-${variant}">
    <header class="mt-head">
      ${opts.showLogo && logoUrl ? `<img class="mt-logo" src="${esc(logoUrl)}" alt="${compName}" />` : ""}
      ${opts.showCompanyInfo && compName ? `<strong class="mt-company">${compName}</strong>` : ""}
      ${opts.showCompanyInfo && (compAddress || compPhone) ? `<div class="mt-contact">${[compAddress, compPhone ? `<span dir="ltr">${compPhone}</span>` : ""].filter(Boolean).join(" · ")}</div>` : ""}
      <div class="mt-title"><strong>${title}</strong></div>
      ${subline ? `<div class="mt-subline">${esc(subline)}</div>` : ""}
    </header>
    <section class="mt-meta">
      ${opts.showDocNumberDate ? meta("رقم المستند", doc.number, "ltr") : ""}
      ${opts.showDocNumberDate && relatedInvoice ? meta("فاتورة الأجور", relatedInvoice, "ltr") : ""}
      ${opts.showDocNumberDate && doc.date ? meta("التاريخ", formatPrintedDateTime(doc.date), "ltr") : ""}
      ${opts.showCustomerInfo ? meta(String(doc.partyLabel || "العميل").replace(/[:：]\s*$/, ""), doc.partyName) : ""}
      ${opts.showCustomerInfo ? meta("الهاتف", doc.partyPhone, "ltr") : ""}
      ${opts.showMovementInfo ? meta("المستودع", doc.warehouse) : ""}
      ${opts.showPaymentInfo && hasMoney && doc.payment && doc.payment !== "—" ? meta("طريقة الدفع", doc.payment) : ""}
      ${meta("المستخدم", doc.operatorName)}
    </section>
    ${bodyHtml || `<section class="mt-section"><div class="mt-card">${esc(doc.title)} — ${money(doc.total)}</div></section>`}
    ${financialHtml}
    ${opts.showFinancialDetails && hasMoney && (doc.total || 0) > 0 ? `<div class="mt-notes mt-words">${esc(numberToArabicWords(doc.total ?? 0, doc.currencyCode || c))}</div>` : ""}
    ${opts.showNotes && doc.notes ? `<div class="mt-notes">${esc(doc.notes)}</div>` : ""}
    ${signatures}
    ${barcodeHtml ? `<div class="code-wrap">${barcodeHtml}</div>` : ""}
    ${qrHtml ? `<div class="code-wrap">${qrHtml}</div>` : ""}
    ${opts.showFooter ? renderUniversalFooter(companyProfile, rtl, true) : ""}
    <div class="mt-rights">${COMPANY_RIGHTS_TEXT}</div>
  </main>
</body>
</html>`;
}
