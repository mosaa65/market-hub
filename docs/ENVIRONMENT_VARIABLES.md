# ==============================================================================
#                      VORTEX ERP — كشف متغيرات البيئة الشامل
# ==============================================================================
# هذا الملف مرجع دائم وشامل لجميع متغيرات البيئة المستخدمة في المشروع
# مصنف حسب بيئة التشغيل:
#   1) لوحة Vercel (الإنتاج السحابي)
#   2) بيئة Docker الإنتاجية المحلية (Offline / On-Premise)
#   3) بيئة التطوير المحلية (Local Development)
# ==============================================================================

# ==============================================================================
# [1] لوحة VERCEL (Project Settings -> Environment Variables)
# ==============================================================================
# انسخ هذه المتغيرات كما هي وضعها في لوحة تحكم Vercel (لكل من Production و Preview):

VITE_SUPABASE_PROJECT_ID=lnpyovtnedqrmxtrojjs
VITE_SUPABASE_URL=https://lnpyovtnedqrmxtrojjs.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_QE3xvR-3KkIwQJJgt1ytSA_e0kePTbv
VITE_SUPABASE_ANON_KEY=sb_publishable_QE3xvR-3KkIwQJJgt1ytSA_e0kePTbv
VITE_SUPABASE_TARGET=cloud

SUPABASE_URL=https://lnpyovtnedqrmxtrojjs.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_QE3xvR-3KkIwQJJgt1ytSA_e0kePTbv
SUPABASE_SECRET_KEY=sb_secret_T_sekOU_hC0Kl4IuvIDsQQ_Xwej7_uz
SUPABASE_JWKS_URL=https://lnpyovtnedqrmxtrojjs.supabase.co/auth/v1/.well-known/jwks.json

SUPABASE_TARGET=cloud
SUPABASE_DB_HOST=aws-0-eu-central-1.pooler.supabase.com
SUPABASE_DB_PORT=5432
SUPABASE_DB_NAME=postgres
SUPABASE_DB_USER=postgres.lnpyovtnedqrmxtrojjs
SUPABASE_DB_PASSWORD=Py4ZiOafmQgG6ieO

# رابط الاتصال المباشر عبر مجمع اتصالات Supabase (Pooler) مع تعطيل فحص الشهادة الذاتية لمنع خطأ الاتصال:
SUPABASE_DB_URL=postgresql://postgres.lnpyovtnedqrmxtrojjs:Py4ZiOafmQgG6ieO@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=no-verify
SUPABASE_DB_SSL_REJECT_UNAUTHORIZED=false

# ------------------------------------------------------------------------------
# ملاحظات هامة لـ Vercel:
# 1. لا تضع VITE_BACKEND_API_URL في Vercel إطلاقاً (سيعتمد الواجهة تلقائياً مسار /api لنفس النطاق Same-Origin).
# 2. لا تضع SERVER_DATABASE_URL في Vercel (هذا مخصص لشبكة Docker الداخلية فقط).
# 3. يجب التأكد من وضع SUPABASE_DB_SSL_REJECT_UNAUTHORIZED=false و sslmode=no-verify في SUPABASE_DB_URL
#    لأن حاويات Serverless في Node.js تفشل في التحقق من شهادة مجمع الاتصال (Pooler) وتسبب رسالة "فشل الاتصال بالخادم".
# ------------------------------------------------------------------------------


# ==============================================================================
# [2] بيئة التطوير المحلية (.env في جذر المشروع)
# ==============================================================================
# لتشغيل الواجهة والباك إند محلياً مع قاعدة Supabase السحابية:
#
# VITE_SUPABASE_PROJECT_ID=lnpyovtnedqrmxtrojjs
# VITE_SUPABASE_URL=https://lnpyovtnedqrmxtrojjs.supabase.co
# VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_QE3xvR-3KkIwQJJgt1ytSA_e0kePTbv
# VITE_SUPABASE_ANON_KEY=sb_publishable_QE3xvR-3KkIwQJJgt1ytSA_e0kePTbv
# SUPABASE_URL=https://lnpyovtnedqrmxtrojjs.supabase.co
# SUPABASE_PUBLISHABLE_KEY=sb_publishable_QE3xvR-3KkIwQJJgt1ytSA_e0kePTbv
# SUPABASE_SECRET_KEY=sb_secret_T_sekOU_hC0Kl4IuvIDsQQ_Xwej7_uz
# SUPABASE_JWKS_URL=https://lnpyovtnedqrmxtrojjs.supabase.co/auth/v1/.well-known/jwks.json
# SUPABASE_DB_HOST=aws-0-eu-central-1.pooler.supabase.com
# SUPABASE_DB_PORT=5432
# SUPABASE_DB_NAME=postgres
# SUPABASE_DB_USER=postgres.lnpyovtnedqrmxtrojjs
# SUPABASE_DB_PASSWORD=Py4ZiOafmQgG6ieO
# SUPABASE_DB_URL=postgresql://postgres.lnpyovtnedqrmxtrojjs:Py4ZiOafmQgG6ieO@aws-0-eu-central-1.pooler.supabase.com:5432/postgres
# VITE_SUPABASE_TARGET=cloud
# SUPABASE_TARGET=cloud
# (اختياري) اتركه فارغاً: Vite يمرر /api تلقائياً إلى http://127.0.0.1:3001
# BACKEND_INTERNAL_URL=http://127.0.0.1:3001


# ==============================================================================
# [3] بيئة الدوكر الإنتاجية المحلية المعزولة (deploy/.env.local-production)
# ==============================================================================
# هذه القيم تُقرأ تلقائياً عند تشغيل Docker Compose للعمل بدون إنترنت (Offline):
#
# VITE_SUPABASE_TARGET=docker
# VITE_SUPABASE_URL=http://localhost:8000
# VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_PkaXLkc2Tc5Ox8powS4Z53_R_tIF1ei
# SUPABASE_TARGET=docker
# SUPABASE_URL=http://api-gw:8000
# SUPABASE_PUBLISHABLE_KEY=sb_publishable_PkaXLkc2Tc5Ox8powS4Z53_R_tIF1ei
# SUPABASE_SECRET_KEY=sb_secret_LD_XYVnGRLrEffEq8XmMzf_XTeTg-4j
# SERVER_DATABASE_URL=postgresql://postgres:bbb1750d085fc3323699002b7a61d4a3@supabase-db:5432/postgres
# VITE_BACKEND_API_URL=/api            # المتصفح يستدعي نفس النطاق، والواجهة تمرر /api للباك إند
# BACKEND_INTERNAL_URL=http://backend:3001   # عنوان الباك إند داخل شبكة Compose
# BACKEND_PORT=3001
# ==============================================================================
