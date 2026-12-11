import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  FileArchive,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import {
  type GoogleDriveFileItem,
  type GoogleDriveInspectResult,
  type GoogleDriveRestoreResult,
  inspectGoogleDriveBackup,
  restoreFromGoogleDriveBackup,
} from "@/lib/backup/google-drive-api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

interface GoogleDriveRestoreDialogProps {
  open: boolean;
  onClose: () => void;
  files: GoogleDriveFileItem[];
  initialFileId?: string | null;
  onRestored?: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 MB";
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function GoogleDriveRestoreDialog({
  open,
  onClose,
  files,
  initialFileId,
  onRestored,
}: GoogleDriveRestoreDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";

  const [step, setStep] = useState<"select" | "inspect" | "done">("select");
  const [selectedFileId, setSelectedFileId] = useState<string>("");
  const [passphrase, setPassphrase] = useState("");
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspection, setInspection] = useState<GoogleDriveInspectResult | null>(null);
  const [createSafetyBackup, setCreateSafetyBackup] = useState(true);
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [restoreResult, setRestoreResult] = useState<GoogleDriveRestoreResult | null>(null);

  const runInspect = useCallback(
    async (fileId: string, pass?: string) => {
      if (!fileId) return;
      setInspecting(true);
      setInspectError(null);
      setStep("inspect");
      try {
        const res = await inspectGoogleDriveBackup(fileId, pass);
        setInspection(res);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : isAr
              ? "تعذر فحص النسخة من Google Drive"
              : "Failed to inspect Google Drive backup";
        setInspectError(msg);
        setInspection(null);
      } finally {
        setInspecting(false);
      }
    },
    [isAr],
  );

  useEffect(() => {
    if (!open) {
      setStep("select");
      setSelectedFileId("");
      setPassphrase("");
      setInspecting(false);
      setInspectError(null);
      setInspection(null);
      setCreateSafetyBackup(true);
      setConfirmPhrase("");
      setRestoring(false);
      setRestoreResult(null);
      return;
    }

    if (initialFileId) {
      setSelectedFileId(initialFileId);
      void runInspect(initialFileId);
    } else if (files.length > 0) {
      setSelectedFileId(files[0].id);
      setStep("select");
    } else {
      setStep("select");
    }
  }, [open, initialFileId, files, runInspect]);

  const isConfirmValid =
    confirmPhrase.trim().toUpperCase() === "RESTORE" || confirmPhrase.trim() === "استعادة";

