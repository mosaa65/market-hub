import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

/**
 * إعداد اختبارات الوحدة التي تستخدم واجهة vitest (`describe/it/expect`).
 *
 * الأغلبية الساحقة من اختبارات المشروع سكربتات `tsx` مستقلة تُشغَّل عبر
 * `npm run test:scripts`. هذا الملف يغطي فقط الملفات التي تستورد `vitest`
 * صراحةً، فلا يتعارض مع نمط المشروع ولا مع `vite.config.ts` الخاص بالبناء.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    globals: true,
    /**
     * ملفات vitest فقط. بقية اختبارات المشروع سكربتات `tsx` مستقلة
     * (`npm run test:scripts`) — تضمينها هنا يفشل بـ "No test suite found".
     */
    include: [
      "src/lib/__tests__/precision-format.test.ts",
      "src/lib/__tests__/animated-number.test.ts",
      "src/domains/realtime/*.test.ts",
      "src/domains/*/realtime/*.test.ts",
      "src/domains/inventory/services/stock-movement-documents.test.ts",
      "src/lib/treasury/__tests__/*.test.ts",
      "src/lib/payment-reminders/__tests__/*.test.ts",
      "src/lib/communication/__tests__/settings-v2.test.ts",
      "src/lib/communication/__tests__/balance-messages.test.ts",
      "src/lib/communication/__tests__/payment-currency-messages.test.ts",
      "src/lib/pricing/__tests__/*.test.ts",
      "src/components/item-role-badge.test.tsx",
      "src/lib/statements/format.test.ts",
      "src/lib/statements/adapters/cash-source-health.test.ts",
      "src/lib/units/*.test.ts",
      "src/lib/catalog/__tests__/*.test.ts",
      "src/lib/expenses/__tests__/*.test.ts",
      "src/lib/accounting/__tests__/journal-source-labels.test.ts",
      "src/lib/accounting/__tests__/currency-columns.test.ts",
      "src/lib/accounting/__tests__/trial-balance.test.ts",
      "src/lib/pricing/*.test.ts",
      "src/lib/parties/__tests__/*.test.ts",
      "src/lib/currency/__tests__/purchase-currency.test.ts",
      "src/lib/currency/__tests__/base-currency.test.ts",
      "src/lib/payments/__tests__/tender-currency.test.ts",
      "src/lib/opening-balances/__tests__/treasury-lines.test.ts",
      "src/lib/cashier/__tests__/sessions.test.ts",
      "src/lib/search/__tests__/*.test.ts",
      "src/lib/milling/__tests__/*.test.ts",
      "src/lib/analytics/__tests__/*.test.ts",
      "src/components/personal-ledger/__tests__/*.test.ts",
      "src/lib/table-theme/__tests__/*.test.ts",
      "src/lib/notifications/__tests__/notification-model.test.ts",
      "src/lib/notifications/__tests__/stock-signals.test.ts",
    ],
    exclude: ["node_modules", "dist", "backend/**"],
  },
});
