import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  BellRing,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Cloud,
  Copy,
  Database,
  Download,
  FileArchive,
  FolderArchive,
  HardDrive,
  History,
  Info,
  KeyRound,
  ListChecks,
  LoaderCircle,
  Lock,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Terminal,
  Trash2,
  User,
  X,
  XCircle,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/sonner";
import { confirmAction } from "@/components/ui/confirm-host";
import { ActionButton } from "@/components/ui/action-button";
import { SearchInput } from "@/components/ui/search-input";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "@/components/ui/modal";
import { QuantityInput } from "@/components/ui/quantity-input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SettingsPanel,
  SettingsSaveBar,
  SettingsStat,
  SettingsSwitchRow,
  toneClass,
  type SettingsTone,
} from "@/components/settings/settings-blocks";
import {
  BACKUP_STEPS,
  PHASE_LABELS,
  START_WORKER_COMMAND,
  TIMEZONE_OPTIONS,
  WEEKDAYS_AR,
  WEEKDAYS_EN,
  computeProtectionState,
  describeSchedule,
  formatBytes,
  formatClock,
  formatDuration,
  formatRelative,
  isWorkerOnline,
  latestSuccess,
  packageDateFromName,
  packageSequence,
  settingsEqual,
  settingsFromWorker,
  stagingRestoreCommand,
  stepIndexForPhase,
  suggestedStaleHours,
  upcomingRuns,
  workerApplied,
  type BackupDestination,
  type BackupFrequency,
  type BackupJobRow,
  type BackupLogRow,
  type BackupSettingsRow,
  type BackupWorkerStatus,
  type ProtectionState,
} from "@/lib/backup/control-plane";
import { ChoiceChip, FieldLabel, Pill } from "./backup-primitives";
import { GoogleDrivePanel } from "./backup-google-drive-panel";
import {
  chooseBackupDirectory,
  downloadBackupPackage,
  getBackupDirectoryName,
  saveBackupPackageToDirectory,
  saveBackupPackageToRememberedDirectory,
  useBackupCenter,
  useBackupCenterActions,
} from "@/lib/backup/use-backup-center";

interface BackupSectionProps {
  canEdit: boolean;
  lang: string;
}

type T = (ar: string, en: string) => string;
const PENDING_USB_BACKUP_JOB_KEY = "vortex.backup.pending-usb-job";

/* -------------------------------------------------------------------------- */
/*                                 Primitives                                 */
/* -------------------------------------------------------------------------- */

function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

async function copyText(value: string, t: T) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(t("تم النسخ", "Copied"));
  } catch {
    toast.error(t("تعذر النسخ إلى الحافظة", "Could not copy to clipboard"));
  }
}

