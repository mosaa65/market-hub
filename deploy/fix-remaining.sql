-- Fix remaining known mojibake values manually
BEGIN;
-- Rename corrupted inactive duplicates to clean names (distinct to avoid unique conflict)
UPDATE units SET name='كيس (قديم)', short_name='كيس (قديم)', name_ar='كيس (قديم)' WHERE id='6380e8e2-acb6-44f5-95b0-39cd397bf715';
UPDATE units SET name='قطمة (قديم)', short_name='قطمة (قديم)', name_ar='قطمة (قديم)' WHERE id='9aa28db4-0b4d-407c-94c7-0e1521671220';

-- accounts 4913, 5112, 5113 (still mojibake)
UPDATE accounts SET notes='ربح محقق/غير محقق من تغيّر أسعار الصرف مقابل العملة الأساسية. يُستخدم حساب خسائر فروق العملة الموجود 5711 للطرف المقابل.' WHERE code='4913';
UPDATE accounts SET notes='فرق بين قيمة المخزون في الأستاذ العام ودفتر طبقات التكلفة: فرق المتوسط عند مرتجع المشتريات، وتسويات المطابقة غير الجوهرية.' WHERE code='5112';
UPDATE accounts SET notes='الجزء المرسمل من الشحن والجمارك وغيرها على بضاعة أُرجعت للمورد واختيار تحمّله «خسارة علينا».' WHERE code='5113';
COMMIT;
