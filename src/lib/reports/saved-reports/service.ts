/**
 * عمليات التقارير المحفوظة على جدول `saved_reports`.
 * سياسات RLS تحصر القراءة في تقارير المستخدم (والمشتركة للموظفين) والكتابة في تقاريره.
 */
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import {
  SAVED_REPORT_CONFIG_VERSION,
  parseSavedConfig,
  sortSavedReports,
  type SavedReport,
  type SavedReportConfig,
} from "./config";

interface Row {
  id: string;
  name: string;
  domain: string;
  report_id: string;
  config: Json;
  is_pinned: boolean;
  is_default: boolean;
  last_opened_at: string | null;
  updated_at: string;
  owner_id: string;
}

const COLUMNS =
  "id, name, domain, report_id, config, is_pinned, is_default, last_opened_at, updated_at, owner_id";

function fromRow(row: Row): SavedReport {
  return {
    id: row.id,
    name: row.name,
    domain: row.domain,
    reportId: row.report_id,
    config: parseSavedConfig(row.config),
    isPinned: row.is_pinned,
    isDefault: row.is_default,
    lastOpenedAt: row.last_opened_at,
    updatedAt: row.updated_at,
    ownerId: row.owner_id,
  };
}

function friendly(error: { code?: string; message?: string }): Error {
  if (error.code === "23505") return new Error("يوجد تقرير محفوظ بهذا الاسم");
  return new Error(error.message || "تعذر حفظ التقرير");
}

export async function listSavedReports(ownerId: string, domain?: string): Promise<SavedReport[]> {
  let query = supabase.from("saved_reports").select(COLUMNS).eq("owner_id", ownerId);
  if (domain) query = query.eq("domain", domain);
  const { data, error } = await query;
  if (error) throw friendly(error);
  return sortSavedReports((data as Row[]).map(fromRow));
}

/** يلغي الافتراضي السابق للمجال؛ الفهرس الفريد يسمح بافتراضي واحد لكل مجال. */
async function clearDefault(ownerId: string, domain: string, exceptId?: string) {
  let query = supabase
    .from("saved_reports")
    .update({ is_default: false })
    .eq("owner_id", ownerId)
    .eq("domain", domain)
    .eq("is_default", true);
  if (exceptId) query = query.neq("id", exceptId);
  const { error } = await query;
  if (error) throw friendly(error);
}

export interface SavedReportInput {
  name: string;
  domain: string;
  reportId: string;
  config: SavedReportConfig;
  isPinned?: boolean;
  isDefault?: boolean;
}

export async function createSavedReport(
  ownerId: string,
  input: SavedReportInput,
): Promise<SavedReport> {
  if (input.isDefault) await clearDefault(ownerId, input.domain);
  const { data, error } = await supabase
    .from("saved_reports")
    .insert({
      owner_id: ownerId,
      name: input.name.trim(),
      domain: input.domain,
      report_id: input.reportId,
      config: input.config as unknown as Json,
      config_version: SAVED_REPORT_CONFIG_VERSION,
      is_pinned: Boolean(input.isPinned),
      is_default: Boolean(input.isDefault),
      last_opened_at: new Date().toISOString(),
    })
    .select(COLUMNS)
    .single();
  if (error) throw friendly(error);
  return fromRow(data as Row);
}

export async function updateSavedReport(
  ownerId: string,
  saved: Pick<SavedReport, "id" | "domain">,
  patch: Partial<Pick<SavedReportInput, "name" | "config" | "isPinned" | "isDefault" | "reportId">>,
): Promise<SavedReport> {
  if (patch.isDefault) await clearDefault(ownerId, saved.domain, saved.id);
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.name !== undefined) update.name = patch.name.trim();
  if (patch.reportId !== undefined) update.report_id = patch.reportId;
  if (patch.config !== undefined) {
    update.config = patch.config;
    update.config_version = SAVED_REPORT_CONFIG_VERSION;
  }
  if (patch.isPinned !== undefined) update.is_pinned = patch.isPinned;
  if (patch.isDefault !== undefined) update.is_default = patch.isDefault;
  const { data, error } = await supabase
    .from("saved_reports")
    .update(update as never)
    .eq("id", saved.id)
    .eq("owner_id", ownerId)
    .select(COLUMNS)
    .single();
  if (error) throw friendly(error);
  return fromRow(data as Row);
}

export async function deleteSavedReport(ownerId: string, id: string): Promise<void> {
  const { error } = await supabase
    .from("saved_reports")
    .delete()
    .eq("id", id)
    .eq("owner_id", ownerId);
  if (error) throw friendly(error);
}

/** يسجّل وقت الفتح لترتيب «الأحدث»؛ فشله لا يمنع فتح التقرير. */
export async function touchSavedReport(ownerId: string, id: string): Promise<void> {
  await supabase
    .from("saved_reports")
    .update({ last_opened_at: new Date().toISOString() })
    .eq("id", id)
    .eq("owner_id", ownerId);
}
