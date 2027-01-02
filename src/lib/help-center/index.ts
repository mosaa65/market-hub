import type { TenantRole } from "@/lib/route-access";
import { HELP_CHAPTERS, ROLE_ONBOARDING_PATHS } from "./chapters-meta";
import { PART1_ARTICLES } from "./chapters/part1-foundation";
import { UNITS_GUIDE_ARTICLE } from "./chapters/part1-units-guide";
import { PART2_ARTICLES } from "./chapters/part2-commerce";
import { PART3_ARTICLES } from "./chapters/part3-stock-treasury";
import { PART4_ARTICLES } from "./chapters/part4-production-milling";
import { PART5_ARTICLES } from "./chapters/part5-hr-accounting-reports";
import type { HelpArticle, HelpChapter } from "./types";

export { HELP_CHAPTERS, ROLE_ONBOARDING_PATHS };
export type * from "./types";

export const ALL_HELP_ARTICLES: HelpArticle[] = [
  ...PART1_ARTICLES,
  UNITS_GUIDE_ARTICLE,
  ...PART2_ARTICLES,
  ...PART3_ARTICLES,
  ...PART4_ARTICLES,
  ...PART5_ARTICLES,
];

const ARTICLES_BY_SLUG = new Map<string, HelpArticle>(
  ALL_HELP_ARTICLES.map((article) => [article.slug, article]),
);

const CHAPTERS_BY_ID = new Map<string, HelpChapter>(
  HELP_CHAPTERS.map((chapter) => [chapter.id, chapter]),
);

export function getHelpArticle(slug: string): HelpArticle | undefined {
  return ARTICLES_BY_SLUG.get(slug);
}

export function getHelpChapter(chapterId: string): HelpChapter | undefined {
  return CHAPTERS_BY_ID.get(chapterId);
}

export function getArticlesForChapter(chapterId: string): HelpArticle[] {
  return ALL_HELP_ARTICLES.filter((a) => a.chapterId === chapterId).sort(
    (a, b) => a.order - b.order,
  );
}

export function getPreviousArticle(article: HelpArticle): HelpArticle | undefined {
  if (article.prevSlug) return ARTICLES_BY_SLUG.get(article.prevSlug);
  const idx = ALL_HELP_ARTICLES.findIndex((a) => a.slug === article.slug);
  return idx > 0 ? ALL_HELP_ARTICLES[idx - 1] : undefined;
}

export function getNextArticle(article: HelpArticle): HelpArticle | undefined {
  if (article.nextStep?.slug) return ARTICLES_BY_SLUG.get(article.nextStep.slug);
  const idx = ALL_HELP_ARTICLES.findIndex((a) => a.slug === article.slug);
  return idx >= 0 && idx < ALL_HELP_ARTICLES.length - 1 ? ALL_HELP_ARTICLES[idx + 1] : undefined;
}

/** تطبيع النص العربي للبحث المرن (إزالة التشكيل، توحيد الهمزات والتاء المربوطة والألف المقصورة). */
export function normalizeArabicSearch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

export interface HelpSearchResult {
  article: HelpArticle;
  chapter: HelpChapter;
  score: number;
  matchedIn: string[];
}

