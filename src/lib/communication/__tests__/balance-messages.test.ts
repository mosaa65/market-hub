import { describe, expect, it } from "vitest";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import { COMMUNICATION_PREVIEW_SCENARIOS } from "@/lib/communication/preview-scenarios";
import { debtReminderMessage, parseAmountInput, supplierMessage } from "@/lib/whatsapp-templates";
import { money } from "@/lib/format";
import type { MessageStyle } from "@/lib/communication/types";

const STYLES: MessageStyle[] = ["detailed", "standard", "compact"];
const digits = (text: string) => text.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

describe("parseAmountInput", () => {
  it("reads numbers, formatted money and Arabic-Indic digits without the currency dot", () => {
    expect(parseAmountInput(1250)).toBe(1250);
    expect(parseAmountInput(money(1250))).toBe(1250);
    expect(parseAmountInput("⁦ر.ي ١٬٢٥٠٫٥⁩")).toBe(1250.5);
    expect(parseAmountInput("-3,400")).toBe(-3400);
    expect(parseAmountInput("")).toBe(0);
  });
});

describe("customer balance reminder", () => {
  it("shows the real amount (regression: 1,250 rendered as 0.13)", () => {
    for (const balance of [1250, money(1250)]) {
      const text = digits(debtReminderMessage({ name: "أحمد علي", balance, lang: "ar" }));
      expect(text).toContain("1,250");
      expect(text).not.toContain("0.13");
      expect(text).toContain("ملخص الحساب");
      expect(text).not.toContain("بيانات الفاتورة");
    }
  });

  it("does not claim a due balance when the account is settled or in credit", () => {
    const settled = debtReminderMessage({ name: "أحمد", balance: 0, lang: "ar" });
    expect(settled).toContain("مسدد بالكامل");
    const credit = debtReminderMessage({ name: "أحمد", balance: -500, lang: "ar" });
    expect(credit).toContain("رصيد دائن لكم");
  });

  it("keeps the intro before the account summary in every style", () => {
    for (const style of STYLES) {
      const ctx = { ...COMMUNICATION_PREVIEW_SCENARIOS.debt_reminder.buildContext(), style };
      const text = renderMessage(ctx).text;
      const intro = text.indexOf("نود تذكيركم");
      expect(intro).toBeGreaterThan(-1);
      expect(text.indexOf("17,000")).toBeGreaterThan(intro);
    }
  });
});

describe("supplier account notice", () => {
  it("keeps both amount and direction (regression: formatted -3400 became 0)", () => {
    const owedToSupplier = digits(
      supplierMessage({ name: "مؤسسة النور", balance: 3400, lang: "ar" }),
    );
    expect(owedToSupplier).toContain("3,400");
    expect(owedToSupplier).toContain("مستحق لكم");

    const owedBySupplier = digits(
      supplierMessage({ name: "مؤسسة النور", balance: money(-3400), lang: "ar" }),
    );
    expect(owedBySupplier).toContain("3,400");
    expect(owedBySupplier).toContain("مستحق عليكم");
  });

  it("labels the purchase invoice party as supplier", () => {
    const text = renderMessage({
      ...COMMUNICATION_PREVIEW_SCENARIOS.purchase_invoice_share.buildContext(),
      style: "detailed",
    }).text;
    expect(text).toContain("المورد:");
    expect(text).not.toContain("العميل:");
  });
});

describe("all preview scenarios", () => {
  it("render their own document, not the generic customer notice", () => {
    const generic = "إشعار للعميل";
    for (const [event, scenario] of Object.entries(COMMUNICATION_PREVIEW_SCENARIOS)) {
      if (event === "general_customer_notice") continue;
      const text = renderMessage({ ...scenario.buildContext(), style: "detailed" }).text;
      expect(text, event).not.toContain(generic);
    }
  });

  it("compact messages stay on one line and section labels end with a colon", () => {
    for (const scenario of Object.values(COMMUNICATION_PREVIEW_SCENARIOS)) {
      const compact = renderMessage({ ...scenario.buildContext(), style: "compact" }).text;
      expect(compact.includes("\n"), scenario.event).toBe(false);
      const detailed = renderMessage({ ...scenario.buildContext(), style: "detailed" }).text;
      expect(detailed, scenario.event).not.toMatch(/⚖️ \*[^*]*[^:]\* /);
    }
  });

  it("uses the ledger-sized balance passed in the context", () => {
    const ctx = buildUnifiedContext({
      event: "debt_reminder",
      language: "ar",
      customer: { id: "1", name: "أحمد", phone: "772217218", balance: 98765.5 },
    });
    expect(digits(renderMessage(ctx).text)).toContain("98,765.5");
  });
});
