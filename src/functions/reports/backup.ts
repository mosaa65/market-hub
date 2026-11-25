/** Transport — النسخ الاحتياطي عبر RPCs قاعدة البيانات الأصلية مباشرة. */
import { supabase } from "@/integrations/supabase/client";

export const backupExportFn = async (args: { data?: { maxLogRows?: number } }) => {
  const { data, error } = await supabase.rpc("backup_export_all", {
    p_max_log_rows: args?.data?.maxLogRows ?? 5000,
  });
  if (error) throw new Error(error.message);
  return data as any;
};

export const backupRestoreFn = async (args: { data: { payload: any } }) => {
  const { data, error } = await supabase.rpc("backup_restore_all", {
    p_payload: args.data.payload,
  });
  if (error) throw new Error(error.message);
  return data as any;
};

export const backupFingerprintFn = async () => {
  const { data, error } = await supabase.rpc("backup_schema_fingerprint");
  if (error) throw new Error(error.message);
  return { fingerprint: data };
};
