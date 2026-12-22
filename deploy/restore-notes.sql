BEGIN;
UPDATE accounts SET notes = 'تكلفة معلّقة بين الصرف والإقفال. لا نشاط تصنيعي لا يستخدم هذا الحساب.' WHERE id = 'de6212e1-681a-49ef-baca-93f83d371844';
UPDATE accounts SET notes = 'تكلفة تُوزَّع على فترات مستقبلية.' WHERE id = 'a795f89a-400c-4d1a-9227-55329b2d1e73';
UPDATE accounts SET notes = 'يُقيَّد فيه ثمن البضاعة الخارجة من المخزون عند البيع.' WHERE id = 'cd7a95eb-8f9e-410e-8c74-8e3e9eda5051';
COMMIT;
