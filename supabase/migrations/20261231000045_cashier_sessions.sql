-- ============================================================================
--  20261231000045_cashier_sessions.sql
--  M7 — وحدة جلسات الكاشير (خطة 2026-12-24، D7/D8 معتمدان) — موسى العواضي
-- ----------------------------------------------------------------------------
--  القرارات المعتمدة:
--   D7: جلسة لكل كاشير على صندوق، وجلسة مفتوحة واحدة لكل صندوق.
--   D8: العجز ذمة على الكاشير (مدين 1212 ذمة كاشير)، والزيادة إيراد متنوع
--       (4912)، واعتماد المدير على الإغلاق.
--  العهدة الافتتاحية والعدّ الختامي **لكل عملة** داخل الصندوق (النموذج B).
--  الترقيم بصيغة CSH-{YYYY}-{MM}-{SEQ} عبر document_numbering.
-- ============================================================================

BEGIN;

CREATE SEQUENCE IF NOT EXISTS public.cashier_session_seq;

CREATE TABLE IF NOT EXISTS public.cashier_sessions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_number  text NOT NULL UNIQUE,
  cashbox_id      uuid NOT NULL REFERENCES public.cashboxes(id) ON DELETE RESTRICT,
  cashier_id      uuid NOT NULL,            -- users.id (بلا FK عابر — المستخدم قد يُحذف والسجل يبقى)
  status          text NOT NULL DEFAULT 'OPEN'
                  CHECK (status IN ('OPEN','CLOSED','APPROVED')),
  opened_at       timestamptz NOT NULL DEFAULT public.business_timestamp(NULL,NULL),
  closed_at       timestamptz,
  approved_by     uuid,
  approved_at     timestamptz,
  note            text,
  created_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- جلسة مفتوحة واحدة لكل صندوق (D7) وكاشير لا يفتح ثانية وهو مفتوح:
CREATE UNIQUE INDEX IF NOT EXISTS uq_cashier_session_open_box
  ON public.cashier_sessions (cashbox_id) WHERE status = 'OPEN';
CREATE UNIQUE INDEX IF NOT EXISTS uq_cashier_session_open_user
  ON public.cashier_sessions (cashier_id) WHERE status = 'OPEN';

-- عهدة/عدّ لكل عملة
CREATE TABLE IF NOT EXISTS public.cashier_session_lines (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id    uuid NOT NULL REFERENCES public.cashier_sessions(id) ON DELETE CASCADE,
  currency_code char(3) NOT NULL REFERENCES public.currencies(code),
  -- العهدة الافتتاحية (عند الفتح)
  opening_float numeric(24,9) NOT NULL DEFAULT 0 CHECK (opening_float >= 0),
  -- العدّ الفعلي عند الإغلاق (NULL = لم يُعدّ بعد)
  counted_qty   numeric(24,9),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT csl_one_per_currency UNIQUE (session_id, currency_code)
);

CREATE INDEX IF NOT EXISTS ix_cashier_sessions_box_time
  ON public.cashier_sessions (cashbox_id, opened_at DESC);
CREATE INDEX IF NOT EXISTS ix_cashier_sessions_cashier
  ON public.cashier_sessions (cashier_id, opened_at DESC);

-- الفروقات النهائية للجلسة (تُحسب عند الإغلاق وتُعتمد عند الموافقة)
CREATE TABLE IF NOT EXISTS public.cashier_session_variances (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id    uuid NOT NULL REFERENCES public.cashier_sessions(id) ON DELETE CASCADE,
  currency_code char(3) NOT NULL REFERENCES public.currencies(code),
  expected      numeric(24,9) NOT NULL,   -- من دفتر الأستاذ (Y11) + العهدة
  counted       numeric(24,9) NOT NULL,
  variance      numeric(24,9) NOT NULL,   -- counted − expected
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT csv_one_per_currency UNIQUE (session_id, currency_code)
);

-- ترقيم المستند
INSERT INTO public.document_numbering
  (document_type, section, label_ar, label_en, prefix, separator, format_tokens, padding, date_part, reset_policy)
VALUES
  ('cashier_session', 'treasury', 'جلسة كاشير', 'Cashier session', 'CSH', '-',
   '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month', 'never')
ON CONFLICT (document_type, scope, (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)))
DO NOTHING;

CREATE OR REPLACE FUNCTION public.fn_next_cashier_session_number()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_cfg record;
  v_number bigint;
  v_result text;
BEGIN
  SELECT * INTO v_cfg
    FROM public.fn_resolve_document_numbering('cashier_session', NULL, NULL, NULL);

  v_number := nextval('public.cashier_session_seq'::regclass);

  IF NOT FOUND OR v_cfg.id IS NULL THEN
    RETURN v_number::text;
  END IF;

  v_result := public.fn_format_document_number(
    v_number, v_cfg.prefix, v_cfg.format_tokens, v_cfg.padding,
    v_cfg.separator, v_cfg.date_part, now()
  );

  UPDATE public.document_numbering
     SET current_value = GREATEST(current_value, v_number),
         updated_at = now()
   WHERE id = v_cfg.id;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_next_cashier_session_number() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_next_cashier_session_number() TO service_role;
REVOKE ALL ON SEQUENCE public.cashier_session_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.cashier_session_seq TO service_role;

-- RLS: القراءة للطاقم؛ الكتابة من الخادم فقط
ALTER TABLE public.cashier_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cashier_session_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cashier_session_variances ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cashier_sessions_read_staff ON public.cashier_sessions;
CREATE POLICY cashier_sessions_read_staff
  ON public.cashier_sessions FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS cashier_session_lines_read_staff ON public.cashier_session_lines;
CREATE POLICY cashier_session_lines_read_staff
  ON public.cashier_session_lines FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS cashier_session_variances_read_staff ON public.cashier_session_variances;
CREATE POLICY cashier_session_variances_read_staff
  ON public.cashier_session_variances FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

REVOKE ALL ON TABLE public.cashier_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.cashier_sessions TO authenticated;
GRANT ALL ON TABLE public.cashier_sessions TO service_role;
REVOKE ALL ON TABLE public.cashier_session_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.cashier_session_lines TO authenticated;
GRANT ALL ON TABLE public.cashier_session_lines TO service_role;
REVOKE ALL ON TABLE public.cashier_session_variances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.cashier_session_variances TO authenticated;
GRANT ALL ON TABLE public.cashier_session_variances TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
