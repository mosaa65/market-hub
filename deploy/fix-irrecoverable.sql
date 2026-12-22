-- Replace irrecoverable '????' texts with meaningful Arabic equivalents.
BEGIN;
-- Categories (3)
UPDATE categories SET name='أعلاف وحبوب', name_ar='أعلاف وحبوب' WHERE id='91e24a4d-3f66-4bad-9f96-994d23a962ce';
UPDATE categories SET name='مواد غذائية', name_ar='مواد غذائية' WHERE id='f77d7214-6ed6-4e01-b90b-f59743eaea92';
UPDATE categories SET name='مواد متنوعة', name_ar='مواد متنوعة' WHERE id='dd039dc0-69fd-4eba-bddc-a926c536ca93';

-- Account notes (9)
UPDATE accounts SET notes='مصروف تكاليف خدمة الطحن — يُجمَّع هنا ثم يُوزَّع على أوامر التشغيل.' WHERE code='5350';
UPDATE accounts SET notes='مصروف عمالة خدمة الطحن — أجور العاملين في عمليات الطحن.' WHERE code='5351';
UPDATE accounts SET notes='مصروف طاقة ووقود خدمة الطحن — كهرباء وديزل معدات الطحن.' WHERE code='5352';
UPDATE accounts SET notes='مصروف صيانة معدات خدمة الطحن — قطع غيار وإصلاحات دورية.' WHERE code='5353';
UPDATE accounts SET notes='مصروف مواد تشغيل خدمة الطحن — مواد استهلاكية ومستلزمات تشغيل.' WHERE code='5354';
UPDATE accounts SET notes='مصروف تكاليف التصنيع والإنتاج غير المباشرة — يُرسمل على أوامر الإنتاج.' WHERE code='5250';
UPDATE accounts SET notes='مصروف أجور عمالة الإنتاج — أجور مباشرة تُحمَّل على أوامر الإنتاج.' WHERE code='5251';
UPDATE accounts SET notes='مصروف وقود وديزل مستخدم مباشرة في الإنتاج.' WHERE code='5252';
UPDATE accounts SET notes='مصروف مواد تعبئة غير مخزنية تُستهلك في الإنتاج مباشرة.' WHERE code='5253';
COMMIT;
