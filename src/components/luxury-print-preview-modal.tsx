import React, { useState, useMemo, useEffect, useRef } from "react";
import {
  Printer,
  X,
  CheckCircle2,
  FileText,
  Sparkles,
  Share2,
  Download,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Scale,
  QrCode,
  MessageSquareText,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import {
  buildUnifiedContext,
  renderMessage,
  shareUnifiedDocumentImageToWhatsApp,
} from "@/lib/communication";
import {
  renderUnifiedDocument,
  printUnifiedDocument,
  getUnifiedPrintSettings,
  exportUnifiedDocumentToPng,
  PRINT_PAPERS,
  PRINTING_LABELS,
  type PrintRequest,
  type PrintPaperId,
  type PrintTheme,
  type PrintingDocumentType,
} from "@/lib/printing";
import { openPrintWindow } from "@/lib/print/print-window";
import type { InvoiceLabels } from "@/lib/templates/types";
import type { UnifiedDocumentData, InvoiceTemplateId } from "@/lib/templates";
// import html2pdf from "html2pdf.js"; // Prevent SSR evaluation

export type LuxuryPaperFormat = PrintPaperId;
import type { InvoiceDoc } from "@/lib/pdf";
import { toast } from "@/components/ui/sonner";

export type PrintMethodType = "thermal" | "page";

function isThermalTemplateId(templateId?: InvoiceTemplateId): boolean {
  return Boolean(
    templateId && (templateId === "milling-thermal" || templateId.startsWith("thermal")),
  );
}

export interface LuxuryPrintPreviewModalProps {
  open: boolean;
  onClose?: () => void;
  onOpenChange?: (open: boolean) => void;
  /** Document data in either UnifiedDocumentData or legacy InvoiceDoc format */
  doc?: UnifiedDocumentData | InvoiceDoc | null;
  document?: UnifiedDocumentData | InvoiceDoc | null;
  /** Full PrintRequest if available */
  request?: PrintRequest | null;
  documentType?: PrintingDocumentType;
  title?: string;
  defaultFormat?: string;
  rtl?: boolean;
  /** تسميات بديلة للمستند (بند/إجمالي…) — مثل سند تشغيلة الإنتاج */
  labels?: Partial<InvoiceLabels>;
  onPrintSuccess?: () => void;
  customerPhone?: string | null;
  customerName?: string | null;
}

/** عنوان المستند في الرسالة: عنوانه المطبوع، وإلا «مستند». */
function modalTitleForMessage(title: unknown, rtl: boolean): string {
  const text = String(title ?? "").trim();
  return text || (rtl ? "مستند" : "Document");
}

/** Converts any input format to safe UnifiedDocumentData */
function toUnifiedData(
  input: UnifiedDocumentData | InvoiceDoc | null | undefined,
  docType: PrintingDocumentType = "customer_invoice",
): UnifiedDocumentData {
  if (!input) {
    return {
      docType: docType as any,
      title: "مستند",
      number: "—",
      date: new Date().toISOString(),
      lines: [],
    };
  }

  const raw = input as any;
  const rawLines = Array.isArray(raw.lines) ? raw.lines : [];
  const safeLines = rawLines.map((l: any) => ({
    // نحافظ على كل حقول البند (الخصم، الضريبة، الدور، الأكياس، الوزن…) ثم نوحّد الأساسية.
    ...(l && typeof l === "object" ? l : {}),
    product: String(l?.product || l?.name || l?.item_name || "صنف"),
    qty: Number(l?.qty ?? l?.quantity ?? 1),
    unit: l?.unit ? String(l.unit) : "",
    price: Number(l?.price ?? l?.unit_price ?? 0),
    total: Number(
      l?.total ?? Number(l?.qty ?? l?.quantity ?? 1) * Number(l?.price ?? l?.unit_price ?? 0),
    ),
    code: l?.code || l?.sku,
    note: l?.note,
    previousQty: l?.previousQty,
    remainingQty: l?.remainingQty,
    previousKg: l?.previousKg,
    remainingKg: l?.remainingKg,
    currentKg: l?.currentKg,
  }));

  return {
    // الحقول المالية الموسعة (العملة، سعر الصرف، أرجل السداد، الرصيد…) تمر كما هي.
    currencyCode: raw.currencyCode || raw.currency_code || undefined,
    exchangeRate:
      raw.exchangeRate !== undefined && raw.exchangeRate !== null
        ? Number(raw.exchangeRate)
        : raw.exchange_rate !== undefined && raw.exchange_rate !== null
          ? Number(raw.exchange_rate)
          : undefined,
    baseCurrencyCode: raw.baseCurrencyCode || raw.base_currency_code || undefined,
    baseCurrency: raw.baseCurrency || undefined,
    payments: Array.isArray(raw.payments) ? raw.payments : undefined,
    advanceApplied: raw.advanceApplied !== undefined ? Number(raw.advanceApplied) || 0 : undefined,
    change: raw.change !== undefined ? Number(raw.change) || 0 : undefined,
    partyBalanceAfter:
      raw.partyBalanceAfter !== undefined && raw.partyBalanceAfter !== null
        ? Number(raw.partyBalanceAfter)
        : undefined,
    partyBalanceBefore:
      raw.partyBalanceBefore !== undefined && raw.partyBalanceBefore !== null
        ? Number(raw.partyBalanceBefore)
        : undefined,
    relatedRef: raw.relatedRef || undefined,
    movementType: raw.movementType || undefined,
    destinationWarehouse: raw.destinationWarehouse || undefined,
    dueDate: raw.dueDate || undefined,
    revision: raw.revision,
    docType: raw.docType || docType,
    id:
      raw.id !== undefined && raw.id !== null && String(raw.id).length > 0
        ? String(raw.id)
        : undefined,
    title: raw.title || "فاتورة مبيعات",
    number: raw.number || raw.invoice_number || raw.document_number || "—",
    date: raw.date || raw.created_at || new Date().toISOString(),
    partyLabel: raw.partyLabel || "العميل",
    partyName: raw.partyName || raw.customer_name || raw.customer?.name || "",
    partyPhone: raw.partyPhone || raw.customer_phone || raw.customer?.phone || "",
    partyAddress: raw.partyAddress || raw.customer_address || raw.customer?.address || "",
    partyVat: raw.partyVat || raw.customer_vat || "",
    warehouse: raw.warehouse || raw.warehouse_name || "",
    payment: raw.payment || raw.payment_method || "",
    status: raw.status || "",
    operatorName: raw.operatorName || raw.operator_name || raw.seller_name || "",
    subtotal: raw.subtotal !== undefined ? Number(raw.subtotal) : undefined,
    tax: raw.tax !== undefined ? Number(raw.tax) : undefined,
    discount: raw.discount !== undefined ? Number(raw.discount) : undefined,
    total: raw.total !== undefined ? Number(raw.total) : 0,
    paid: raw.paid !== undefined ? Number(raw.paid) : undefined,
    balance:
      raw.balance !== undefined && raw.balance !== null
        ? Number(raw.balance)
        : raw.remaining !== undefined && raw.remaining !== null
          ? Number(raw.remaining)
          : undefined,
    notes: raw.notes || raw.note || raw.terms,
    lines: safeLines,
    company: raw.company,
    // بلا رمز افتراضي ثابت: المحرك يشتقه من رمز ISO أو من عملة المنشأة.
    currency: raw.currency || undefined,
    options: raw.options,
  };
}

export function LuxuryPrintPreviewModal({
  open,
  onClose,
  onOpenChange,
  doc,
  document,
  request,
  documentType,
  title,
  defaultFormat,
  rtl = true,
  labels,
  onPrintSuccess,
  customerPhone,
  customerName,
}: LuxuryPrintPreviewModalProps) {
  const { user } = useAuth();
  const { companyProfile } = useCompanyCurrency();
  const activeDoc = document ?? doc;
  const resolvedDocumentType =
    request?.documentType ??
    documentType ??
    (activeDoc && "docType" in activeDoc
      ? (activeDoc.docType as PrintingDocumentType)
      : undefined) ??
    "customer_invoice";
  const handleModalClose = () => {
    if (onClose) onClose();
    if (onOpenChange) onOpenChange(false);
  };
  // Determine initial print method (thermal vs page)
  const initialMethod: PrintMethodType = useMemo(() => {
    const settings = request?.settings ?? getUnifiedPrintSettings();
    const docType = request?.documentType ?? resolvedDocumentType;
    const configuredMethod = request?.method ?? settings.overrides[docType]?.method;
    if (configuredMethod === "thermal") return "thermal";
    if (configuredMethod === "browser" || configuredMethod === "pdf") return "page";
    if (defaultFormat === "thermal-58" || defaultFormat === "thermal-80") return "thermal";
    if (
      defaultFormat &&
      (defaultFormat.includes("a4") ||
        defaultFormat.includes("a5") ||
        defaultFormat === "standard" ||
        defaultFormat === "elegant" ||
        defaultFormat === "formal")
    )
      return "page";
    if (request?.paperId === "thermal-58" || request?.paperId === "thermal-80") return "thermal";
    if (request?.paperId === "a4" || request?.paperId === "a5") return "page";
    if (request?.templateId?.startsWith("thermal")) return "thermal";
    return "thermal"; // Default cashier preference
  }, [defaultFormat, request, resolvedDocumentType]);

  const [printMethod, setPrintMethod] = useState<PrintMethodType>(initialMethod);

  // Initial template selection per method
  const initialTemplateId: InvoiceTemplateId = useMemo(() => {
    const settings = request?.settings ?? getUnifiedPrintSettings();
    const docType = request?.documentType ?? resolvedDocumentType;
    const deptOverride = settings.overrides[docType];
    const configuredTemplate = request?.templateId ?? deptOverride?.templateId;
    if (
      configuredTemplate &&
      isThermalTemplateId(configuredTemplate) === (initialMethod === "thermal")
    ) {
      return configuredTemplate;
    }
    if (initialMethod === "thermal") {
      return docType === "mill_document" ||
        docType === "delivery_note" ||
        docType === "daily_ticket"
        ? "milling-thermal"
        : "thermal-milling"; // Default to the admired modern milling counter template
    }
    return docType === "mill_document" || docType === "delivery_note" || docType === "daily_ticket"
      ? "milling-master"
      : "elegant"; // Default to executive luxury A4/A5 template
  }, [
    request?.templateId,
    request?.settings,
    request?.documentType,
    resolvedDocumentType,
    initialMethod,
  ]);

  const [activeTemplate, setActiveTemplate] = useState<InvoiceTemplateId>(initialTemplateId);

  // Initial paper size per method
  const initialPaperId: PrintPaperId = useMemo(() => {
    const settings = request?.settings ?? getUnifiedPrintSettings();
    const docType = request?.documentType ?? resolvedDocumentType;
    const deptOverride = settings.overrides[docType];
    const configuredPaper = request?.paperId ?? deptOverride?.paperId;
    if (
      configuredPaper &&
      PRINT_PAPERS[configuredPaper].thermal === (initialMethod === "thermal")
    ) {
      return configuredPaper;
    }
    if (defaultFormat === "thermal-58") return "thermal-58";
    if (defaultFormat === "a5") return "a5";
    return initialMethod === "thermal" ? "thermal-80" : "a4";
  }, [
    request?.paperId,
    request?.settings,
    request?.documentType,
    resolvedDocumentType,
    defaultFormat,
    initialMethod,
  ]);

  const [activePaper, setActivePaper] = useState<PrintPaperId>(initialPaperId);
  const [showBarcode, setShowBarcode] = useState(request?.showBarcode ?? false);
  const [showQrCode, setShowQrCode] = useState(request?.showQrCode ?? false);
  const [showSignatures, setShowSignatures] = useState(
    request?.showSignatures ??
      request?.settings?.overrides[resolvedDocumentType]?.showSignatures ??
      request?.settings?.showSignatures ??
      false,
  );
  const [mobileMenu, setMobileMenu] = useState<"method" | "template" | "paper" | "codes" | null>(
    null,
  );
  const [zoomLevel, setZoomLevel] = useState(100);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isSharingImage, setIsSharingImage] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [profileSellerName, setProfileSellerName] = useState("");
  const previewFrameRef = useRef<HTMLIFrameElement>(null);
  const [previewContentHeight, setPreviewContentHeight] = useState<number | null>(null);

  useEffect(() => {
    if (!open || !user?.id) return;
    let active = true;
    void supabase
      .from("profiles")
      .select("full_name")
      .eq("id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (active) setProfileSellerName(data?.full_name?.trim() || "");
      });
    return () => {
      active = false;
    };
  }, [open, user?.id]);

  useEffect(() => {
    if (!open) return;
    setPrintMethod(initialMethod);
    setActiveTemplate(initialTemplateId);
    setActivePaper(initialPaperId);
    setShowBarcode(request?.showBarcode ?? false);
    setShowQrCode(request?.showQrCode ?? false);
    setShowSignatures(
      request?.showSignatures ??
        request?.settings?.overrides[resolvedDocumentType]?.showSignatures ??
        request?.settings?.showSignatures ??
        false,
    );
    setPreviewContentHeight(null);
    setZoomLevel(100);
    setMobileMenu(null);
  }, [
    open,
    initialMethod,
    initialTemplateId,
    initialPaperId,
    request?.showBarcode,
    request?.showQrCode,
    request?.showSignatures,
    request?.settings,
    resolvedDocumentType,
  ]);

  const iframeMinHeight =
    printMethod === "thermal" ? "120px" : activePaper === "a5" ? "830px" : "1150px";

  const syncPreviewHeight = () => {
    const frameDocument = previewFrameRef.current?.contentDocument;
    if (!frameDocument) return;
    const contentHeight = Math.max(
      frameDocument.body.scrollHeight,
      frameDocument.documentElement.scrollHeight,
      Number.parseInt(iframeMinHeight, 10),
    );
    setPreviewContentHeight(contentHeight);
  };

  const handleMethodChange = (newMethod: PrintMethodType) => {
    setPrintMethod(newMethod);
    const settings = request?.settings ?? getUnifiedPrintSettings();
    const docType = request?.documentType ?? resolvedDocumentType;
    const deptOverride = settings.overrides[docType];
    const configuredTemplates = [request?.templateId, deptOverride?.templateId].filter(
      (template): template is InvoiceTemplateId => Boolean(template),
    );
    const configuredThermalTemplate = configuredTemplates.find(isThermalTemplateId);
    const configuredPageTemplate = configuredTemplates.find(
      (template) => !isThermalTemplateId(template),
    );

    if (newMethod === "thermal") {
      setActiveTemplate(
        configuredThermalTemplate ??
          (docType === "mill_document" || docType === "delivery_note" || docType === "daily_ticket"
            ? "milling-thermal"
            : "thermal-milling"),
      );
      setActivePaper(
        request?.paperId?.startsWith("thermal")
          ? request.paperId
          : deptOverride?.paperId?.startsWith("thermal")
            ? deptOverride.paperId
            : "thermal-80",
      );
      return;
    }

    setActiveTemplate(
      configuredPageTemplate ??
        (docType === "mill_document" || docType === "delivery_note" || docType === "daily_ticket"
          ? "milling-master"
          : "elegant"),
    );
    setActivePaper(
      request?.paperId && !request.paperId.startsWith("thermal")
        ? request.paperId
        : deptOverride?.paperId && !deptOverride.paperId.startsWith("thermal")
          ? deptOverride.paperId
          : "a4",
    );
  };

  const unifiedDoc = useMemo(() => {
    const source = request?.doc ?? toUnifiedData(activeDoc, resolvedDocumentType);
    const metadataName =
      user?.user_metadata?.full_name ||
      user?.user_metadata?.name ||
      user?.email?.split("@")[0] ||
      "";
    return {
      ...source,
      operatorName: source.operatorName || profileSellerName || metadataName || undefined,
    };
  }, [request, activeDoc, resolvedDocumentType, profileSellerName, user]);

  const activeTheme: PrintTheme = useMemo(() => {
    if (activeTemplate === "elegant") return "luxury";
    if (activeTemplate === "formal") return "formal";
    return "standard";
  }, [activeTemplate]);

  const activeRequest: PrintRequest = useMemo(() => {
    const unifiedSettings = request?.settings ?? getUnifiedPrintSettings();
    const customColor =
      request?.accentColor ??
      (activeTheme === "luxury"
        ? unifiedSettings.luxuryAccentColor
        : unifiedSettings.standardAccentColor) ??
      undefined;

    return {
      doc: {
        ...unifiedDoc,
        options: {
          ...unifiedDoc.options,
          showBarcode,
          showQrCode,
          showSignatures,
          ...(customColor ? { accentColor: customColor } : {}),
        },
      },
      documentType: resolvedDocumentType,
      rtl,
      paperId: activePaper,
      templateId: activeTemplate,
      theme: activeTheme,
      method: printMethod === "thermal" ? "thermal" : request?.method === "pdf" ? "pdf" : "browser",
      accentColor: customColor,
      settings: unifiedSettings,
      labels,
      showBarcode,
      showQrCode,
    };
  }, [
    unifiedDoc,
    resolvedDocumentType,
    rtl,
    activePaper,
    activeTemplate,
    activeTheme,
    printMethod,
    showBarcode,
    showQrCode,
    showSignatures,
    labels,
    request,
  ]);

  const previewHtml = useMemo(() => {
    try {
      return renderUnifiedDocument(activeRequest)
        .replace(/\s+onload="[^"]*"/gi, "")
        .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
    } catch (error) {
      console.error("Failed to render print preview HTML:", error);
      return `<div style="padding:20px;color:red;font-family:sans-serif;">تعذر إنشاء المعاينة.</div>`;
    }
  }, [activeRequest, companyProfile]);

  const isThermal = printMethod === "thermal";
  const containerWidth = isThermal
    ? activePaper === "thermal-58"
      ? "w-[310px]"
      : "w-[390px]"
    : activePaper === "a5"
      ? "w-full max-w-[590px]"
      : "w-full max-w-[850px]";
  const modalTitle = title || unifiedDoc.title || PRINTING_LABELS[rtl ? "ar" : "en"].preview;
  const invoiceData = unifiedDoc as UnifiedDocumentData & {
    paid?: number | string;
    remaining?: number | string;
    balance?: number | string;
    subtotal?: number | string;
    status?: string;
  };
  const invoiceTotal = Number(unifiedDoc.total ?? 0);
  /*
   * المدفوع/المتبقي يُمرّران كما هما (undefined إن لم يحملهما المستند) ويتولى
   * buildUnifiedContext التوفيق بينهما؛ لا نحوّل الغائب إلى صفر فتخرج الرسالة
   * «المدفوع 0 — المتبقي 0 — مسددة بالكامل».
   */
  const optionalAmount = (raw: unknown): number | undefined => {
    if (raw === undefined || raw === null || raw === "") return undefined;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const invoicePaidRaw = optionalAmount(invoiceData.paid);
  const invoiceRemainingRaw = optionalAmount(invoiceData.remaining ?? invoiceData.balance);
  const resolvedDocType = String(
    request?.documentType || documentType || unifiedDoc.docType || resolvedDocumentType,
  );
  const isDelivery =
    resolvedDocType === "delivery_note" ||
    resolvedDocType === "delivery" ||
    unifiedDoc.docType === "delivery_note";
  const isMilling =
    !isDelivery &&
    (resolvedDocType === "mill_document" ||
      resolvedDocType === "mill" ||
      resolvedDocType === "milling_document" ||
      unifiedDoc.docType === "mill_document");
  const isSalesInvoice =
    resolvedDocType === "customer_invoice" ||
    resolvedDocType === "sales_invoice" ||
    resolvedDocType === "invoice";
  const isPurchaseInvoice = resolvedDocType === "purchase_invoice";
  /* المستندات غير الفواتير (سند راتب/قبض، مرتجع، عرض سعر، تشغيلة...) لا تُرسل
     كـ«فاتورة مبيعات» بحالة سداد مستنتجة؛ تُرسل بعنوانها وقيمتها فقط. */
  const isGenericDocument = !isDelivery && !isMilling && !isSalesInvoice && !isPurchaseInvoice;
  const docLines = Array.isArray(unifiedDoc.lines) ? unifiedDoc.lines : [];
  const docCurrencyCode =
    (unifiedDoc as any).currencyCode ??
    (unifiedDoc as any).currency_code ??
    (invoiceData as any).currencyCode ??
    (invoiceData as any).currency_code ??
    (unifiedDoc as any).currency ??
    null;
  const docExchangeRate =
    Number(
      (unifiedDoc as any).exchangeRate ??
        (unifiedDoc as any).exchange_rate ??
        (invoiceData as any).exchangeRate ??
        (invoiceData as any).exchange_rate ??
        0,
    ) || null;
  const genericAmountLabel = (() => {
    const ar = rtl;
    switch (resolvedDocType) {
      case "payment_receipt":
        return ar ? "المبلغ" : "Amount";
      case "sales_return":
      case "purchase_return":
        return ar ? "قيمة المرتجع" : "Return value";
      case "quotation":
        return ar ? "إجمالي العرض" : "Quotation total";
      default:
        return labels?.grandTotal || (ar ? "الإجمالي" : "Total");
    }
  })();

  const renderedInvoiceMessage = renderMessage(
    buildUnifiedContext({
      event:
        isDelivery || isMilling
          ? "milling_document_share"
          : isPurchaseInvoice
            ? "purchase_invoice_share"
            : isSalesInvoice
              ? "invoice_share"
              : "general_customer_notice",
      language: rtl ? "ar" : "en",
      customer: {
        id: "",
        name: customerName || unifiedDoc.partyName || "",
        phone: customerPhone || unifiedDoc.partyPhone || null,
        // رصيد حساب الطرف غير معروف هنا؛ متبقي الفاتورة ليس رصيد الحساب.
        balance: null,
      },
      invoice: isGenericDocument
        ? null
        : {
            id: "",
            invoiceNumber: String(unifiedDoc.number || ""),
            date: String(unifiedDoc.date || new Date().toISOString()),
            subtotal: Number(invoiceData.subtotal ?? invoiceTotal),
            total: invoiceTotal,
            paid: invoicePaidRaw,
            remaining: invoiceRemainingRaw,
            status: invoiceData.status,
            currencyCode: docCurrencyCode,
            exchangeRate: docExchangeRate,
          },
      document: isGenericDocument
        ? {
            title: String(modalTitleForMessage(unifiedDoc.title, rtl)),
            number: String(unifiedDoc.number || "") || null,
            date: String(unifiedDoc.date || new Date().toISOString()),
            amount: invoiceTotal,
            amountLabel: genericAmountLabel,
            method: unifiedDoc.payment || null,
            status: unifiedDoc.status || null,
            partyLabel: unifiedDoc.partyLabel
              ? String(unifiedDoc.partyLabel).replace(/[:：]\s*$/, "")
              : null,
            lines: docLines.map((l: any) => ({
              name: String(l.product || ""),
              quantity: Number(l.qty ?? 0),
              unit: l.unit || null,
              total: l.total == null ? null : Number(l.total),
            })),
            currencyCode: docCurrencyCode,
            exchangeRate: docExchangeRate,
          }
        : null,
      milling: isDelivery
        ? {
            stage: "delivery",
            ticketNumber: String(unifiedDoc.number || ""),
            status: unifiedDoc.status || "تم التسليم",
            items: docLines.map((l: any) => ({
              name: l.product,
              bags:
                l.bags ??
                (l.unit === "كيس" ||
                l.previousQty !== undefined ||
                l.remainingQty !== undefined ||
                l.currentKg !== undefined
                  ? l.qty
                  : undefined),
              weightKg: l.currentKg || (l.unit === "كجم" ? l.qty : undefined),
              remainingBags: l.remainingQty,
              remainingWeightKg: l.remainingKg,
            })),
          }
        : isMilling
          ? {
              stage: "intake",
              ticketNumber: String(unifiedDoc.number || ""),
              status: unifiedDoc.status || "تم الاستلام",
              grainLines: docLines
                .filter((l: any) => !l.price || String(l.product || "").includes("حبوب"))
                .map((l: any) => ({
                  name: String(l.product || "").replace(/^حبوب مستلمة:\s*/, ""),
                  bags:
                    l.bags ??
                    (l.unit === "كيس" || l.remainingKg !== undefined || !l.price
                      ? l.qty
                      : undefined),
                  weightKg: l.remainingKg || (l.unit === "كجم" ? l.qty : undefined),
                })),
              grandTotal: invoiceTotal,
              paidAmount: invoicePaidRaw ?? null,
              remainingAmount: invoiceRemainingRaw ?? null,
            }
          : undefined,
      millingDocumentNumber: String(unifiedDoc.number || ""),
    }),
  );

  const handlePrint = async () => {
    setIsPrinting(true);
    try {
      await printUnifiedDocument(activeRequest);
      toast.success("تم إرسال المستند للطباعة بنجاح");
      onPrintSuccess?.();
    } catch (error) {
      const message = error instanceof Error ? error.message : "حدث خطأ أثناء إرسال أمر الطباعة";
      toast.error(message);
    } finally {
      setIsPrinting(false);
    }
  };

  const handleWhatsAppShare = () => {
    if (!renderedInvoiceMessage.canSendWhatsApp || !renderedInvoiceMessage.whatsAppUrl) {
      toast.warning(
        rtl
          ? "تأكد من تفعيل واتساب وتسجيل رقم صالح للعميل."
          : "Enable WhatsApp and provide a valid customer phone number.",
      );
      return;
    }
    window.open(renderedInvoiceMessage.whatsAppUrl, "_blank", "noopener,noreferrer");
  };

  const handleSmsShare = () => {
    if (!renderedInvoiceMessage.canSendSms || !renderedInvoiceMessage.smsUrl) {
      toast.warning(
        rtl
          ? "تأكد من تفعيل الرسائل النصية وتسجيل رقم صالح للعميل."
          : "Enable SMS and provide a valid customer phone number.",
      );
      return;
    }
    window.open(renderedInvoiceMessage.smsUrl, "_blank", "noopener,noreferrer");
  };

  const resolvedRecipientPhone = useMemo(() => {
    const rawDoc = activeDoc as Record<string, unknown> | null | undefined;
    const rawCustomer =
      rawDoc?.customer && typeof rawDoc.customer === "object"
        ? (rawDoc.customer as Record<string, unknown>)
        : null;
    const candidates = [
      customerPhone,
      unifiedDoc.partyPhone,
      typeof rawDoc?.customer_phone === "string" ? rawDoc.customer_phone : null,
      typeof rawCustomer?.phone === "string" ? rawCustomer.phone : null,
    ];
    for (const candidate of candidates) {
      if (typeof candidate === "string" && candidate.trim().length > 0) {
        return candidate.trim();
      }
    }
    return null;
  }, [activeDoc, customerPhone, unifiedDoc.partyPhone]);

  /**
   * احتياط: بعض الشاشات تبني المستند دون رقم هاتف الطرف. نبحث عن الرقم من
   * سجل العميل/المورد المرتبط بالمستند نفسه (برقم المستند) قبل أن نقول إنه غير موجود.
   */
  const lookupRecipientPhone = async (): Promise<string | null> => {
    const docNumber = String(unifiedDoc.number || "").trim();
    if (!docNumber || docNumber === "—") return null;
    const type = String(unifiedDoc.docType || resolvedDocumentType || "");
    const sources: Array<{ table: string; numberCol: string; party: "customers" | "suppliers" }> =
      [];
    if (type === "purchase_invoice" || type === "purchase_order") {
      sources.push({ table: "purchase_invoices", numberCol: "invoice_number", party: "suppliers" });
    } else if (type === "purchase_return") {
      sources.push({ table: "purchase_returns", numberCol: "return_number", party: "suppliers" });
    } else if (type === "sales_return") {
      sources.push({ table: "sales_returns", numberCol: "return_number", party: "customers" });
    } else if (type === "customer_invoice" || type === "sales_invoice" || type === "quotation") {
      sources.push({ table: "sales_invoices", numberCol: "invoice_number", party: "customers" });
    } else {
      return null;
    }
    for (const src of sources) {
      try {
        const { data } = await (supabase as any)
          .from(src.table)
          .select(`${src.party}(phone)`)
          .eq(src.numberCol, docNumber)
          .limit(1)
          .maybeSingle();
        const phone = data?.[src.party]?.phone;
        if (typeof phone === "string" && phone.trim()) return phone.trim();
      } catch {
        // تجاهل: نُبلغ المستخدم بغياب الرقم أدناه.
      }
    }
    // آخر محاولة: مطابقة اسم الطرف المطبوع على المستند مع سجل واحد فقط.
    const partyName = String(customerName || unifiedDoc.partyName || "").trim();
    if (partyName) {
      const partyTable = sources[0]?.party ?? "customers";
      try {
        const { data } = await (supabase as any)
          .from(partyTable)
          .select("phone")
          .eq("name", partyName)
          .not("phone", "is", null)
          .limit(2);
        if (Array.isArray(data) && data.length === 1 && data[0]?.phone?.trim()) {
          return String(data[0].phone).trim();
        }
      } catch {
        // تجاهل
      }
    }
    return null;
  };

  const handleImageShare = async () => {
    setIsSharingImage(true);
    try {
      const rawNumber = String(unifiedDoc.number || "").trim();
      const docTitle = String(modalTitle || unifiedDoc.title || "مستند").trim();
      const cleanFileName =
        rawNumber && rawNumber !== "—"
          ? `${docTitle}_${rawNumber}`
          : `${docTitle}_${new Date().toISOString().slice(0, 10)}`;

      const recipientPhone = resolvedRecipientPhone ?? (await lookupRecipientPhone());

      const result = await shareUnifiedDocumentImageToWhatsApp({
        recipientPhone,
        rtl,
        png: () =>
          exportUnifiedDocumentToPng({
            html: previewHtml,
            paperId: activePaper,
            orientation: activeRequest.orientation,
            filename: cleanFileName,
            title: docTitle,
          }),
      });

      if (result.status === "canceled") {
        return;
      }

      if (result.status === "popup_blocked" && result.webUrl) {
        toast.info(result.message, {
          duration: 10000,
          action: {
            label: rtl ? "فتح واتساب ويب" : "Open WhatsApp Web",
            onClick: () => {
              window.open(result.webUrl!, "_blank", "noopener,noreferrer");
            },
          },
        });
        return;
      }

      if (!result.ok) {
        if (result.status === "missing_phone" || result.status === "invalid_phone") {
          toast.warning(result.message);
        } else {
          toast.error(result.message);
        }
        return;
      }

      toast.success(result.message, { duration: 6500 });
    } catch (error) {
      const message = error instanceof Error ? error.message : "خطأ غير متوقع";
      console.error("WhatsApp PNG share error:", error);
      toast.error(
        rtl ? `تعذر مشاركة صورة المستند: ${message}` : `Failed to share document image: ${message}`,
      );
    } finally {
      setIsSharingImage(false);
    }
  };

  const handlePdfDownload = () => {
    setIsDownloadingPdf(true);
    try {
      const rawNumber = String(unifiedDoc.number || "").trim();
      const docTitle = String(modalTitle || unifiedDoc.title || "مستند").trim();
      const cleanFileName =
        rawNumber && rawNumber !== "—"
          ? `${docTitle}_${rawNumber}`
          : `${docTitle}_${new Date().toISOString().slice(0, 10)}`;

      openPrintWindow(previewHtml, { title: cleanFileName });
      toast.info(
        rtl
          ? "لحفظ المستند بأعلى جودة متجهة وبنط واضح: اختر «حفظ بتنسيق PDF» من نافذة الطباعة."
          : "To save as high-quality vector PDF: Select 'Save as PDF' in the print dialog.",
        { duration: 6000 },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "خطأ غير متوقع";
      console.error("PDF download error:", error);
      toast.error(`تعذر فتح نافذة حفظ الـ PDF: ${message}`);
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-0 md:p-4 animate-in fade-in duration-200"
    >
      <div className="relative flex h-[100dvh] max-h-[980px] w-full max-w-7xl flex-col overflow-hidden rounded-none border border-border/80 bg-card shadow-2xl md:h-[95vh] md:rounded-2xl">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row" dir="ltr">
          <section
            className="flex min-h-0 min-w-0 flex-1 flex-col bg-slate-200/70 dark:bg-slate-950/90"
            aria-label="معاينة الفاتورة"
          >
            <div
              className="flex shrink-0 items-center justify-between border-b border-border/50 px-3 py-2"
              dir="rtl"
            >
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span>معاينة مباشرة</span>
              </div>
              <div className="flex items-center gap-1 rounded-lg border border-border/60 bg-card/80 p-0.5">
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.max(60, z - 15))}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  title="تصغير"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <span className="min-w-10 text-center font-mono text-[11px] text-muted-foreground">
                  {zoomLevel}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.min(150, z + 15))}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  title="تكبير"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
                {zoomLevel !== 100 && (
                  <button
                    type="button"
                    onClick={() => setZoomLevel(100)}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    title="استعادة 100%"
                  >
                    <Maximize2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-3 sm:p-6">
              <div
                className={`mx-auto transition-all duration-200 ${containerWidth}`}
                style={{
                  transform: zoomLevel !== 100 ? `scale(${zoomLevel / 100})` : undefined,
                  transformOrigin: "top center",
                }}
              >
                <div
                  className={`relative w-full overflow-hidden border border-slate-300 bg-white text-slate-950 shadow-xl dark:border-slate-800 ${isThermal ? "rounded-lg p-2 sm:p-3" : "rounded-sm"}`}
                >
                  {isThermal && (
                    <div className="mb-2 flex w-full items-center justify-between border-b border-dashed border-slate-300 px-3 py-1.5 font-mono text-[10px] text-slate-400">
                      <span>قص الورقة</span>
                      <span>{activePaper === "thermal-80" ? "حراري 80 مم" : "حراري 58 مم"}</span>
                    </div>
                  )}
                  <iframe
                    ref={previewFrameRef}
                    title={modalTitle}
                    srcDoc={previewHtml}
                    onLoad={syncPreviewHeight}
                    className="w-full border-0 bg-white"
                    style={{
                      height: previewContentHeight ?? iframeMinHeight,
                      minHeight: iframeMinHeight,
                    }}
                    sandbox="allow-same-origin"
                  />
                  {isThermal && (
                    <div className="mt-2 w-full border-t border-dashed border-slate-300 py-2 text-center font-mono text-[10px] text-slate-400">
                      نهاية الإيصال
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          <aside
            className="flex max-h-[42%] shrink-0 flex-col overflow-hidden border-t border-border/80 bg-card md:max-h-none md:w-[310px] md:border-l md:border-t-0"
            dir="rtl"
          >
            <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3 py-2.5 md:px-4 md:py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Printer className="size-4.5" />
                </span>
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-bold text-foreground">{modalTitle}</h3>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {unifiedDoc.number}
                    {unifiedDoc.partyName ? ` · ${unifiedDoc.partyName}` : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleModalClose}
                aria-label="إغلاق نافذة الطباعة"
                className="shrink-0 rounded-lg p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="size-5" />
              </button>
            </header>

            <div className="shrink-0 space-y-2 border-b border-border/70 px-3 py-2 md:hidden">
              <div className="grid grid-cols-4 gap-2">
                {(
                  [
                    ["method", Printer, "نوع الطباعة"],
                    ["template", Sparkles, "القالب"],
                    ["paper", FileText, "مقاس الورق"],
                    ["codes", QrCode, "الباركود ورمز QR"],
                  ] as const
                ).map(([menu, Icon, label]) => (
                  <button
                    key={menu}
                    type="button"
                    aria-label={label}
                    aria-expanded={mobileMenu === menu}
                    title={label}
                    onClick={() => setMobileMenu((current) => (current === menu ? null : menu))}
                    className={`flex size-11 items-center justify-center rounded-full border transition-colors ${mobileMenu === menu ? "border-primary bg-primary/10 text-primary" : "border-border bg-background text-muted-foreground hover:text-foreground"}`}
                  >
                    <Icon className="size-4.5" />
                  </button>
                ))}
              </div>

              {mobileMenu && (
                <div className="rounded-xl border border-border bg-background p-2 shadow-lg animate-in fade-in slide-in-from-bottom-1 duration-150">
                  {mobileMenu === "method" && (
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={isThermal ? "default" : "outline"}
                        onClick={() => handleMethodChange("thermal")}
                        className="h-9 rounded-lg"
                      >
                        حراري
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={!isThermal ? "default" : "outline"}
                        onClick={() => handleMethodChange("page")}
                        className="h-9 rounded-lg"
                      >
                        صفحات A4 / A5
                      </Button>
                    </div>
                  )}
                  {mobileMenu === "template" && (
                    <div className="grid grid-cols-2 gap-2">
                      {(isThermal
                        ? [
                            { id: "milling-thermal", label: "فاتورة استلام وتسليم حرارية" },
                            { id: "thermal-milling", label: "إيصال حراري مفصّل" },
                            { id: "thermal", label: "إيصال حراري مختصر" },
                            { id: "thermal-qr", label: "إيصال حراري إلكتروني" },
                          ]
                        : [
                            { id: "vortex-identity", label: "هوية المنشأة الموحدة" },
                            { id: "milling-master", label: "فاتورة استلام وتسليم رسمية" },
                            { id: "elegant", label: "فاتورة مميزة" },
                            { id: "standard", label: "فاتورة قياسية" },
                            { id: "milling-clean", label: "فاتورة مبسطة" },
                          ]
                      ).map((template) => (
                        <Button
                          key={template.id}
                          type="button"
                          size="sm"
                          variant={activeTemplate === template.id ? "default" : "outline"}
                          onClick={() => setActiveTemplate(template.id as InvoiceTemplateId)}
                          className="h-9 rounded-lg text-xs"
                        >
                          {template.label}
                        </Button>
                      ))}
                    </div>
                  )}
                  {mobileMenu === "paper" && (
                    <div className="grid grid-cols-2 gap-2">
                      {(isThermal
                        ? [
                            { id: "thermal-80", label: "80 مم" },
                            { id: "thermal-58", label: "58 مم" },
                          ]
                        : [
                            { id: "a4", label: "A4 كاملة" },
                            { id: "a5", label: "A5 نصف صفحة" },
                          ]
                      ).map((paper) => (
                        <Button
                          key={paper.id}
                          type="button"
                          size="sm"
                          variant={activePaper === paper.id ? "default" : "outline"}
                          onClick={() => setActivePaper(paper.id as PrintPaperId)}
                          className="h-9 rounded-lg"
                        >
                          {paper.label}
                        </Button>
                      ))}
                    </div>
                  )}
                  {mobileMenu === "codes" && (
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={showBarcode ? "default" : "outline"}
                        aria-pressed={showBarcode}
                        onClick={() => setShowBarcode((value) => !value)}
                        className="h-9 rounded-lg"
                      >
                        الباركود {showBarcode ? "مفعّل" : "متوقف"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={showQrCode ? "default" : "outline"}
                        aria-pressed={showQrCode}
                        onClick={() => setShowQrCode((value) => !value)}
                        className="h-9 rounded-lg"
                      >
                        QR {showQrCode ? "مفعّل" : "متوقف"}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="hidden min-h-0 flex-1 space-y-4 overflow-y-auto p-4 md:block">
              <section className="space-y-2">
                <h4 className="text-xs font-bold text-muted-foreground">نوع الطباعة</h4>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted/70 p-1">
                  <button
                    type="button"
                    onClick={() => handleMethodChange("thermal")}
                    className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-semibold transition-colors ${printMethod === "thermal" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-background"}`}
                  >
                    <Printer className="h-3.5 w-3.5" /> حراري
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMethodChange("page")}
                    className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-semibold transition-colors ${printMethod === "page" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-background"}`}
                  >
                    <FileText className="h-3.5 w-3.5" /> صفحات
                  </button>
                </div>
              </section>

              <section className="space-y-2">
                <h4 className="text-xs font-bold text-muted-foreground">القالب</h4>
                <div className="space-y-1">
                  {(isThermal
                    ? [
                        {
                          id: "milling-thermal",
                          label: "فاتورة استلام وتسليم حرارية",
                          icon: <Scale className="h-4 w-4" />,
                        },
                        {
                          id: "thermal-milling",
                          label: "إيصال حراري مفصّل",
                          icon: <Scale className="h-4 w-4" />,
                        },
                        { id: "thermal", label: "إيصال حراري مختصر" },
                        {
                          id: "thermal-qr",
                          label: "إيصال حراري إلكتروني",
                          icon: <Sparkles className="h-4 w-4" />,
                        },
                      ]
                    : [
                        {
                          id: "vortex-identity",
                          label: "هوية المنشأة الموحدة",
                          icon: <Sparkles className="h-4 w-4" />,
                        },
                        {
                          id: "milling-master",
                          label: "فاتورة استلام وتسليم رسمية",
                          icon: <Scale className="h-4 w-4" />,
                        },
                        {
                          id: "elegant",
                          label: "فاتورة مميزة",
                          icon: <Sparkles className="h-4 w-4" />,
                        },
                        { id: "standard", label: "فاتورة قياسية" },
                        { id: "milling-clean", label: "فاتورة مبسطة" },
                      ]
                  ).map((template) => (
                    <button
                      key={template.id}
                      type="button"
                      onClick={() => setActiveTemplate(template.id as InvoiceTemplateId)}
                      className={`flex w-full items-center gap-2 rounded-md border px-3 py-2 text-right text-xs font-medium transition-colors ${activeTemplate === template.id ? "border-primary/40 bg-primary/10 text-primary" : "border-transparent text-foreground hover:bg-muted"}`}
                    >
                      {template.icon}
                      <span>{template.label}</span>
                    </button>
                  ))}
                </div>
              </section>

              <section className="space-y-2">
                <h4 className="text-xs font-bold text-muted-foreground">مقاس الورق</h4>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted/70 p-1">
                  {(isThermal
                    ? [
                        { id: "thermal-80", label: "80 مم" },
                        { id: "thermal-58", label: "58 مم" },
                      ]
                    : [
                        { id: "a4", label: "A4 كاملة" },
                        { id: "a5", label: "A5 نصف صفحة" },
                      ]
                  ).map((paper) => (
                    <button
                      key={paper.id}
                      type="button"
                      onClick={() => setActivePaper(paper.id as PrintPaperId)}
                      className={`rounded-md px-2 py-2 text-xs font-semibold transition-colors ${activePaper === paper.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      {paper.label}
                    </button>
                  ))}
                </div>
              </section>

              <section className="space-y-2">
                <h4 className="text-xs font-bold text-muted-foreground">محتوى الفاتورة</h4>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBarcode((prev) => !prev)}
                    aria-pressed={showBarcode}
                    className={`flex min-w-0 items-center justify-between gap-1 rounded-md border px-2 py-2 text-xs font-medium transition-colors ${showBarcode ? "border-primary/30 bg-primary/5 text-foreground" : "border-border text-muted-foreground"}`}
                  >
                    <span>الباركود</span>
                    <span className="shrink-0 text-[11px]">{showBarcode ? "مفعّل" : "متوقف"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowQrCode((prev) => !prev)}
                    aria-pressed={showQrCode}
                    className={`flex min-w-0 items-center justify-between gap-1 rounded-md border px-2 py-2 text-xs font-medium transition-colors ${showQrCode ? "border-primary/30 bg-primary/5 text-foreground" : "border-border text-muted-foreground"}`}
                  >
                    <span className="flex items-center gap-1">
                      <QrCode className="h-3.5 w-3.5 shrink-0" /> رمز QR
                    </span>
                    <span className="shrink-0 text-[11px]">{showQrCode ? "مفعّل" : "متوقف"}</span>
                  </button>
                </div>
              </section>
            </div>

            <div className="hidden shrink-0 space-y-2 border-t border-border/80 bg-muted/30 p-3 md:block">
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSharingImage || isDownloadingPdf}
                  onClick={handleImageShare}
                  className="h-9 w-full justify-center gap-1.5 rounded-md text-xs font-semibold"
                  title={
                    rtl
                      ? "مشاركة صورة الفاتورة (PNG) عبر واتساب"
                      : "Share invoice PNG image via WhatsApp"
                  }
                >
                  <Share2 className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                  <span className="truncate">{isSharingImage ? "جارٍ التجهيز…" : "مشاركة"}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSharingImage || isDownloadingPdf}
                  onClick={handlePdfDownload}
                  className="h-9 w-full justify-center gap-1.5 rounded-md text-xs font-semibold"
                  title="حفظ كملف PDF عالي الجودة (Save as PDF)"
                >
                  <Download className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                  <span className="truncate">
                    {isDownloadingPdf ? "جارٍ الفتح…" : "حفظ / تنزيل PDF"}
                  </span>
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!renderedInvoiceMessage.canSendWhatsApp}
                  onClick={handleWhatsAppShare}
                  className="h-9 min-w-0 justify-center gap-1 rounded-md px-2 text-xs text-emerald-700 hover:text-emerald-800"
                >
                  <WhatsAppIcon className="h-4 w-4 shrink-0" />
                  <span className="truncate">واتساب</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!renderedInvoiceMessage.canSendSms}
                  onClick={handleSmsShare}
                  className="h-9 min-w-0 justify-center gap-1 rounded-md px-2 text-xs"
                >
                  <MessageSquareText data-icon="inline-start" aria-hidden="true" />
                  <span className="truncate">رسالة نصية</span>
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  disabled={isPrinting}
                  onClick={handlePrint}
                  className="h-10 min-w-0 flex-1 gap-2 rounded-md px-2 font-bold"
                >
                  <Printer className="h-4 w-4 shrink-0" />
                  <span className="truncate">
                    طباعة الآن (
                    {isThermal
                      ? activePaper === "thermal-80"
                        ? "80 مم"
                        : "58 مم"
                      : activePaper.toUpperCase()}
                    )
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleModalClose}
                  aria-label="إلغاء وإغلاق معاينة الفاتورة"
                  className="h-10 shrink-0 gap-1 rounded-md px-2 text-xs text-muted-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                  إلغاء
                </Button>
              </div>
            </div>

            <div
              className="grid shrink-0 grid-cols-[minmax(0,1fr)_42px_42px_42px_42px] items-center gap-1.5 border-t border-border/80 bg-card px-2.5 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] md:hidden"
              dir="rtl"
            >
              <button
                type="button"
                disabled={isPrinting}
                onClick={handlePrint}
                aria-label={`طباعة الآن ${isThermal ? (activePaper === "thermal-80" ? "80 مم" : "58 مم") : activePaper.toUpperCase()}`}
                title={`طباعة الآن (${isThermal ? (activePaper === "thermal-80" ? "80 مم" : "58 مم") : activePaper.toUpperCase()})`}
                className="flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl bg-foreground px-2 text-background shadow-md shadow-foreground/15 transition hover:opacity-95 active:scale-[0.98] disabled:opacity-50"
              >
                <Printer className="size-4 shrink-0" />
                <span className="truncate text-xs font-bold">
                  {isPrinting
                    ? "طباعة…"
                    : `طباعة (${isThermal ? (activePaper === "thermal-80" ? "80مم" : "58مم") : activePaper.toUpperCase()})`}
                </span>
              </button>
              <button
                type="button"
                disabled={isSharingImage || isDownloadingPdf}
                onClick={handleImageShare}
                aria-label={isSharingImage ? "جارٍ التجهيز…" : "مشاركة صورة الفاتورة عبر واتساب"}
                title={isSharingImage ? "جارٍ التجهيز…" : "مشاركة صورة الفاتورة عبر واتساب"}
                className="flex size-11 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-50 text-sky-700 transition hover:bg-sky-100 active:scale-[0.98] disabled:opacity-50 dark:bg-sky-950/30 dark:text-sky-400"
              >
                <Share2 className="size-4.5" />
              </button>
              <button
                type="button"
                disabled={isSharingImage || isDownloadingPdf}
                onClick={handlePdfDownload}
                aria-label={isDownloadingPdf ? "جارٍ الفتح…" : "حفظ / تنزيل PDF"}
                title={isDownloadingPdf ? "جارٍ الفتح…" : "حفظ كملف PDF عالي الجودة"}
                className="flex size-11 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-50 text-indigo-700 transition hover:bg-indigo-100 active:scale-[0.98] disabled:opacity-50 dark:bg-indigo-950/30 dark:text-indigo-400"
              >
                <Download className="size-4.5" />
              </button>
              <button
                type="button"
                disabled={!renderedInvoiceMessage.canSendWhatsApp}
                onClick={handleWhatsAppShare}
                aria-label="مشاركة عبر واتساب"
                title="مشاركة عبر واتساب"
                className="flex size-11 items-center justify-center rounded-xl border border-emerald-600/25 bg-emerald-600/10 text-emerald-700 transition hover:bg-emerald-600/20 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 dark:text-emerald-400"
              >
                <WhatsAppIcon className="size-4.5" />
              </button>
              <button
                type="button"
                disabled={!renderedInvoiceMessage.canSendSms}
                onClick={handleSmsShare}
                aria-label="إرسال رسالة نصية"
                title="إرسال رسالة نصية"
                className="flex size-11 items-center justify-center rounded-xl border border-border bg-background text-foreground transition hover:bg-muted active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <MessageSquareText className="size-4.5" aria-hidden="true" />
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