export function searchHelpArticles(
  rawQuery: string,
  options?: { role?: TenantRole | "all"; chapterId?: string | "all" },
): HelpSearchResult[] {
  const query = normalizeArabicSearch(rawQuery);
  const tokens = query ? query.split(" ").filter(Boolean) : [];
  const roleFilter = options?.role ?? "all";
  const chapterFilter = options?.chapterId ?? "all";

  const results: HelpSearchResult[] = [];

  for (const article of ALL_HELP_ARTICLES) {
    if (roleFilter !== "all" && !article.roles.includes(roleFilter)) continue;
    if (chapterFilter !== "all" && article.chapterId !== chapterFilter) continue;

    const chapter = CHAPTERS_BY_ID.get(article.chapterId);
    if (!chapter) continue;

    if (tokens.length === 0) {
      results.push({ article, chapter, score: 1, matchedIn: [] });
      continue;
    }

    const titleNorm = normalizeArabicSearch(article.title);
    const summaryNorm = normalizeArabicSearch(article.shortSummary);
    const keywordsNorm = normalizeArabicSearch(article.keywords.join(" "));
    const routesNorm = normalizeArabicSearch(
      article.appRoutes.map((r) => `${r.path} ${r.label}`).join(" "),
    );
    const stepsNorm = normalizeArabicSearch(
      article.steps.map((s) => `${s.title} ${s.detail} ${s.shortcut ?? ""}`).join(" "),
    );
    const errorsNorm = normalizeArabicSearch(
      article.commonErrors.map((e) => `${e.error} ${e.cause} ${e.solution}`).join(" "),
    );
    const faqsNorm = normalizeArabicSearch(article.faqs.map((f) => `${f.q} ${f.a}`).join(" "));
    const tablesNorm = normalizeArabicSearch(
      [article.comparison, ...(article.tables ?? [])]
        .filter(Boolean)
        .map((t) => `${t!.title} ${t!.headers.join(" ")} ${t!.rows.flat().join(" ")}`)
        .join(" "),
    );
    const goalNorm = normalizeArabicSearch(article.goal);

    const combined = `${titleNorm} ${summaryNorm} ${keywordsNorm} ${routesNorm} ${goalNorm} ${stepsNorm} ${errorsNorm} ${faqsNorm} ${tablesNorm}`;
    const allTokensMatch = tokens.every((tok) => combined.includes(tok));
    if (!allTokensMatch) continue;

    let score = 0;
    const matchedIn = new Set<string>();

    for (const tok of tokens) {
      if (titleNorm.includes(tok)) {
        score += 12;
        matchedIn.add("العنوان");
      }
      if (keywordsNorm.includes(tok)) {
        score += 8;
        matchedIn.add("الكلمات المفتاحية");
      }
      if (routesNorm.includes(tok)) {
        score += 7;
        matchedIn.add("المسار");
      }
      if (summaryNorm.includes(tok) || goalNorm.includes(tok)) {
        score += 5;
        matchedIn.add("الملخص والهدف");
      }
      if (errorsNorm.includes(tok)) {
        score += 4;
        matchedIn.add("الأخطاء الشائعة");
      }
      if (stepsNorm.includes(tok) || faqsNorm.includes(tok)) {
        score += 3;
        matchedIn.add("الخطوات والأسئلة");
      }
    }

    results.push({
      article,
      chapter,
      score,
      matchedIn: Array.from(matchedIn),
    });
  }

  return results.sort((a, b) => b.score - a.score || a.article.order - b.article.order);
}

/**
 * يطابق المسار الحالي داخل تطبيق Vortex ERP بأقرب صفحة دليل مناسبة
 * لاستخدامها في زر علامة الاستفهام (?) بالهيدر واختصار F1.
 */
