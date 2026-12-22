-- Fix all remaining mojibake with explicit correct values
BEGIN;
-- units.short_name
UPDATE units SET short_name='باكت' WHERE id='2a7725be-7393-4923-9296-7bf1bcf8c09a';
UPDATE units SET short_name='برطمان' WHERE id='a6489cdc-36af-4d91-a17a-c69749ca1e5e';
UPDATE units SET short_name='طبق' WHERE id='f5eeb21e-a7fd-4f75-a950-c5f9e32f26e4';
UPDATE units SET short_name='لفة' WHERE id='73152d3a-240b-4efc-91dc-e322f206e93b';
UPDATE units SET short_name='طبلية' WHERE id='8e39621b-8dc0-42c7-8169-1fa214cc4f9e';
UPDATE units SET short_name='ربطة' WHERE id='a2462cde-f5f6-4ba4-9e1d-ab5bc6582775';
UPDATE units SET short_name='طقم' WHERE id='3cfad338-af41-4729-b5c7-d35dd840e5e1';
UPDATE units SET short_name='علبة' WHERE id='db9e8635-edf5-4cad-9936-45816075c101';
UPDATE units SET short_name='زجاجة' WHERE id='790dc9ca-3bc1-4f3b-a7f3-ef3776bbe879';
UPDATE units SET short_name='جالون' WHERE id='d8c78f0c-1f21-429f-83be-8170d4321b3b';

-- hr_document_types
UPDATE hr_document_types SET name_ar='بطاقة الهوية' WHERE id='63797815-1222-4e7b-be1a-2b8534ca99e1';
UPDATE hr_document_types SET name_ar='جواز السفر' WHERE id='f7631ee5-8120-4258-a2bf-a073218249ea';
UPDATE hr_document_types SET name_ar='عقد العمل' WHERE id='a00e1170-1610-41f0-baa3-b362c93ae42d';
UPDATE hr_document_types SET name_ar='شهادة علمية' WHERE id='e995af89-9eba-40e5-8685-940787b85174';
UPDATE hr_document_types SET name_ar='تقرير طبي' WHERE id='62276dd1-f6fe-4b17-86d5-38e120c3d2bd';
UPDATE hr_document_types SET name_ar='أخرى' WHERE id='b2c05ab0-aa1c-4cd5-b643-792a6fa609c1';

-- accounts.name_ar (3)
UPDATE accounts SET name_ar='أرباح فروق العملة' WHERE id='31730721-9183-4e85-af1e-cd1297cc1163';
UPDATE accounts SET name_ar='فروق تقييم المخزون' WHERE id='908d3f90-766b-4b56-bfac-a00fefd7afdc';
UPDATE accounts SET name_ar='تكاليف شراء غير مستردة على المرتجعات' WHERE id='56131aff-c399-4d5e-b002-e8650d97c49c';

-- expense_categories (7)
UPDATE expense_categories SET name='مواد تعبئة غير مخزنية للإنتاج' WHERE id='04ae2773-940c-4d88-adae-e60d3cd6d53e';
UPDATE expense_categories SET name='وقود وديزل مباشر للإنتاج' WHERE id='7ae3083e-c31f-48e3-86c2-06a189260da0';
UPDATE expense_categories SET name='أجور عمالة الإنتاج' WHERE id='fc55837c-02c1-4987-9a99-152040874909';
UPDATE expense_categories SET name='مواد تشغيل خدمة الطحن' WHERE id='a6e0a868-bc74-48be-a230-c03562d34cb1';
UPDATE expense_categories SET name='صيانة معدات خدمة الطحن' WHERE id='08c83290-07eb-4fe1-85ea-7517c9196758';
UPDATE expense_categories SET name='طاقة ووقود خدمة الطحن' WHERE id='b17f66ad-b03f-4d47-a4da-d3fc12e2101a';
UPDATE expense_categories SET name='عمالة خدمة الطحن' WHERE id='06f0325a-7938-4ac7-a663-aaba48542bfa';

-- supplier_ledger.note (2)
UPDATE supplier_ledger SET note='مرتجع مشتريات رقم PR-2026-12-0001' WHERE id='a0b25118-54e1-4f61-9537-5be5b6fec9f3';
UPDATE supplier_ledger SET note='مرتجع مشتريات رقم PR-2026-12-0002' WHERE id='5f6fb6a5-d86c-4a34-9745-472b58cf7cc9';
COMMIT;
