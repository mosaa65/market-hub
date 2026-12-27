/**
 * Vortex ERP — عقود محركات التصدير والطباعة (Export & Print Contracts)
 * المرحلة 6 و 7
 */

import type { ReportDefinition } from "../types";

export interface ReportExportPayload {
  definition: ReportDefinition;
  rows: Record<string, any>[];
  metrics: Record<string, number | null>;
  appliedFilters: Record<string, any>;
  costBasisNotice?: "ACTUAL" | "REFERENCE_ONLY" | "MIXED";
  currencySymbol?: string;
  dateRangeText?: string;
  titleAr?: string;
  /**
   * الأعمدة الظاهرة للمستخدم على الشاشة (بعد إخفاء أعمدة التكلفة وما أخفاه
   * المستخدم). الطباعة تلتزم بها؛ وبدونها تُطبع الأعمدة الافتراضية فقط.
   */
  visibleColumnKeys?: string[];
  comparison?: {
    metricLabelAr: string;
    currentValue: number;
    previousValue: number;
    absoluteDelta: number;
    percentChange: number | null;
  };
}
