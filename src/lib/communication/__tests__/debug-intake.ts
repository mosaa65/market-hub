import { buildUnifiedContext } from "../context-builder";
import { renderMessage } from "../template-engine";
import { DEFAULT_COMMUNICATION_SETTINGS, normalizeCommunicationSettings } from "../settings";

const intakeCtx = () =>
  buildUnifiedContext({
    event: "milling_document_share",
    language: "ar",
    customer: { id: "c-intake", name: "عميل المطحنة", phone: "771234567" },
    milling: {
      stage: "intake",
      ticketNumber: "REC-202611-0050",
      invoiceNumber: "INV-MIL-0050",
      date: "2026-11-10",
      status: "received",
      grainLines: [{ name: "قمح بلدي", bags: 10, bagSizeKg: 50, weightKg: 500 }],
      serviceLines: [
        { name: "أجور الطحن", quantity: 10, unit: "كيس", unitPrice: 500, total: 5000 },
      ],
      subtotal: 5000,
      grandTotal: 5000,
      paidAmount: 0,
      remainingAmount: 5000,
      paymentMethod: "credit",
    },
  });

console.log(renderMessage(intakeCtx(), { forcedStyle: "detailed" }).text);
