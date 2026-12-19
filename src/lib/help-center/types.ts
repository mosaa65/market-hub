import type { TenantRole } from "@/lib/route-access";

export type HelpArticleKind = "hub" | "core" | "analytics" | "reference";

export type HelpCalloutTone = "tip" | "check" | "warning" | "danger" | "note" | "best";

export type HelpAccentTone =
  "sapphire" | "teal" | "cyan" | "emerald" | "amber" | "violet" | "orange" | "indigo" | "rose";

export interface HelpRouteRef {
  path: string;
  label: string;
}

export interface HelpPrerequisite {
  label: string;
  linkSlug?: string;
  detail?: string;
}

export interface HelpExecutionStep {
  title: string;
  detail: string;
  uiHint?: string;
  shortcut?: string;
}

export interface HelpImpactMatrix {
  accounting?: string;
  inventory?: string;
  partyOrTreasury?: string;
  reportsAndScreens?: string[];
}

export interface HelpPracticalExample {
  businessName: string;
  scenario: string;
  calculations?: { label: string; value: string }[];
  outcome: string;
}

export interface HelpCallout {
  type: HelpCalloutTone;
  title?: string;
  text: string;
}

export interface HelpCommonError {
  error: string;
  cause: string;
  solution: string;
}

export interface HelpComparisonTable {
  title: string;
  headers: string[];
  rows: string[][];
}

export interface HelpFlowNode {
  step: string;
  title: string;
  detail: string;
  roleHint?: string;
  code?: string;
}

export interface HelpWorkflowDiagram {
  title: string;
  subtitle?: string;
  nodes: HelpFlowNode[];
}

export interface HelpFaq {
  q: string;
  a: string;
}

export interface HelpNextStep {
  slug: string;
  title: string;
  reason: string;
}

export interface HelpArticle {
  slug: string;
  chapterId: string;
  order: number;
  kind: HelpArticleKind;
  title: string;
  shortSummary: string;
  readMinutes: number;
  planTier: "starter" | "professional" | "enterprise";
  roles: TenantRole[];
  appRoutes: HelpRouteRef[];
  keywords: string[];
  goal: string;
  whenToUse: string[];
  prerequisites: HelpPrerequisite[];
  steps: HelpExecutionStep[];
  impacts: HelpImpactMatrix;
  example: HelpPracticalExample;
  notes: HelpCallout[];
  commonErrors: HelpCommonError[];
  comparison?: HelpComparisonTable;
  /** جداول مرجعية إضافية تُعرض بعد جدول المقارنة (دليل الوحدات مثلاً). */
  tables?: HelpComparisonTable[];
  flow?: HelpWorkflowDiagram;
  faqs: HelpFaq[];
  nextStep?: HelpNextStep;
  prevSlug?: string;
}

export interface HelpChapter {
  id: string;
  order: number;
  title: string;
  subtitle: string;
  description: string;
  accentTone: HelpAccentTone;
  rolesFocus: TenantRole[];
  journeyStage: string;
}

export interface RoleOnboardingPath {
  role: TenantRole;
  title: string;
  subtitle: string;
  summary: string;
  recommendedSlugs: string[];
}