function CodeBlock({ value, t }: { value: string; t: T }) {
  return (
    <div className="group relative overflow-hidden rounded-lg border border-border/60 bg-muted/40">
      <pre
        dir="ltr"
        className="custom-scrollbar max-h-40 overflow-auto whitespace-pre p-2.5 pe-10 text-start font-mono text-[10.5px] leading-5 text-foreground/90"
      >
        {value}
      </pre>
      <button
        type="button"
        onClick={() => void copyText(value, t)}
        className="absolute end-1.5 top-1.5 grid size-7 place-items-center rounded-md border border-border/60 bg-card text-muted-foreground shadow-sm transition-colors hover:text-primary"
        aria-label={t("نسخ الأمر", "Copy command")}
        title={t("نسخ الأمر", "Copy command")}
      >
        <Copy className="size-3.5" />
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               Protection hero                              */
/* -------------------------------------------------------------------------- */

function protectionCopy(
  state: ProtectionState,
  status: BackupWorkerStatus | null,
  staleHours: number,
  isAr: boolean,
  now: number,
): { title: string; body: string; icon: ReactNode } {
  const since = formatRelative(state.lastSuccessAt, isAr, now);
  switch (state.level) {
    case "running":
      return {
        title: isAr ? "جارٍ إنشاء نسخة احتياطية الآن" : "A backup is being written now",
        body: isAr
          ? "يمكنك متابعة العمل بشكل طبيعي — العامل ينسخ على الخادم دون التأثير على الشاشات."
          : "Keep working — the worker runs on the server without blocking the app.",
        icon: <LoaderCircle className="animate-spin" />,
      };
    case "protected":
      return {
        title: isAr ? "بياناتك محمية" : "Your data is protected",
        body: isAr
          ? `آخر نسخة ناجحة ${since}، مشفّرة ومتحقق من بصمتها.`
          : `Last successful backup ${since}, encrypted and checksum-verified.`,
        icon: <ShieldCheck />,
      };
    case "stale":
      return {
        title: isAr ? "النسخ متأخر عن موعده" : "Backups are overdue",
        body: isAr
          ? `آخر نسخة ناجحة ${since} — أقدم من حد التنبيه (${staleHours} ساعة). نفّذ نسخة الآن وراجع الجدولة.`
          : `Last success ${since} — older than the ${staleHours}h threshold. Run one now and review the schedule.`,
        icon: <ShieldAlert />,
      };
    case "failing":
      return {
        title: isAr ? "فشلت آخر محاولة نسخ" : "The last backup attempt failed",
        body: isAr
          ? `آخر نسخة ناجحة ${since}. راجع سبب الفشل في السجل ثم أعد المحاولة.`
          : `Last success ${since}. Check the failure in the history, then retry.`,
        icon: <ShieldAlert />,
      };
    case "never":
      return {
        title: isAr ? "لا توجد نسخة ناجحة بعد" : "No successful backup yet",
        body: isAr
          ? "العامل متصل وجاهز. أنشئ أول نسخة الآن ليصبح النظام محمياً."
          : "The worker is online. Create the first backup now to protect the system.",
        icon: <ShieldQuestion />,
      };
    case "offline":
      return {
        title: isAr ? "عامل النسخ غير متصل" : "The backup worker is offline",
        body: isAr
          ? `آخر إشارة من الحاوية ${formatRelative(status?.checked_at, isAr, now)}. لن تُنفَّذ نسخ تلقائية حتى يعود — شغّل الحاوية من جديد.`
          : `Last heartbeat ${formatRelative(status?.checked_at, isAr, now)}. No automatic backups until it is back — restart the container.`,
        icon: <ShieldAlert />,
      };
    default:
      return {
        title: isAr ? "عامل النسخ لم يتصل بعد" : "The backup worker has not connected yet",
        body: isAr
          ? "شغّل حاوية backup-worker على الخادم وستظهر حالتها هنا خلال ثوانٍ."
          : "Start the backup-worker container and its status appears here within seconds.",
        icon: <Server />,
      };
  }
}

const HERO_TONE: Record<ProtectionState["tone"], string> = {
  success: "from-emerald-500/10 via-card to-card border-emerald-500/25",
  warning: "from-amber-500/10 via-card to-card border-amber-500/30",
  danger: "from-rose-500/10 via-card to-card border-rose-500/30",
  info: "from-sky-500/10 via-card to-card border-sky-500/30",
  neutral: "from-muted/60 via-card to-card border-border/60",
};

const HERO_ICON_TONE: Record<ProtectionState["tone"], string> = {
  success: "bg-emerald-500 text-white shadow-emerald-500/30",
  warning: "bg-amber-500 text-white shadow-amber-500/30",
  danger: "bg-rose-500 text-white shadow-rose-500/30",
  info: "bg-sky-500 text-white shadow-sky-500/30",
  neutral: "bg-muted text-muted-foreground shadow-transparent",
};

function PhaseStepper({
  status,
  job,
  isAr,
  now,
}: {
  status: BackupWorkerStatus | null;
  job: BackupJobRow | null;
  isAr: boolean;
  now: number;
}) {
  const phase = status?.running ? status.phase : (job?.phase ?? null);
  const current = stepIndexForPhase(phase);
  const startedAt = job?.started_at ?? status?.phase_started_at ?? null;
  const queued = job?.status === "queued";

  return (
    <div className="space-y-2 rounded-xl border border-border/60 bg-card/80 p-2.5">
      <div className="flex items-center gap-2 text-[11px]">
        <LoaderCircle className="size-3.5 animate-spin text-primary" />
        <span className="font-semibold text-foreground">
          {queued
            ? isAr
              ? "بانتظار العامل لاستلام الطلب…"
              : "Waiting for the worker to pick up the request…"
            : phase
              ? PHASE_LABELS[phase][isAr ? "ar" : "en"]
              : isAr
                ? "جارٍ التنفيذ…"
                : "Running…"}
        </span>
        {startedAt && !queued ? (
          <span className="ms-auto font-mono tabular-nums text-muted-foreground" dir="ltr">
            {formatDuration(now - Date.parse(startedAt), isAr)}
          </span>
        ) : null}
      </div>
      <ol className="grid grid-cols-5 gap-1">
        {BACKUP_STEPS.map((step, index) => {
          const done = current > index;
          const active = current === index;
          return (
            <li key={step.key} className="min-w-0">
              <div
                className={cn(
                  "h-1.5 rounded-full transition-all",
                  done ? "bg-primary" : active ? "animate-pulse bg-primary/60" : "bg-muted",
                )}
              />
              <span
                className={cn(
                  "mt-1 block truncate text-center text-[10px]",
                  done || active ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
              >
                {isAr ? step.ar : step.en}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ProtectionHero({
  state,
  status,
  settings,
  activeJob,
  canOperate,
  requesting,
  onBackupNow,
  onCancel,
  isAr,
  now,
}: {
  state: ProtectionState;
  status: BackupWorkerStatus | null;
  settings: BackupSettingsRow;
  activeJob: BackupJobRow | null;
  canOperate: boolean;
  requesting: boolean;
  onBackupNow: () => void;
  onCancel: (job: BackupJobRow) => void;
  isAr: boolean;
  now: number;
}) {
  const copy = protectionCopy(state, status, settings.stale_after_hours, isAr, now);
  const busy = Boolean(activeJob) || state.level === "running";
  const nextRun = status?.next_run_at ?? null;

  return (
    <section
      className={cn(
        "relative overflow-hidden rounded-2xl border bg-gradient-to-l p-3 shadow-sm sm:p-4 rtl:bg-gradient-to-r",
        HERO_TONE[state.tone],
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <span
          className={cn(
            "grid size-12 shrink-0 place-items-center rounded-2xl shadow-lg [&_svg]:size-6",
            HERO_ICON_TONE[state.tone],
          )}
        >
          {copy.icon}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-bold leading-6 text-foreground">{copy.title}</h3>
          <p className="text-xs leading-5 text-muted-foreground">{copy.body}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Pill tone={settings.schedule_enabled ? "primary" : "neutral"}>
              <CalendarClock />
              {describeSchedule(settings, isAr)}
            </Pill>
            {nextRun && settings.schedule_enabled ? (
              <Pill tone="neutral">
                <Clock3 />
                {isAr ? "القادمة" : "Next"} {formatRelative(nextRun, isAr, now)}
              </Pill>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {activeJob?.status === "queued" ? (
            <ActionButton
              type="button"
              size="sm"
              tone="outline"
              icon={<X />}
              onClick={() => onCancel(activeJob)}
              disabled={!canOperate}
            >
              {isAr ? "إلغاء الطلب" : "Cancel request"}
            </ActionButton>
          ) : null}
          <ActionButton
            type="button"
            size="md"
            icon={<Play />}
            loading={requesting || busy}
            disabled={!canOperate || busy || requesting || state.level === "setup"}
            onClick={onBackupNow}
          >
            {busy ? (isAr ? "جارٍ النسخ…" : "Backing up…") : isAr ? "نسخ الآن" : "Back up now"}
          </ActionButton>
        </div>
      </div>
      {busy ? (
        <div className="mt-3">
          <PhaseStepper status={status} job={activeJob} isAr={isAr} now={now} />
        </div>
      ) : null}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                               Package history                              */
/* -------------------------------------------------------------------------- */

type HistoryFilter = "all" | "available" | "failed" | "deleted";

function isDeleted(log: BackupLogRow) {
  return Boolean(log.metadata?.deleted_at);
}

function DestinationBadges({ log, isAr }: { log: BackupLogRow; isAr: boolean }) {
  const destinations = log.metadata?.destinations ?? {};
  const entries = Object.entries(destinations);
  if (!entries.length) return null;
  return (
    <span className="inline-flex items-center gap-1">
      {entries.map(([key, value]) => (
        <span
          key={key}
          title={value.error || value.location || key}
          className={cn(
            "inline-flex h-5 items-center gap-1 rounded-md border px-1.5 text-[10px] [&_svg]:size-3",
            value.skipped || value.ok
              ? "border-border/60 bg-muted/40 text-muted-foreground"
              : "border-rose-500/30 bg-rose-500/10 text-rose-600",
          )}
        >
          {key === "storage" ? <Cloud /> : <HardDrive />}
          {key === "storage"
            ? isAr
              ? "سحابي"
              : "Cloud"
            : key.startsWith("filesystem_")
              ? isAr
                ? "قرص " + key.slice("filesystem_".length) + (value.skipped ? " · غير متاح" : "")
                : "Disk " +
                  key.slice("filesystem_".length) +
                  (value.skipped ? " · unavailable" : "")
              : isAr
                ? value.skipped
                  ? "القرص غير متاح"
                  : "الجهاز"
                : value.skipped
                  ? "Disk unavailable"
                  : "Disk"}
        </span>
      ))}
    </span>
  );
}

function BackupRow({
  log,
  isNewest,
  pendingJob,
  canOperate,
  canDelete,
  onVerify,
  onDelete,
  onRestore,
  canRestore,
  restoreReady,
  isAr,
  t,
  now,
}: {
  log: BackupLogRow;
  isNewest: boolean;
  pendingJob: BackupJobRow | null;
  canOperate: boolean;
  canDelete: boolean;
  onVerify: (log: BackupLogRow) => void;
  onDelete: (log: BackupLogRow) => void;
  onRestore: (log: BackupLogRow, note: string) => Promise<boolean>;
  canRestore: boolean;
  restoreReady: boolean;
  isAr: boolean;
  t: T;
  now: number;
}) {
  const [downloading, setDownloading] = useState(false);
  const [savingToFolder, setSavingToFolder] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreNote, setRestoreNote] = useState("");
  const [restoreConfirmation, setRestoreConfirmation] = useState("");
  const [restoring, setRestoring] = useState(false);
  const deleted = isDeleted(log);
  const failed = log.status === "failed";
  const date = packageDateFromName(log.file_name) ?? new Date(log.created_at);
  const sequence = packageSequence(log.file_name);
  const verifiedAt = log.metadata?.last_verified_at;
  const verifyOk = log.metadata?.last_verify_ok;
  const trigger =
    log.metadata?.trigger ?? (log.action_type === "auto_scheduled" ? "schedule" : "manual");

  const download = async () => {
    setDownloading(true);
    try {
      await downloadBackupPackage(log.file_name);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("تعذر التنزيل", "Download failed"));
    } finally {
      setDownloading(false);
    }
  };

  const saveToFolder = async () => {
    setSavingToFolder(true);
    try {
      await saveBackupPackageToDirectory(log.file_name);
      toast.success(
        t(
          "حُفظ ملف النسخة وبيانات التحقق في المجلد المختار",
          "Backup package and integrity manifest saved to the selected folder",
        ),
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      toast.error(
        error instanceof Error ? error.message : t("تعذر الحفظ في المجلد", "Folder save failed"),
      );
    } finally {
      setSavingToFolder(false);
    }
  };

  const submitRestore = async () => {
    setRestoring(true);
    try {
      const queued = await onRestore(log, restoreNote.trim());
      if (queued) {
        setRestoreOpen(false);
        setRestoreNote("");
        setRestoreConfirmation("");
      }
    } finally {
      setRestoring(false);
    }
  };

  const icon = failed ? (
    <XCircle className="size-4" />
  ) : deleted ? (
    <Trash2 className="size-4" />
  ) : (
    <FileArchive className="size-4" />
  );

  return (
    <li
      className={cn(
        "group flex items-center gap-2.5 px-2.5 py-2 transition-colors hover:bg-muted/30",
        deleted && "opacity-60",
      )}
    >
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-lg",
          failed
            ? "bg-rose-500/10 text-rose-600"
            : deleted
              ? "bg-muted text-muted-foreground"
              : "bg-primary/10 text-primary",
        )}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="truncate text-[12.5px] font-semibold text-foreground">
            {date.toLocaleString(isAr ? "ar-EG-u-nu-latn" : "en-GB", {
              weekday: "short",
              day: "2-digit",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
          {sequence ? (
            <span className="font-mono text-[10px] text-muted-foreground" dir="ltr">
              {sequence}
            </span>
          ) : null}
          {isNewest && !failed && !deleted ? (
            <Pill tone="success">{t("الأحدث", "Latest")}</Pill>
          ) : null}
          {failed ? <Pill tone="danger">{t("فشلت", "Failed")}</Pill> : null}
          {deleted ? (
            <Pill tone="neutral">
              {log.metadata?.deleted_reason === "retention"
                ? t("حُذفت بالاحتفاظ", "Pruned")
                : t("محذوفة", "Deleted")}
            </Pill>
          ) : null}
          {!failed && !deleted && verifiedAt ? (
            <Pill tone={verifyOk ? "success" : "danger"}>
              {verifyOk ? <ShieldCheck /> : <ShieldAlert />}
              {verifyOk ? t("سليمة", "Verified") : t("فشل الفحص", "Check failed")}
            </Pill>
          ) : null}
          {pendingJob ? (
            <Pill tone="info">
              <LoaderCircle className="animate-spin" />
              {pendingJob.kind === "verify"
                ? t("قيد الفحص", "Verifying")
                : pendingJob.kind === "restore_staging"
                  ? t("قيد الاستعادة المرحلية", "Staging restore queued")
                  : t("قيد الحذف", "Deleting")}
            </Pill>
          ) : null}
        </div>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            {trigger === "schedule" ? (
              <CalendarClock className="size-3" />
            ) : (
              <User className="size-3" />
            )}
            {trigger === "schedule"
              ? t("تلقائية", "Scheduled")
              : log.actor_name || t("يدوية", "Manual")}
          </span>
          {!failed ? (
            <span className="tabular-nums">{formatBytes(log.file_size_bytes, isAr)}</span>
          ) : null}
          {log.metadata?.storage_object_count ? (
            <span>
              {log.metadata.storage_object_count.toLocaleString("en-US")} {t("ملف", "files")}
            </span>
          ) : null}
          <DestinationBadges log={log} isAr={isAr} />
          {failed && log.error_message ? (
            <span className="max-w-full truncate text-rose-600" title={log.error_message}>
              {log.error_message}
            </span>
          ) : null}
          {!failed && !log.metadata?.trigger ? null : (
            <span className="hidden sm:inline">· {formatRelative(log.created_at, isAr, now)}</span>
          )}
        </div>
      </div>

      {!failed && !deleted ? (
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void download()}
            disabled={!canOperate || downloading}
            className="grid size-8 place-items-center rounded-lg border border-border/60 bg-card text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50"
            title={t("تنزيل الحزمة المشفرة", "Download encrypted package")}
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
                <MoreHorizontal className="size-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem
                disabled={!canOperate || Boolean(pendingJob)}
                onSelect={() => onVerify(log)}
              >
                <ListChecks className="me-2 size-4" />
                {t("فحص السلامة", "Verify integrity")}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!canOperate || savingToFolder || Boolean(pendingJob)}
                onSelect={() => void saveToFolder()}
              >
                {savingToFolder ? (
                  <LoaderCircle className="me-2 size-4 animate-spin" />
                ) : (
                  <FolderArchive className="me-2 size-4" />
                )}
                {t("حفظ إلى مجلد أو فلاشة", "Save to folder or USB drive")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void copyText(log.file_name, t)}>
                <Copy className="me-2 size-4" />
                {t("نسخ اسم الملف", "Copy file name")}
              </DropdownMenuItem>
              {log.metadata?.sha256 ? (
                <DropdownMenuItem onSelect={() => void copyText(log.metadata?.sha256 ?? "", t)}>
                  <KeyRound className="me-2 size-4" />
                  {t("نسخ بصمة SHA-256", "Copy SHA-256")}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                onSelect={() => void copyText(stagingRestoreCommand(log.file_name), t)}
              >
                <Terminal className="me-2 size-4" />
                {t("نسخ أمر الاستعادة التجريبية", "Copy staging-restore command")}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!canRestore || !restoreReady || Boolean(pendingJob)}
                onSelect={() => setRestoreOpen(true)}
                title={
                  !canRestore
                    ? t("هذه العملية متاحة للمالك فقط", "Only the owner can request this")
                    : !restoreReady
                      ? t(
                          "إعداد RESTORE_ADMIN_DATABASE_URL غير موجود في عامل النسخ",
                          "RESTORE_ADMIN_DATABASE_URL is not configured for the worker",
                        )
                      : undefined
                }
              >
                <RotateCcw className="me-2 size-4" />
                {t("استعادة إلى قاعدة معزولة", "Restore to isolated database")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!canDelete || isNewest || Boolean(pendingJob)}
                onSelect={() => onDelete(log)}
                className="text-rose-600 focus:text-rose-600"
              >
                <Trash2 className="me-2 size-4" />
                {isNewest
                  ? t("لا يمكن حذف الأحدث", "Latest cannot be deleted")
                  : t("حذف النسخة", "Delete package")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
      <Modal
        open={restoreOpen}
        onClose={() => {
          if (!restoring) setRestoreOpen(false);
        }}
        title={t("استعادة نسخة إلى قاعدة معزولة", "Restore backup to an isolated database")}
        description={t(
          "ينشئ النظام قاعدة جديدة للفحص ولا يستبدل قاعدة الإنتاج.",
          "This creates a new database for review and does not replace the production database.",
        )}
        size="sm"
        dismissible={!restoring}
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setRestoreOpen(false)}
              disabled={restoring}
              className="rounded-lg border border-border px-3 py-2 text-xs font-medium text-foreground disabled:opacity-50"
            >
              {t("إلغاء", "Cancel")}
            </button>
            <button
              type="button"
              onClick={() => void submitRestore()}
              disabled={
                restoring || !restoreReady || restoreConfirmation.trim().toUpperCase() !== "RESTORE"
              }
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
            >
              {restoring ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : (
                <RotateCcw className="size-3.5" />
              )}
              {t("ابدأ الاستعادة المعزولة", "Start isolated restore")}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-[11.5px] leading-5 text-foreground">
            <p className="font-semibold">{t("قاعدة جديدة فقط", "New database only")}</p>
            <p className="mt-1 text-muted-foreground">
              {t(
                "سيُنشأ اسم قاعدة يبدأ بـ vortex_restore_. الاستعادة لا تكتب فوق الإنتاج. تأكد من توفر مساحة كافية؛ وقد تُنسخ ملفات التخزين إلى حاوية staging إذا كانت مهيأة.",
                "A database named with the vortex_restore_ prefix will be created. Production is not overwritten. Ensure enough disk space; Storage files are copied to a staging bucket only when configured.",
              )}
            </p>
          </div>
          <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
            <span className="block text-[10px] font-semibold text-muted-foreground">
              {t("ملف النسخة", "Backup package")}
            </span>
            <span className="mt-0.5 block break-all font-mono text-[10.5px] text-foreground">
              {log.file_name}
            </span>
          </div>
          <label className="block space-y-1.5">
            <span className="text-[11px] font-semibold text-foreground">
              {t("ملاحظة للعملية (اختيارية)", "Operation note (optional)")}
            </span>
            <Textarea
              value={restoreNote}
              onChange={(event) => setRestoreNote(event.target.value.slice(0, 300))}
              maxLength={300}
              rows={3}
              placeholder={t(
                "سبب الاستعادة أو ما تريد مراجعته…",
                "Why you are restoring or what to review…",
              )}
            />
          </label>
          <div className="rounded-lg border border-border/60 px-3 py-2 text-[10.5px] leading-5 text-muted-foreground">
            {t(
              "لا توجد كلمة مرور افتراضية للاستعادة. فك التشفير يستخدم مفتاح النسخ المحفوظ في إعدادات الخادم، ولا يظهر في الواجهة. اكتب RESTORE لتأكيد إنشاء قاعدة الاختبار.",
              "There is no default restore password. Decryption uses the backup key stored in server configuration and never shown in the UI. Type RESTORE to confirm creation of the staging database.",
            )}
          </div>
          <label className="block space-y-1.5">
            <span className="text-[11px] font-semibold text-foreground">
              {t("تأكيد العملية", "Confirm operation")}
            </span>
            <Input
              value={restoreConfirmation}
              onChange={(event) => setRestoreConfirmation(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
              placeholder="RESTORE"
            />
          </label>
        </div>
      </Modal>
    </li>
  );
}

function BackupHistory({
  logs,
  jobs,
  canOperate,
  canDelete,
  canRestore,
  restoreReady,
  onVerify,
  onDelete,
  onRestore,
  isAr,
  t,
  now,
}: {
  logs: BackupLogRow[];
  jobs: BackupJobRow[];
  canOperate: boolean;
  canDelete: boolean;
  canRestore: boolean;
  restoreReady: boolean;
  onVerify: (log: BackupLogRow) => void;
  onDelete: (log: BackupLogRow) => void;
  onRestore: (log: BackupLogRow, note: string) => Promise<boolean>;
  isAr: boolean;
  t: T;
  now: number;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<HistoryFilter>("available");
  const [limit, setLimit] = useState(12);

  const packages = useMemo(
    () =>
      logs.filter(
        (log) => log.file_name && log.status !== "in_progress" && log.status !== "pending",
      ),
    [logs],
  );
  const newest = latestSuccess(packages.filter((log) => !isDeleted(log)));
  const counts = useMemo(
    () => ({
      all: packages.length,
      available: packages.filter((log) => log.status === "success" && !isDeleted(log)).length,
      failed: packages.filter((log) => log.status === "failed").length,
      deleted: packages.filter(isDeleted).length,
    }),
    [packages],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return packages.filter((log) => {
      if (filter === "available" && (log.status !== "success" || isDeleted(log))) return false;
      if (filter === "failed" && log.status !== "failed") return false;
      if (filter === "deleted" && !isDeleted(log)) return false;
      if (!needle) return true;
      return [log.file_name, log.actor_name, log.error_message ?? "", log.metadata?.sha256 ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [packages, filter, query]);

  const pendingFor = (fileName: string) =>
    jobs.find(
      (job) =>
        job.target_file === fileName && (job.status === "queued" || job.status === "running"),
    ) ?? null;

  const filters: { key: HistoryFilter; ar: string; en: string }[] = [
    { key: "available", ar: "المتاحة", en: "Available" },
    { key: "failed", ar: "الفاشلة", en: "Failed" },
    { key: "deleted", ar: "المحذوفة", en: "Deleted" },
    { key: "all", ar: "الكل", en: "All" },
  ];

  return (
    <SettingsPanel
      icon={<FolderArchive />}
      title={t("النسخ المحفوظة", "Saved backups")}
      description={t(
        "كل حزمة مشفّرة بـ AES-256 وتحمل بصمة SHA-256؛ نزّلها أو افحص سلامتها في أي وقت.",
        "Every package is AES-256 encrypted with a SHA-256 checksum; download or verify it any time.",
      )}
      bodyClassName="p-0"
    >
      <div className="flex flex-col gap-2 border-b border-border/50 p-2.5 sm:flex-row sm:items-center">
        <div role="radiogroup" className="custom-scrollbar flex gap-1 overflow-x-auto">
          {filters.map((item) => (
            <ChoiceChip
              key={item.key}
              active={filter === item.key}
              onClick={() => {
                setFilter(item.key);
                setLimit(12);
              }}
              className="h-7 shrink-0"
            >
              {isAr ? item.ar : item.en}
              <span className="rounded bg-muted px-1 font-mono text-[10px] tabular-nums text-muted-foreground">
                {counts[item.key]}
              </span>
            </ChoiceChip>
          ))}
        </div>
        <SearchInput
          value={query}
          onValueChange={setQuery}
          placeholder={t("ابحث بالاسم أو المنفّذ أو البصمة…", "Search name, actor or checksum…")}
          className="sm:ms-auto sm:w-64"
        />
      </div>
      {visible.length ? (
        <>
          <ul className="divide-y divide-border/40">
            {visible.slice(0, limit).map((log) => (
              <BackupRow
                key={log.id}
                log={log}
                isNewest={newest?.id === log.id}
                pendingJob={pendingFor(log.file_name)}
                canOperate={canOperate}
                canDelete={canDelete}
                canRestore={canRestore}
                restoreReady={restoreReady}
                onVerify={onVerify}
                onDelete={onDelete}
                onRestore={onRestore}
                isAr={isAr}
                t={t}
                now={now}
              />
            ))}
          </ul>
          {visible.length > limit ? (
            <button
              type="button"
              onClick={() => setLimit((value) => value + 20)}
              className="flex w-full items-center justify-center gap-1 border-t border-border/40 py-2 text-[11.5px] font-medium text-primary hover:bg-muted/30"
            >
              <ChevronDown className="size-3.5" />
              {t(`عرض المزيد (${visible.length - limit})`, `Show more (${visible.length - limit})`)}
            </button>
          ) : null}
        </>
      ) : (
        <div className="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
            <FileArchive className="size-5" />
          </span>
          <p className="text-xs font-semibold text-foreground">
            {query
              ? t("لا توجد نتائج مطابقة", "No matching backups")
              : filter === "available"
                ? t("لا توجد نسخ متاحة بعد", "No available backups yet")
                : t("لا شيء هنا", "Nothing here")}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {query
              ? t("جرّب كلمة أخرى أو غيّر الفلتر.", "Try another term or change the filter.")
              : t("ستظهر النسخ هنا فور اكتمالها.", "Backups appear here as soon as they finish.")}
          </p>
        </div>
      )}
    </SettingsPanel>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 Job activity                               */
/* -------------------------------------------------------------------------- */

const JOB_KIND_LABEL: Record<BackupJobRow["kind"], { ar: string; en: string }> = {
  backup: { ar: "نسخة يدوية", en: "Manual backup" },
  verify: { ar: "فحص سلامة", en: "Integrity check" },
  delete: { ar: "حذف نسخة", en: "Delete package" },
  restore_staging: { ar: "استعادة إلى قاعدة معزولة", en: "Restore to isolated database" },
};

const JOB_STATUS: Record<BackupJobRow["status"], { ar: string; en: string; tone: SettingsTone }> = {
  queued: { ar: "بالانتظار", en: "Queued", tone: "info" },
  running: { ar: "قيد التنفيذ", en: "Running", tone: "primary" },
  succeeded: { ar: "تمت", en: "Done", tone: "success" },
  failed: { ar: "فشلت", en: "Failed", tone: "danger" },
  cancelled: { ar: "أُلغيت", en: "Cancelled", tone: "neutral" },
};

function JobsActivity({
  jobs,
  canOperate,
  onCancel,
  isAr,
  t,
  now,
}: {
  jobs: BackupJobRow[];
  canOperate: boolean;
  onCancel: (job: BackupJobRow) => void;
  isAr: boolean;
  t: T;
  now: number;
}) {
  const recent = jobs.slice(0, 8);
  return (
    <SettingsPanel
      icon={<History />}
      title={t("آخر الطلبات", "Recent requests")}
      description={t("ما طلبه الفريق من العامل ونتيجته.", "What the team asked the worker to do.")}
      bodyClassName="p-0"
    >
      {recent.length ? (
        <ul className="divide-y divide-border/40">
          {recent.map((job) => {
            const status = JOB_STATUS[job.status];
            const tables =
              typeof job.result?.table_data_entries === "number"
                ? (job.result.table_data_entries as number)
                : null;
            return (
              <li key={job.id} className="flex items-center gap-2 px-2.5 py-2">
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-foreground">
                      {JOB_KIND_LABEL[job.kind][isAr ? "ar" : "en"]}
                    </span>
                    <Pill tone={status.tone}>
                      {job.status === "running" ? <LoaderCircle className="animate-spin" /> : null}
                      {isAr ? status.ar : status.en}
                    </Pill>
                  </span>
                  <span className="mt-0.5 block truncate text-[10.5px] text-muted-foreground">
                    {job.requested_by_name || t("مستخدم", "User")} ·{" "}
                    {formatRelative(job.requested_at, isAr, now)}
                    {job.kind === "verify" && job.status === "succeeded" && tables !== null
                      ? ` · ${tables} ${t("جدول", "tables")}`
                      : ""}
                    {job.error_message ? ` · ${job.error_message}` : ""}
                  </span>
                </span>
                {job.status === "queued" && canOperate ? (
                  <button
                    type="button"
                    onClick={() => onCancel(job)}
                    className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label={t("إلغاء", "Cancel")}
                    title={t("إلغاء", "Cancel")}
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-3 py-6 text-center text-[11px] text-muted-foreground">
          {t("لم تُرسل طلبات بعد.", "No requests yet.")}
        </p>
      )}
    </SettingsPanel>
  );
}

/* -------------------------------------------------------------------------- */
/*                              Schedule & policy                             */
/* -------------------------------------------------------------------------- */

const FREQUENCIES: { value: BackupFrequency; ar: string; en: string; hint: [string, string] }[] = [
  {
    value: "twice_daily",
    ar: "مرتان يومياً",
    en: "Twice daily",
    hint: ["كل 12 ساعة", "Every 12h"],
  },
  { value: "daily", ar: "يومياً", en: "Daily", hint: ["كل 24 ساعة", "Every 24h"] },
  { value: "weekly", ar: "أسبوعياً", en: "Weekly", hint: ["مرة كل أسبوع", "Once a week"] },
];

const RETENTION_PRESETS: (number | null)[] = [7, 14, 30, 60, null];

const DESTINATIONS: {
  value: BackupDestination;
  icon: ReactNode;
  ar: string;
  en: string;
  hintAr: string;
  hintEn: string;
}[] = [
  {
    value: "both",
    icon: <ShieldCheck />,
    ar: "مجلد الخادم + التخزين الداخلي",
    en: "Server folder + internal storage",
    hintAr: "نسخة في مجلد الخادم وأخرى في تخزين Supabase الداخلي",
    hintEn: "One copy on the server and one in internal Supabase storage",
  },
  {
    value: "filesystem",
    icon: <HardDrive />,
    ar: "مجلد الخادم",
    en: "Server folder",
    hintAr: "سريع، لكنه يضيع إذا تلف الخادم",
    hintEn: "Fast, but lost if the server is lost",
  },
  {
    value: "storage",
    icon: <Cloud />,
    ar: "التخزين الداخلي",
    en: "Internal storage",
    hintAr: "تخزين Supabase الداخلي؛ Google Drive منفصل تماماً",
    hintEn: "Internal Supabase storage; Google Drive is separate",
  },
];

function SchedulePanel({
  draft,
  update,
  disabled,
  isAr,
  t,
}: {
  draft: BackupSettingsRow;
  update: (patch: Partial<BackupSettingsRow>) => void;
  disabled: boolean;
  isAr: boolean;
  t: T;
}) {
  const upcoming = useMemo(() => upcomingRuns(draft, new Date(), 3), [draft]);
  const days = isAr ? WEEKDAYS_AR : WEEKDAYS_EN;

  return (
    <SettingsPanel
      icon={<CalendarClock />}
      title={t("الجدولة التلقائية", "Automatic schedule")}
      description={t(
        "يطبّق العامل التغييرات خلال دقيقة دون إعادة تشغيل الحاوية.",
        "The worker applies changes within a minute — no container restart.",
      )}
    >
      <div className="space-y-3">
        <SettingsSwitchRow
          id="backup-schedule-enabled"
          label={t("تشغيل النسخ التلقائي", "Run automatic backups")}
          hint={t(
            "عند الإيقاف يبقى النسخ اليدوي متاحاً فقط.",
            "When off, only manual backups run.",
          )}
          icon={<RefreshCw />}
          tone={draft.schedule_enabled ? "success" : "neutral"}
          checked={draft.schedule_enabled}
          disabled={disabled}
          onChange={(value) => update({ schedule_enabled: value })}
        />

        <div
          className={cn("space-y-3 transition-opacity", !draft.schedule_enabled && "opacity-55")}
        >
          <div>
            <FieldLabel>{t("التكرار", "Frequency")}</FieldLabel>
            <div role="radiogroup" className="grid grid-cols-3 gap-1.5">
              {FREQUENCIES.map((item) => (
                <ChoiceChip
                  key={item.value}
                  active={draft.frequency === item.value}
                  disabled={disabled}
                  onClick={() =>
                    update({
                      frequency: item.value,
                      stale_after_hours: suggestedStaleHours(item.value),
                    })
                  }
                  className="h-auto flex-col gap-0 py-1.5"
                >
                  <span>{isAr ? item.ar : item.en}</span>
                  <span className="text-[10px] font-normal opacity-75">
                    {isAr ? item.hint[0] : item.hint[1]}
                  </span>
                </ChoiceChip>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel hint={formatClock(draft.execution_time, isAr)}>
                {draft.frequency === "twice_daily"
                  ? t("الموعد الأول", "First run")
                  : t("وقت التنفيذ", "Run time")}
              </FieldLabel>
              <Input
                type="time"
                dir="ltr"
                value={draft.execution_time}
                disabled={disabled}
                onChange={(event) =>
                  event.target.value && update({ execution_time: event.target.value })
                }
                className="h-9 text-center font-mono"
              />
            </div>
            <div>
              <FieldLabel>{t("المنطقة الزمنية", "Timezone")}</FieldLabel>
              <select
                value={draft.timezone}
                disabled={disabled}
                onChange={(event) => update({ timezone: event.target.value })}
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40 disabled:opacity-60"
              >
                {TIMEZONE_OPTIONS.some((option) => option.value === draft.timezone) ? null : (
                  <option value={draft.timezone}>{draft.timezone}</option>
                )}
                {TIMEZONE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {isAr ? option.ar : option.en}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {draft.frequency === "weekly" ? (
            <div>
              <FieldLabel>{t("يوم التنفيذ", "Run day")}</FieldLabel>
              <div role="radiogroup" className="grid grid-cols-7 gap-1">
                {days.map((day, index) => (
                  <ChoiceChip
                    key={day}
                    active={draft.weekly_day === index}
                    disabled={disabled}
                    onClick={() => update({ weekly_day: index })}
                    className="px-0 text-[11px]"
                  >
                    {day}
                  </ChoiceChip>
                ))}
              </div>
            </div>
          ) : null}

          {draft.schedule_enabled && upcoming.length ? (
            <div className="rounded-xl border border-dashed border-border/70 bg-muted/20 p-2.5">
              <p className="mb-1.5 text-[11px] font-semibold text-foreground">
                {t("المواعيد القادمة", "Upcoming runs")}
              </p>
              <ol className="space-y-1">
                {upcoming.map((run, index) => (
                  <li key={run.toISOString()} className="flex items-center gap-2 text-[11.5px]">
                    <span
                      className={cn(
                        "grid size-4 place-items-center rounded-full text-[9px] font-bold",
                        index === 0
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground",
                      )}
                    >
                      {index + 1}
                    </span>
                    <span className="text-foreground">
                      {run.toLocaleString(isAr ? "ar-EG-u-nu-latn" : "en-GB", {
                        timeZone: draft.timezone,
                        weekday: "long",
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    <span className="ms-auto text-[10.5px] text-muted-foreground">
                      {formatRelative(run, isAr)}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </div>
      </div>
    </SettingsPanel>
  );
}

function StoragePolicyPanel({
  draft,
  update,
  disabled,
  status,
  isAr,
  t,
}: {
  draft: BackupSettingsRow;
  update: (patch: Partial<BackupSettingsRow>) => void;
  disabled: boolean;
  status: BackupWorkerStatus | null;
  isAr: boolean;
  t: T;
}) {
  const effective = status?.effective_config ?? {};
  const mountedPaths = Array.isArray(effective.mounted_local_backup_paths)
    ? effective.mounted_local_backup_paths.filter((value): value is string =>
        Boolean(value?.trim()),
      )
    : [];
  const disk = status?.disk_total_bytes
    ? 1 - Number(status.disk_free_bytes || 0) / Number(status.disk_total_bytes)
    : null;
  const custom =
    draft.retention_count !== null && !RETENTION_PRESETS.includes(draft.retention_count);

  return (
    <SettingsPanel
      icon={<Database />}
      title={t("مكان الحفظ والاحتفاظ", "Destination & retention")}
      description={t("أين تُحفظ النسخ وكم نسخة نُبقي.", "Where packages go and how many to keep.")}
    >
      <div className="space-y-3">
        <div role="radiogroup" className="grid gap-1.5">
          {DESTINATIONS.map((item) => {
            const active = draft.destination === item.value;
            return (
              <button
                key={item.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                onClick={() => update({ destination: item.value })}
                className={cn(
                  "flex items-center gap-2.5 rounded-xl border p-2 text-start transition-all disabled:pointer-events-none disabled:opacity-60",
                  active
                    ? "border-primary/50 bg-primary/5 shadow-sm"
                    : "border-border/60 bg-card hover:border-primary/30",
                )}
              >
                <span
                  className={cn(
                    "grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {item.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-foreground">
                    {isAr ? item.ar : item.en}
                  </span>
                  <span className="block text-[10.5px] text-muted-foreground">
                    {isAr ? item.hintAr : item.hintEn}
                  </span>
                </span>
                <span
                  className={cn(
                    "grid size-4 place-items-center rounded-full border",
                    active ? "border-primary bg-primary text-primary-foreground" : "border-border",
                  )}
                >
                  {active ? <Check className="size-3" /> : null}
                </span>
              </button>
            );
          })}
        </div>

        <div className="grid gap-1.5 rounded-xl bg-muted/30 p-2.5 text-[10.5px]">
          <div className="flex items-center gap-2">
            <HardDrive className="size-3.5 text-muted-foreground" />
            <span className="text-muted-foreground">{t("مجلد الجهاز", "Host folder")}</span>
            <span dir="ltr" className="ms-auto truncate font-mono text-foreground">
              {effective.host_path || effective.work_dir || "./backups"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Cloud className="size-3.5 text-muted-foreground" />
            <span className="text-muted-foreground">
              {t("التخزين الداخلي", "Internal storage")}
            </span>
            <span dir="ltr" className="ms-auto truncate font-mono text-foreground">
              {effective.storage_bucket
                ? `${effective.storage_bucket}/${effective.storage_prefix ?? ""}`
                : "—"}
            </span>
          </div>
          {disk !== null ? (
            <div className="pt-1">
              <div className="mb-1 flex items-center justify-between text-muted-foreground">
                <span>{t("مساحة القرص", "Disk usage")}</span>
                <span className="tabular-nums" dir="ltr">
                  {formatBytes(status?.disk_free_bytes, isAr)} {t("متاحة", "free")}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    "h-full rounded-full",
                    disk > 0.9 ? "bg-rose-500" : disk > 0.75 ? "bg-amber-500" : "bg-emerald-500",
                  )}
                  style={{ width: `${Math.round(disk * 100)}%` }}
                />
              </div>
            </div>
          ) : null}
        </div>

        <div className="grid gap-2 rounded-xl border border-border/60 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold">
              {t("أقراص النسخ الإضافية", "Additional backup drives")}
            </span>
          </div>
          {mountedPaths.length ? (
            <ul className="space-y-1.5">
              {mountedPaths.map((hostPath) => {
                const normalize = (value: string) =>
                  value.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
                const selected = (draft.local_backup_paths ?? []).some(
                  (value) => normalize(value) === normalize(hostPath),
                );
                return (
                  <li key={hostPath}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={selected}
                      disabled={disabled}
                      onClick={() =>
                        update({
                          local_backup_paths: selected
                            ? (draft.local_backup_paths ?? []).filter(
                                (value) => normalize(value) !== normalize(hostPath),
                              )
                            : [...(draft.local_backup_paths ?? []), hostPath].slice(0, 3),
                        })
                      }
                      className="flex w-full items-start gap-2 rounded-lg border border-border/60 bg-card px-2.5 py-2 text-start transition-colors hover:border-primary/40 disabled:opacity-60"
                    >
                      <span
                        className={cn(
                          "mt-0.5 grid size-4 shrink-0 place-items-center rounded border",
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border",
                        )}
                      >
                        {selected ? <Check className="size-3" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[11px] font-medium">
                          {t("نسخ إضافي إلى هذا المسار", "Copy to this mounted path")}
                        </span>
                        <span
                          dir="ltr"
                          className="mt-0.5 block break-all text-start font-mono text-[10px] text-muted-foreground"
                        >
                          {hostPath}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="rounded-lg border border-dashed border-border/60 bg-muted/20 p-2.5 text-[10.5px] leading-5 text-muted-foreground">
              {t(
                "لا يوجد قرص إضافي مربوط حاليًا. أضف المسار الكامل إلى BACKUP_ADDITIONAL_PATH_1 أو 2 أو 3 في إعداد Docker ثم أعد إنشاء حاوية backup-worker؛ سيظهر هنا المسار الفعلي بعدها.",
                "No additional drive is mounted. Set its full path in BACKUP_ADDITIONAL_PATH_1, 2 or 3 in Docker settings and recreate backup-worker. The actual mounted path will appear here.",
              )}
            </div>
          )}
          <p className="text-[10px] text-muted-foreground">
            {t(
              "المسار الذي يختاره متصفحك لا يكشف موقعه الكامل ولا يصل إليه العامل داخل Docker؛ لذلك تعرض الشاشة المسارات الفعلية المربوطة فقط. تعذّر قرص إضافي يترك النسخة الأساسية مستمرة.",
              "A browser does not reveal a selected folder's absolute path to the Docker worker. This list shows only real Docker mounts. An unavailable optional drive will be skipped while the primary backup continues.",
            )}
          </p>
        </div>
        <div>
          <FieldLabel
            hint={
              draft.retention_count === null
                ? t("لن يُحذف شيء تلقائياً", "Nothing is pruned")
                : t(
                    `تُحذف الأقدم بعد ${draft.retention_count} نسخة`,
                    `Older than ${draft.retention_count} are pruned`,
                  )
            }
          >
            {t("عدد النسخ المحتفظ بها", "Packages to keep")}
          </FieldLabel>
          <div role="radiogroup" className="flex flex-wrap gap-1.5">
            {RETENTION_PRESETS.map((value) => (
              <ChoiceChip
                key={String(value)}
                active={!custom && draft.retention_count === value}
                disabled={disabled}
                onClick={() => update({ retention_count: value })}
                className="min-w-11"
              >
                {value === null ? t("الكل", "All") : value}
              </ChoiceChip>
            ))}
            <QuantityInput
              decimals={0}
              min={1}
              max={365}
              dir="ltr"
              disabled={disabled}
              placeholder={t("مخصص", "Custom")}
              value={custom ? draft.retention_count : null}
              onValueChange={(value) => {
                if (value !== null && value >= 1) update({ retention_count: Math.floor(value) });
              }}
              className={cn(
                "h-8 w-20 text-center text-xs",
                custom && "border-primary/50 ring-1 ring-primary/30",
              )}
            />
          </div>
          <p className="mt-1.5 text-[10.5px] text-muted-foreground">
            {t(
              "أحدث نسخة ناجحة لا تُحذف أبداً، لا بالاحتفاظ ولا يدوياً.",
              "The latest successful package is never deleted, by retention or by hand.",
            )}
          </p>
        </div>
      </div>
    </SettingsPanel>
  );
}

function AlertsPanel({
  draft,
  update,
  disabled,
  t,
}: {
  draft: BackupSettingsRow;
  update: (patch: Partial<BackupSettingsRow>) => void;
  disabled: boolean;
  t: T;
}) {
  return (
    <SettingsPanel icon={<BellRing />} title={t("التنبيهات", "Alerts")}>
      <div className="space-y-2.5">
        <SettingsSwitchRow
          id="backup-alerts-enabled"
          label={t("تنبيه في مركز الإشعارات", "Alert in the notification centre")}
          hint={t(
            "للمالك والمدير عند توقف العامل أو فشل النسخ أو تأخره.",
            "For owners and managers when the worker stops, fails or falls behind.",
          )}
          icon={<BellRing />}
          tone={draft.alerts_enabled ? "warning" : "neutral"}
          checked={draft.alerts_enabled}
          disabled={disabled}
          onChange={(value) => update({ alerts_enabled: value })}
        />
        <div className={cn("flex items-center gap-2", !draft.alerts_enabled && "opacity-55")}>
          <span className="flex-1 text-[11.5px] text-muted-foreground">
            {t("اعتبر النسخ متأخراً بعد", "Treat backups as overdue after")}
          </span>
          <QuantityInput
            decimals={0}
            min={1}
            max={720}
            dir="ltr"
            disabled={disabled || !draft.alerts_enabled}
            value={draft.stale_after_hours}
            onValueChange={(value) => {
              if (value !== null && value >= 1) update({ stale_after_hours: Math.floor(value) });
            }}
            className="h-8 w-16 text-center text-xs"
          />
          <span className="text-[11.5px] text-muted-foreground">{t("ساعة", "hours")}</span>
        </div>
      </div>
    </SettingsPanel>
  );
}

/* -------------------------------------------------------------------------- */
/*                         Security, restore, readiness                       */
/* -------------------------------------------------------------------------- */

function ReadinessPanel({
  status,
  settings,
  applied,
  online,
  isAr,
  t,
  now,
}: {
  status: BackupWorkerStatus | null;
  settings: BackupSettingsRow | null;
  applied: boolean;
  online: boolean;
  isAr: boolean;
  t: T;
  now: number;
}) {
  const rows: { ok: boolean | null; label: string; detail: string }[] = [
    {
      ok: online,
      label: t("حاوية العامل", "Worker container"),
      detail: online
        ? `${status?.hostname ?? "backup-worker"} · ${formatRelative(status?.checked_at, isAr, now)}`
        : t("لا توجد إشارة حديثة", "No recent heartbeat"),
    },
    {
      ok: settings ? applied : null,
      label: t("تطبيق الإعدادات", "Settings applied"),
      detail: !settings
        ? t("يعمل بإعدادات ملف البيئة", "Running on environment defaults")
        : applied
          ? t("العامل يعمل بآخر ما حفظته", "Worker runs your saved settings")
          : t("بانتظار أن يلتقطها العامل…", "Waiting for the worker to pick them up…"),
    },
    {
      ok: status?.encryption_key_source === "explicit" ? true : status ? false : null,
      label: t("مفتاح التشفير", "Encryption key"),
      detail:
        status?.encryption_key_source === "explicit"
          ? t("مفتاح مستقل AES-256", "Dedicated AES-256 key")
          : t(
              "مشتق من مفتاح الخادم — يُفضَّل مفتاح مستقل",
              "Derived from the server key — set a dedicated one",
            ),
    },
    {
      ok: status?.pg_dump_version ? true : null,
      label: t("أداة التصدير", "Dump tool"),
      detail: status?.pg_dump_version ?? "—",
    },
  ];

  return (
    <SettingsPanel
      icon={<Server />}
      title={t("جاهزية النظام", "System readiness")}
      bodyClassName="p-0"
    >
      <ul className="divide-y divide-border/40">
        {rows.map((row) => (
          <li key={row.label} className="flex items-center gap-2 px-3 py-2">
            <span
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full [&_svg]:size-3",
                row.ok === true
                  ? "bg-emerald-500/15 text-emerald-600"
                  : row.ok === false
                    ? "bg-amber-500/15 text-amber-600"
                    : "bg-muted text-muted-foreground",
              )}
            >
              {row.ok === true ? <Check /> : row.ok === false ? <AlertTriangle /> : <Info />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[11.5px] font-semibold text-foreground">{row.label}</span>
              <span className="block truncate text-[10.5px] text-muted-foreground" dir="auto">
                {row.detail}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </SettingsPanel>
  );
}

function RestorePanel({
  latestFile,
  restoreReady,
  t,
}: {
  latestFile: string | null;
  restoreReady: boolean;
  t: T;
}) {
  const [open, setOpen] = useState(false);
  const steps = [
    t(
      "من سجل النسخ افتح خيارات النسخة المطلوبة واختر استعادة إلى قاعدة معزولة.",
      "In backup history, open the package menu and choose Restore to isolated database.",
    ),
    t(
      "يجب إعداد RESTORE_ADMIN_DATABASE_URL ومفتاح فك التشفير في حاوية عامل النسخ.",
      "RESTORE_ADMIN_DATABASE_URL and the decryption key must be configured for the worker.",
    ),
    t(
      "يتحقق العامل من البصمة والتشفير، ثم ينشئ قاعدة جديدة باسم vortex_restore_.",
      "The worker verifies the checksum and encryption, then creates a new vortex_restore_ database.",
    ),
    t(
      "راجع طلب الاستعادة واسم قاعدة staging في سجل العمليات الأخيرة.",
      "Review the restore request and staging database name in recent activity.",
    ),
  ];
  return (
    <SettingsPanel
      icon={<RotateCcw />}
      title={t("الاستعادة الآمنة", "Safe restore")}
      description={t(
        "الاستعادة من السجل تنشئ قاعدة مستقلة ولا تستبدل بيانات الإنتاج.",
        "Restores from history create an isolated database and never replace production data.",
      )}
    >
      <ol className="space-y-1.5">
        {steps.map((step, index) => (
          <li key={step} className="flex gap-2 text-[11.5px] leading-5 text-muted-foreground">
            <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-primary/10 text-[9.5px] font-bold text-primary">
              {index + 1}
            </span>
            {step}
          </li>
        ))}
      </ol>
      <p
        className={cn(
          "mt-2 rounded-lg border px-2.5 py-2 text-[10.5px] leading-5",
          restoreReady
            ? "border-emerald-500/20 bg-emerald-500/5 text-muted-foreground"
            : "border-amber-500/25 bg-amber-500/5 text-amber-800",
        )}
      >
        {restoreReady
          ? t(
              "الاستعادة المرحلية مهيأة. لا توجد كلمة مرور افتراضية؛ مفتاح التشفير يبقى في إعدادات الخادم.",
              "Staging restore is configured. There is no default password; the encryption key stays in server configuration.",
            )
          : t(
              "الاستعادة غير مهيأة بعد. اضبط RESTORE_ADMIN_DATABASE_URL في ملف البيئة ثم أعد إنشاء عامل النسخ.",
              "Staging restore is not configured. Set RESTORE_ADMIN_DATABASE_URL in the env file and recreate the backup worker.",
            )}
      </p>
      {latestFile ? (
        <div className="mt-2.5">
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="flex items-center gap-1 text-[11.5px] font-semibold text-primary"
          >
            <Terminal className="size-3.5" />
            {open
              ? t("إخفاء الأمر", "Hide command")
              : t("أمر استعادة أحدث نسخة", "Restore command for the latest backup")}
          </button>
          {open ? (
            <div className="mt-1.5">
              <CodeBlock value={stagingRestoreCommand(latestFile)} t={t} />
            </div>
          ) : null}
        </div>
      ) : null}
    </SettingsPanel>
  );
}

function SecurityPanel({ t }: { t: T }) {
  const items: { icon: ReactNode; text: string }[] = [
    {
      icon: <Lock />,
      text: t(
        "كل حزمة مشفّرة AES-256-GCM قبل مغادرة الحاوية.",
        "Each package is AES-256-GCM encrypted before leaving the container.",
      ),
    },
    {
      icon: <KeyRound />,
      text: t(
        "بصمة SHA-256 تُفحص بعد الرفع وعند الاستعادة.",
        "A SHA-256 checksum is checked after upload and at restore.",
      ),
    },
    {
      icon: <Database />,
      text: t(
        "نسخة كاملة: القاعدة والأدوار وملفات التخزين.",
        "Complete: database, roles and storage files.",
      ),
    },
    {
      icon: <ShieldCheck />,
      text: t(
        "قفل يمنع تشغيل نسختين في الوقت نفسه.",
        "A lock prevents two backups running at once.",
      ),
    },
  ];
  return (
    <SettingsPanel icon={<ShieldCheck />} title={t("كيف نحمي نسخك", "How backups are protected")}>
      <ul className="space-y-1.5">
        {items.map((item) => (
          <li key={item.text} className="flex gap-2 text-[11.5px] leading-5 text-muted-foreground">
            <span className="mt-0.5 text-primary [&_svg]:size-3.5">{item.icon}</span>
            {item.text}
          </li>
        ))}
      </ul>
    </SettingsPanel>
  );
}

function SetupCard({ migrationMissing, t }: { migrationMissing: boolean; t: T }) {
  return (
    <section className="rounded-2xl border border-dashed border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <Server className="size-5" />
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <h3 className="text-sm font-bold text-foreground">
              {migrationMissing
                ? t("فعّل لوحة تحكم النسخ أولاً", "Enable the backup control plane first")
                : t("شغّل عامل النسخ الاحتياطي", "Start the backup worker")}
            </h3>
            <p className="text-xs leading-5 text-muted-foreground">
              {migrationMissing
                ? t(
                    "طبّق ترحيل قاعدة البيانات 20261215000001_backup_control_plane.sql، ثم أعد تشغيل حاوية العامل لتتصل بهذه الشاشة.",
                    "Apply migration 20261215000001_backup_control_plane.sql, then restart the worker container so it connects to this screen.",
                  )
                : t(
                    "النسخ يتم في حاوية Docker مستقلة على الخادم. شغّلها بالأمر التالي وستظهر حالتها هنا خلال ثوانٍ.",
                    "Backups run in a separate Docker container. Start it with this command and its status appears here within seconds.",
                  )}
            </p>
          </div>
          <CodeBlock value={START_WORKER_COMMAND} t={t} />
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                                Main section                                */
/* -------------------------------------------------------------------------- */

function SectionSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true">
      <div className="h-24 animate-pulse rounded-2xl bg-muted/60" />
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="h-14 animate-pulse rounded-xl bg-muted/50" />
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="h-80 animate-pulse rounded-xl bg-muted/40" />
        <div className="h-80 animate-pulse rounded-xl bg-muted/40" />
      </div>
    </div>
  );
}

export function BackupSection({ canEdit, lang }: BackupSectionProps) {
  const isAr = lang === "ar";
  const t: T = (ar, en) => (isAr ? ar : en);
  const { hasRole } = useAuth();
  const isOwner = hasRole("owner");
  const canOperate = isOwner || hasRole("manager");
  const canEditSettings = canEdit && isOwner;
  const now = useNow(5_000);

  const query = useBackupCenter();
  const { requestJob, requestRestore, cancelJob, saveSettings, refresh } = useBackupCenterActions();
  const data = query.data;
  const status = data?.status ?? null;
  const logs = useMemo(() => data?.logs ?? [], [data?.logs]);
  const jobs = useMemo(() => data?.jobs ?? [], [data?.jobs]);

  const baseline = useMemo(
    () => data?.settings ?? settingsFromWorker(status),
    [data?.settings, status],
  );
  const baselineKey = JSON.stringify(baseline);
  const [draft, setDraft] = useState<BackupSettingsRow>(baseline);
  const dirty = !settingsEqual(draft, baseline);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const [saveError, setSaveError] = useState<string | null>(null);
  const [backupDirectoryName, setBackupDirectoryName] = useState<string | null>(null);
  const [choosingBackupDirectory, setChoosingBackupDirectory] = useState(false);
  const [pendingUsbJobId, setPendingUsbJobId] = useState<string | null>(null);
  const autoSavingUsbJobId = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getBackupDirectoryName()
      .then((name) => {
        if (!cancelled) setBackupDirectoryName(name);
      })
      .catch(() => undefined);
    try {
      const jobId = window.localStorage.getItem(PENDING_USB_BACKUP_JOB_KEY);
      if (!cancelled && jobId) setPendingUsbJobId(jobId);
    } catch {
      // The backup still runs if browser storage is unavailable.
    }
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!dirtyRef.current) setDraft(JSON.parse(baselineKey) as BackupSettingsRow);
  }, [baselineKey]);

  const update = (patch: Partial<BackupSettingsRow>) =>
    setDraft((current) => ({ ...current, ...patch }));

  const chooseBackupTarget = async () => {
    if (!canOperate) return;
    setChoosingBackupDirectory(true);
    try {
      const name = await chooseBackupDirectory();
      setBackupDirectoryName(name);
      toast.success(
        t(
          `تم اختيار «${name}». ستُنسخ النسخ اليدوية إليه تلقائيًا عند توفره.`,
          `“${name}” selected. Manual backups will be copied there when it is available.`,
        ),
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      toast.error(
        error instanceof Error
          ? error.message
          : t("تعذر اختيار مجلد النسخ", "Could not select the backup folder"),
      );
    } finally {
      setChoosingBackupDirectory(false);
    }
  };

  const protection = computeProtectionState({ status, logs, settings: baseline, now });
  const online = isWorkerOnline(status, now);
  const activeBackupJob =
    jobs.find(
      (job) => job.kind === "backup" && (job.status === "queued" || job.status === "running"),
    ) ?? null;
  const available = logs.filter((log) => log.status === "success" && !log.metadata?.deleted_at);
  const newest = latestSuccess(available);
  const totalBytes =
    status?.package_bytes ??
    available.reduce((sum, log) => sum + Number(log.file_size_bytes || 0), 0);
  const recent = logs.filter((log) => Date.now() - Date.parse(log.created_at) < 30 * 86_400_000);
  const recentDone = recent.filter((log) => log.status === "success" || log.status === "failed");
  const successRate = recentDone.length
    ? Math.round(
        (recentDone.filter((log) => log.status === "success").length / recentDone.length) * 100,
      )
    : null;
  const applied = workerApplied(data?.settings ?? null, status);

  const runJob = async (kind: "backup" | "verify" | "delete", targetFile?: string) => {
    let selectedDirectory = backupDirectoryName;
    if (kind === "backup" && !selectedDirectory) {
      try {
        selectedDirectory = await chooseBackupDirectory();
        setBackupDirectoryName(selectedDirectory);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          toast.warning(
            t(
              "سيستمر النسخ إلى وجهات العامل المعتادة؛ تعذر تهيئة مجلد USB في هذا المتصفح.",
              "The backup will continue to the worker’s usual destinations; a browser folder could not be set up.",
            ),
          );
        }
      }
    }
    try {
      const job = await requestJob.mutateAsync({ kind, targetFile });
      if (kind === "backup" && selectedDirectory) {
        setPendingUsbJobId(job.id);
        try {
          window.localStorage.setItem(PENDING_USB_BACKUP_JOB_KEY, job.id);
        } catch {
          // The current page can still finish the copy without localStorage.
        }
      }
      toast.success(
        kind === "backup"
          ? selectedDirectory
            ? t(
                "بدأ النسخ؛ سيُحفظ المجلد المختار تلقائيًا عند اكتماله.",
                "Backup started; it will be copied to the selected folder when complete.",
              )
            : t("أُرسل طلب النسخ — تابع التقدم في الأعلى", "Backup requested — follow progress above")
          : kind === "verify"
            ? t("بدأ فحص السلامة", "Integrity check queued")
            : t("سيُحذف الملف خلال لحظات", "The package will be deleted shortly"),
      );
      if (!online) {
        toast.warning(
          t(
            "العامل غير متصل؛ سيُنفّذ الطلب حين يعود.",
            "The worker is offline; the request runs when it is back.",
          ),
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("تعذر إرسال الطلب", "Request failed"));
    }
  };

  useEffect(() => {
    if (!pendingUsbJobId || autoSavingUsbJobId.current === pendingUsbJobId) return;
    const job = jobs.find((item) => item.id === pendingUsbJobId);
    if (!job || job.status === "queued" || job.status === "running") return;

    const clearPending = () => {
      try {
        if (window.localStorage.getItem(PENDING_USB_BACKUP_JOB_KEY) === pendingUsbJobId) {
          window.localStorage.removeItem(PENDING_USB_BACKUP_JOB_KEY);
        }
      } catch {
        // Ignore browser storage restrictions after the server backup finished.
      }
      setPendingUsbJobId((current) => (current === pendingUsbJobId ? null : current));
      autoSavingUsbJobId.current = null;
    };

    if (job.status !== "succeeded") {
      clearPending();
      return;
    }

    const fileNameFromResult =
      typeof job.result?.file_name === "string" ? job.result.file_name : null;
    const fileName =
      logs.find((log) => log.id === job.backup_log_id)?.file_name ?? fileNameFromResult;
    if (!fileName) return;

    autoSavingUsbJobId.current = pendingUsbJobId;
    void saveBackupPackageToRememberedDirectory(fileName)
      .then(() => {
        toast.success(
          t("حُفظت النسخة على الوجهة المحددة", "Backup copied to the selected destination"),
        );
      })
      .catch((error) => {
        toast.warning(
          t(
            "اكتملت النسخة في وجهات العامل، لكن مجلد USB غير متاح الآن. أعد توصيله ثم احفظ النسخة من سجل النسخ.",
            "The worker backup completed, but the selected USB folder is unavailable. Reconnect it and save the package from backup history.",
          ),
        );
        if (error instanceof Error) console.warn("USB backup copy skipped:", error.message);
      })
      .finally(clearPending);
  }, [jobs, logs, pendingUsbJobId, t]);

  const runRestore = async (log: BackupLogRow, note: string): Promise<boolean> => {
    if (!isOwner) {
      toast.error(t("الاستعادة متاحة للمالك فقط", "Only the owner can request a restore"));
      return false;
    }
    try {
      await requestRestore.mutateAsync({ targetFile: log.file_name, note: note || null });
      toast.success(
        t(
          "أُرسل الطلب. ستنشأ قاعدة staging جديدة ولن تتغير قاعدة الإنتاج.",
          "Request queued. A new staging database will be created; production is untouched.",
        ),
      );
      if (!online) {
        toast.warning(
          t(
            "العامل غير متصل؛ سينفّذ الطلب عند عودته.",
            "The worker is offline; it will run the request when it returns.",
          ),
        );
      }
      return true;
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("تعذر طلب الاستعادة", "Restore request failed"),
      );
      return false;
    }
  };

  const onDelete = async (log: BackupLogRow) => {
    const ok = await confirmAction({
      title: t("حذف هذه النسخة نهائياً؟", "Delete this backup permanently?"),
      description: t(
        `سيُحذف الملف ${log.file_name} من الجهاز والتخزين السحابي ولا يمكن التراجع.`,
        `${log.file_name} will be removed from disk and cloud storage. This cannot be undone.`,
      ),
      confirmLabel: t("حذف النسخة", "Delete backup"),
      tone: "danger",
    });
    if (ok) await runJob("delete", log.file_name);
  };

  const onCancel = async (job: BackupJobRow) => {
    try {
      await cancelJob.mutateAsync(job.id);
      toast.success(t("أُلغي الطلب", "Request cancelled"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("تعذر الإلغاء", "Could not cancel"));
    }
  };

  const save = async () => {
    setSaveError(null);
    try {
      await saveSettings.mutateAsync(draft);
      toast.success(
        t(
          "حُفظت إعدادات النسخ — سيطبقها العامل خلال دقيقة",
          "Saved — the worker applies them within a minute",
        ),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : t("تعذر الحفظ", "Save failed");
      setSaveError(message);
      toast.error(message);
    }
  };

  // Show the last completed job result once (verify / delete / backup).
  const announced = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const job of jobs) {
      if (job.status !== "succeeded" && job.status !== "failed") continue;
      if (!job.finished_at || Date.now() - Date.parse(job.finished_at) > 60_000) continue;
      if (announced.current.has(job.id)) continue;
      announced.current.add(job.id);
      const label = JOB_KIND_LABEL[job.kind][isAr ? "ar" : "en"];
      if (job.status === "succeeded") toast.success(`${label}: ${isAr ? "تمت بنجاح" : "done"}`);
      else toast.error(`${label}: ${job.error_message ?? (isAr ? "فشلت" : "failed")}`);
    }
  }, [jobs, isAr]);

  const header = (
    <header className="flex flex-wrap items-center gap-2">
      <span className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary">
        <Database className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-bold text-foreground">{t("النسخ الاحتياطي", "Backups")}</h2>
        <p className="text-[11.5px] text-muted-foreground">
          {t(
            "ينفّذ العامل النسخة، ثم تُنسخ النسخة اليدوية إلى مجلد USB المختار إذا كان متاحًا.",
            "The worker creates the backup, then manual backups are copied to the selected USB folder when available.",
          )}
        </p>
      </div>
      <button
        type="button"
        onClick={() => void chooseBackupTarget()}
        disabled={!canOperate || choosingBackupDirectory}
        className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-lg border border-border/60 bg-card px-2.5 text-[11px] font-semibold text-foreground hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-50"
        title={
          backupDirectoryName
            ? t("تغيير مجلد النسخ اليدوية", "Change manual backup folder")
            : t("اختيار مجلد أو فلاشة مرة واحدة", "Choose a folder or USB drive once")
        }
      >
        <FolderArchive className="size-3.5 shrink-0 text-primary" />
        <span className="truncate">
          {choosingBackupDirectory
            ? t("جارٍ الاختيار…", "Choosing…")
            : backupDirectoryName
              ? t(`وجهة النسخ: ${backupDirectoryName}`, `Backup folder: ${backupDirectoryName}`)
              : t("اختيار مجلد أو فلاشة", "Choose folder or USB")}
        </span>
      </button>
      <button
        type="button"
        onClick={() => void refresh()}
        className="grid size-8 place-items-center rounded-lg border border-border/60 bg-card text-muted-foreground hover:text-foreground"
        aria-label={t("تحديث", "Refresh")}
        title={t("تحديث", "Refresh")}
      >
        <RefreshCw className={cn("size-3.5", query.isFetching && "animate-spin")} />
      </button>
    </header>
  );

  if (query.isLoading) {
    return (
      <div className="space-y-3">
        {header}
        <SectionSkeleton />
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="space-y-3">
        {header}
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-700">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="flex-1">
            {(query.error as Error)?.message ??
              t("تعذر تحميل حالة النسخ", "Could not load backup status")}
          </span>
          <ActionButton
            size="sm"
            tone="outline"
            icon={<RefreshCw />}
            onClick={() => void refresh()}
          >
            {t("إعادة المحاولة", "Retry")}
          </ActionButton>
        </div>
      </div>
    );
  }

  if (!data?.controlPlaneReady || !status) {
    return (
      <div className="space-y-3">
        {header}
        <SetupCard migrationMissing={!data?.controlPlaneReady} t={t} />
        <GoogleDrivePanel lang={lang} canEdit={canEdit} />
        {logs.length ? (
          <BackupHistory
            logs={logs}
            jobs={[]}
            canOperate={canOperate}
            canDelete={false}
            canRestore={isOwner}
            restoreReady={status?.effective_config.restore_staging_ready === true}
            onVerify={() => undefined}
            onDelete={() => undefined}
            onRestore={runRestore}
            isAr={isAr}
            t={t}
            now={now}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-3 pb-16">
      {header}

      {!canEditSettings ? (
        <div className="flex items-center gap-2 rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-[11.5px] text-muted-foreground">
          <Lock className="size-3.5 shrink-0" />
          {canOperate
            ? t(
                "يمكنك تنفيذ النسخ وتنزيلها وفحصها؛ تعديل الجدولة وحذف النسخ للمالك فقط.",
                "You can run, download and verify backups; schedule changes and deletion are owner-only.",
              )
            : t("عرض فقط.", "Read-only.")}
        </div>
      ) : null}

      <ProtectionHero
        state={protection}
        status={status}
        settings={baseline}
        activeJob={activeBackupJob}
        canOperate={canOperate}
        requesting={requestJob.isPending && requestJob.variables?.kind === "backup"}
        onBackupNow={() => void runJob("backup")}
        onCancel={(job) => void onCancel(job)}
        isAr={isAr}
        now={now}
      />

      {status.last_error && protection.level === "failing" ? (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/25 bg-rose-500/5 px-3 py-2 text-[11.5px] text-rose-700">
          <XCircle className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 break-words" dir="auto">
            <b>{t("سبب آخر فشل: ", "Last failure: ")}</b>
            {status.last_error}
          </span>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <SettingsStat
          icon={<CheckCircle2 />}
          tone={
            protection.tone === "success"
              ? "success"
              : protection.tone === "danger"
                ? "danger"
                : "warning"
          }
          label={t("آخر نسخة ناجحة", "Last success")}
          value={
            protection.lastSuccessAt ? formatRelative(protection.lastSuccessAt, isAr, now) : "—"
          }
        />
        <SettingsStat
          icon={<Clock3 />}
          tone="primary"
          label={t("النسخة القادمة", "Next scheduled backup")}
          value={
            baseline.schedule_enabled && status.next_run_at
              ? formatRelative(status.next_run_at, isAr, now)
              : t("متوقفة", "Paused")
          }
        />
        <SettingsStat
          icon={<FolderArchive />}
          tone="info"
          label={t(
            `نسخة محفوظة · ${formatBytes(totalBytes, isAr)}`,
            `packages · ${formatBytes(totalBytes, isAr)}`,
          )}
          value={(status.package_count ?? available.length).toLocaleString("en-US")}
        />
        <SettingsStat
          icon={<ShieldCheck />}
          tone={
            successRate === null
              ? "neutral"
              : successRate >= 95
                ? "success"
                : successRate >= 80
                  ? "warning"
                  : "danger"
          }
          label={t("نسبة النجاح · 30 يوماً", "Success rate · 30 days")}
          value={successRate === null ? "—" : `${successRate}%`}
        />
      </div>

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-3">
          <BackupHistory
            logs={logs}
            jobs={jobs}
            canOperate={canOperate}
            canDelete={isOwner}
            canRestore={isOwner}
            restoreReady={status.effective_config.restore_staging_ready === true}
            onVerify={(log) => void runJob("verify", log.file_name)}
            onDelete={(log) => void onDelete(log)}
            onRestore={runRestore}
            isAr={isAr}
            t={t}
            now={now}
          />
          <div className="grid gap-3 xl:grid-cols-2">
            <SchedulePanel
              draft={draft}
              update={update}
              disabled={!canEditSettings}
              isAr={isAr}
              t={t}
            />
            <StoragePolicyPanel
              draft={draft}
              update={update}
              disabled={!canEditSettings}
              status={status}
              isAr={isAr}
              t={t}
            />
          </div>
          <GoogleDrivePanel lang={lang} canEdit={canEdit} />
        </div>

        <aside className="min-w-0 space-y-3 lg:sticky lg:top-3">
          <ReadinessPanel
            status={status}
            settings={data.settings}
            applied={applied}
            online={online}
            isAr={isAr}
            t={t}
            now={now}
          />
          <AlertsPanel draft={draft} update={update} disabled={!canEditSettings} t={t} />
          <JobsActivity
            jobs={jobs}
            canOperate={canOperate}
            onCancel={(job) => void onCancel(job)}
            isAr={isAr}
            t={t}
            now={now}
          />
          <RestorePanel
            latestFile={newest?.file_name ?? null}
            restoreReady={status.effective_config.restore_staging_ready === true}
            t={t}
          />
          <SecurityPanel t={t} />
        </aside>
      </div>

      <SettingsSaveBar
        lang={lang}
        dirty={dirty}
        saving={saveSettings.isPending}
        error={saveError}
        canSave={canEditSettings}
        message={t("تغييرات على جدولة النسخ لم تُحفظ", "Unsaved backup schedule changes")}
        onSave={save}
        onDiscard={() => {
          setDraft(baseline);
          setSaveError(null);
        }}
      />
    </div>
  );
}
