# الواجهة البرمجية (API)

- **مواصفة OpenAPI:** [`../../backend/openapi.json`](../../backend/openapi.json) (تُولَّد عبر `npm run backend:openapi`).
- **وحدات الباكند (NestJS/Fastify):** `backend/src/modules/*` — `accounting`, `catalog`, `expenses`, `google-drive-backup`, `hr`, `identity`, `inventory`, `milling`, `production`, `purchasing`, `reports`, `sales`, `stock`, `treasury`.
- **النواة:** `backend/src/core/` — المصادقة، قاعدة البيانات، الأخطاء، الصحة.
- **المعمارية:** [ADR-001](../decisions/ADR-001-backend-in-tanstack-start.md) · [ADR-005](../decisions/ADR-005-authorization.md).
- **النشر والتشغيل المحلي:** [دليل التطوير وبناء Docker](../../deployment/development-and-local-docker.md).
