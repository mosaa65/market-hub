import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Database,
  Download,
  FolderArchive,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { API_BASE_URL } from "@/lib/api/nest-client";
import { GoogleDriveBackupSection } from "./google-drive-backup-section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface BackupLog {
  id: string;
  actor_name: string;
  action_type: string;
  storage_type: string;
  status: "success" | "failed" | "in_progress" | "pending";
  file_name: string;
  file_size_bytes: number;
  metadata: Record<string, unknown> | null;
  error_message: string | null;
  created_at: string;
}

interface BackupStatusResponse {
  worker: {
    installed: boolean;
    healthy: boolean;
    running: boolean;
    checkedAt: string | null;
  };
  schedule: {
    destination: string;
    frequency: string;
    executionTime: string;
    timezone: string;
    retention: string;
  };
  packages: {
    count: number;
    totalSizeBytes: number;
  };
  logs: BackupLog[];
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 MB";
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function formatDate(value: string | null, locale: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

export function BackupStatusDashboard() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const locale = isAr ? "ar-YE" : "en";
  const { hasRole } = useAuth();
  const canManage = hasRole("owner") || hasRole("manager");

  const [status, setStatus] = useState<BackupStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      if (!token) throw new Error(isAr ? "يرجى تسجيل الدخول أولاً" : "Please sign in first");

      const response = await fetch(`${API_BASE_URL.replace(/\/$/, "")}/reports/backup-status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body?.error?.message || body?.message || "فشل تحميل حالة النسخ");
      }
      setStatus(body.status as BackupStatusResponse);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "فشل تحميل حالة النسخ");
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const latest = status?.logs[0] ?? null;

  const downloadPackage = async (fileName: string) => {
    try {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      if (!token) throw new Error(isAr ? "يرجى تسجيل الدخول أولاً" : "Please sign in first");

      const response = await fetch(
        `${API_BASE_URL.replace(/\/$/, "")}/reports/backup-download/${encodeURIComponent(fileName)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body?.error?.message || body?.message || "تعذر تنزيل النسخة");
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تنزيل النسخة");
    }
  };

