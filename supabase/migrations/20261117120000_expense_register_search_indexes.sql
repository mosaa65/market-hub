-- ============================================================================
-- 9941: فهارس أداء بحث سجل المصروفات (pg_trgm)
--
-- مشكلة الأداء: `list_expenses` (أعيد بناؤها في المرحلة 12 داخل reports
-- repository) تبحث بـ ILIKE '%term%' على أربعة أعمدة في `expense_entries`
-- (reference, description, note, payee_name). البحث الغائص `%term%` لا
-- يستفيد من أي فهرس btree، فيتحول إلى مسح كامل للجدول مع كل ضغطة حرف.
--
-- الحل: فهارس trigram تدعم ILIKE الغائص من كلا الجهتين، فتتحول المسح
-- الكامل إلى مسح فهرس Bitmap. فهرس واحد مجمّع على الأعمدة الأربعة
-- (GIN) يخدم البحث بأي منها.
--
-- آمنة للتشغيل المتكرر: IF NOT EXISTS في كل المواضع، ولا تلمس بيانات.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS expense_entries_search_trgm
  ON public.expense_entries
  USING gin (
    (coalesce(reference, '') || ' ' ||
     coalesce(description, '') || ' ' ||
     coalesce(note, '') || ' ' ||
     coalesce(payee_name, '')) gin_trgm_ops
  );

-- فهرس مساعد للترتيب الافتراضي للسجل (exp يقرأ دائماً ORDER BY
-- expense_date DESC, id DESC بغض النظر عن البحث).
CREATE INDEX IF NOT EXISTS expense_entries_date_id_desc
  ON public.expense_entries (expense_date DESC, id DESC);

-- تصفية التصنيف من سطر المصروف (EXISTS في list_expenses) تكبر مع حجم
-- expense_lines دون فهرس مركب صريح.
CREATE INDEX IF NOT EXISTS expense_lines_entry_category_idx
  ON public.expense_lines (entry_id, category_id);

ANALYZE public.expense_entries;
ANALYZE public.expense_lines;
