
# ============================================================================
#  (ب) محفوظ — الاستضافة السحابية ( Supabase Cloud)
# ============================================================================
#
#  ⛔ كل ما تحت هذا السطر **معطّل حالياً**. لا يُقرأ لأنه مُعلَّق بـ #.
#  ✅ عند الرجوع إلى السحابي: انسخ القيم التي تريدها إلى القسم (أ) أعلاه，
#     ثم علّق القيم المحلية.
#
#  ── بيانات المشروع السحابي ─────────────────────────────────────────────────
#  معرّف المشروع (project ref) — انسخه من لوحة مشروع العميل، ولا تحفظ هنا
#  معرّفًا أو مفتاحًا حقيقيًا.
#
# VITE_SUPABASE_PROJECT_ID="your-project-ref"
# VITE_SUPABASE_URL="https://your-project-ref.supabase.co"
# VITE_SUPABASE_PUBLISHABLE_KEY="your-anon-key"
#
# ── الخادم ──────────────────────────────────────────────────────────────────
# SUPABASE_URL=https://your-project-ref.supabase.co
# SUPABASE_PUBLISHABLE_KEY=your-anon-key
# SUPABASE_SECRET_KEY=your-secret-key-placeholder
# SUPABASE_SERVICE_ROLE_KEY=your-service-role-key-placeholder
# SUPABASE_JWKS_URL=https://your-project-ref.supabase.co/auth/v1/.well-known/jwks.json
#
# ── قاعدة البيانات السحابية ─────────────────────────────────────────────────
# اتصال التطبيق وقت التشغيل يستخدم SUPABASE_DB_URL عبر Pooler.
# أدوات الترحيل وSQL seeds تستخدم SUPABASE_MIGRATION_DB_URL عبر المضيف المباشر؛
# يجب أن تسمح الشبكة بالوصول إليه، ولا تضع رابط Pooler في هذا المتغير.
#
# اتصال التطبيق عبر مجمّع الاتصالات؛ لا تستخدم هذا الرابط لأوامر الترحيل المباشر.
# SUPABASE_DB_URL=<runtime-pooler-connection-url>
# رابط مباشر لأدوات الترحيل وSQL seeds فقط؛ لا يحتاجه التطبيق وقت التشغيل.
# SUPABASE_MIGRATION_DB_URL=postgresql://postgres:<db-password>@db.<project-ref>.supabase.co:5432/postgres?sslmode=require
#
#  ── نشر الترحيلات على السحابة ───────────────────────────────────────────────
#  استخدم من PowerShell في جذر المشروع:
#    npm run db:cloud:push
#  المساعد يقرأ SUPABASE_MIGRATION_DB_URL، ويتحقق من المشروع المرتبط ومضيف/مستخدم
#  الاتصال وسجل الترحيلات قبل المتابعة. لا تستبدله بـ db reset --linked
#  ولا تنفذ npx supabase db push مباشرة على قاعدة قائمة.
#  انظر deployment/database-migrations.md لمسار ترحيل السحابة، وdeployment/database-and-docker-commands.md للفهرس.
