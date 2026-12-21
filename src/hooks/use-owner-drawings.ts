import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";
import { useRealtimeSubscription } from "@/domains/realtime";
import {
  ownerDrawingKeys,
  type DrawingsAccount,
  type OwnerDrawingRow,
} from "@/lib/owner-drawings/purposes";

// الجدول جديد ولم يُولَّد له نوع بعد في types.ts؛ القراءة عبر RLS (مالك/مدير/محاسب).
const db = supabase as unknown as {
  from: (table: string) => any;
};

/** سجل مسحوبات المالك؛ الفترة اختيارية (حد فارغ = بلا قيد). */
export function useOwnerDrawings(range: { from: string; to: string }) {
  return useQuery({
    queryKey: ownerDrawingKeys.list(range.from, range.to),
    queryFn: async (): Promise<OwnerDrawingRow[]> => {
      let q = db
        .from("owner_drawings")
        .select(
          "id,drawing_number,drawing_date,amount,purpose,description,beneficiary_name,reference_no,notes,owner_account_id,owner_account_code,owner_name,cashbox_id,bank_account_id,settlement_account_code,vessel_name,status,journal_entry_id,journal_entry_number,reversal_entry_number,reversal_reason,reversed_at,created_at",
        );
      if (range.from) q = q.gte("drawing_date", range.from);
      if (range.to) q = q.lte("drawing_date", range.to);
      const { data, error } = await q
        .order("drawing_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(2000);
      if (error) throw error;
      return ((data ?? []) as OwnerDrawingRow[]).map((r) => ({ ...r, amount: Number(r.amount) }));
    },
    staleTime: 30_000,
  });
}

/** حسابات المسحوبات المتاحة: حقوق ملكية 32xx نشطة وقابلة للترحيل. */
export function useDrawingsAccounts() {
  return useQuery({
    queryKey: ownerDrawingKeys.accounts(),
    queryFn: async (): Promise<DrawingsAccount[]> => {
      const { data, error } = await db
        .from("accounts")
        .select("id,code,name_ar")
        .eq("account_type", "EQUITY")
        .eq("is_postable", true)
        .eq("is_active", true)
        .like("code", "32%")
        .order("code");
      if (error) throw error;
      return (data ?? []) as DrawingsAccount[];
    },
    staleTime: 5 * 60_000,
  });
}

export function useOwnerDrawingsRealtime(enabled = true) {
  useRealtimeSubscription(
    enabled
      ? {
          domain: "owner_drawings",
          table: "owner_drawings",
          queryKeys: [ownerDrawingKeys.all],
          mode: "invalidate",
          debounceMs: 400,
        }
      : null,
  );
}

export function useOwnerDrawingMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ownerDrawingKeys.all });
    void qc.invalidateQueries({ queryKey: ["general-ledger"] });
    void qc.invalidateQueries({ queryKey: ["journal-entries"] });
  };
  const create = useMutation({
    mutationFn: nestApi.ownerDrawings.create,
    onSuccess: invalidate,
  });
  const reverse = useMutation({
    mutationFn: nestApi.ownerDrawings.reverse,
    onSuccess: invalidate,
  });
  return { create, reverse };
}
