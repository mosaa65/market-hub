/**
 * Help Center Data & Navigation Integrity Tests
 * Run with: tsx --tsconfig market-hub/tsconfig.json market-hub/src/lib/help-center/__tests__/help-center.test.ts
 */

import assert from "node:assert/strict";
import {
  ALL_HELP_ARTICLES,
  HELP_CHAPTERS,
  ROLE_ONBOARDING_PATHS,
  getArticlesForChapter,
  getHelpArticle,
  getHelpSlugForAppRoute,
  getNextArticle,
  getPreviousArticle,
  searchHelpArticles,
} from "../index";
import { ROUTE_BY_ID } from "../../navigation/route-registry";
import { canAccessRoute } from "../../route-access";

const slugSet = new Set(ALL_HELP_ARTICLES.map((a) => a.slug));
const chapterSet = new Set(HELP_CHAPTERS.map((c) => c.id));

// 1. Structure counts & uniqueness
assert.equal(HELP_CHAPTERS.length, 13, "Expected 13 user-journey chapters");
assert.equal(ALL_HELP_ARTICLES.length, 60, "Expected 60 Help Center articles");
assert.equal(slugSet.size, ALL_HELP_ARTICLES.length, "All article slugs must be unique");

// 2. Chapter completeness & broken-link check
for (const chapter of HELP_CHAPTERS) {
  const chapterArticles = getArticlesForChapter(chapter.id);
  assert.ok(chapterArticles.length > 0, `Chapter ${chapter.id} must have articles`);
}

for (const article of ALL_HELP_ARTICLES) {
  assert.ok(chapterSet.has(article.chapterId), `Invalid chapterId on ${article.slug}`);
  assert.ok(article.title.trim().length > 0, `Missing title on ${article.slug}`);
  assert.ok(article.shortSummary.trim().length > 0, `Missing shortSummary on ${article.slug}`);
  assert.ok(article.goal.trim().length > 0, `Missing goal on ${article.slug}`);
  assert.ok(article.steps.length > 0, `Missing steps on ${article.slug}`);
  assert.ok(article.example.scenario.trim().length > 0, `Missing example on ${article.slug}`);
  assert.ok(article.commonErrors.length > 0, `Missing commonErrors on ${article.slug}`);
  assert.ok(article.faqs.length > 0, `Missing faqs on ${article.slug}`);

  if (article.prevSlug) {
    assert.ok(
      slugSet.has(article.prevSlug),
      `Broken prevSlug "${article.prevSlug}" in ${article.slug}`,
    );
  }
  if (article.nextStep?.slug) {
    assert.ok(
      slugSet.has(article.nextStep.slug),
      `Broken nextStep.slug "${article.nextStep.slug}" in ${article.slug}`,
    );
  }
  for (const pre of article.prerequisites) {
    if (pre.linkSlug) {
      assert.ok(
        slugSet.has(pre.linkSlug),
        `Broken prerequisite.linkSlug "${pre.linkSlug}" in ${article.slug}`,
      );
    }
  }

  // 3. Excluded superadmin screens check
  for (const route of article.appRoutes) {
    assert.ok(
      !route.path.includes("/platform-admin") &&
        !route.path.includes("/vortex-ui") &&
        !route.path.includes("/infrastructure"),
      `Forbidden superadmin route reference (${route.path}) in ${article.slug}`,
    );
  }
}

// 4. Role onboarding paths integrity
assert.equal(ROLE_ONBOARDING_PATHS.length, 5, "Expected 5 role onboarding paths");
for (const path of ROLE_ONBOARDING_PATHS) {
  assert.ok(path.recommendedSlugs.length > 0, `Empty onboarding path for ${path.role}`);
  for (const slug of path.recommendedSlugs) {
    assert.ok(slugSet.has(slug), `Broken onboarding slug "${slug}" for role ${path.role}`);
  }
}

// 5. Chain traversal check
const firstArticle = getHelpArticle("what-is-vortex-erp");
assert.ok(firstArticle, "First article must exist");
const secondArticle = firstArticle ? getNextArticle(firstArticle) : undefined;
assert.equal(secondArticle?.slug, "login-and-interface");
assert.equal(
  secondArticle ? getPreviousArticle(secondArticle)?.slug : undefined,
  "what-is-vortex-erp",
);

// 6. Search & Arabic normalization checks
assert.ok(searchHelpArticles("ديسمبر").length > 0, "Should find fiscal year December note");
assert.ok(
  searchHelpArticles("ديسمبر").some((r) => r.article.slug === "fiscal-periods-and-year-close"),
  "December search should surface fiscal-periods-and-year-close",
);
assert.ok(searchHelpArticles("F9").length > 0, "Should find POS F9 checkout shortcut");
assert.ok(searchHelpArticles("ر.ي").length > 0, "Should contain ر.ي currency examples");

// 7. Contextual route-to-help mapping checks
assert.equal(getHelpSlugForAppRoute("/pos"), "pos-cashier-journey");
assert.equal(
  getHelpSlugForAppRoute("/settings", "?section=payment-methods"),
  "payment-methods-setup",
);
assert.equal(getHelpSlugForAppRoute("/treasury/payment-methods"), "payment-methods-setup");
assert.equal(getHelpSlugForAppRoute("/treasury/wallets"), "payment-methods-setup");
assert.equal(getHelpSlugForAppRoute("/fiscal-periods"), "fiscal-periods-and-year-close");
assert.equal(getHelpSlugForAppRoute("/help"), null);
assert.equal(getHelpSlugForAppRoute("/help/pos-cashier-journey"), null);

// 8. Route registry & RBAC registration check
assert.ok(ROUTE_BY_ID["help-center"], "help-center must be registered in ROUTE_REGISTRY");
assert.equal(
  canAccessRoute("/help", {
    roles: ["cashier"],
    isPlatformAdmin: false,
    isPlatformSuperadmin: false,
  }),
  true,
  "Cashier should be able to access /help",
);
assert.equal(
  canAccessRoute("/help/pos-cashier-journey", {
    roles: ["warehouse"],
    isPlatformAdmin: false,
    isPlatformSuperadmin: false,
  }),
  true,
  "Warehouse should be able to access /help/$slug",
);

console.log(
  `Help Center integrity tests passed (${HELP_CHAPTERS.length} chapters, ${ALL_HELP_ARTICLES.length} articles).`,
);