  const handleExecuteRestore = async () => {
    if (!selectedFileId || !isConfirmValid || restoring) return;
    setRestoring(true);
    try {
      const res = await restoreFromGoogleDriveBackup(selectedFileId, {
        confirmPhrase: confirmPhrase.trim(),
        passphrase: passphrase.trim() || undefined,
        createSafetyBackup,
      });
      setRestoreResult(res);
      setStep("done");
      toast.success(
        isAr
          ? `تمت الاستعادة بنجاح (${res.restoredTables} جدول / ${res.restoredRows.toLocaleString()} صف)`
          : `Restored ${res.restoredTables} tables (${res.restoredRows} rows)`,
      );
      onRestored?.();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : isAr
            ? "فشلت عملية الاستعادة من Google Drive"
            : "Restore from Google Drive failed",
      );
    } finally {
      setRestoring(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && !restoring && onClose()}>
      <DialogContent className="sm:max-w-2xl rounded-3xl border-border/80 bg-surface max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <CloudDownload className="h-5 w-5 text-primary" />
            <span>
              {isAr ? "معالج الاستعادة الآمنة من Google Drive" : "Safe Google Drive Restore Wizard"}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            {isAr
              ? "يتم تنزيل النسخة والتحقق من التشفير والتوقيع الرقمي SHA-256 وأخذ نسخة أمان مسبقة قبل تنفيذ أي تعديل."
              : "Downloads, decrypts, verifies SHA-256 integrity, and creates a pre-restore safety snapshot before restoring."}
          </DialogDescription>
        </DialogHeader>

        {step === "select" && (
          <div className="space-y-4 py-2">
            {files.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                {isAr
                  ? "لا توجد ملفات نسخ احتياطي (.vortexbak) في مجلد Google Drive بعد."
                  : "No .vortexbak backup files found in your Google Drive folder yet."}
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <Label className="text-xs font-semibold">
                    {isAr ? "اختر النسخة الاحتياطية من Google Drive" : "Select a Drive backup"}
                  </Label>
                  <div className="max-h-60 overflow-y-auto space-y-2 rounded-2xl border border-border/70 bg-surface-2/40 p-2.5">
                    {files.map((file) => {
                      const active = selectedFileId === file.id;
                      const isSafety = file.name.startsWith("vortex_prerestore_safety_");
                      return (
                        <button
                          key={file.id}
                          type="button"
                          onClick={() => setSelectedFileId(file.id)}
                          className={`w-full text-start rounded-xl border px-3 py-2.5 transition-all flex items-center justify-between gap-2 ${
                            active
                              ? "border-primary bg-primary/10 shadow-xs"
                              : "border-border/60 bg-surface hover:border-primary/40"
                          }`}
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <FileArchive className="h-3.5 w-3.5 text-primary shrink-0" />
                              <span className="text-xs font-mono font-semibold truncate" dir="ltr">
                                {file.name}
                              </span>
                              {isSafety && (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                >
                                  {isAr ? "نسخة أمان" : "Safety"}
                                </Badge>
                              )}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              {file.createdTime
                                ? new Date(file.createdTime).toLocaleString(isAr ? "ar-YE" : "en", {
                                    dateStyle: "medium",
                                    timeStyle: "short",
                                  })
                                : "—"}
                            </div>
                          </div>
                          <span className="text-[11px] font-mono text-muted-foreground shrink-0">
                            {formatBytes(file.sizeBytes)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs flex items-center gap-1.5 text-muted-foreground">
                    <KeyRound className="h-3.5 w-3.5" />
                    {isAr
                      ? "كلمة مرور فك التشفير (اختياري — اتركه فارغاً للنسخ التلقائية للنظام)"
                      : "Decryption passphrase (optional for server-encrypted backups)"}
                  </Label>
                  <Input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder={
                      isAr ? "اتركه فارغاً للاستخدام التلقائي" : "Leave empty for automatic key"
                    }
                    className="rounded-xl text-xs"
                  />
                </div>
              </>
            )}
          </div>
        )}

        {step === "inspect" && (
          <div className="space-y-4 py-2">
            {inspecting ? (
              <div className="rounded-2xl border border-dashed border-primary/40 bg-primary/5 p-8 text-center space-y-3">
                <Loader2 className="h-8 w-8 animate-spin text-primary mx-auto" />
                <div className="text-xs font-semibold text-foreground">
                  {isAr
                    ? "جارٍ تنزيل النسخة من Google Drive وفحص التشفير وسلامة البيانات…"
                    : "Downloading from Google Drive & verifying checksum…"}
                </div>
              </div>
            ) : inspectError ? (
              <div className="rounded-2xl border border-rose-500/40 bg-rose-500/5 p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-rose-600 dark:text-rose-400">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>{inspectError}</span>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">
                    {isAr ? "كلمة مرور بديلة (إن وُجدت):" : "Optional passphrase:"}
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      type="password"
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      className="rounded-xl text-xs"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="rounded-xl text-xs shrink-0"
                      onClick={() => void runInspect(selectedFileId, passphrase)}
                    >
                      <RefreshCw className="h-3.5 w-3.5 me-1" />
                      {isAr ? "إعادة الفحص" : "Retry"}
                    </Button>
                  </div>
                </div>
              </div>
            ) : inspection ? (
              <>
                <div className="p-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 flex flex-wrap items-center justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <span>
                      {isAr
                        ? "تم التحقق من التوقيع الرقمي SHA-256 وفك تشفير النسخة بنجاح!"
                        : "SHA-256 integrity & decryption verified!"}
                    </span>
                  </div>
                  <Badge
                    variant="outline"
                    className="border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-mono"
                  >
                    {inspection.file.name}
                  </Badge>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs p-3 rounded-2xl bg-surface-2/60 border border-border/60">
                  <div>
                    <span className="text-muted-foreground block">
                      {isAr ? "تاريخ النسخة:" : "Created At:"}
                    </span>
                    <span className="font-semibold text-foreground">
                      {new Date(inspection.metadata.createdAt).toLocaleString(
                        isAr ? "ar-YE" : "en",
                      )}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">
                      {isAr ? "إصدار المخطط / المحرك:" : "Schema / Engine:"}
                    </span>
                    <span className="font-semibold font-mono text-foreground">
                      {inspection.metadata.schemaVersion} ({inspection.metadata.engineVersion})
                    </span>
                  </div>
                </div>

                <div className="p-3 rounded-2xl border border-border/80 bg-surface/80 space-y-2">
                  <div className="text-xs font-bold text-foreground flex items-center justify-between">
                    <span>
                      {isAr
                        ? "توزيع السجلات داخل نسخة Google Drive:"
                        : "Snapshot Records Breakdown:"}
                    </span>
                    <span className="text-primary font-mono">
                      {inspection.categoryStats.totalRecords.toLocaleString()}{" "}
                      {isAr ? "سجل في" : "rows in"} {inspection.categoryStats.totalTables}{" "}
                      {isAr ? "جدول" : "tables"}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                    <div className="p-2 rounded-xl bg-surface-2/60 border border-border/50">
                      <span className="text-muted-foreground">إعدادات وإدارة: </span>
                      <span className="font-bold font-mono">{inspection.categoryStats.core}</span>
                    </div>
                    <div className="p-2 rounded-xl bg-surface-2/60 border border-border/50">
                      <span className="text-muted-foreground">منتجات ومخزون: </span>
                      <span className="font-bold font-mono">
                        {inspection.categoryStats.productsAndStock}
                      </span>
                    </div>
                    <div className="p-2 rounded-xl bg-surface-2/60 border border-border/50">
                      <span className="text-muted-foreground">مبيعات ومشتريات: </span>
                      <span className="font-bold font-mono">
                        {inspection.categoryStats.salesAndPurchases}
                      </span>
                    </div>
                    <div className="p-2 rounded-xl bg-surface-2/60 border border-border/50">
                      <span className="text-muted-foreground">عملاء ومالية: </span>
                      <span className="font-bold font-mono">
                        {inspection.categoryStats.financeAndLedgers}
                      </span>
                    </div>
                    <div className="p-2 rounded-xl bg-surface-2/60 border border-border/50">
                      <span className="text-amber-600 dark:text-amber-400 font-medium">
                        المطاحن:{" "}
                      </span>
                      <span className="font-bold font-mono">
                        {inspection.categoryStats.millingModule}
                      </span>
                    </div>
                    <div className="p-2 rounded-xl bg-surface-2/60 border border-border/50">
                      <span className="text-purple-600 dark:text-purple-400 font-medium">
                        المصروفات:{" "}
                      </span>
                      <span className="font-bold font-mono">
                        {inspection.categoryStats.expenseModule}
                      </span>
                    </div>
                  </div>
                </div>

                {inspection.warnings.length > 0 && (
                  <div className="p-3 rounded-2xl border border-amber-500/30 bg-amber-500/5 text-xs text-amber-700 dark:text-amber-300 space-y-1">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      {isAr ? "تنبيهات توافقية:" : "Compatibility notices:"}
                    </div>
                    {inspection.warnings.map((w, idx) => (
                      <div key={idx}>• {w}</div>
                    ))}
                  </div>
                )}

                <div className="p-3.5 rounded-2xl border border-rose-500/30 bg-rose-500/5 space-y-3">
                  <div className="text-xs font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                    <ShieldAlert className="h-4 w-4" />
                    {isAr
                      ? "تأكيد الاستعادة الذرية لبيانات النظام"
                      : "Confirm Atomic System Restore"}
                  </div>
                  <div className="text-xs text-muted-foreground leading-relaxed">
                    {isAr
                      ? "سيتم استبدال بيانات الجداول الحالية بمحتوى هذه النسخة ضمن معاملة واحدة آمنة (Atomic Transaction) مع الإبقاء على ربط Google Drive وسجلات النسخ. في حال فشل أي خطوة يتم التراجع تلقائياً."
                      : "Live tables will be atomically replaced with this snapshot inside a single transaction while preserving your Google Drive link."}
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-xl bg-surface/80 border border-border/60 p-2.5">
                    <Label htmlFor="gdrive-safety-backup" className="text-xs cursor-pointer">
                      {isAr
                        ? "إنشاء نسخة أمان تلقائية للوضع الحالي في Google Drive قبل الاستعادة (موصى به)"
                        : "Create a pre-restore safety backup on Google Drive first (recommended)"}
                    </Label>
                    <Switch
                      id="gdrive-safety-backup"
                      checked={createSafetyBackup}
                      onCheckedChange={setCreateSafetyBackup}
                      disabled={restoring}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-foreground">
                      {isAr ? "اكتب كلمة RESTORE أو استعادة للمتابعة:" : "Type RESTORE to confirm:"}
                    </Label>
                    <Input
                      value={confirmPhrase}
                      onChange={(e) => setConfirmPhrase(e.target.value)}
                      placeholder="RESTORE"
                      disabled={restoring}
                      className="rounded-xl text-xs font-mono"
                      dir="ltr"
                    />
                  </div>
                </div>
              </>
            ) : null}
          </div>
        )}

        {step === "done" && restoreResult && (
          <div className="space-y-4 py-3">
            <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5 text-center space-y-2">
              <CheckCircle2 className="h-10 w-10 text-emerald-500 mx-auto" />
              <div className="text-sm font-bold text-foreground">
                {isAr
                  ? "تمت استعادة البيانات من Google Drive بنجاح"
                  : "Google Drive Restore Complete"}
              </div>
              <div className="text-xs text-muted-foreground">
                {isAr
                  ? `تمت استعادة ${restoreResult.restoredTables} جدول (${restoreResult.restoredRows.toLocaleString()} صف) من الملف ${restoreResult.fileName}.`
                  : `Restored ${restoreResult.restoredTables} tables (${restoreResult.restoredRows} rows) from ${restoreResult.fileName}.`}
              </div>
              {restoreResult.safetyBackupFileName && (
                <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300 pt-1">
                  {isAr ? "نسخة الأمان المسبقة:" : "Safety backup:"}{" "}
                  {restoreResult.safetyBackupFileName}
                </div>
              )}
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          {step === "select" && (
            <>
              <Button type="button" variant="outline" onClick={onClose} className="rounded-2xl">
                {isAr ? "إلغاء" : "Cancel"}
              </Button>
              <Button
                type="button"
                disabled={!selectedFileId || files.length === 0}
                onClick={() => void runInspect(selectedFileId, passphrase)}
                className="rounded-2xl gap-1.5"
              >
                <CloudDownload className="h-4 w-4" />
                {isAr ? "فحص ومعاينة النسخة" : "Inspect Backup"}
              </Button>
            </>
          )}

          {step === "inspect" && (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={restoring}
                onClick={() => {
                  setInspectError(null);
                  setInspection(null);
                  setStep("select");
                }}
                className="rounded-2xl"
              >
                {isAr ? "رجوع" : "Back"}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={!inspection || !isConfirmValid || restoring || inspecting}
                onClick={() => void handleExecuteRestore()}
                className="rounded-2xl gap-1.5"
              >
                {restoring ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {isAr ? "جارٍ تنفيذ الاستعادة…" : "Restoring…"}
                  </>
                ) : (
                  <>
                    <RotateCcw className="h-4 w-4" />
                    {isAr ? "تنفيذ الاستعادة من Google Drive" : "Restore from Google Drive"}
                  </>
                )}
              </Button>
            </>
          )}

          {step === "done" && (
            <>
              <Button type="button" variant="outline" onClick={onClose} className="rounded-2xl">
                {isAr ? "إغلاق" : "Close"}
              </Button>
              <Button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-2xl gap-1.5"
              >
                <RefreshCw className="h-4 w-4" />
                {isAr ? "تحديث الواجهة لعرض البيانات المستعادة" : "Reload App"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
