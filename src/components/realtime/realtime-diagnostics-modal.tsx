import React, { useState } from "react";
import { useRealtimeStatus, realtimeManager } from "@/domains/realtime";
import { Radio, RefreshCw, Activity, Layers, AlertCircle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export function RealtimeDiagnosticsModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const summary = useRealtimeStatus();
  const [reconciling, setReconciling] = useState(false);

  if (!isOpen) return null;

  const handleReconcileAll = async () => {
    setReconciling(true);
    try {
      await realtimeManager.reconcileAll();
    } finally {
      setReconciling(false);
    }
  };

  const statusColor = (status: string) => {
    switch (status) {
      case "subscribed":
        return "text-emerald-500 bg-emerald-500/10 border-emerald-500/20";
      case "connecting":
      case "reconnecting":
        return "text-amber-500 bg-amber-500/10 border-amber-500/20";
      case "error":
        return "text-rose-500 bg-rose-500/10 border-rose-500/20";
      default:
        return "text-muted-foreground bg-muted border-border";
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in">
      <div className="w-full max-w-2xl rounded-2xl border border-border bg-card p-6 shadow-2xl flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-border">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-primary/10 text-primary">
              <Radio className="size-5 animate-pulse" />
            </div>
            <div>
              <h3 className="text-base font-bold text-foreground">
                تشخيص نظام التحديث اللحظي (Realtime Diagnostics)
              </h3>
              <p className="text-xs text-muted-foreground">
                مراقبة القنوات المركزية ومعدل المصالحة وحالة الاتصال
              </p>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={onClose} className="rounded-xl">
            إغلاق
          </Button>
        </div>

        {/* Metrics Row */}
        <div className="grid grid-cols-3 gap-3 my-4">
          <div className="p-3.5 rounded-xl border border-border bg-muted/40">
            <span className="text-xs text-muted-foreground block mb-1">حالة النظام</span>
            <div className="flex items-center gap-2">
              <span className="size-2.5 rounded-full bg-emerald-500" />
              <span className="text-sm font-bold uppercase">{summary.systemState}</span>
            </div>
          </div>
          <div className="p-3.5 rounded-xl border border-border bg-muted/40">
            <span className="text-xs text-muted-foreground block mb-1">القنوات النشطة</span>
            <span className="text-lg font-black text-foreground">
              {summary.activeChannelsCount}
            </span>
          </div>
          <div className="p-3.5 rounded-xl border border-border bg-muted/40">
            <span className="text-xs text-muted-foreground block mb-1">إجمالي الاشتراكات</span>
            <span className="text-lg font-black text-foreground">
              {summary.totalSubscriptionsCount}
            </span>
          </div>
        </div>

        {/* Channels List */}
        <div className="flex-1 overflow-y-auto space-y-2 pr-1 my-2">
          {summary.channels.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-xs">
              لا توجد قنوات مشتركة حالياً
            </div>
          ) : (
            summary.channels.map((ch) => (
              <div
                key={ch.channelKey}
                className="flex items-center justify-between p-3 rounded-xl border border-border/60 bg-muted/20 hover:bg-muted/40 transition"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-foreground">
                      {ch.channelKey}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusColor(
                        ch.status,
                      )}`}
                    >
                      {ch.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-muted-foreground flex gap-3">
                    <span>المراجع: {ch.refCount}</span>
                    <span>الأحداث: {ch.eventsCount}</span>
                    <span>المصالحة: {ch.reconcileCount}</span>
                  </div>
                </div>
                {ch.lastReconcileAt && (
                  <span className="text-[10px] text-muted-foreground font-mono">
                    {new Date(ch.lastReconcileAt).toLocaleTimeString()}
                  </span>
                )}
              </div>
            ))
          )}
        </div>

        {/* Actions Footer */}
        <div className="pt-4 border-t border-border flex items-center justify-between">
          <Button
            variant="outline"
            size="sm"
            onClick={handleReconcileAll}
            disabled={reconciling}
            className="gap-2 rounded-xl text-xs"
          >
            <RefreshCw className={`size-3.5 ${reconciling ? "animate-spin" : ""}`} />
            مزامنة ومصالحة جميع القنوات
          </Button>
          <span className="text-[11px] text-muted-foreground">
            المصالحة تعتمد على خادم PostgreSQL دائماً
          </span>
        </div>
      </div>
    </div>
  );
}
