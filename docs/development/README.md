# دليل التطوير (Development Guide)

فهرس مستقل لكل ما يحتاجه المطوّر الجديد قبل ولمسة أولى في الكود. هذا المجلد منفصل عن `plans/` و`reports/` عمدًا.

## 1. متغيرات البيئة — [`environment/`](environment/)
- [`environment/environment-variables.md`](environment/environment-variables.md) — الكشف الشامل لمتغيرات البيئة (Vercel / Docker / تطوير محلي).
- [`environment/env-cloud-guide.md`](environment/env-cloud-guide.md) — إعداد Supabase Cloud.
- [`environment/env-local-guide.md`](environment/env-local-guide.md) — إعداد البيئة المحلية.

## 2. قواعد الـ Agent — [`agent-instructions/`](agent-instructions/)
- [`agent-instructions/2026-10-05_guide_vortex-ai-development-rules.md`](agent-instructions/2026-10-05_guide_vortex-ai-development-rules.md) — قواعد التطوير وحدود التغيير.
- [`agent-instructions/2026-10-03_prompt_milling-implementation-agent.md`](agent-instructions/2026-10-03_prompt_milling-implementation-agent.md)
- [`agent-instructions/2026-10-09_prompt_payment-methods-financial-integration-ar.md`](agent-instructions/2026-10-09_prompt_payment-methods-financial-integration-ar.md)

## 3. أدلة ملاصقة للكود
- [`../../src/design/README.md`](../../src/design/README.md) — منظومة التصميم (Tokens → Primitives → Patterns).
- [`../../src/routes/README.md`](../../src/routes/README.md) — قواعد التوجيه (TanStack Start).

## 4. مراجع معمارية
- [النظرة العامة للمعمارية](../architecture/README.md)
- [القرارات المعمارية (ADR)](../decisions/README.md)
- [معايير الواجهات](../architecture/2026-10-01_guide_ui-developer-guidelines.md)
- [معايير التوجيه](../architecture/2026-10-01_guide_routing-conventions.md)

## 5. تشغيل واختبار سريع

```powershell
npm install
npm run dev          # الواجهة على 3000
npm run backend:dev  # الباكند على 3001
npm run test         # vitest
npm run test:scripts # اختبارات tsx المستقلة
npm run lint
```
