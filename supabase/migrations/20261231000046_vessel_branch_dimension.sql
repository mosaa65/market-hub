-- ============================================================================
--  20261231000046_vessel_branch_dimension.sql
--  M5 — فرع لكل وعاء (خطة 2026-12-24، D9: أبعاد تقارير فقط) — موسى العواضي
-- ----------------------------------------------------------------------------
--  الافتراضي فريد على مستوى النظام (20261118000002) — لا يمكن تقييد الصلاحية
--  أو التقرير بالفرع. هذا الترحيل يضيف branch_id اختيارياً على الأوعية
--  (بُعد تقارير يشير إلى warehouses — نفس عرف HR)، ويجعل الافتراضي لكل فرع.
-- ============================================================================

BEGIN;

ALTER TABLE public.cashboxes
  ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.warehouses(id) ON DELETE SET NULL;
ALTER TABLE public.company_bank_accounts
  ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.warehouses(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.cashboxes.branch_id IS
  'M5 (D9): بُعد تقارير — الفرع الذي يتبعه الصندوق (warehouses). NULL = مشترك على كل الفروع.';
COMMENT ON COLUMN public.company_bank_accounts.branch_id IS
  'M5 (D9): بُعد تقارير — الفرع الذي يتبعه الحساب البنكي/المحفظة. NULL = مشترك.';

CREATE INDEX IF NOT EXISTS ix_cashboxes_branch ON public.cashboxes (branch_id) WHERE branch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_bank_accounts_branch ON public.company_bank_accounts (branch_id) WHERE branch_id IS NOT NULL;

-- افتراضي لكل (فرع، نوع) بدل افتراضي وحيد على مستوى النظام:
-- نستبدل الفهرس الأحادي القديم (20261118000002) بفهارس فريدة جزئية لكل فرع.
DROP INDEX IF EXISTS public.ux_cashboxes_single_default;
DROP INDEX IF EXISTS public.ux_company_bank_accounts_single_default_per_kind;
CREATE UNIQUE INDEX IF NOT EXISTS uq_cashbox_default_per_branch
  ON public.cashboxes (coalesce(branch_id::text, 'ALL')) WHERE is_default;
CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_default_per_branch_kind
  ON public.company_bank_accounts (coalesce(branch_id::text, 'ALL'), kind) WHERE is_default;

-- اختيار الافتراضي حسب الفرع (M5): يفضّل صندوق الفرع، ثم العام (branch_id NULL).
CREATE OR REPLACE FUNCTION public.resolve_default_settlement_vessel_for_branch(
  p_ledger_kind text,
  p_branch_id uuid
)
RETURNS TABLE (cashbox_id uuid, bank_account_id uuid, account_code text)
LANGUAGE sql STABLE
SET search_path TO 'public'
AS $$
  SELECT v.cashbox_id, v.bank_account_id, v.account_code
    FROM (
      SELECT c.id AS cashbox_id, NULL::uuid AS bank_account_id, a.code AS account_code,
             CASE WHEN c.branch_id = p_branch_id THEN 0 WHEN c.branch_id IS NULL THEN 1 ELSE 2 END AS pref
        FROM public.cashboxes c
        JOIN public.accounts a ON a.id = c.account_id
       WHERE c.is_active = true AND c.is_default = true
         AND (p_branch_id IS NULL OR c.branch_id IS NULL OR c.branch_id = p_branch_id)
      UNION ALL
      SELECT NULL::uuid, b.id, a.code,
             CASE WHEN b.branch_id = p_branch_id THEN 0 WHEN b.branch_id IS NULL THEN 1 ELSE 2 END AS pref
        FROM public.company_bank_accounts b
        JOIN public.accounts a ON a.id = b.account_id
       WHERE b.is_active = true AND b.is_default = true
         AND b.kind = CASE WHEN p_ledger_kind IN ('BANK','CARD') THEN 'BANK'
                           WHEN p_ledger_kind = 'WALLET' THEN 'WALLET' END
         AND (p_branch_id IS NULL OR b.branch_id IS NULL OR b.branch_id = p_branch_id)
    ) v
   WHERE v.cashbox_id IS NOT NULL OR v.bank_account_id IS NOT NULL
   ORDER BY v.pref, v.account_code
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.resolve_default_settlement_vessel_for_branch(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_default_settlement_vessel_for_branch(text, uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
