import { useState, useEffect } from "react";
import type {
  RealtimeStatusSummary,
  RealtimeChannelDiagnostic,
  RealtimeSystemState,
} from "./realtime-types";

type StatusListener = (summary: RealtimeStatusSummary) => void;

class RealtimeStatusStore {
  private listeners = new Set<StatusListener>();
  private channelDiagnostics = new Map<string, RealtimeChannelDiagnostic>();
  private systemState: RealtimeSystemState = "live";

  subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener);
    listener(this.getSummary());
    return () => this.listeners.delete(listener);
  }

  setSystemState(state: RealtimeSystemState): void {
    if (this.systemState === state) return;
    this.systemState = state;
    this.notify();
  }

  updateChannel(channelKey: string, partial: Partial<RealtimeChannelDiagnostic>): void {
    const existing = this.channelDiagnostics.get(channelKey) ?? {
      channelKey,
      status: "connecting",
      refCount: 0,
      lastSubscribedAt: null,
      lastEventAt: null,
      lastReconcileAt: null,
      reconcileCount: 0,
      eventsCount: 0,
      lastErrorCode: null,
    };

    this.channelDiagnostics.set(channelKey, { ...existing, ...partial });
    this.evaluateSystemState();
    this.notify();
  }

  removeChannel(channelKey: string): void {
    this.channelDiagnostics.delete(channelKey);
    this.evaluateSystemState();
    this.notify();
  }

  getSummary(): RealtimeStatusSummary {
    const channels = Array.from(this.channelDiagnostics.values());
    const totalSubs = channels.reduce((acc, c) => acc + c.refCount, 0);

    return {
      systemState: this.systemState,
      activeChannelsCount: channels.length,
      totalSubscriptionsCount: totalSubs,
      channels,
    };
  }

  private evaluateSystemState(): void {
    const channels = Array.from(this.channelDiagnostics.values());
    if (channels.length === 0) {
      this.systemState = "live";
      return;
    }

    const hasError = channels.some((c) => c.status === "error");
    const hasReconnecting = channels.some((c) => c.status === "reconnecting");
    const allConnecting = channels.every((c) => c.status === "connecting");

    if (hasError) {
      this.systemState = "server_unavailable";
    } else if (hasReconnecting || allConnecting) {
      this.systemState = "reconnecting";
    } else {
      this.systemState = "live";
    }
  }

  private notify(): void {
    const summary = this.getSummary();
    for (const listener of this.listeners) {
      listener(summary);
    }
  }

  clear(): void {
    this.channelDiagnostics.clear();
    this.systemState = "live";
    this.notify();
  }
}

export const realtimeStatusStore = new RealtimeStatusStore();

export function useRealtimeStatus(): RealtimeStatusSummary {
  const [summary, setSummary] = useState<RealtimeStatusSummary>(() =>
    realtimeStatusStore.getSummary(),
  );

  useEffect(() => {
    return realtimeStatusStore.subscribe(setSummary);
  }, []);

  return summary;
}
