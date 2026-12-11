import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Cloud,
  CloudUpload,
  Copy,
  Download,
  FolderOpen,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  Trash2,
  Unlink,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import {
  clearDirectDriveAccessToken,
  getDirectDriveAccessToken,
  requestDirectGoogleDriveToken,
  setDirectDriveAccessToken,
} from "@/lib/backup/google-drive-direct";
import {
  type DriveRetentionPolicy,
  type DriveScheduleFrequency,
  type GoogleDriveBackupStatus,
  type GoogleDriveFileItem,
  connectDirectGoogleDrive,
  deleteGoogleDriveBackup,
  disconnectGoogleDrive,
  downloadGoogleDriveBackup,
  fetchGoogleDriveBackupStatus,
  listGoogleDriveBackups,
  runGoogleDriveBackupNow,
  saveGoogleDriveOAuthAppConfig,
  startGoogleDriveOAuth,
  updateGoogleDriveSchedule,
} from "@/lib/backup/google-drive-api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { confirmAction } from "@/components/ui/confirm-host";
import { GoogleDriveRestoreDialog } from "./google-drive-restore-dialog";

function formatBytes(bytes?: number | null): string {
  if (!bytes) return "0 MB";
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function formatDate(value: string | null | undefined, locale: string): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

function GoogleLogoIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

const WEEKDAYS_AR = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const WEEKDAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const TIMEZONES = [
  { value: "Asia/Aden", labelAr: "اليمن / عدن (Asia/Aden)", labelEn: "Asia/Aden (+03:00)" },
  {
    value: "Asia/Riyadh",
    labelAr: "السعودية / الرياض (Asia/Riyadh)",
    labelEn: "Asia/Riyadh (+03:00)",
  },
  { value: "Asia/Dubai", labelAr: "الإمارات / دبي (Asia/Dubai)", labelEn: "Asia/Dubai (+04:00)" },
  {
    value: "Africa/Cairo",
    labelAr: "مصر / القاهرة (Africa/Cairo)",
    labelEn: "Africa/Cairo (+02:00)",
  },
  { value: "UTC", labelAr: "التوقيت العالمي (UTC)", labelEn: "UTC (+00:00)" },
];

export function GoogleDriveBackupSection() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const locale = isAr ? "ar-YE" : "en";
  const { hasRole, isPlatformAdmin } = useAuth();
  const canManage = hasRole("owner") || hasRole("manager") || isPlatformAdmin;

  const [status, setStatus] = useState<GoogleDriveBackupStatus | null>(null);
  const [files, setFiles] = useState<GoogleDriveFileItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Schedule form state
  const [enabled, setEnabled] = useState(false);
  const [frequency, setFrequency] = useState<DriveScheduleFrequency>("daily");
  const [executionTime, setExecutionTime] = useState("00:00");
  const [timezone, setTimezone] = useState("Asia/Aden");
  const [weeklyDay, setWeeklyDay] = useState(0);
  const [retentionCount, setRetentionCount] = useState<DriveRetentionPolicy>("all");
  const [folderName, setFolderName] = useState("Vortex ERP Backups");

  // OAuth app credentials form (optional UI fallback when env vars are not set)
  const [showOAuthSetup, setShowOAuthSetup] = useState(false);
  const [oauthClientId, setOauthClientId] = useState("");
  const [oauthClientSecret, setOauthClientSecret] = useState("");
  const [savingOAuthConfig, setSavingOAuthConfig] = useState(false);

  // Action loading states
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [runningNow, setRunningNow] = useState(false);
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);

  // Restore dialog
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreInitialFileId, setRestoreInitialFileId] = useState<string | null>(null);

  const loadFiles = useCallback(async () => {
    setLoadingFiles(true);
    try {
      const list = await listGoogleDriveBackups();
      setFiles(list);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : isAr
            ? "تعذر جلب ملفات Google Drive"
            : "Failed to load Google Drive files",
      );
    } finally {
      setLoadingFiles(false);
    }
  }, [isAr]);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const s = await fetchGoogleDriveBackupStatus();
      setStatus(s);
      setEnabled(s.schedule.enabled);
      setFrequency(s.schedule.frequency);
      setExecutionTime(s.schedule.executionTime);
      setTimezone(s.schedule.timezone || "Asia/Aden");
      setWeeklyDay(s.schedule.weeklyDay ?? 0);
      setRetentionCount(s.schedule.retentionCount || "all");
      setFolderName(s.schedule.folderName || "Vortex ERP Backups");
      // Capture provider_token in memory if returning from Supabase Google OAuth
      const { data: sessionData } = await supabase.auth.getSession();
      const providerToken = sessionData.session?.provider_token;
      if (providerToken && !getDirectDriveAccessToken()) {
        setDirectDriveAccessToken(providerToken);
        if (!s.connected) {
          await connectDirectGoogleDrive({
            accessToken: providerToken,
            folderName: s.schedule.folderName || "Vortex ERP Backups",
          }).catch(() => undefined);
          const refreshed = await fetchGoogleDriveBackupStatus();
          setStatus(refreshed);
          if (refreshed.connected) {
            void loadFiles();
          }
          return;
        }
      }
      if (s.connected) {
        void loadFiles();
      } else {
        setFiles([]);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? "فشل تحميل إعدادات Google Drive"
            : "Failed to load Google Drive settings",
      );
    } finally {
      setLoading(false);
    }
  }, [isAr, loadFiles]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Listen for OAuth popup completion message
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as
        { type?: string; ok?: boolean; email?: string | null; error?: string | null } | undefined;
      if (data?.type !== "vortex-gdrive-oauth-result") return;
      setConnecting(false);
      if (data.ok) {
        toast.success(
          isAr
            ? `تم ربط حساب Google Drive بنجاح (${data.email || ""})`
            : `Connected Google Drive (${data.email || ""})`,
        );
        void loadStatus();
      } else {
        toast.error(
          data.error || (isAr ? "تعذر إتمام ربط Google Drive" : "Google Drive connection failed"),
        );
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [isAr, loadStatus]);

  const handleSaveOAuthAppConfig = async () => {
    if (!oauthClientId.trim()) {
      toast.error(
        isAr ? "يرجى إدخال Google OAuth Client ID أولاً" : "Please provide Google OAuth Client ID",
      );
      return;
    }
    setSavingOAuthConfig(true);
    try {
      await saveGoogleDriveOAuthAppConfig({
        clientId: oauthClientId.trim(),
        ...(oauthClientSecret.trim() ? { clientSecret: oauthClientSecret.trim() } : {}),
      });
      toast.success(
        isAr ? "تم حفظ إعدادات تطبيق Google OAuth بنجاح" : "Google OAuth app settings saved",
      );
      setOauthClientSecret("");
      setShowOAuthSetup(false);
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save OAuth config");
    } finally {
      setSavingOAuthConfig(false);
    }
  };

  const envDirectClientId = (
    import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID as string | undefined
  )?.trim();
  const effectiveClientId = envDirectClientId || status?.oauthClientId || "";

  const handleConnectDrive = async () => {
    setConnecting(true);
    try {
      // 1) Full server-side OAuth (includes refresh_token for scheduled background backups)
      if (status?.oauthConfigured) {
        const { authUrl } = await startGoogleDriveOAuth(window.location.origin);
        const popup = window.open(
          authUrl,
          "vortex-gdrive-oauth",
          "width=560,height=680,menubar=no,toolbar=no,status=no",
        );
        if (!popup) {
          window.location.assign(authUrl);
          return;
        }
        const timer = setInterval(() => {
          if (popup.closed) {
            clearInterval(timer);
            setConnecting(false);
          }
        }, 600);
        return;
      }

      // 2) Direct one-click browser Google Identity Services popup (only Client ID needed)
      if (effectiveClientId) {
        const { accessToken, profile } = await requestDirectGoogleDriveToken(effectiveClientId);
        await connectDirectGoogleDrive({
          accessToken,
          folderName: folderName.trim() || "Vortex ERP Backups",
        });
        toast.success(
          isAr
            ? `تم ربط حساب Google Drive بنجاح (${profile.email})`
            : `Connected Google Drive (${profile.email})`,
        );
        setConnecting(false);
        await loadStatus();
        return;
      }

      // 3) Fallback: attempt Supabase Google OAuth with Drive scope if configured on auth server
      try {
        const redirectTo = `${window.location.origin}/settings?section=backup`;
        const { data: linkData, error: linkError } = await supabase.auth.linkIdentity({
          provider: "google",
          options: {
            scopes: "https://www.googleapis.com/auth/drive.file",
            redirectTo,
          },
        });
        if (!linkError && linkData?.url) {
          window.location.assign(linkData.url);
          return;
        }
      } catch {
        // Ignore when Google provider / manual linking is disabled in Supabase
      }

      // If no OAuth client is configured anywhere yet, open quick setup drawer once on user click
      setShowOAuthSetup(true);
      setConnecting(false);
      toast.info(
        isAr
          ? "أدخل Google OAuth Client ID مرة واحدة للربط المباشر (السر اختياري)"
          : "Enter Google OAuth Client ID once for direct connection (Secret is optional)",
      );
    } catch (err) {
      setConnecting(false);
      toast.error(
        err instanceof Error
          ? err.message
          : isAr
            ? "تعذر بدء ربط Google Drive"
            : "Could not start Google Drive connection",
      );
    }
  };

  const handleDisconnectDrive = async () => {
    const confirmed = await confirmAction(
      isAr
        ? "هل تريد فصل حساب Google Drive؟ سيتوقف الرفع التلقائي المجدول حتى تعيد الربط (لن تُحذف ملفاتك الموجودة في Drive)."
        : "Disconnect Google Drive? Scheduled Drive backups will pause until reconnected.",
    );
    if (!confirmed) return;

    setDisconnecting(true);
    try {
      clearDirectDriveAccessToken();
      await disconnectGoogleDrive();
      toast.success(isAr ? "تم فصل حساب Google Drive" : "Google Drive disconnected");
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to disconnect");
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSaveSchedule = async () => {
    if (enabled && !status?.connected) {
      toast.error(
        isAr
          ? "يرجى ربط حساب Google Drive أولاً لتفعيل الجدولة التلقائية"
          : "Connect Google Drive first before enabling scheduled backups",
      );
      return;
    }
    setSavingSchedule(true);
    try {
      await updateGoogleDriveSchedule({
        enabled,
        frequency,
        executionTime,
        timezone,
        weeklyDay,
        retentionCount,
        folderName: folderName.trim() || "Vortex ERP Backups",
      });
      toast.success(
        isAr
          ? "تم حفظ إعدادات وجدولة النسخ الاحتياطي لـ Google Drive"
          : "Google Drive backup schedule saved",
      );
      await loadStatus();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : isAr
            ? "فشل حفظ إعدادات الجدولة"
            : "Failed to save schedule",
      );
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleRunBackupNow = async () => {
    if (!status?.connected) {
      toast.error(isAr ? "يرجى ربط حساب Google Drive أولاً" : "Connect Google Drive first");
      return;
    }
    setRunningNow(true);
    try {
      const res = await runGoogleDriveBackupNow();
      toast.success(
        isAr
          ? `تم إنشاء ورفع النسخة (${res.tableCount} جدول / ${res.totalRows.toLocaleString()} صف) إلى Google Drive: ${res.fileName}`
          : `Uploaded backup (${res.tableCount} tables / ${res.totalRows} rows) to Google Drive: ${res.fileName}`,
      );
      await loadStatus();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : isAr
            ? "فشل رفع النسخة إلى Google Drive"
            : "Failed to upload backup to Google Drive",
      );
    } finally {
      setRunningNow(false);
    }
  };

  const handleDeleteFile = async (file: GoogleDriveFileItem) => {
    const confirmed = await confirmAction(
      isAr
        ? `حذف النسخة ${file.name} من Google Drive؟ لا يمكن التراجع عن هذا الإجراء.`
        : `Delete ${file.name} from Google Drive? This cannot be undone.`,
    );
    if (!confirmed) return;

    setDeletingFileId(file.id);
    try {
      await deleteGoogleDriveBackup(file.id);
      toast.success(isAr ? "تم حذف النسخة من Google Drive" : "Deleted backup from Google Drive");
      await loadFiles();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete file");
    } finally {
      setDeletingFileId(null);
    }
  };

  const totalDriveBytes = files.reduce((sum, f) => sum + (f.sizeBytes || 0), 0);

  return (
    <>
      <Card className="lg:col-span-2 border-primary/30 bg-gradient-to-br from-primary/5 via-surface to-surface shadow-md rounded-3xl">
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-3 text-base">
            <span className="flex items-center gap-2">
              <Cloud className="h-5 w-5 text-primary" />
              {isAr
                ? "النسخ الاحتياطي التلقائي والاستعادة عبر Google Drive"
                : "Google Drive Automated Backup & Restore"}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {status?.connected && status.account ? (
                <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 gap-1.5 text-xs">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span dir="ltr">{status.account.email}</span>
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30 text-xs"
                >
                  {isAr ? "غير مربوط بـ Google Drive" : "Not connected"}
                </Badge>
              )}
              {status?.canConfigureOAuthApp && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1 text-xs"
                  onClick={() => setShowOAuthSetup((v) => !v)}
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  {isAr ? "إعدادات الربط (OAuth)" : "OAuth Config"}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => void loadStatus()}
                disabled={loading}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                {isAr ? "تحديث" : "Refresh"}
              </Button>
            </div>
          </CardTitle>
        </CardHeader>

        <CardContent className="space-y-5">
          {error && (
            <div className="flex items-start gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Optional OAuth App Configuration Drawer (only shown if unconfigured or toggled by owner) */}
          {showOAuthSetup && status && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-foreground flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-amber-600" />
                  <span>
                    {isAr
                      ? "تهيئة تطبيق Google OAuth للربط مع Google Drive"
                      : "Google OAuth App Credentials"}
                  </span>
                </div>
                {status.oauthConfigured && (
                  <Badge variant="outline" className="text-[10px] font-mono">
                    {status.oauthSource === "env" ? "ENV" : "DB"} · {status.oauthClientIdMasked}
                  </Badge>
                )}
              </div>

              <div className="text-xs text-muted-foreground leading-relaxed">
                {isAr
                  ? "لتمكين الربط لمرة واحدة من Google Cloud Console، فعّل Google Drive API وأضف رابط إعادة التوجيه التالي في Authorized redirect URIs:"
                  : "Enable Google Drive API in Google Cloud Console and add this Authorized Redirect URI:"}
              </div>

              <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-surface px-3 py-2 text-xs">
                <code className="flex-1 truncate font-mono text-foreground" dir="ltr">
                  {status.redirectUri}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs gap-1 shrink-0"
                  onClick={() => {
                    void navigator.clipboard?.writeText(status.redirectUri);
                    toast.success(isAr ? "تم نسخ رابط إعادة التوجيه" : "Redirect URI copied");
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  {isAr ? "نسخ" : "Copy"}
                </Button>
              </div>

              {status.canConfigureOAuthApp && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1">
                    <Label className="text-xs">Google OAuth Client ID</Label>
                    <Input
                      value={oauthClientId}
                      onChange={(e) => setOauthClientId(e.target.value)}
                      placeholder="xxxxxx.apps.googleusercontent.com"
                      className="rounded-xl text-xs font-mono"
                      dir="ltr"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">
                      {isAr
                        ? "Google OAuth Client Secret (اختياري للربط المباشر)"
                        : "Google OAuth Client Secret (optional for direct connect)"}
                    </Label>
                    <Input
                      type="password"
                      value={oauthClientSecret}
                      onChange={(e) => setOauthClientSecret(e.target.value)}
                      placeholder="GOCSPX-..."
                      className="rounded-xl text-xs font-mono"
                      dir="ltr"
                    />
                  </div>
                  <div className="sm:col-span-2 flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void handleSaveOAuthAppConfig()}
                      disabled={savingOAuthConfig}
                      className="rounded-xl gap-1.5 text-xs"
                    >
                      {savingOAuthConfig ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      {isAr ? "حفظ بيانات التطبيق" : "Save OAuth Credentials"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Section 1: One-Time Account Connection Hero */}
          <div className="p-4 rounded-2xl border border-primary/20 bg-primary/5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="text-sm font-bold text-foreground flex items-center gap-2">
                <Link2 className="h-4 w-4 text-primary" />
                <span>
                  {status?.connected
                    ? isAr
                      ? `الحساب المرتبط: ${status.account?.name || status.account?.email}`
                      : `Connected: ${status.account?.name || status.account?.email}`
                    : isAr
                      ? "ربط حساب Google Drive (لمرة واحدة فقط)"
                      : "Connect Google Drive Account (One-Time Setup)"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed max-w-2xl">
                {status?.connected
                  ? isAr
                    ? `تُرفع النسخ الاحتياطية المشفّرة تلقائياً داخل مجلد "${status.account?.folderName || folderName}" في Google Drive (${status.account?.email}) دون الحاجة لإعادة تسجيل الدخول.`
                    : `Encrypted backups are automatically uploaded to "${status.account?.folderName || folderName}" in your Google Drive (${status.account?.email}).`
                  : isAr
                    ? "يقوم المستخدم بربط حسابه في Google Drive لمرة واحدة، وبعدها يحفظ النظام نسخه الاحتياطية ويرفعها تلقائياً إلى Google Drive حسب الجدول الزمني الذي يحدده مع إمكانية الاستعادة في أي وقت."
                    : "Link your Google Drive account once to enable automatic scheduled backups and direct one-click cloud restore."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!status?.connected ? (
                <Button
                  type="button"
                  onClick={() => void handleConnectDrive()}
                  disabled={!canManage || connecting}
                  className="rounded-2xl gap-2.5 bg-white text-slate-900 hover:bg-slate-100 border border-slate-300 shadow-sm font-semibold text-xs px-4"
                >
                  {connecting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <GoogleLogoIcon className="h-4 w-4" />
                  )}
                  <span>{isAr ? "ربط حساب Google Drive" : "Sign in with Google Drive"}</span>
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    onClick={() => void handleRunBackupNow()}
                    disabled={!canManage || runningNow}
                    className="rounded-2xl gap-1.5 text-xs font-bold shadow-sm"
                  >
                    {runningNow ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CloudUpload className="h-4 w-4" />
                    )}
                    <span>
                      {runningNow
                        ? isAr
                          ? "جارٍ الرفع إلى Drive…"
                          : "Uploading…"
                        : isAr
                          ? "نسخ احتياطي الآن إلى Drive"
                          : "Backup Now to Drive"}
                    </span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setRestoreInitialFileId(null);
                      setRestoreOpen(true);
                    }}
                    disabled={!canManage || files.length === 0}
                    className="rounded-2xl gap-1.5 text-xs border-primary/40 text-primary hover:bg-primary/10"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>{isAr ? "استعادة من Google Drive" : "Restore from Drive"}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void handleDisconnectDrive()}
                    disabled={!canManage || disconnecting}
                    className="rounded-2xl gap-1.5 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-500/10"
                  >
                    {disconnecting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Unlink className="h-3.5 w-3.5" />
                    )}
                    <span>{isAr ? "فصل الحساب" : "Disconnect"}</span>
                  </Button>
                </>
              )}
            </div>
          </div>

          {/* Section 2: 4 Summary KPI Tiles (matching BackupStatusDashboard) */}
          {status && (
            <div className="grid gap-3 md:grid-cols-4">
              <div className="rounded-2xl border border-border/70 bg-surface/70 p-4">
                <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                  <HardDrive className="h-4 w-4" />
                  {isAr ? "حالة Google Drive" : "Drive Link"}
                </div>
                <Badge
                  variant="outline"
                  className={
                    status.connected
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-700"
                  }
                >
                  {status.connected
                    ? isAr
                      ? "متصل وجاهز"
                      : "Connected"
                    : isAr
                      ? "غير مربوط"
                      : "Disconnected"}
                </Badge>
                <div className="mt-2 text-[11px] text-muted-foreground truncate" dir="ltr">
                  {status.account?.email || "—"}
                </div>
              </div>

              <div className="rounded-2xl border border-border/70 bg-surface/70 p-4">
                <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                  <Clock3 className="h-4 w-4" />
                  {isAr ? "الجدولة التلقائية" : "Auto Schedule"}
                </div>
                <div className="text-sm font-bold text-foreground">
                  {!status.schedule.enabled
                    ? isAr
                      ? "متوقفة"
                      : "Paused"
                    : status.schedule.frequency === "twice_daily"
                      ? isAr
                        ? "مرتين يومياً"
                        : "Twice daily"
                      : status.schedule.frequency === "weekly"
                        ? isAr
                          ? "أسبوعياً"
                          : "Weekly"
                        : isAr
                          ? "يومياً"
                          : "Daily"}
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground" dir="ltr">
                  {status.schedule.executionTime} · {status.schedule.timezone}
                </div>
              </div>

              <div className="rounded-2xl border border-border/70 bg-surface/70 p-4">
                <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                  <FolderOpen className="h-4 w-4" />
                  {isAr ? "النسخ في Google Drive" : "Drive Backups"}
                </div>
                <div className="text-2xl font-black font-mono text-foreground">{files.length}</div>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  {formatBytes(totalDriveBytes)}
                </div>
              </div>

              <div className="rounded-2xl border border-border/70 bg-surface/70 p-4">
                <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                  <CloudUpload className="h-4 w-4" />
                  {isAr ? "آخر رفع إلى Drive" : "Latest Drive Upload"}
                </div>
                {status.schedule.lastBackupStatus ? (
                  <>
                    <Badge
                      variant="outline"
                      className={
                        status.schedule.lastBackupStatus === "success"
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600"
                          : status.schedule.lastBackupStatus === "failed"
                            ? "border-rose-500/30 bg-rose-500/10 text-rose-600"
                            : "border-sky-500/30 bg-sky-500/10 text-sky-600"
                      }
                    >
                      {status.schedule.lastBackupStatus === "success"
                        ? isAr
                          ? "نجحت"
                          : "Success"
                        : status.schedule.lastBackupStatus === "failed"
                          ? isAr
                            ? "فشلت"
                            : "Failed"
                          : isAr
                            ? "قيد الرفع"
                            : "Uploading"}
                    </Badge>
                    <div className="mt-2 text-[11px] text-muted-foreground">
                      {formatDate(status.schedule.lastBackupAt, locale)}
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-muted-foreground">
                    {isAr ? "لا توجد نسخة مرفوعة بعد" : "No uploads yet"}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Section 3: Schedule Controls (matching BackupSettingsCard Section 1) */}
          <div className="p-4 rounded-2xl border border-border/80 bg-surface/80 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-border/60">
              <div>
                <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <span>
                    {isAr
                      ? "تفعيل النسخ الاحتياطي التلقائي المجدول إلى Google Drive"
                      : "Enable Scheduled Auto-Backup to Google Drive"}
                  </span>
                  <Badge
                    variant="outline"
                    className="text-[10px] bg-primary/10 text-primary border-primary/30"
                  >
                    {isAr ? "جدولة تلقائية" : "Auto-Schedule"}
                  </Badge>
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  {isAr
                    ? "يرفع النظام نسخة كاملة مشفّرة من قاعدة البيانات تلقائياً إلى حسابك في Google Drive في الوقت المحدد."
                    : "Automatically exports and uploads an encrypted database snapshot to your Google Drive at your chosen schedule."}
                </div>
              </div>
              <Switch
                checked={enabled}
                onCheckedChange={setEnabled}
                disabled={!canManage || !status?.connected}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">
                  {isAr ? "تكرار الجدولة" : "Schedule Frequency"}
                </Label>
                <Select
                  value={frequency}
                  onValueChange={(v) => setFrequency(v as DriveScheduleFrequency)}
                  disabled={!canManage}
                >
                  <SelectTrigger className="rounded-xl text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="twice_daily">
                      {isAr ? "مرتين يومياً (كل 12 ساعة)" : "Twice daily (every 12h)"}
                    </SelectItem>
                    <SelectItem value="daily">{isAr ? "يومياً (كل 24 ساعة)" : "Daily"}</SelectItem>
                    <SelectItem value="weekly">{isAr ? "أسبوعياً" : "Weekly"}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-medium">
                  {isAr ? "وقت التنفيذ المفضّل" : "Execution Time"}
                </Label>
                <Input
                  type="time"
                  value={executionTime}
                  onChange={(e) => setExecutionTime(e.target.value)}
                  disabled={!canManage}
                  className="rounded-xl text-xs"
                />
                <div className="text-[10px] text-muted-foreground">
                  {isAr
                    ? frequency === "twice_daily"
                      ? `ينفّذ على ${executionTime} و12 ساعة بعدها`
                      : `ينفّذ تلقائياً الساعة ${executionTime}`
                    : `Runs at ${executionTime}`}
                </div>
              </div>

              {frequency === "weekly" ? (
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">
                    {isAr ? "يوم النسخ الأسبوعي" : "Weekly Day"}
                  </Label>
                  <Select
                    value={String(weeklyDay)}
                    onValueChange={(v) => setWeeklyDay(Number(v))}
                    disabled={!canManage}
                  >
                    <SelectTrigger className="rounded-xl text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(isAr ? WEEKDAYS_AR : WEEKDAYS_EN).map((dayLabel, idx) => (
                        <SelectItem key={idx} value={String(idx)}>
                          {dayLabel}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">
                    {isAr ? "المنطقة الزمنية" : "Timezone"}
                  </Label>
                  <Select value={timezone} onValueChange={setTimezone} disabled={!canManage}>
                    <SelectTrigger className="rounded-xl text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TIMEZONES.map((tz) => (
                        <SelectItem key={tz.value} value={tz.value}>
                          {isAr ? tz.labelAr : tz.labelEn}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="space-y-1.5">
                <Label className="text-xs font-medium">
                  {isAr ? "عدد النسخ المحتفظ بها" : "Retention Policy"}
                </Label>
                <Select
                  value={retentionCount}
                  onValueChange={(v) => setRetentionCount(v as DriveRetentionPolicy)}
                  disabled={!canManage}
                >
                  <SelectTrigger className="rounded-xl text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {isAr ? "الكل (لا يُحذف أي نسخة)" : "All (keep forever)"}
                    </SelectItem>
                    <SelectItem value="30">{isAr ? "أحدث 30 نسخة" : "Latest 30"}</SelectItem>
                    <SelectItem value="15">{isAr ? "أحدث 15 نسخة" : "Latest 15"}</SelectItem>
                    <SelectItem value="7">{isAr ? "أحدث 7 نسخ" : "Latest 7"}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">
                  {isAr ? "اسم مجلد الحفظ داخل Google Drive" : "Google Drive Folder Name"}
                </Label>
                <Input
                  value={folderName}
                  onChange={(e) => setFolderName(e.target.value)}
                  disabled={!canManage}
                  placeholder="Vortex ERP Backups"
                  className="rounded-xl text-xs"
                  dir="ltr"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between sm:justify-end gap-3">
                {status?.schedule.nextRunAt && status.schedule.enabled && (
                  <span className="text-[11px] text-muted-foreground">
                    {isAr ? "الموعد القادم: " : "Next run: "}
                    <strong className="text-foreground">
                      {formatDate(status.schedule.nextRunAt, locale)}
                    </strong>
                  </span>
                )}
                <Button
                  type="button"
                  onClick={() => void handleSaveSchedule()}
                  disabled={!canManage || savingSchedule}
                  className="rounded-2xl gap-1.5 text-xs font-bold"
                >
                  {savingSchedule ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>{isAr ? "حفظ إعدادات الجدولة" : "Save Schedule"}</span>
                </Button>
              </div>
            </div>

            {status?.schedule.lastError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
                {isAr ? "آخر خطأ في الجدولة: " : "Last schedule error: "}
                {status.schedule.lastError}
              </div>
            )}
          </div>

          {/* Section 4: Google Drive Backups List (with Restore / Download / Delete) */}
          <div className="rounded-2xl border border-border/80 bg-surface/80 overflow-hidden">
            <div className="flex items-center justify-between border-b border-border/60 px-4 py-3">
              <div className="text-xs font-bold text-foreground flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-primary" />
                <span>
                  {isAr
                    ? "النسخ الاحتياطية المحفوظة في Google Drive"
                    : "Saved Backups in Google Drive"}
                </span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void loadFiles()}
                disabled={!status?.connected || loadingFiles}
                className="h-7 text-xs gap-1"
              >
                <RefreshCw className={`h-3 w-3 ${loadingFiles ? "animate-spin" : ""}`} />
                <span>{isAr ? "تحديث القائمة" : "Refresh"}</span>
              </Button>
            </div>

            {!status?.connected ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                {isAr
                  ? "قم بربط حساب Google Drive أعلاه لعرض النسخ الاحتياطية المخزنة فيه واستعادتها."
                  : "Connect your Google Drive account above to view and restore cloud backups."}
              </div>
            ) : loadingFiles && files.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                {isAr ? "جارٍ قراءة ملفات Google Drive…" : "Loading Google Drive backups…"}
              </div>
            ) : files.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                {isAr
                  ? 'لا توجد نسخ احتياطية في مجلد Google Drive بعد — انقر "نسخ احتياطي الآن إلى Drive" لإنشاء أول نسخة.'
                  : "No backups found in your Google Drive folder yet."}
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-surface-2/50">
                    <TableHead className="text-xs">{isAr ? "اسم الملف" : "File Name"}</TableHead>
                    <TableHead className="text-xs">{isAr ? "التاريخ" : "Created"}</TableHead>
                    <TableHead className="text-xs">{isAr ? "الحجم" : "Size"}</TableHead>
                    <TableHead className="text-center text-xs">
                      {isAr ? "الإجراءات" : "Actions"}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {files.map((file) => {
                    const isSafety = file.name.startsWith("vortex_prerestore_safety_");
                    return (
                      <TableRow key={file.id} className="text-xs">
                        <TableCell className="max-w-72">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono truncate" dir="ltr" title={file.name}>
                              {file.name}
                            </span>
                            {isSafety && (
                              <Badge
                                variant="outline"
                                className="text-[10px] shrink-0 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                              >
                                {isAr ? "أمان" : "Safety"}
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {formatDate(file.createdTime, locale)}
                        </TableCell>
                        <TableCell className="font-mono text-muted-foreground">
                          {formatBytes(file.sizeBytes)}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center justify-center gap-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 px-2.5 text-[11px] gap-1 rounded-xl border-primary/40 text-primary hover:bg-primary/10"
                              disabled={!canManage}
                              onClick={() => {
                                setRestoreInitialFileId(file.id);
                                setRestoreOpen(true);
                              }}
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>{isAr ? "استعادة" : "Restore"}</span>
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0 text-sky-600 hover:text-sky-700"
                              title={isAr ? "تنزيل النسخة" : "Download"}
                              disabled={!canManage}
                              onClick={() =>
                                void downloadGoogleDriveBackup(file.id, file.name).catch((err) =>
                                  toast.error(
                                    err instanceof Error ? err.message : "Download failed",
                                  ),
                                )
                              }
                            >
                              <Download className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0 text-rose-500 hover:text-rose-600"
                              title={isAr ? "حذف من Drive" : "Delete"}
                              disabled={!canManage || deletingFileId === file.id}
                              onClick={() => void handleDeleteFile(file)}
                            >
                              {deletingFileId === file.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>

          {/* Section 5: Google Drive Operation History */}
          {status && status.logs.length > 0 && (
            <div className="rounded-2xl border border-border/70 overflow-hidden bg-surface">
              <div className="flex items-center justify-between border-b border-border/60 px-4 py-2.5 bg-surface-2/40">
                <span className="text-xs font-bold text-foreground">
                  {isAr ? "سجل عمليات Google Drive" : "Google Drive Activity Log"}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {status.logs.length} {isAr ? "سجل" : "records"}
                </span>
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">{isAr ? "الوقت" : "Time"}</TableHead>
                    <TableHead className="text-xs">{isAr ? "العملية" : "Action"}</TableHead>
                    <TableHead className="text-xs">{isAr ? "الملف" : "File"}</TableHead>
                    <TableHead className="text-xs">{isAr ? "الحجم" : "Size"}</TableHead>
                    <TableHead className="text-xs">{isAr ? "الحالة" : "Status"}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {status.logs.slice(0, 10).map((log) => (
                    <TableRow key={log.id} className="text-xs">
                      <TableCell className="text-muted-foreground">
                        {formatDate(log.created_at, locale)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-[10px] rounded-lg">
                          {log.action_type === "google_drive_scheduled"
                            ? isAr
                              ? "رفع مجدول"
                              : "Scheduled"
                            : log.action_type === "google_drive_restore"
                              ? isAr
                                ? "استعادة من Drive"
                                : "Drive Restore"
                              : log.action_type === "pre_restore_safety"
                                ? isAr
                                  ? "نسخة أمان"
                                  : "Pre-restore safety"
                                : isAr
                                  ? "رفع يدوي"
                                  : "Manual Upload"}
                        </Badge>
                      </TableCell>
                      <TableCell
                        className="max-w-60 truncate font-mono"
                        dir="ltr"
                        title={log.file_name}
                      >
                        {log.file_name}
                      </TableCell>
                      <TableCell className="font-mono text-muted-foreground">
                        {formatBytes(log.file_size_bytes)}
                      </TableCell>
                      <TableCell>
                        {log.status === "success" ? (
                          <span className="flex items-center gap-1 font-semibold text-emerald-600">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {isAr ? "نجحت" : "Success"}
                          </span>
                        ) : (
                          <span
                            className="flex items-center gap-1 font-semibold text-rose-600"
                            title={log.error_message || undefined}
                          >
                            <AlertCircle className="h-3.5 w-3.5" />
                            {isAr ? "فشلت" : "Failed"}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <GoogleDriveRestoreDialog
        open={restoreOpen}
        onClose={() => {
          setRestoreOpen(false);
          setRestoreInitialFileId(null);
        }}
        files={files}
        initialFileId={restoreInitialFileId}
        onRestored={() => {
          void loadStatus();
        }}
      />
    </>
  );
}