const ROUTE_TO_HELP_SLUG: Record<string, string> = {
  "/dashboard": "dashboard-and-analytics-rfm",
  "/analytics": "dashboard-and-analytics-rfm",
  "/notifications": "notifications-and-reminders",
  "/pos": "pos-cashier-journey",
  "/sales": "sales-invoices-and-revisions",
  "/sales-invoice": "sales-invoices-and-revisions",
  "/sales-returns": "sales-returns",
  "/returns": "sales-returns",
  "/customers": "customers-and-credit-limits",
  "/debts": "debts-and-receipt-vouchers",
  "/payments": "debts-and-receipt-vouchers",
  "/loyalty": "loyalty-program",
  "/purchase-pos": "purchase-pos-vs-invoice",
  "/purchase-invoice": "purchases-and-landed-costs",
  "/purchases": "purchases-and-landed-costs",
  "/suppliers": "suppliers-ledger-and-vouchers",
  "/payment-vouchers": "suppliers-ledger-and-vouchers",
  "/purchase-returns": "purchase-returns",
  "/products": "products-master",
  "/product-create": "products-master",
  "/catalog": "catalog-and-dimensions",
  "/units": "units-conversion-guide",
  "/inventory": "inventory-and-stock-movements",
  "/settlements": "inventory-and-stock-movements",
  "/stock-settlement": "stock-settlement-count",
  "/transfers": "stock-transfers",
  "/warehouses": "branches-and-warehouses",
  "/batches": "batches-and-expiry",
  "/barcodes": "barcode-labels",
  "/opening-balances": "opening-balances",
  "/treasury": "treasury-and-transfers",
  "/finance": "treasury-and-transfers",
  "/statements": "account-statements",
  "/expenses/setup": "expenses-setup-cost-centers",
  "/expenses/service-costs": "expenses-setup-cost-centers",
  "/expenses/guide": "expenses-setup-cost-centers",
  "/expenses": "expenses-workflow-approvals",
  "/production/orders": "production-orders-revisions",
  "/production": "production-order-execution",
  "/milling/products": "milling-overview-and-products",
  "/milling/intake": "milling-step1-intake",
  "/milling/milling": "milling-step2-process",
  "/milling/delivery": "milling-step3-delivery",
  "/milling/custody-delivery": "milling-step3-delivery",
  "/milling/records": "milling-balances-and-statements",
  "/milling/intake-records": "milling-balances-and-statements",
  "/milling/delivery-records": "milling-balances-and-statements",
  "/milling/custody-movements": "milling-balances-and-statements",
  "/milling/balances": "milling-balances-and-statements",
  "/milling/customer-statement": "milling-balances-and-statements",
  "/milling/performance": "milling-performance",
  "/milling": "milling-overview-and-products",
  "/hr/settings": "hr-basic-vs-advanced",
  "/hr/employees": "hr-employees-and-contracts",
  "/hr/payroll/ledger": "hr-advanced-payroll-ledger-payslips",
  "/hr/payroll/payslips": "hr-advanced-payroll-ledger-payslips",
  "/hr/payroll/components": "hr-advanced-payroll-ledger-payslips",
  "/hr/payroll/adjustments": "hr-advanced-payroll-ledger-payslips",
  "/hr/payroll": "hr-payroll-vouchers",
  "/hr/departments": "hr-advanced-structure-attendance",
  "/hr/positions": "hr-advanced-structure-attendance",
  "/hr/attendance": "hr-advanced-structure-attendance",
  "/hr/shifts": "hr-advanced-structure-attendance",
  "/hr/holidays": "hr-advanced-structure-attendance",
  "/hr/leaves": "hr-advanced-leaves-overtime",
  "/hr/overtime": "hr-advanced-leaves-overtime",
  "/hr/documents": "hr-documents-assets-terminations",
  "/hr/assets": "hr-documents-assets-terminations",
  "/hr/terminations": "hr-documents-assets-terminations",
  "/hr": "hr-basic-vs-advanced",
  "/chart-of-accounts": "how-auto-accounting-works",
  "/daily-journal": "how-auto-accounting-works",
  "/general-ledger": "ledger-trial-balance-reconciliation",
  "/trial-balance": "ledger-trial-balance-reconciliation",
  "/income-statement": "income-statement-and-balance-sheet",
  "/balance-sheet": "income-statement-and-balance-sheet",
  "/fixed-assets": "fixed-assets-and-prepayments",
  "/prepayments": "fixed-assets-and-prepayments",
  "/tax-declarations": "tax-declarations",
  "/fiscal-periods": "fiscal-periods-and-year-close",
  "/reports": "reports-engine-guide",
  "/audit": "audit-log",
  "/users": "users-roles-and-plans",
  "/plans": "users-roles-and-plans",
  "/settings": "company-profile-and-tax",
};

export function getHelpSlugForAppRoute(pathname: string, searchStr?: string): string | null {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/help" || clean.startsWith("/help/")) return null;

  if (
    clean === "/treasury/payment-methods" ||
    clean === "/treasury/cashboxes" ||
    clean === "/treasury/banks" ||
    clean === "/treasury/wallets"
  ) {
    return "payment-methods-setup";
  }

  if (clean === "/settings" && searchStr) {
    const params = new URLSearchParams(searchStr);
    const sec = params.get("section");
    if (sec === "company" || sec === "invoicing" || sec === "currencies") {
      return "company-profile-and-tax";
    }
    if (sec === "warehouses") return "branches-and-warehouses";
    if (sec === "payment-methods" || sec === "treasury") return "payment-methods-setup";
    if (sec === "number-format" || sec === "printing" || sec === "communication") {
      return "numbering-printing-communication";
    }
    if (sec === "catalog") return "catalog-and-dimensions";
    if (
      sec === "backup" ||
      sec === "appearance" ||
      sec === "table-appearance" ||
      sec === "sidebar-navigation"
    ) {
      return "backup-and-system-preferences";
    }
  }

  const matchedKey = Object.keys(ROUTE_TO_HELP_SLUG)
    .sort((a, b) => b.length - a.length)
    .find((prefix) => clean === prefix || clean.startsWith(`${prefix}/`));

  return matchedKey ? ROUTE_TO_HELP_SLUG[matchedKey] : null;
}
