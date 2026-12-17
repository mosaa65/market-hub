# دليل التطوير والشروحات (Development Guide & Guides)

هذا المجلد مستقل تمامًا عن `docs/` (الخطط والتقارير والتوثيق). يحتوي **تعليمات التطوير والشروحات** فقط، ليكون أول ما يفتحه المطوّر الجديد.

## 1. متغيرات البيئة — [`environment/`](environment/)
- [`environment/environment-variables.md`](environment/environment-variables.md) — الكشف الشامل لمتغيرات البيئة (Vercel / Docker / تطوير محلي).
- [`environment/env-cloud-guide.md`](environment/env-cloud-guide.md) — إعداد Supabase Cloud.
- [`environment/env-local-guide.md`](environment/env-local-guide.md) — إعداد البيئة المحلية.

## 2. قواعد الـ Agent — [`agent-instructions/`](agent-instructions/)
- [`agent-instructions/2026-10-05_guide_vortex-ai-development-rules.md`](agent-instructions/2026-10-05_guide_vortex-ai-development-rules.md) — قواعد التطوير وحدود التغيير.
- [`agent-instructions/2026-10-03_prompt_milling-implementation-agent.md`](agent-instructions/2026-10-03_prompt_milling-implementation-agent.md)
- [`agent-instructions/2026-10-09_prompt_payment-methods-financial-integration-ar.md`](agent-instructions/2026-10-09_prompt_payment-methods-financial-integration-ar.md)

## 3. الشروحات والأدلة — [`guides/`](guides/)
| المجلد | المحتوى |
| :-- | :-- |
| [`guides/architecture/`](guides/architecture/) | النظرة العامة على النظام، معايير الواجهات، معايير التوجيه، معمارية الطباعة والطباعة الموحدة، تدفق التقارير، وحدة المصروفات، وحدات الصنف والأسعار والباركود. |
| [`guides/accounting/`](guides/accounting/) | اختبار وتشغيل المحاسبة، الإنتاج والمطحنة والمصروفات العامة، دليل مستخدم المصروفات وتكاليف الإنتاج. |
| [`guides/milling/`](guides/milling/) | شروحات وحدة المطحنة (سير العمل، التصنيع، المقارنات، معلومات المطحنة). |
| [`guides/operations/`](guides/operations/) | شرح محرك النسخ الاحتياطي الخادمي v3. |
| [`guides/product/`](guides/product/) | شرح تصميم خدمة المنتجات والمخزون. |

## 4. أدلة ملاصقة للكود
- [`src/design/README.md`](../src/design/README.md) — منظومة التصميم (Tokens → Primitives → Patterns).
- [`src/routes/README.md`](../src/routes/README.md) — قواعد التوجيه (TanStack Start).

## 5. مراجع التوثيق (خارج هذا المجلد)
- [فهرس التوثيق الموحد](../docs/README.md) — المعمارية، القرارات (ADR)، قاعدة البيانات، النشر، التشغيل، التدقيق، التقارير، الخطط.

## 6. تشغيل واختبار سريع

```powershell
npm install
npm run dev          # الواجهة على 3000
npm run backend:dev  # الباكند على 3001
npm run test         # vitest
npm run test:scripts # اختبارات tsx المستقلة
npm run lint
```
