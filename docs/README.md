# مركز التوثيق الموحد (Documentation Center) — Vortex ERP

مرحباً بك في الفهرس الموحد لتوثيق نظام **Vortex ERP (Market Hub)**. كل فئة توثيقية لها مجلد مستقل وفهرس داخلي (`README.md`) يسهّل الوصول إلى أي مستند بأقل عدد من الخطوات.

> **أوامر التشغيل:** [README المشروع](../README.md#operations) هو نقطة الدخول، وتفاصيل كل مسار في [أدلة النشر](../deployment/development-and-local-docker.md) و[الترحيلات](../deployment/database-migrations.md) و[النسخ والاستعادة](../deployment/backup-and-restore.md) و[إصدارات العملاء](../deployment/customer-release-install-update.md).
> **للتطوير والشروحات:** مجلد [`development/`](../development/README.md) — **مستقل تماماً عن هذا المجلد** (تعليمات التطوير، البيئة، والـ Agent، وكل الشروحات `*_guide_*`).
>
> هذا المجلد (`docs/`) مخصص لـ **الخطط والتقارير والتوثيق والتدقيق والأرشيف** فقط.

---

## خريطة التوثيق

| المجلد | الفئة | ماذا تجد فيه |
| :-- | :-- | :-- |
| [`architecture/`](architecture/README.md) | المعمارية والمراجعات | مراجعات المعمارية، مخاطر NestJS، وتدقيق الطباعة. (الأدلة الشارحة في `development/guides/architecture/`). |
| [`decisions/`](decisions/README.md) | القرارات المعمارية (ADR) | `ADR-001`…`ADR-008` + سجل القرارات `DECISIONS-LOG.md`. |
| [`database/`](database/README.md) | قاعدة البيانات | مرجع مخطط التصنيع، وروابط قواعد الترحيلات والبذور. |
| دليل التشغيل | النشر | [README وأوامر التشغيل](../README.md#operations)، مع [ترحيل قواعد البيانات](../deployment/database-migrations.md)، و[النسخ والاستعادة](../deployment/backup-and-restore.md)، و[إصدارات العملاء](../deployment/customer-release-install-update.md). |
| [`operations/`](operations/README.md) | التشغيل | أدلة النسخ والاستعادة وشروحات محرك النسخ الاحتياطي. |
| [`accounting/`](accounting/README.md) | المحاسبة | أدلة وتدقيقات المحاسبة والتكاليف. |
| [`audits/`](audits/README.md) | التدقيق الفني | تقارير التدقيق (المالية، المخزون، المصروفات، الباكند). |
| [`reports/`](reports/README.md) | التقارير | تقارير التنفيذ والتسليم والفحص. |
| [`plans/`](plans/README.md) | الخطط | الخطط الاستراتيجية والتنفيذية (`hrm/`, `expenses/`, `rebuild/`). |
| [`product/`](product/README.md) | المنتج | تصميم المنتجات والمخزون + وثائق الإعلان التسويقي (`marketing/`). |
| [`returns/`](returns/README.md) | المرتجعات | منطق المرتجعات وإعادة تصميم شاشاتها. |
| [`milling/`](milling/README.md) | المطحنة | خطط وتشغيل وتدقيق وحدة المطحنة. |
| [`security/`](security/README.md) | الأمان | مراجعات الأمان والصلاحيات. |
| [`integrations/`](integrations/README.md) | التكاملات | تكاملات خارجية (واتساب، …). |
| [`api/`](api/README.md) | الواجهة البرمجية (API) | فهرس OpenAPI ووحدات الباكند. |
| [`archive/`](archive/README.md) | الأرشيف | مستندات تاريخية/مُستبدلة (لا تُحذف، للرجوع عند الحاجة). |

---

## قاعدة التسمية والتاريخ

لأي ملف توثيق جديد اتبع النمط:

```text
YYYY-MM-DD_<الحالة>_<الموضوع>.md
```

- `<الحالة>`: `plan` (خطة) · `report` (تقرير مكتمل) · `guide` (توثيق دائم) · `audit` (تدقيق).
- الوثائق الدائمة (Runbook، المعمارية، البيئة) تُسمّى بدون تاريخ بصيغة `kebab-case`.

## قواعد الصيانة

1. عند اكتمال خطة: تُنقل النتيجة كتقرير إلى `reports/` وتُعلَّم الخطة `COMPLETED`.
2. الوثيقة التاريخية ذات المحتوى المفيد تُنقل إلى الأرشيف؛ ملفات الإحالة التي لا تضيف محتوى تُحذف بعد تحديث روابطها.
3. أي وثيقة جديدة يجب إضافتها إلى فهرس مجلدها.

## ملفات مرجعية خارج `docs/`

- [`../development/README.md`](../development/README.md) — **دليل التطوير والشروحات** (مستقل عن الخطط والتقارير).
- `supabase/README.md`, `supabase/MIGRATIONS_RULES.md`, `supabase/migrations/README.md`, `supabase/seeds/README.md` — قواعد تشغيلية ملاصقة لقاعدة البيانات.
- `deploy/README.md` — ملفات Compose والبيئة المحلية.
- `scripts/README.md` — فهرس السكربتات المصنّفة.
- `src/design/README.md`, `src/routes/README.md` — أدلة ملاصقة للكود.
