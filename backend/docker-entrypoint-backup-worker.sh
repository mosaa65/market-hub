#!/bin/sh
# نقطة دخول عامل النسخ الاحتياطي:
# تُشغّل كـ root أولاً (Dockerfile يحدد USER node لكن ENTRYPOINT يعمل قبل USER؟ لا —
# USER node يسري على ENTRYPOINT أيضاً). لذلك نستخدم setpriv/runuser للتنزيل فقط
# عند الحاجة... لكن نحتاج root لضبط الصلاحيات، لذا نُعيد الرفع عبر su عند عدم امتلاك root.
#
# الحل: نُشغّل هذا السكربت كـ root (compose يضبط user: root لهذه الخطوة)، أو نتحقق:
# إن كنا root نضبط صلاحيات مسارات النسخ الإضافية ثم ننزل لمستخدم node.
# إن كنا بالفعل node ننفّذ الأمر مباشرة.

set -e

if [ "$(id -u)" = "0" ]; then
  for dir in /var/lib/vortex-backups-1 /var/lib/vortex-backups-2 /var/lib/vortex-backups-3; do
    if [ -d "$dir" ]; then
      chmod 777 "$dir" 2>/dev/null || true
    fi
  done
  exec su node -s /bin/sh -c "export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH; exec $*"
fi

exec "$@"
