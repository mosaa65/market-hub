# سكربتات المشروع

ابدأ من [README المشروع وأوامر التشغيل](../README.md#operations). انتقل إلى [ترحيل قواعد البيانات](../deployment/database-migrations.md)، أو [النسخ والاستعادة](../deployment/backup-and-restore.md)، أو [إصدارات العملاء وتحديثهم](../deployment/customer-release-install-update.md) حسب المهمة.

## نقاط الدخول الحالية

| المهمة                                   | الأمر                                                      |
| ---------------------------------------- | ---------------------------------------------------------- |
| تشغيل التطوير                            | `npm run dev`                                              |
| تنظيف مخرجات البناء المحلية              | `npm run clean`                                            |
| فحص الكود الميت (dead code)               | `npm run check:dead-code`                                  |
| نسخ قاعدة الإنتاج المحلية وملفات Storage | `npm run db:backup`                                        |
| نشر الترحيلات عبر مساعد السحابة          | `npm run db:cloud:push`؛ يخضع لفحوص المشروع وسجل الترحيلات |
| تأسيس Supabase المحلي لأول مرة           | `npm run db:selfhosted:bootstrap:local`                    |
| تطبيق خط الأساس على قاعدة Docker فارغة   | `npm run db:selfhosted:push:local`                         |
| تحديث Docker المحلي ببناء الواجهة والباكند والعامل | `npm run update:local:docker -- -Version 1.0.1-dev.1` |

القائمة الكاملة والأوامر الخاصة بالبذور والمالك والحماية موجودة في `package.json` وأدلة التشغيل المرتبطة أعلاه. `scripts/dev/dev-menu.bat` يوفر اختصارات للتطوير والنسخ الاحتياطي وفتح الدليل فقط؛ لا ينفذ كل عمليات قواعد البيانات.

أمر التحديث يطلب موافقة تفاعلية افتراضيًا قبل الترحيلات. الخيار `-Yes` يلغي هذا السؤال فقط عند الموافقة المسبقة؛ يظل السكربت ينشئ ويتحقق من نسخة قاعدة البيانات وStorage قبل تطبيق أي ترحيل.

لا تستخدم السكربتات القديمة `apply-local-migrations.ps1` أو `db-local-rebuild.ps1` أو `backup.bat` لمسار الإنتاج الحالي. تفاصيلها وتحذيراتها موثقة في الدليل المشار إليه أعلاه.

## هيكل المجلد

| المجلد | الغرض |
| :-- | :-- |
| `db/` | الترحيلات، البذر، التأسيس المحلي، إعادة البناء، إدارة النسخ. |
| `backup/` | النسخ الاحتياطي المحلي (`backup-local-production.ps1`, `local_backup.ps1`). |
| `checks/` | فحوصات الجودة والاختبارات (`check-*`, `run-tsx-tests.mjs`, `audit-customer-balances.mjs`). |
| `release/` | تصدير وتحديث إصدارات العملاء (`export-customer-release.ps1`, `update-development-customer.ps1`, `verify-release-images.ps1`). |
| `dev/` | أدوات التطوير المحلية (`dev-menu.bat`, سكربتات الوصول من الجوال، و`clean-build-artifacts.mjs` عبر `npm run clean`). |

> السكربتات النشطة تحسب جذر المستودع تلقائياً (`$RepoRoot` / `process.cwd()`)، لذا شغّلها من جذر المشروع أو عبر أوامر `npm run`.
> تم حذف مجلد `scripts/archive/` (سكربتات مهجورة/تشخيصية/ترحيل قديمة) لأنها لم تعد مشرفة ولا مستخدمة — لا تعتمد على أي مسار سابق له.
