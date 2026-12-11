export interface DirectGoogleDriveProfile {
  email: string;
  name: string;
  avatarUrl?: string | null;
}

// Public OAuth Client ID of the Vortex Google Cloud app (not a secret).
// Lets every user connect their own Google Drive with one click; can be overridden
// with VITE_GOOGLE_DRIVE_CLIENT_ID or the Client ID saved in backup settings.
export const DEFAULT_GOOGLE_DRIVE_CLIENT_ID =
  "567419048577-84s0piakphk1mlh10u28s8id1mc53pho.apps.googleusercontent.com";

const GOOGLE_CLIENT_ID_PATTERN = /^[0-9]+-[a-z0-9_-]+\.apps\.googleusercontent\.com$/i;

export function normalizeGoogleOAuthClientId(raw?: string | null): string {
  if (!raw) return "";
  let cleaned = raw.trim();
  cleaned = cleaned.replace(/^(?:VITE_)?GOOGLE_DRIVE_CLIENT_ID\s*=\s*/i, "").trim();
  cleaned = cleaned.replace(/^["`']+|["`']+$/g, "").replace(/\s+/g, "");
  return GOOGLE_CLIENT_ID_PATTERN.test(cleaned) ? cleaned : "";
}

export function isGoogleOAuthClientIdValid(raw?: string | null): boolean {
  return Boolean(normalizeGoogleOAuthClientId(raw));
}

const GOOGLE_GSI_SRC = "https://accounts.google.com/gsi/client";
const GOOGLE_DRIVE_SCOPES = [
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
].join(" ");

// Strictly in-memory token cache — never persisted to localStorage or sessionStorage.
let inMemoryDirectAccessToken: string | null = null;

export function getDirectDriveAccessToken(): string | null {
  return inMemoryDirectAccessToken;
}

export function setDirectDriveAccessToken(token: string | null): void {
  inMemoryDirectAccessToken = token;
}

export function clearDirectDriveAccessToken(): void {
  inMemoryDirectAccessToken = null;
}

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleAccountsNamespace {
  oauth2?: {
    initTokenClient: (config: {
      client_id: string;
      scope: string;
      prompt?: string;
      callback: (resp: GoogleTokenResponse) => void;
      error_callback?: (err: { type?: string; message?: string }) => void;
    }) => {
      requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
    };
  };
}

function getGoogleAccounts(): GoogleAccountsNamespace | undefined {
  return (window as unknown as { google?: { accounts?: GoogleAccountsNamespace } }).google
    ?.accounts;
}

export async function ensureGoogleIdentityScript(): Promise<void> {
  if (typeof window === "undefined") {
    throw new Error("Google Sign-In is only available in the browser.");
  }
  if (getGoogleAccounts()?.oauth2?.initTokenClient) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GOOGLE_GSI_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("تعذر تحميل مكتبة تسجيل الدخول من Google.")),
        { once: true },
      );
      return;
    }

    const script = document.createElement("script");
    script.src = GOOGLE_GSI_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("تعذر تحميل مكتبة تسجيل الدخول من Google."));
    document.head.appendChild(script);
  });
}

export async function fetchGoogleUserProfile(
  accessToken: string,
): Promise<DirectGoogleDriveProfile> {
  const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error("تعذر قراءة بيانات حساب Google.");
  }
  const data = (await res.json()) as {
    email?: string;
    name?: string;
    picture?: string;
  };
  if (!data.email) {
    throw new Error("لم يتم استرجاع البريد الإلكتروني من حساب Google.");
  }
  return {
    email: data.email,
    name: data.name || data.email,
    avatarUrl: data.picture ?? null,
  };
}

export async function requestDirectGoogleDriveToken(rawClientId: string): Promise<{
  accessToken: string;
  profile: DirectGoogleDriveProfile;
}> {
  const clientId = normalizeGoogleOAuthClientId(rawClientId);
  if (!clientId) {
    throw new Error(
      "معرّف عميل Google غير صالح (يجب أن ينتهي بـ .apps.googleusercontent.com وبدون علامات تنصيص).",
    );
  }
  await ensureGoogleIdentityScript();
  const oauth2 = getGoogleAccounts()?.oauth2;
  if (!oauth2?.initTokenClient) {
    throw new Error("خدمة Google Identity غير جاهزة في المتصفح.");
  }

  const accessToken = await new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_DRIVE_SCOPES,
      prompt: "consent",
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(
            new Error(
              resp.error_description ||
                resp.error ||
                "تم إلغاء التفويض أو تعذر الحصول على رمز Google Drive.",
            ),
          );
          return;
        }
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(new Error(err?.message || "تعذر فتح نافذة تسجيل الدخول من Google."));
      },
    });
    client.requestAccessToken({ prompt: "select_account consent" });
  });

  setDirectDriveAccessToken(accessToken);
  const profile = await fetchGoogleUserProfile(accessToken);
  return { accessToken, profile };
}
