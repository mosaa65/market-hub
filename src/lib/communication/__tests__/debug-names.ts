import { buildUnifiedContext } from "../context-builder";
import { renderMessage } from "../template-engine";
import { DEFAULT_COMMUNICATION_SETTINGS } from "../settings";

const ctx = buildUnifiedContext({
  event: "invoice_share",
  language: "ar",
  customer: { id: "c-items", name: "عميل الأصناف" },
  invoice: {
    id: "inv-items",
    invoiceNumber: "INV-ITEMS-1",
    date: "2026-11-10",
    subtotal: 1200,
    total: 1200,
    paid: 0,
    remaining: 1200,
    lines: [
      { name: "دقيق بر", quantity: 2, unit: "كيس", total: 800 },
      { name: "زيت", quantity: 1, unit: "عبوة", total: 400 },
    ],
  },
});

const namesOnlySettings = {
  ...DEFAULT_COMMUNICATION_SETTINGS,
  fields: {
    ...DEFAULT_COMMUNICATION_SETTINGS.fields,
    showQuantities: false,
    showPrices: false,
    showItemPrices: false,
    showBalances: false,
  },
};
const r = renderMessage(ctx, { settings: namesOnlySettings, forcedStyle: "compact" });
console.log("namesOnly smsText:", JSON.stringify(r.smsText));
