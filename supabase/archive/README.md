# أرشيف مجلد Supabase

كل ما في هذا المجلد **تاريخي فقط** ولا يُطبَّق تلقائيًا على أي قاعدة من قبل مشغّل الترحيلات النشط (`supabase/migrations/`) أو السكربتات. مُحتوى هنا للرجوع والتوثيق.

| المسار | ما هو | لماذا أُرشف |
| :-- | :-- | :-- |
| [`migrations_legacy/`](migrations_legacy/README.md) | 104 ملف ترحيل من التصميم القديم (قبل خط الأساس 2026-11-05). | استُبدل بمجموعة خط الأساس `001..015` النشطة داخل `migrations/`. |
| [`migrations_baseline/`](migrations_baseline/README.md) | مجموعة خط الأساس الأولى (15 ملفًا) ونتائج تحققها. | أُدمجت/أُعيد تنظيمها ضمن الترحيلات النشطة الحالية. |
| [`migrations_archived_rpc_cleanup/`](migrations_archived_rpc_cleanup/README.md) | `0181` و`019..036`: سلسلة تنظيف سطح RPC القديمة. | استُبدلت بملف واحد `017_backend_rpc_surface.sql`؛ بعضها كان خطأً. |
| [`operations/`](operations/consolidate_payment_accounts.sql) | سكربت SQL يدوي لمرة واحدة (`consolidate_payment_accounts.sql`). | سكربت تشغيل يدوي قديم غير مستخدم. |
| [`tests/`](tests/) | 3 اختبارات قبول SQL غير مستخدمة (`form_fix`, `pos_split_cheque`, `purchase_split_advance`). | لا مرجع لها في السكربتات أو الوثائق النشطة. |
| [`apply_to_cloud.sql`](apply_to_cloud.sql) | سكربت SQL مكتمل قديم للتطبيق على السحابة. | غير مستخدم (يُطبق عبر `scripts/db/push-cloud.ps1`). |

> لا تعتمد على هذه الملفات في أي أمر تطبيق أو فحص. القواعد الحية في [`../MIGRATIONS_RULES.md`](../MIGRATIONS_RULES.md).
