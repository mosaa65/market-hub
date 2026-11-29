# تقرير الحالة الأساسية والتدقيق الأولي (Baseline Audit Report)

**التاريخ:** 2026-11-29  
**المرحلة:** المرحلة 0 من الخطة الموحدة لإعادة تصميم Realtime (`UNIFIED_REALTIME_REDESIGN_PLAN.md`)

---

## 1. لقطة النسخ الاحتياطي (Backup Snapshot)
- تم أخذ نسخة احتياطية محلية كاملة وناجحة:
  - **مسار النسخة:** `C:\Users\mousa\MarketHubBackups\20261129-214421`
  - **المحتويات:** تفريغ PostgreSQL (`database.dump`) بعد فحص التكامل، ملفات Supabase Storage، ملفات البيئة (`supabase-stack.env`, `app.env`)، و`manifest.json`.

---

## 2. لقطة الجداول المنشورة في `supabase_realtime` (Local PostgreSQL)
الجداول المنشورة حالياً في `supabase_realtime` (عددها 19 جدولاً):
1. `company_settings` (RLS: Enabled)
2. `customer_ledger` (RLS: Enabled)
3. `customer_payments` (RLS: Enabled)
4. `customers` (RLS: Enabled)
5. `inventory` (RLS: Enabled)
6. `product_batches` (RLS: Enabled)
7. `products` (RLS: Enabled)
8. `purchase_invoice_items` (RLS: Enabled)
9. `purchase_invoices` (RLS: Enabled)
10. `purchase_return_items` (RLS: Enabled)
11. `purchase_returns` (RLS: Enabled)
12. `sales_invoice_items` (RLS: Enabled)
13. `sales_invoices` (RLS: Enabled)
14. `sales_return_items` (RLS: Enabled)
15. `sales_returns` (RLS: Enabled)
16. `stock_movements` (RLS: Enabled)
17. `stock_transfers` (RLS: Enabled)
18. `suppliers` (RLS: Enabled)
19. `warehouses` (RLS: Enabled)

**فحص RLS:** تم التحقق بنجاح أن جميع الجداول الـ 19 أعلاه تفعّل `relrowsecurity = true` بشكل كامل وصارم.

---

## 3. تدقيق الوضع الحالي للواجهة (Frontend Realtime Audit)
- **ملف `src/lib/realtime.ts`:**
  - يحتوي على `useRealtimeTable` و `updateQueryListCache` و `registerRealtimeRowPatcher`.
  - **المشكلة الحالية:** ينشئ قناة جديدة `supabase.channel(...)` لكل mount بدون التحقق من فتح نفس القناة لنفس الجدول أو إدارتها مركزياً، مما يؤدي لتعدد القنوات غير المنسقة.
- **القنوات اليدوية المكتشفة في الصفحات:**
  - `src/routes/_app.pos.tsx`: اشتراكات متعددة مباشرة (`products`, `inventory`, `customers`, `warehouses`, `company_settings`).
  - `src/routes/_app.purchase-pos.tsx`: اشتراكات مباشرة مكررة (`suppliers`, `products`, `warehouses`).
  - `src/domains/expenses/hooks/use-expense-realtime.ts`: قناة مستقلة `realtime-expenses-sync`.
  - `src/routes/_app.milling.tsx` و `_app.opening-balances.tsx`: قنوات مخصصة.
- **سلوك الاستجابة والـ Refetch:**
  - عدم وجود تنسيق مركزي يوحّد حالة الاتصال (`connecting`, `subscribed`, `error`, `reconnecting`, `closed`).
  - عدم وجود معالجة آلية لـ Session Switch (تغيير المستخدم أو الشركة يترك بيانات الكاش والقنوات القديمة).

---

## 4. تدقيق الكاش في الباكند (NestJS CacheService)
- `CacheService` مبني في الذاكرة بنظام LRU وسعة قصوى 1000 مفتاح.
- يدعم `invalidatePrefix` و `getStats` و `getOrSet`.
- تنقصه سياسة ربط منهجية مع جميع mutations الخاصة بالـ Catalog والتقارير لتفريغ المفاتيح بمجرد نجاح أي معاملة PostgreSQL.

---

## 5. مقاييس الأساس (Baseline Metrics)
- **عدد القنوات المفتوحة في سيناريو POS العادي:** ما بين 5 إلى 8 قنوات متوازية مستقلة.
- **الهدف المستهدف في المرحلة القادمة:** قناة موحدة لكل Domain/Scope مع Reference Counting وDebounced Reconciliation، ومنع Stale Sell تماماً عبر إجبار التحقق من الخادم للعمليات المالية والمخزنية.
