import { ArrowLeft, ArrowDown } from "lucide-react";
import type { HelpWorkflowDiagram } from "@/lib/help-center";

export function HelpCenterFlowDiagram({ flow }: { flow: HelpWorkflowDiagram }) {
  return (
    <section
      aria-label={flow.title}
      className="rounded-xl border border-border/70 bg-surface p-4 sm:p-5"
    >
      <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <h3 className="text-sm font-bold text-foreground">{flow.title}</h3>
        {flow.subtitle ? <p className="text-xs text-muted-foreground">{flow.subtitle}</p> : null}
      </div>

      {/* Horizontal directional RTL workflow on desktop, vertical flow on mobile */}
      <div className="flex flex-col gap-2.5 md:flex-row md:items-stretch md:gap-2">
        {flow.nodes.map((node, index) => {
          const isLast = index === flow.nodes.length - 1;
          return (
            <div
              key={`${node.step}-${index}`}
              className="flex flex-1 flex-col items-stretch md:flex-row md:items-center"
            >
              <div className="flex h-full flex-1 flex-col justify-between rounded-lg border border-border/80 bg-card p-3.5 transition-colors hover:border-primary/40">
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-primary/12 px-1.5 font-mono text-xs font-bold tabular-nums text-primary">
                      {node.step}
                    </span>
                    {node.code ? (
                      <code
                        dir="ltr"
                        className="rounded border border-border/70 bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground"
                      >
                        {node.code}
                      </code>
                    ) : null}
                  </div>
                  <p className="text-xs font-bold leading-snug text-foreground">{node.title}</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {node.detail}
                  </p>
                </div>

                {node.roleHint ? (
                  <p className="mt-2.5 border-t border-border/50 pt-2 text-[11px] font-medium text-muted-foreground">
                    {node.roleHint}
                  </p>
                ) : null}
              </div>

              {!isLast ? (
                <div
                  aria-hidden
                  className="flex shrink-0 items-center justify-center py-0.5 text-muted-foreground/70 md:px-1 md:py-0"
                >
                  <ArrowDown className="size-4 md:hidden" />
                  <ArrowLeft className="hidden size-4 md:block" />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
