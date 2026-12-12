import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  CalendarClock,
  ChevronDown,
  Cloud,
  CloudUpload,
  Download,
  FileArchive,
  FolderOpen,
  History,
  KeyRound,
  LoaderCircle,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Unlink,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import {
  clearDirectDriveAccessToken,
  ensureGoogleIdentityScript,
  getDirectDriveAccessToken,
  normalizeGoogleOAuthClientId,
  requestDirectGoogleDriveToken,
  setDirectDriveAccessToken,
  DEFAULT_GOOGLE_DRIVE_CLIENT_ID,
} from "@/lib/backup/google-drive-direct";
import {
  type DriveRetentionPolicy,
  type DriveScheduleFrequency,
  type GoogleDriveBackupLog,
  type GoogleDriveBackupStatus,
  type GoogleDriveFileItem,
  connectDirectGoogleDrive,
  deleteGoogleDriveBackup,
  downloadLocalSnapshotBackup,
  disconnectGoogleDrive,
  downloadGoogleDriveBackup,
  fetchGoogleDriveBackupStatus,
  listGoogleDriveBackups,
  runGoogleDriveBackupNow,
  saveGoogleDriveOAuthAppConfig,
  startGoogleDriveOAuth,
  updateGoogleDriveSchedule,
} from "@/lib/backup/google-drive-api";
import {
  TIMEZONE_OPTIONS,
  WEEKDAYS_AR,
  WEEKDAYS_EN,
  formatBytes,
  formatRelative,
} from "@/lib/backup/control-plane";
import { confirmAction } from "@/components/ui/confirm-host";
import { ActionButton } from "@/components/ui/action-button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SettingsPanel, SettingsSwitchRow } from "@/components/settings/settings-blocks";
import { GoogleDriveRestoreDialog } from "@/components/google-drive-restore-dialog";
import { ChoiceChip, FieldLabel, Pill } from "./backup-primitives";

/**
 * Off-site copy in the user's own Google Drive. It complements the server
 * worker above: the worker keeps packages on the server and Supabase Storage,
 * this panel keeps an extra copy outside the infrastructure entirely.
 */

type T = (ar: string, en: string) => string;

const FREQUENCIES: { value: DriveScheduleFrequency; ar: string; en: string }[] = [
  { value: "twice_daily", ar: "مرتين يومياً", en: "Twice daily" },
  { value: "daily", ar: "يومياً", en: "Daily" },
  { value: "weekly", ar: "أسبوعياً", en: "Weekly" },
];

const RETENTION: { value: DriveRetentionPolicy; ar: string; en: string }[] = [
  { value: "7", ar: "آخر 7", en: "Last 7" },
  { value: "15", ar: "آخر 15", en: "Last 15" },
  { value: "30", ar: "آخر 30", en: "Last 30" },
  { value: "all", ar: "الكل", en: "Keep all" },
];

const ACTION_LABEL: Record<string, { ar: string; en: string }> = {
  google_drive_scheduled: { ar: "رفع مجدول", en: "Scheduled upload" },
  google_drive_manual: { ar: "رفع يدوي", en: "Manual upload" },
  google_drive_restore: { ar: "استعادة", en: "Restore" },
  pre_restore_safety: { ar: "نسخة أمان قبل الاستعادة", en: "Pre-restore safety copy" },
};

function formatDate(value: string | null | undefined, isAr: boolean): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(isAr ? "ar-EG-u-nu-latn" : "en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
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

function MiniStat({
  icon,
  label,
  value,
  sub,
  tone = "neutral",
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "neutral" | "success" | "danger" | "info";
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-border/50 bg-muted/20 px-2.5 py-2">
      <span
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-md [&_svg]:size-3.5",
          tone === "success" && "bg-emerald-500/10 text-emerald-600",
          tone === "danger" && "bg-rose-500/10 text-rose-600",
          tone === "info" && "bg-sky-500/10 text-sky-600",
          tone === "neutral" && "bg-muted text-muted-foreground",
        )}
      >
        {icon}
      </span>
      <div className="min-w-0">
        <div className="truncate text-[12.5px] font-bold leading-5 text-foreground tabular-nums">
          {value}
        </div>
        <div className="truncate text-[10.5px] leading-4 text-muted-foreground">
          {label}
          {sub ? <span className="opacity-80"> · {sub}</span> : null}
        </div>
      </div>
    </div>
  );
}

