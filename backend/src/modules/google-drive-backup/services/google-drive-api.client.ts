import { Injectable } from "@nestjs/common";

export interface GoogleOAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  scope?: string;
}

export interface GoogleUserProfile {
  id: string;
  email: string;
  name: string;
  picture?: string;
}

export interface GoogleDriveFileItem {
  id: string;
  name: string;
  sizeBytes: number;
  createdTime: string;
  modifiedTime: string;
  webViewLink?: string;
  appProperties?: Record<string, string>;
}

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";
const GOOGLE_DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
const GOOGLE_DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";

export const GOOGLE_DRIVE_SCOPES = [
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
];

@Injectable()
export class GoogleDriveApiClient {
  buildAuthUrl(params: { clientId: string; redirectUri: string; state: string }): string {
    const query = new URLSearchParams({
      client_id: params.clientId,
      redirect_uri: params.redirectUri,
      response_type: "code",
      scope: GOOGLE_DRIVE_SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state: params.state,
    });
    return `${GOOGLE_AUTH_URL}?${query.toString()}`;
  }

  async exchangeCodeForTokens(params: {
    code: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  }): Promise<GoogleOAuthTokens> {
    const body = new URLSearchParams({
      code: params.code,
      client_id: params.clientId,
      client_secret: params.clientSecret,
      redirect_uri: params.redirectUri,
      grant_type: "authorization_code",
    });

    const response = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || !data.access_token) {
      const detail = String(data.error_description || data.error || response.statusText);
      throw new Error(`فشل تبديل رمز التفويض مع Google: ${detail}`);
    }
    return {
      accessToken: String(data.access_token),
      refreshToken: data.refresh_token ? String(data.refresh_token) : undefined,
      expiresIn: Number(data.expires_in ?? 3600),
      scope: data.scope ? String(data.scope) : undefined,
    };
  }

  async refreshAccessToken(params: {
    refreshToken: string;
    clientId: string;
    clientSecret: string;
  }): Promise<GoogleOAuthTokens> {
    const body = new URLSearchParams({
      refresh_token: params.refreshToken,
      client_id: params.clientId,
      client_secret: params.clientSecret,
      grant_type: "refresh_token",
    });

    const response = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || !data.access_token) {
      const detail = String(data.error_description || data.error || response.statusText);
      throw new Error(`انتهت صلاحية ربط Google Drive أو تم إلغاؤه (${detail}). يرجى إعادة الربط.`);
    }
    return {
      accessToken: String(data.access_token),
      expiresIn: Number(data.expires_in ?? 3600),
    };
  }

  async revokeToken(token: string): Promise<void> {
    try {
      await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(token)}`, {
        method: "POST",
      });
    } catch {
      // Best-effort revocation
    }
  }

  async getUserProfile(accessToken: string): Promise<GoogleUserProfile> {
    const response = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || !data.email) {
      throw new Error("تعذر جلب بيانات حساب Google المرتبط.");
    }
    return {
      id: String(data.id || ""),
      email: String(data.email),
      name: String(data.name || data.email),
      picture: data.picture ? String(data.picture) : undefined,
    };
  }

  async ensureBackupFolder(
    accessToken: string,
    folderName: string,
    preferredFolderId?: string | null,
  ): Promise<{ id: string; name: string }> {
    const cleanName = folderName.trim() || "Vortex ERP Backups";

    if (preferredFolderId) {
      const checkRes = await fetch(
        `${GOOGLE_DRIVE_FILES_URL}/${encodeURIComponent(preferredFolderId)}?fields=id,name,trashed,mimeType`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (checkRes.ok) {
        const meta = (await checkRes.json()) as {
          id?: string;
          name?: string;
          trashed?: boolean;
          mimeType?: string;
        };
        if (
          meta.id &&
          !meta.trashed &&
          meta.mimeType === "application/vnd.google-apps.folder" &&
          meta.name === cleanName
        ) {
          return { id: meta.id, name: meta.name };
        }
      }
    }

    const escaped = cleanName.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escaped}' and trashed = false`;
    const listUrl = `${GOOGLE_DRIVE_FILES_URL}?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5`;
    const listRes = await fetch(listUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (listRes.ok) {
      const listJson = (await listRes.json()) as { files?: Array<{ id: string; name: string }> };
      if (listJson.files && listJson.files.length > 0) {
        return { id: listJson.files[0].id, name: listJson.files[0].name };
      }
    }

    const createRes = await fetch(`${GOOGLE_DRIVE_FILES_URL}?fields=id,name`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        name: cleanName,
        mimeType: "application/vnd.google-apps.folder",
      }),
    });
    const created = (await createRes.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      error?: { message?: string };
    };
    if (!createRes.ok || !created.id) {
      throw new Error(
        `تعذر إنشاء مجلد النسخ الاحتياطي في Google Drive: ${created.error?.message || createRes.statusText}`,
      );
    }
    return { id: created.id, name: created.name || cleanName };
  }

  async uploadBackupFile(
    accessToken: string,
    params: {
      folderId: string;
      fileName: string;
      content: string;
      appProperties?: Record<string, string>;
    },
  ): Promise<GoogleDriveFileItem> {
    const boundary = `vortex_gdrive_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const metadata = {
      name: params.fileName,
      parents: [params.folderId],
      mimeType: "application/json",
      ...(params.appProperties ? { appProperties: params.appProperties } : {}),
    };

    const multipartBody = [
      `--${boundary}`,
      "Content-Type: application/json; charset=UTF-8",
      "",
      JSON.stringify(metadata),
      `--${boundary}`,
      "Content-Type: application/json; charset=UTF-8",
      "",
      params.content,
      `--${boundary}--`,
      "",
    ].join("\r\n");

    const response = await fetch(
      `${GOOGLE_DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id,name,size,createdTime,modifiedTime,webViewLink,appProperties`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "content-type": `multipart/related; boundary=${boundary}`,
        },
        body: multipartBody,
      },
    );

    const data = (await response.json().catch(() => ({}))) as Record<string, any>;
    if (!response.ok || !data.id) {
      const msg = data?.error?.message || response.statusText;
      throw new Error(`فشل رفع النسخة الاحتياطية إلى Google Drive: ${msg}`);
    }

    return {
      id: String(data.id),
      name: String(data.name || params.fileName),
      sizeBytes: Number(data.size ?? Buffer.byteLength(params.content, "utf8")),
      createdTime: String(data.createdTime || new Date().toISOString()),
      modifiedTime: String(data.modifiedTime || new Date().toISOString()),
      webViewLink: data.webViewLink ? String(data.webViewLink) : undefined,
      appProperties: data.appProperties as Record<string, string> | undefined,
    };
  }

  async listBackupFiles(accessToken: string, folderId: string): Promise<GoogleDriveFileItem[]> {
    const q = `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false`;
    const url = `${GOOGLE_DRIVE_FILES_URL}?q=${encodeURIComponent(q)}&orderBy=createdTime desc&pageSize=100&fields=files(id,name,size,createdTime,modifiedTime,webViewLink,appProperties)`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = (await response.json().catch(() => ({}))) as {
      files?: Array<Record<string, any>>;
      error?: { message?: string };
    };
    if (!response.ok) {
      throw new Error(
        `تعذر قراءة قائمة النسخ من Google Drive: ${data.error?.message || response.statusText}`,
      );
    }

    return (data.files ?? [])
      .filter((f) => String(f.name || "").endsWith(".vortexbak"))
      .map((f) => ({
        id: String(f.id),
        name: String(f.name),
        sizeBytes: Number(f.size ?? 0),
        createdTime: String(f.createdTime || ""),
        modifiedTime: String(f.modifiedTime || ""),
        webViewLink: f.webViewLink ? String(f.webViewLink) : undefined,
        appProperties: f.appProperties as Record<string, string> | undefined,
      }));
  }

  async getFileMetadata(
    accessToken: string,
    fileId: string,
  ): Promise<GoogleDriveFileItem & { parents?: string[] }> {
    const url = `${GOOGLE_DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?fields=id,name,size,createdTime,modifiedTime,webViewLink,parents,trashed,appProperties`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, any>;
    if (!response.ok || !data.id || data.trashed) {
      throw new Error("ملف النسخة الاحتياطية غير موجود في Google Drive أو تم حذفه.");
    }
    return {
      id: String(data.id),
      name: String(data.name || "backup.vortexbak"),
      sizeBytes: Number(data.size ?? 0),
      createdTime: String(data.createdTime || ""),
      modifiedTime: String(data.modifiedTime || ""),
      webViewLink: data.webViewLink ? String(data.webViewLink) : undefined,
      parents: Array.isArray(data.parents) ? data.parents.map(String) : undefined,
      appProperties: data.appProperties as Record<string, string> | undefined,
    };
  }

  async downloadFileText(accessToken: string, fileId: string): Promise<string> {
    const url = `${GOOGLE_DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) {
      throw new Error(`فشل تنزيل ملف النسخة الاحتياطية من Google Drive (${response.status}).`);
    }
    return response.text();
  }

  async deleteFile(accessToken: string, fileId: string): Promise<void> {
    const url = `${GOOGLE_DRIVE_FILES_URL}/${encodeURIComponent(fileId)}`;
    const response = await fetch(url, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok && response.status !== 404) {
      throw new Error(`تعذر حذف الملف من Google Drive (${response.status}).`);
    }
  }
}