  return (
    <div className="lg:col-span-2 space-y-6">
      <GoogleDriveBackupSection />

      <Card className="rounded-3xl border-border/80 shadow-sm">
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-3 text-base">
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary" />
              {isAr ? "مركز النسخ الاحتياطي" : "Backup Center"}
            </span>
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
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          {error && (
            <div className="flex items-start gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading && !status ? (
            <div className="rounded-2xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              {isAr ? "جارٍ تحميل حالة النسخ من الخادم…" : "Loading server backup status…"}
            </div>
          ) : status ? (
            <>
              <div className="grid gap-3 md:grid-cols-4">
                <div className="rounded-2xl border border-border/70 bg-surface/70 p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                    <Server className="h-4 w-4" />
                    {isAr ? "عامل النسخ" : "Backup worker"}
                  </div>
                  <Badge
                    variant="outline"
                    className={
                      status.worker.healthy
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600"
                        : "border-amber-500/30 bg-amber-500/10 text-amber-700"
                    }
                  >
                    {status.worker.healthy
                      ? isAr
                        ? "متصل وفعّال"
                        : "Healthy"
                      : status.worker.installed
                        ? isAr
                          ? "متوقف عن الاستجابة"
                          : "Not responding"
                        : isAr
                          ? "غير متاح"
                          : "Unavailable"}
                  </Badge>
                  {status.worker.checkedAt && (
                    <div className="mt-2 text-[11px] text-muted-foreground">
                      {formatDate(status.worker.checkedAt, locale)}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-border/70 bg-surface/70 p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                    <Clock3 className="h-4 w-4" />
                    {isAr ? "الجدولة" : "Schedule"}
                  </div>
                  <div className="text-sm font-bold text-foreground">
                    {status.schedule.frequency === "twice_daily"
                      ? isAr
                        ? "مرتين يوميًا"
                        : "Twice daily"
                      : status.schedule.frequency === "weekly"
                        ? isAr
                          ? "أسبوعيًا"
                          : "Weekly"
                        : isAr
                          ? "يوميًا"
                          : "Daily"}
                  </div>
                  <div className="mt-1 text-[11px] text-muted-foreground" dir="ltr">
                    {status.schedule.executionTime} · {status.schedule.timezone}
                  </div>
                </div>

                <div className="rounded-2xl border border-border/70 bg-surface/70 p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                    <FolderArchive className="h-4 w-4" />
                    {isAr ? "حزم المضيف" : "Host packages"}
                  </div>
                  <div className="text-2xl font-black font-mono text-foreground">
                    {status.packages.count}
                  </div>
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {formatBytes(status.packages.totalSizeBytes)}
                  </div>
                </div>

                <div className="rounded-2xl border border-border/70 bg-surface/70 p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                    <Database className="h-4 w-4" />
                    {isAr ? "آخر نتيجة" : "Latest result"}
                  </div>
                  {latest ? (
                    <>
                      <Badge
                        variant="outline"
                        className={
                          latest.status === "success"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600"
                            : "border-rose-500/30 bg-rose-500/10 text-rose-600"
                        }
                      >
                        {latest.status === "success"
                          ? isAr
                            ? "نجحت"
                            : "Success"
                          : latest.status === "failed"
                            ? isAr
                              ? "فشلت"
                              : "Failed"
                            : latest.status}
                      </Badge>
                      <div className="mt-2 text-[11px] text-muted-foreground">
                        {formatDate(latest.created_at, locale)}
                      </div>
                    </>
                  ) : (
                    <div className="text-xs text-muted-foreground">
                      {isAr ? "لا توجد نسخة مسجلة" : "No backups recorded"}
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-border/70">
                <div className="flex items-center justify-between border-b border-border/60 px-4 py-3">
                  <div className="text-xs font-bold text-foreground">
                    {isAr ? "سجل التشغيل" : "Operation log"}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {status.logs.length} {isAr ? "سجل" : "records"}
                  </div>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{isAr ? "الوقت" : "Time"}</TableHead>
                      <TableHead>{isAr ? "الاسم" : "Name"}</TableHead>
                      <TableHead>{isAr ? "الحجم" : "Size"}</TableHead>
                      <TableHead>{isAr ? "الحالة" : "Status"}</TableHead>
                      <TableHead className="text-center">{isAr ? "تنزيل" : "Download"}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {status.logs.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={5}
                          className="py-8 text-center text-xs text-muted-foreground"
                        >
                          {isAr ? "لا توجد عمليات مسجلة بعد" : "No operations recorded yet"}
                        </TableCell>
                      </TableRow>
                    ) : (
                      status.logs.slice(0, 20).map((log) => (
                        <TableRow key={log.id}>
                          <TableCell className="text-xs text-muted-foreground">
                            {formatDate(log.created_at, locale)}
                          </TableCell>
                          <TableCell
                            className="max-w-72 truncate font-mono text-xs"
                            dir="ltr"
                            title={log.file_name}
                          >
                            {log.file_name}
                          </TableCell>
                          <TableCell className="text-xs font-mono">
                            {formatBytes(log.file_size_bytes)}
                          </TableCell>
                          <TableCell>
                            {log.status === "success" ? (
                              <span className="flex items-center gap-1 text-xs font-semibold text-emerald-600">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {isAr ? "نجحت" : "Success"}
                              </span>
                            ) : (
                              <span className="flex items-center gap-1 text-xs font-semibold text-rose-600">
                                <AlertCircle className="h-3.5 w-3.5" />
                                {isAr ? "فشلت" : "Failed"}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-center">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0"
                              disabled={!canManage || log.status !== "success"}
                              title={isAr ? "تنزيل النسخة" : "Download backup"}
                              onClick={() => void downloadPackage(log.file_name)}
                            >
                              <Download className="h-4 w-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>

              <div className="flex items-center justify-between rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
                <div className="max-w-xl text-xs leading-relaxed text-muted-foreground">
                  {isAr
                    ? "الاستعادة على قاعدة الإنتاج معطلة من واجهة التطبيق. يمكن تنفيذ استعادة تجريبية عبر CLI على قاعدة staging بعد التحقق من النسخة."
                    : "Production restore is disabled in the application. A verified staging restore can be run through the restore CLI."}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canManage}
                  className="shrink-0 gap-1.5 rounded-xl"
                >
                  <RotateCcw className="h-4 w-4" />
                  {isAr ? "الاستعادة غير متاحة" : "Restore unavailable"}
                </Button>
              </div>
            </>
          ) : null}
        </CardContent>
      </Card>

    </div>
  );
}
