-- ربط بند تكلفة الشراء المدمجة بسطر الفاتورة الذي يخصه.
--
-- شاشة تكاليف المشتريات أصبحت تُدخل التكلفة لكل صنف مباشرة في جدول المعاينة،
-- فنحفظ السطر المستهدف حتى تعود التكلفة إلى صنفها عند فتح الفاتورة للتعديل.
-- NULL = بند قديم أو عام موزع على كل الأسطر حسب القيمة/الكمية (السلوك السابق).
-- ON DELETE SET NULL لأن تعديل الفاتورة يحذف أسطرها ويعيد إدراجها بعد عكس المستند القديم.

ALTER TABLE public.landed_cost_items
  ADD COLUMN IF NOT EXISTS target_purchase_invoice_item_id uuid
    REFERENCES public.purchase_invoice_items (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_landed_cost_items_target_item
  ON public.landed_cost_items (target_purchase_invoice_item_id)
  WHERE target_purchase_invoice_item_id IS NOT NULL;
