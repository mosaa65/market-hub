#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

readonly SUPABASE_REF="self-hosted/v0.8.3"
readonly REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly STACK_DIR="$REPO_ROOT/deploy/supabase-stack"
if [[ "${1:-}" != "--local" ]]; then
  echo "This repository only bootstraps local production." >&2
  echo "Use npm run db:selfhosted:bootstrap:local from PowerShell." >&2
  exit 2
fi
shift

readonly APP_ENV_FILE="$REPO_ROOT/deploy/.env.local-production"

usage() {
  echo "Usage: bash deploy/bootstrap-self-hosted-supabase.sh --local" >&2
  echo "" >&2
  echo "Local Windows Docker Desktop host: npm run db:selfhosted:bootstrap:local" >&2
}

HOST_OS="$(uname -s)"
WINDOWS_GIT_BASH=false
if [[ "$HOST_OS" == MINGW* || "$HOST_OS" == MSYS* || "$HOST_OS" == CYGWIN* ]]; then
  WINDOWS_GIT_BASH=true
elif [[ "$HOST_OS" != "Linux" ]]; then
  echo "For local Windows setup, use scripts/bootstrap-local-production.ps1 from PowerShell." >&2
  exit 1
fi

if [[ $# -ne 0 ]]; then
  usage
  exit 2
fi
APP_URL="http://localhost:3000"
API_URL="http://localhost:8000"

if [[ "$WINDOWS_GIT_BASH" == true ]]; then
  PYTHON_BIN="$(command -v python || command -v python3 || true)"
else
  PYTHON_BIN="$(command -v python3 || true)"
fi
if [[ -z "$PYTHON_BIN" ]]; then
  echo "Required command is missing: python3 (or python on Windows)." >&2
  exit 1
fi

for command_name in git openssl docker; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command is missing: $command_name" >&2
    exit 1
  fi
done

if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose is not available to this shell." >&2
  exit 1
fi
compose_version="$(docker compose version --short | sed 's/^v//')"
minimum_compose_version="2.24.4"
if [[ "$(printf '%s\n' "$minimum_compose_version" "$compose_version" | sort -V | head -n 1)" != "$minimum_compose_version" ]]; then
  echo "Docker Compose $minimum_compose_version or newer is required for the production port override." >&2
  exit 1
fi

if [[ -e "$STACK_DIR" ]]; then
  echo "Refusing to replace existing self-hosted Supabase directory: $STACK_DIR" >&2
  echo "Move or back it up manually only after reviewing its contents." >&2
  exit 1
fi
if [[ -e "$APP_ENV_FILE" ]]; then
  echo "Refusing to overwrite existing application environment: $APP_ENV_FILE" >&2
  echo "Review and back it up manually before preparing a new production stack." >&2
  exit 1
fi

tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

echo "Fetching the official Supabase Docker configuration at $SUPABASE_REF..."
git clone --quiet --depth 1 --branch "$SUPABASE_REF" --filter=blob:none --sparse \
  https://github.com/supabase/supabase.git "$tmp_dir/upstream"
git -C "$tmp_dir/upstream" sparse-checkout set docker

upstream_docker="$tmp_dir/upstream/docker"
if ! grep -Eq '^name:[[:space:]]*supabase$' "$upstream_docker/docker-compose.yml" || \
  ! grep -Eq '^  api-gw:' "$upstream_docker/docker-compose.yml" || \
  ! grep -Eq '^  supavisor:' "$upstream_docker/docker-compose.yml" || \
  ! grep -Eq '^  db:' "$upstream_docker/docker-compose.yml"; then
  echo "The pinned official Compose layout differs from the expected network and service names." >&2
  exit 1
fi

mkdir -p "$STACK_DIR"
cp -a "$upstream_docker/." "$STACK_DIR/"
# The app provisions store staff through this project's Edge Function. Add all
# project functions beside the official router before the stack is started.
mkdir -p "$STACK_DIR/volumes/functions"
cp -a "$REPO_ROOT/supabase/functions/." "$STACK_DIR/volumes/functions/"
cp "$REPO_ROOT/deploy/supabase-local-production.override.yaml" \
  "$STACK_DIR/docker-compose.local-production.override.yaml"
cp "$STACK_DIR/.env.example" "$STACK_DIR/.env"
printf 'ref=%s\n' "$SUPABASE_REF" > "$STACK_DIR/.supabase-version"

# Generate unique installation secrets locally. Suppress stdout because the
# official generators print API keys as well as writing them to the private env.
(
  cd "$STACK_DIR"
  sh utils/generate-keys.sh --update-env >/dev/null
  sh utils/add-new-auth-keys.sh --update-env >/dev/null
)

"$PYTHON_BIN" - "$STACK_DIR/.env" "$APP_URL" "$API_URL" <<'PY'
from pathlib import Path
import sys
import subprocess

env_path = Path(sys.argv[1])
app_url = sys.argv[2]
api_url = sys.argv[3]
api_external_url = f"{api_url}/auth/v1"
dashboard_password = "Vx" + subprocess.run(
    ["openssl", "rand", "-hex", "24"], check=True, capture_output=True, text=True
).stdout.strip()
values = {
    "SUPABASE_PUBLIC_URL": api_url,
    "API_EXTERNAL_URL": api_external_url,
    "SITE_URL": app_url,
    "ADDITIONAL_REDIRECT_URLS": f"{app_url}/**",
    "DISABLE_SIGNUP": "false",
    "ENABLE_EMAIL_SIGNUP": "true",
    "SMTP_HOST": "vortex-erp-mailpit",
    "SMTP_PORT": "1025",
    "SMTP_ADMIN_EMAIL": "noreply@vortex-erp.local",
    "SMTP_USER": "",
    "SMTP_PASS": "",
    "SMTP_SENDER_NAME": "Vortex ERP",
    "ENABLE_PHONE_SIGNUP": "true",
    "ENABLE_EMAIL_AUTOCONFIRM": "false",
    "ENABLE_PHONE_AUTOCONFIRM": "false",
    "ENABLE_ANONYMOUS_USERS": "false",
    "OPENAI_API_KEY": "",
    "GOOGLE_PROJECT_ID": "",
    "GOOGLE_PROJECT_NUMBER": "",
    "CERTBOT_EMAIL": "",
    "DASHBOARD_PASSWORD": dashboard_password,
}
lines = env_path.read_text(encoding="utf-8").splitlines()
for key, value in values.items():
    prefix = f"{key}="
    for index, line in enumerate(lines):
        if line.startswith(prefix):
            lines[index] = prefix + value
            break
    else:
        lines.append(prefix + value)
headings = {
    "COMPOSE_FILE": "إعدادات Compose",
    "POSTGRES_PASSWORD": "كلمات المرور والمفاتيح",
    "SUPABASE_PUBLIC_URL": "عناوين Supabase",
    "POSTGRES_HOST": "قاعدة البيانات",
    "POOLER_PROXY_PORT_TRANSACTION": "مجمع اتصالات قاعدة البيانات",
    "STUDIO_DEFAULT_ORGANIZATION": "لوحة Supabase",
    "SITE_URL": "تسجيل الدخول والبريد",
    "SMTP_ADMIN_EMAIL": "إعداد البريد المحلي",
    "ENABLE_PHONE_SIGNUP": "إعدادات الهاتف",
    "GLOBAL_S3_BUCKET": "التخزين المحلي",
    "FUNCTIONS_VERIFY_JWT": "الوظائف الطرفية",
    "PGRST_DB_SCHEMAS": "واجهة REST",
    "GOOGLE_PROJECT_ID": "تحليلات اختيارية",
    "API_GW_HTTP_PORT": "بوابة API",
    "IMGPROXY_AUTO_WEBP": "معالجة الصور",
    "PROXY_DOMAIN": "إعداد HTTPS اختياري",
}
localized = [
    "# إعداد Supabase المحلي لـ Vortex ERP.",
    "# هذا الملف خاص بالجهاز ويحتوي أسرارًا؛ لا ترفعه إلى Git ولا ترسله لأحد.",
    "",
]
last_blank = False
for line in lines:
    if not line or line.lstrip().startswith("#"):
        continue
    key = line.split("=", 1)[0]
    if key in headings:
        if localized and localized[-1] != "":
            localized.append("")
        localized.append(f"# {headings[key]}")
    localized.append(line)
env_path.write_text("\n".join(localized).rstrip() + "\n", encoding="utf-8")
PY

"$PYTHON_BIN" - "$STACK_DIR/.env" "$APP_ENV_FILE" "$APP_URL" "$API_URL" <<'PY'
from pathlib import Path
import os
import sys

stack_env = Path(sys.argv[1])
app_env = Path(sys.argv[2])
app_url = sys.argv[3]
api_url = sys.argv[4]
stack_values = {}
for line in stack_env.read_text(encoding="utf-8").splitlines():
    if not line or line.lstrip().startswith("#") or "=" not in line:
        continue
    key, value = line.split("=", 1)
    stack_values[key] = value

required = ("SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY")
missing = [key for key in required if not stack_values.get(key)]
if missing:
    raise SystemExit("Generated Supabase environment is missing required API keys; application env was not written.")
postgres_password = stack_values.get("POSTGRES_PASSWORD", "")
if not postgres_password:
    raise SystemExit("Generated Supabase environment is missing POSTGRES_PASSWORD; application env was not written.")

content = "\n".join((
    "VORTEX_RELEASE=local-production",
    "VITE_SUPABASE_TARGET=docker",
    f"VITE_SUPABASE_URL={api_url}",
    f"VITE_SUPABASE_PUBLISHABLE_KEY={stack_values['SUPABASE_PUBLISHABLE_KEY']}",
    "SUPABASE_TARGET=docker",
    "SUPABASE_URL=http://api-gw:8000",
    f"SUPABASE_PUBLISHABLE_KEY={stack_values['SUPABASE_PUBLISHABLE_KEY']}",
    f"SUPABASE_SECRET_KEY={stack_values['SUPABASE_SECRET_KEY']}",
    f"SERVER_DATABASE_URL=postgresql://postgres:{postgres_password}@supabase-db:5432/postgres?sslmode=disable",
    "",
))
fd = os.open(app_env, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as stream:
    stream.write(content)
os.chmod(app_env, 0o600)
PY

if [[ "$WINDOWS_GIT_BASH" == true ]]; then
  echo "Windows file permissions will be restricted by the PowerShell wrapper."
else
  chmod 600 "$STACK_DIR/.env"
  chmod 600 "$APP_ENV_FILE"
  find "$STACK_DIR" -maxdepth 1 -type f -name '.env*' -exec chmod 600 {} +
fi
echo "Prepared the official Supabase stack in deploy/supabase-stack."
echo "Prepared $APP_ENV_FILE from the generated stack keys with private file permissions."
echo "Secret values were not printed."
echo "The database stack was not started. Review the deployment guide and local disk/network constraints first."