function DriveFileRow({
  file,
  isNewest,
  canManage,
  deleting,
  onRestore,
  onDelete,
  isAr,
  t,
}: {
  file: GoogleDriveFileItem;
  isNewest: boolean;
  canManage: boolean;
  deleting: boolean;
  onRestore: (file: GoogleDriveFileItem) => void;
  onDelete: (file: GoogleDriveFileItem) => void;
  isAr: boolean;
  t: T;
}) {
  const [downloading, setDownloading] = useState(false);
  const isSafety = file.name.startsWith("vortex_prerestore_safety_");

  const download = async () => {
    setDownloading(true);
    try {
      await downloadGoogleDriveBackup(file.id, file.name);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("تعذر التنزيل", "Download failed"));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <li className="group flex items-center gap-2.5 px-2.5 py-2 transition-colors hover:bg-muted/30">
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-lg",
          isSafety ? "bg-amber-500/10 text-amber-600" : "bg-sky-500/10 text-sky-600",
        )}
      >
        {isSafety ? <ShieldCheck className="size-4" /> : <FileArchive className="size-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="truncate text-[12.5px] font-semibold text-foreground">
            {formatDate(file.createdTime, isAr)}
          </span>
          {isNewest ? <Pill tone="success">{t("الأحدث", "Latest")}</Pill> : null}
          {isSafety ? <Pill tone="warning">{t("نسخة أمان", "Safety copy")}</Pill> : null}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-2 text-[10.5px] text-muted-foreground">
          <span className="tabular-nums">{formatBytes(file.sizeBytes, isAr)}</span>
          <span className="min-w-0 truncate font-mono" dir="ltr" title={file.name}>
            {file.name}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => void download()}
          disabled={!canManage || downloading}
          className="grid size-8 place-items-center rounded-lg border border-border/60 bg-card text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50"
          title={t("تنزيل إلى الجهاز", "Download to this device")}
          aria-label={t("تنزيل", "Download")}
        >
          {downloading ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : (
            <Download className="size-3.5" />
          )}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="grid size-8 place-items-center rounded-lg border border-border/60 bg-card text-muted-foreground transition-colors hover:text-foreground"
              aria-label={t("خيارات", "Options")}
            >
              {deleting ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : (
                <MoreHorizontal className="size-3.5" />
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem disabled={!canManage} onSelect={() => onRestore(file)}>
              <RotateCcw className="me-2 size-4" />
              {t("استعادة من هذه النسخة", "Restore this copy")}
            </DropdownMenuItem>
            {file.webViewLink ? (
              <DropdownMenuItem
                onSelect={() => window.open(file.webViewLink, "_blank", "noopener,noreferrer")}
              >
                <FolderOpen className="me-2 size-4" />
                {t("فتح في Google Drive", "Open in Google Drive")}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={!canManage || deleting}
              onSelect={() => onDelete(file)}
              className="text-rose-600 focus:text-rose-600"
            >
              <Trash2 className="me-2 size-4" />
              {t("حذف من Drive", "Delete from Drive")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

function DriveActivity({ logs, isAr, t }: { logs: GoogleDriveBackupLog[]; isAr: boolean; t: T }) {
  const [open, setOpen] = useState(false);
  if (!logs.length) return null;
  const shown = open ? logs.slice(0, 10) : logs.slice(0, 3);
  return (
    <div className="rounded-lg border border-border/50">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-2.5 py-2 text-start"
        aria-expanded={open}
      >
        <History className="size-3.5 text-muted-foreground" />
        <span className="flex-1 text-[11.5px] font-semibold text-foreground">
          {t("سجل عمليات Drive", "Drive activity")}
        </span>
        <span className="text-[10.5px] text-muted-foreground">{logs.length}</span>
        {logs.length > 3 ? (
          <ChevronDown
            className={cn(
              "size-3.5 text-muted-foreground transition-transform",
              open && "rotate-180",
            )}
          />
        ) : null}
      </button>
      <ul className="divide-y divide-border/40 border-t border-border/40">
        {shown.map((log) => {
          const label = ACTION_LABEL[log.action_type] ?? ACTION_LABEL.google_drive_manual;
          const ok = log.status === "success";
          return (
            <li key={log.id} className="flex items-center gap-2 px-2.5 py-1.5 text-[11px]">
              <span
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  ok ? "bg-emerald-500" : log.status === "failed" ? "bg-rose-500" : "bg-sky-500",
                )}
              />
              <span className="shrink-0 font-medium text-foreground">
                {isAr ? label.ar : label.en}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  ok ? "text-muted-foreground" : "text-rose-600",
                )}
                title={log.error_message || log.file_name}
                dir="auto"
              >
                {ok
                  ? formatBytes(log.file_size_bytes, isAr)
                  : log.error_message || t("فشلت", "Failed")}
              </span>
              <span className="shrink-0 text-[10.5px] text-muted-foreground">
                {formatRelative(log.created_at, isAr)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function GoogleDrivePanel({ lang, canEdit }: { lang: string; canEdit: boolean }) {
  const isAr = lang === "ar";
  const t = (ar: string, en: string) => (isAr ? ar : en);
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
  const [folderName, setFolderName] = useState("vortex");

  // Action loading states
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [runningNow, setRunningNow] = useState(false);
  const [downloadingLocal, setDownloadingLocal] = useState(false);
  const [providerUnavailableNotice, setProviderUnavailableNotice] = useState(false);
  const [clientIdSetupOpen, setClientIdSetupOpen] = useState(false);
  const [clientIdInput, setClientIdInput] = useState("");
  const [savingClientId, setSavingClientId] = useState(false);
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
      setFolderName(s.schedule.folderName || "vortex");
      // Capture provider_token in memory if returning from Supabase Google OAuth
      let providerToken: string | undefined;
      if (typeof window !== "undefined") {
        const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
        const hashProviderToken = hashParams.get("provider_token");
        const queryParams = new URLSearchParams(window.location.search);
        const oauthCode = queryParams.get("code");
        if (hashProviderToken) {
          providerToken = hashProviderToken;
          window.history.replaceState(null, "", "/settings?section=backup");
        } else if (oauthCode) {
          const { data: exchanged } = await supabase.auth
            .exchangeCodeForSession(oauthCode)
            .catch(() => ({ data: { session: null } }));
          providerToken = exchanged.session?.provider_token ?? undefined;
          window.history.replaceState(null, "", "/settings?section=backup");
        }
      }
      if (!providerToken) {
        const { data: sessionData } = await supabase.auth.getSession();
        providerToken = sessionData.session?.provider_token ?? undefined;
      }
      if (providerToken && !getDirectDriveAccessToken()) {
        setDirectDriveAccessToken(providerToken);
        if (!s.connected) {
          await connectDirectGoogleDrive({
            accessToken: providerToken,
            folderName: s.schedule.folderName || "vortex",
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

  useEffect(() => {
    void ensureGoogleIdentityScript().catch(() => undefined);
  }, []);

  const envDirectClientId = normalizeGoogleOAuthClientId(
    (import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID as string | undefined) ||
      DEFAULT_GOOGLE_DRIVE_CLIENT_ID,
  );
  const serverClientId = normalizeGoogleOAuthClientId(status?.oauthClientId);
  const effectiveClientId = envDirectClientId || serverClientId;

  const handleConnectDrive = async () => {
    setConnecting(true);
    try {
      // 1) Full server-side OAuth (includes refresh_token for scheduled background backups)
      // Avoid letting a stale database OAuth row override a newly configured VITE_GOOGLE_DRIVE_CLIENT_ID.
      const canUseServerOAuth = Boolean(
        status?.oauthConfigured &&
        (!envDirectClientId ||
          status.oauthSource === "env" ||
          serverClientId === envDirectClientId),
      );
      if (canUseServerOAuth) {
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
          folderName: folderName.trim() || "vortex",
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

      // 3) Check if Google provider is actually enabled in Supabase Auth before redirecting
      const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(
        /\/$/,
        "",
      );
      const supabaseKey =
        (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ||
        (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
        "";
      let supabaseGoogleEnabled = false;
      if (supabaseUrl && supabaseKey) {
        try {
          const settingsRes = await fetch(`${supabaseUrl}/auth/v1/settings`, {
            headers: { apikey: supabaseKey },
          });
          if (settingsRes.ok) {
            const settingsJson = (await settingsRes.json()) as {
              external?: { google?: boolean };
            };
            supabaseGoogleEnabled = Boolean(settingsJson?.external?.google);
          }
        } catch {
          supabaseGoogleEnabled = false;
        }
      }

      // Supabase reports `google: true` even when the provider has no Client Secret,
      // which makes the redirect land on a raw JSON error
      // ("Unsupported provider: missing OAuth secret"). Probe the authorize endpoint
      // first and only redirect when Supabase actually answers with a redirect.
      if (supabaseGoogleEnabled && supabaseUrl) {
        try {
          const probe = await fetch(
            `${supabaseUrl}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(
              `${window.location.origin}/settings?section=backup`,
            )}`,
            { redirect: "manual", headers: supabaseKey ? { apikey: supabaseKey } : undefined },
          );
          if (probe.type !== "opaqueredirect" && probe.status >= 400) {
            supabaseGoogleEnabled = false;
          }
        } catch {
          // Network/CORS failure: we cannot verify the provider, so do not risk the broken redirect.
          supabaseGoogleEnabled = false;
        }
      }

      if (supabaseGoogleEnabled) {
        const redirectTo = `${window.location.origin}/settings?section=backup`;
        try {
          const { data: linkData, error: linkError } = await supabase.auth.linkIdentity({
            provider: "google",
            options: {
              scopes: "https://www.googleapis.com/auth/drive.file",
              redirectTo,
              queryParams: {
                access_type: "offline",
                prompt: "select_account consent",
              },
            },
          });
          if (!linkError && linkData?.url) {
            window.location.assign(linkData.url);
            return;
          }
        } catch {
          // Fall through to signInWithOAuth
        }

        const { data: oauthData, error: oauthError } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: {
            scopes: "https://www.googleapis.com/auth/drive.file",
            redirectTo,
            queryParams: {
              access_type: "offline",
              prompt: "select_account consent",
            },
          },
        });
        if (!oauthError && oauthData?.url) {
          window.location.assign(oauthData.url);
          return;
        }
      }

      setProviderUnavailableNotice(true);
      setClientIdSetupOpen(true);
      setConnecting(false);
      toast.error(
        isAr
          ? "لم يُضبط معرّف عميل Google (Client ID) بعد — أضفه مرة واحدة من خانة «إعداد ربط Google» ثم اضغط ربط."
          : "Google Client ID is not set yet — add it once in the Google setup box, then connect again.",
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

  const handleSaveClientId = async () => {
    const cleaned = normalizeGoogleOAuthClientId(clientIdInput);
    if (!cleaned) {
      toast.error(
        isAr
          ? "معرّف العميل غير صالح — يجب أن ينتهي بـ .apps.googleusercontent.com"
          : "Invalid Client ID — it must end with .apps.googleusercontent.com",
      );
      return;
    }
    setSavingClientId(true);
    try {
      await saveGoogleDriveOAuthAppConfig({ clientId: cleaned });
      toast.success(
        isAr
          ? "تم حفظ معرّف العميل. اضغط الآن «ربط حساب Google Drive» واختر حسابك."
          : "Client ID saved. Now press “Sign in with Google Drive” and pick your account.",
      );
      setClientIdInput("");
      setClientIdSetupOpen(false);
      setProviderUnavailableNotice(false);
      await loadStatus();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : isAr
            ? "تعذر حفظ معرّف العميل"
            : "Could not save Client ID",
      );
    } finally {
      setSavingClientId(false);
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
        folderName: folderName.trim() || "vortex",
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

  const handleDownloadLocalBackup = async () => {
    setDownloadingLocal(true);
    try {
      const fileName = await downloadLocalSnapshotBackup();
      toast.success(
        isAr ? `تم إنشاء وتنزيل النسخة الاحتياطية: ${fileName}` : `Downloaded backup: ${fileName}`,
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : isAr
            ? "تعذر إنشاء النسخة الاحتياطية"
            : "Failed to create backup",
      );
    } finally {
      setDownloadingLocal(false);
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

  const totalDriveBytes = files.reduce((sum, file) => sum + (file.sizeBytes || 0), 0);
  const scheduleDirty = Boolean(
    status &&
    (enabled !== status.schedule.enabled ||
      frequency !== status.schedule.frequency ||
      executionTime !== status.schedule.executionTime ||
      timezone !== (status.schedule.timezone || "Asia/Aden") ||
      weeklyDay !== (status.schedule.weeklyDay ?? 0) ||
      retentionCount !== (status.schedule.retentionCount || "all") ||
      (folderName.trim() || "vortex") !== (status.schedule.folderName || "vortex")),
  );
  const canChange = canManage && canEdit;
  const days = isAr ? WEEKDAYS_AR : WEEKDAYS_EN;
  const connected = Boolean(status?.connected);
  const last = status?.schedule;
  const newestFileId = useMemo(
    () =>
      files
        .filter((file) => !file.name.startsWith("vortex_prerestore_safety_"))
        .sort((a, b) => Date.parse(b.createdTime) - Date.parse(a.createdTime))[0]?.id ?? null,
    [files],
  );
  const discardSchedule = () => {
    if (!status) return;
    setEnabled(status.schedule.enabled);
    setFrequency(status.schedule.frequency);
    setExecutionTime(status.schedule.executionTime);
    setTimezone(status.schedule.timezone || "Asia/Aden");
    setWeeklyDay(status.schedule.weeklyDay ?? 0);
    setRetentionCount(status.schedule.retentionCount || "all");
    setFolderName(status.schedule.folderName || "vortex");
  };
  const openRestore = (file: GoogleDriveFileItem | null) => {
    setRestoreInitialFileId(file?.id ?? null);
    setRestoreOpen(true);
  };

  const meta = (
    <div className="flex shrink-0 items-center gap-1.5">
      {loading && !status ? null : connected ? (
        <Pill tone="success">{t("متصل", "Connected")}</Pill>
      ) : (
        <Pill tone="warning">{t("غير مربوط", "Not connected")}</Pill>
      )}
      <button
        type="button"
        onClick={() => void loadStatus()}
        disabled={loading}
        className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
        aria-label={t("تحديث", "Refresh")}
        title={t("تحديث", "Refresh")}
      >
        <RefreshCw className={cn("size-3.5", (loading || loadingFiles) && "animate-spin")} />
      </button>
    </div>
  );

  const clientIdSetup =
    canManage && !connected && (clientIdSetupOpen || !effectiveClientId) ? (
      <div className="space-y-2 rounded-lg border border-dashed border-border/70 bg-muted/20 p-2.5">
        <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-foreground">
          <KeyRound className="size-3.5 text-primary" />
          {t("إعداد ربط Google — مرة واحدة", "Google connection setup — one time")}
        </p>
        <ol className="list-decimal space-y-0.5 ps-5 text-[11px] leading-5 text-muted-foreground">
          <li>
            {t(
              "فعّل Google Drive API في Google Cloud Console.",
              "Enable the Google Drive API in Google Cloud Console.",
            )}
          </li>
          <li>
            {t(
              "أنشئ OAuth Client ID من نوع Web application.",
              "Create an OAuth Client ID of type Web application.",
            )}
          </li>
          <li>
            {t(
              "أضف هذا العنوان إلى Authorized JavaScript origins: ",
              "Add this to Authorized JavaScript origins: ",
            )}
            <code dir="ltr" className="rounded bg-background px-1 py-0.5 text-[10.5px]">
              {typeof window !== "undefined" ? window.location.origin : ""}
            </code>
          </li>
          <li>
            {t(
              "الصق Client ID هنا واحفظ — لا يلزم Client Secret.",
              "Paste the Client ID and save — no Client Secret needed.",
            )}
          </li>
        </ol>
        <div className="flex flex-col gap-1.5 sm:flex-row">
          <Input
            value={clientIdInput}
            onChange={(event) => setClientIdInput(event.target.value)}
            placeholder="1234567890-xxxx.apps.googleusercontent.com"
            className="h-9 text-xs"
            dir="ltr"
          />
          <ActionButton
            size="sm"
            icon={<KeyRound />}
            loading={savingClientId}
            disabled={!clientIdInput.trim()}
            onClick={() => void handleSaveClientId()}
          >
            {t("حفظ المعرّف", "Save Client ID")}
          </ActionButton>
        </div>
      </div>
    ) : null;

  return (
    <>
      <SettingsPanel
        icon={<Cloud />}
        tone="info"
        title={t("نسخة إضافية في Google Drive", "Extra copy in Google Drive")}
        description={t(
          "نسخة مشفّرة خارج الخادم في حسابك على Google Drive، مع جدولة واستعادة مستقلة.",
          "An encrypted off-site copy in your own Google Drive, with its own schedule and restore.",
        )}
        meta={meta}
        bodyClassName="space-y-2.5"
      >
        {error ? (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/25 bg-rose-500/5 px-2.5 py-2 text-[11.5px] text-rose-700">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{error}</span>
          </div>
        ) : null}

        {loading && !status ? (
          <div className="space-y-2" aria-hidden>
            <div className="h-14 animate-pulse rounded-lg bg-muted/50" />
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map((key) => (
                <div key={key} className="h-11 animate-pulse rounded-lg bg-muted/40" />
              ))}
            </div>
          </div>
        ) : !connected ? (
          <>
            <div className="flex flex-col gap-3 rounded-lg border border-border/50 bg-gradient-to-l from-sky-500/[0.06] to-transparent p-3 sm:flex-row sm:items-center">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-border/60 bg-card shadow-sm">
                <GoogleLogoIcon className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-semibold text-foreground">
                  {t("اربط حسابك مرة واحدة", "Connect your account once")}
                </p>
                <p className="text-[11px] leading-5 text-muted-foreground">
                  {t(
                    "بعدها تُرفع النسخ تلقائياً إلى مجلد vortex في Drive حسب الجدول، دون تسجيل دخول متكرر.",
                    "Backups then upload to the vortex folder on schedule, without signing in again.",
                  )}
                </p>
                {providerUnavailableNotice ? (
                  <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                    {t(
                      "لم تفتح نافذة اختيار الحساب لأن Client ID غير مضبوط. أضفه أدناه ثم أعد المحاولة.",
                      "The account picker did not open because no Client ID is set. Add it below and try again.",
                    )}
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleConnectDrive()}
                  disabled={!canManage || connecting}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900 shadow-sm transition-colors hover:bg-slate-50 disabled:opacity-55"
                >
                  {connecting ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <GoogleLogoIcon className="size-4" />
                  )}
                  {t("ربط Google Drive", "Connect Google Drive")}
                </button>
                <ActionButton
                  size="sm"
                  tone="outline"
                  icon={<Download />}
                  loading={downloadingLocal}
                  disabled={!canManage}
                  onClick={() => void handleDownloadLocalBackup()}
                >
                  {t("تنزيل نسخة للجهاز", "Download a copy")}
                </ActionButton>
              </div>
            </div>
            {clientIdSetup}
          </>
        ) : (
          <>
            {/* Account + primary actions */}
            <div className="flex flex-wrap items-center gap-2.5 rounded-lg border border-border/50 bg-muted/15 p-2.5">
              {status?.account?.avatarUrl ? (
                <img
                  src={status.account.avatarUrl}
                  alt=""
                  className="size-10 shrink-0 rounded-full border border-border/60 object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="grid size-10 shrink-0 place-items-center rounded-full border border-border/60 bg-card">
                  <GoogleLogoIcon className="size-5" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-semibold text-foreground">
                  {status?.account?.name || status?.account?.email}
                </p>
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-muted-foreground">
                  <span className="truncate" dir="ltr">
                    {status?.account?.email}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <FolderOpen className="size-3" />
                    <span dir="ltr">{status?.account?.folderName || folderName}</span>
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <ActionButton
                  size="sm"
                  icon={<CloudUpload />}
                  loading={runningNow}
                  disabled={!canManage}
                  onClick={() => void handleRunBackupNow()}
                >
                  {runningNow ? t("جارٍ الرفع…", "Uploading…") : t("رفع نسخة الآن", "Upload now")}
                </ActionButton>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="grid size-9 place-items-center rounded-lg border border-border/60 bg-card text-muted-foreground hover:text-foreground"
                      aria-label={t("خيارات Drive", "Drive options")}
                    >
                      <MoreHorizontal className="size-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    <DropdownMenuItem
                      disabled={!canManage || files.length === 0}
                      onSelect={() => openRestore(null)}
                    >
                      <RotateCcw className="me-2 size-4" />
                      {t("استعادة من Drive", "Restore from Drive")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={!canManage || downloadingLocal}
                      onSelect={() => void handleDownloadLocalBackup()}
                    >
                      <Download className="me-2 size-4" />
                      {t("تنزيل نسخة للجهاز", "Download a copy")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={!canManage || disconnecting}
                      onSelect={() => void handleDisconnectDrive()}
                      className="text-rose-600 focus:text-rose-600"
                    >
                      <Unlink className="me-2 size-4" />
                      {t("فصل الحساب", "Disconnect")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>

            {/* At a glance */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <MiniStat
                icon={
                  last?.lastBackupStatus === "failed" ? (
                    <XCircle />
                  ) : last?.lastBackupStatus === "in_progress" ? (
                    <LoaderCircle className="animate-spin" />
                  ) : (
                    <CloudUpload />
                  )
                }
                tone={
                  last?.lastBackupStatus === "success"
                    ? "success"
                    : last?.lastBackupStatus === "failed"
                      ? "danger"
                      : last?.lastBackupStatus === "in_progress"
                        ? "info"
                        : "neutral"
                }
                label={t("آخر رفع", "Last upload")}
                value={
                  last?.lastBackupAt
                    ? formatRelative(last.lastBackupAt, isAr)
                    : t("لا يوجد بعد", "None yet")
                }
                sub={
                  last?.lastBackupStatus === "failed"
                    ? t("فشل", "failed")
                    : last?.lastBackupSizeBytes
                      ? formatBytes(last.lastBackupSizeBytes, isAr)
                      : undefined
                }
              />
              <MiniStat
                icon={<CalendarClock />}
                tone={last?.enabled ? "info" : "neutral"}
                label={t("الرفع القادم", "Next upload")}
                value={
                  last?.enabled && last.nextRunAt
                    ? formatRelative(last.nextRunAt, isAr)
                    : t("الجدولة متوقفة", "Schedule off")
                }
                sub={
                  last?.enabled
                    ? FREQUENCIES.find((f) => f.value === last.frequency)?.[isAr ? "ar" : "en"]
                    : undefined
                }
              />
              <MiniStat
                icon={<FolderOpen />}
                label={t("نسخ في Drive", "Copies in Drive")}
                value={files.length.toLocaleString("en-US")}
                sub={formatBytes(totalDriveBytes, isAr)}
              />
            </div>

            {last?.lastError ? (
              <div className="flex items-start gap-2 rounded-lg border border-rose-500/25 bg-rose-500/5 px-2.5 py-2 text-[11.5px] text-rose-700">
                <XCircle className="mt-0.5 size-3.5 shrink-0" />
                <span className="min-w-0 break-words" dir="auto">
                  <b>{t("آخر خطأ: ", "Last error: ")}</b>
                  {last.lastError}
                </span>
              </div>
            ) : null}

            <div className="grid items-start gap-2.5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              {/* Files */}
              <div className="min-w-0 overflow-hidden rounded-lg border border-border/50">
                <div className="flex items-center gap-2 border-b border-border/40 px-2.5 py-2">
                  <FolderOpen className="size-3.5 text-muted-foreground" />
                  <span className="flex-1 text-[11.5px] font-semibold text-foreground">
                    {t("النسخ المحفوظة في Drive", "Copies in Drive")}
                  </span>
                  {loadingFiles ? (
                    <LoaderCircle className="size-3.5 animate-spin text-muted-foreground" />
                  ) : null}
                </div>
                {loadingFiles && files.length === 0 ? (
                  <div className="space-y-1.5 p-2.5" aria-hidden>
                    {[0, 1, 2].map((key) => (
                      <div key={key} className="h-10 animate-pulse rounded-lg bg-muted/40" />
                    ))}
                  </div>
                ) : files.length === 0 ? (
                  <div className="flex flex-col items-center gap-1 px-3 py-6 text-center">
                    <Cloud className="size-6 text-muted-foreground/60" />
                    <p className="text-[11.5px] font-medium text-foreground">
                      {t("لا توجد نسخ في Drive بعد", "No copies in Drive yet")}
                    </p>
                    <p className="text-[10.5px] text-muted-foreground">
                      {t(
                        "اضغط «رفع نسخة الآن» لإنشاء أول نسخة.",
                        "Press “Upload now” to create the first one.",
                      )}
                    </p>
                  </div>
                ) : (
                  <ul className="custom-scrollbar max-h-[340px] divide-y divide-border/40 overflow-y-auto">
                    {files.map((file) => (
                      <DriveFileRow
                        key={file.id}
                        file={file}
                        isNewest={file.id === newestFileId}
                        canManage={canManage}
                        deleting={deletingFileId === file.id}
                        onRestore={openRestore}
                        onDelete={(item) => void handleDeleteFile(item)}
                        isAr={isAr}
                        t={t}
                      />
                    ))}
                  </ul>
                )}
              </div>

              {/* Schedule */}
              <div className="min-w-0 space-y-2.5 rounded-lg border border-border/50 p-2.5">
                <SettingsSwitchRow
                  id="gdrive-schedule-enabled"
                  label={t("رفع تلقائي إلى Drive", "Automatic Drive uploads")}
                  hint={t(
                    "نسخة مشفّرة كاملة حسب الموعد أدناه.",
                    "A full encrypted copy on the schedule below.",
                  )}
                  icon={<CalendarClock />}
                  tone={enabled ? "success" : "neutral"}
                  checked={enabled}
                  disabled={!canChange}
                  onChange={setEnabled}
                />
                <div className={cn("space-y-2.5 transition-opacity", !enabled && "opacity-55")}>
                  <div>
                    <FieldLabel>{t("التكرار", "Frequency")}</FieldLabel>
                    <div role="radiogroup" className="grid grid-cols-3 gap-1.5">
                      {FREQUENCIES.map((item) => (
                        <ChoiceChip
                          key={item.value}
                          active={frequency === item.value}
                          disabled={!canChange}
                          onClick={() => setFrequency(item.value)}
                        >
                          {isAr ? item.ar : item.en}
                        </ChoiceChip>
                      ))}
                    </div>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div>
                      <FieldLabel>
                        {frequency === "twice_daily"
                          ? t("الموعد الأول", "First run")
                          : t("الوقت", "Time")}
                      </FieldLabel>
                      <Input
                        type="time"
                        dir="ltr"
                        value={executionTime}
                        disabled={!canChange}
                        onChange={(event) =>
                          event.target.value && setExecutionTime(event.target.value)
                        }
                        className="h-9 text-center font-mono"
                      />
                    </div>
                    <div>
                      <FieldLabel>{t("المنطقة الزمنية", "Timezone")}</FieldLabel>
                      <select
                        value={timezone}
                        disabled={!canChange}
                        onChange={(event) => setTimezone(event.target.value)}
                        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40 disabled:opacity-60"
                      >
                        {TIMEZONE_OPTIONS.some((option) => option.value === timezone) ? null : (
                          <option value={timezone}>{timezone}</option>
                        )}
                        {TIMEZONE_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {isAr ? option.ar : option.en}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {frequency === "weekly" ? (
                    <div>
                      <FieldLabel>{t("اليوم", "Day")}</FieldLabel>
                      <div role="radiogroup" className="grid grid-cols-7 gap-1">
                        {days.map((day, index) => (
                          <ChoiceChip
                            key={day}
                            active={weeklyDay === index}
                            disabled={!canChange}
                            onClick={() => setWeeklyDay(index)}
                            className="px-0 text-[11px]"
                          >
                            {day}
                          </ChoiceChip>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <div>
                    <FieldLabel
                      hint={t("الأقدم يُحذف من Drive تلقائياً", "Older copies are removed")}
                    >
                      {t("الاحتفاظ", "Keep")}
                    </FieldLabel>
                    <div role="radiogroup" className="grid grid-cols-4 gap-1.5">
                      {RETENTION.map((item) => (
                        <ChoiceChip
                          key={item.value}
                          active={retentionCount === item.value}
                          disabled={!canChange}
                          onClick={() => setRetentionCount(item.value)}
                          className="px-1"
                        >
                          {isAr ? item.ar : item.en}
                        </ChoiceChip>
                      ))}
                    </div>
                  </div>
                  <div>
                    <FieldLabel>{t("مجلد الحفظ في Drive", "Drive folder")}</FieldLabel>
                    <Input
                      value={folderName}
                      onChange={(event) => setFolderName(event.target.value)}
                      disabled={!canChange}
                      placeholder="vortex"
                      className="h-9 text-xs"
                      dir="ltr"
                    />
                  </div>
                </div>
                {scheduleDirty ? (
                  <div className="flex items-center justify-end gap-1.5 border-t border-border/40 pt-2.5">
                    <ActionButton
                      size="sm"
                      tone="ghost"
                      icon={<XCircle />}
                      onClick={discardSchedule}
                    >
                      {t("تراجع", "Discard")}
                    </ActionButton>
                    <ActionButton
                      size="sm"
                      icon={<CalendarClock />}
                      loading={savingSchedule}
                      disabled={!canChange}
                      onClick={() => void handleSaveSchedule()}
                    >
                      {t("حفظ جدولة Drive", "Save Drive schedule")}
                    </ActionButton>
                  </div>
                ) : null}
              </div>
            </div>

            <DriveActivity logs={status?.logs ?? []} isAr={isAr} t={t} />
          </>
        )}
      </SettingsPanel>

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
