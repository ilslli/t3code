import type {
  ContextWindowSnapshot,
  ProviderThreadSessionMetrics,
} from "@t3tools/client-runtime/state/context-window";
import { useGT, useLocale, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { useNowSecond } from "../../hooks/useNowSecond";
import { cn } from "../../lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  deriveComposerContextBarView,
  deriveComposerContextTooltipView,
} from "./ComposerUsageBar.logic";

export interface ComposerContextCacheBarProps {
  readonly contextWindow: ContextWindowSnapshot;
  readonly averageCacheHitRate: number | null;
  readonly className?: string;
}

export function ComposerContextCacheBar({
  contextWindow,
  averageCacheHitRate,
  className,
}: ComposerContextCacheBarProps) {
  const gt = useGT();
  const view = deriveComposerContextBarView(contextWindow, averageCacheHitRate);
  const label = gt({ context: "context window row label" })`Context`;
  const progressAriaLabel =
    view.usedPercent !== null && view.cacheHitPercent !== null
      ? gt`Context: ${{ used: view.usedPercent }}% used, ${{ cacheHit: view.cacheHitPercent }}% cached`
      : view.usedPercent !== null
        ? gt`Context: ${{ used: view.usedPercent }}% used`
        : gt`Context: ${{ usedTokens: view.usedLabel }} tokens used`;

  return (
    <div
      data-slot="composer-context-cache-bar"
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 text-2xs leading-tight font-normal text-muted-foreground",
        className,
      )}
    >
      <span className="shrink-0 text-muted-foreground">{label}</span>
      {view.fillPercent !== null ? (
        <span
          role="progressbar"
          aria-label={progressAriaLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={view.usedPercent ?? 0}
          data-slot="composer-context-bar-track"
          data-segment-mode={view.cachedSegmentPercent !== null ? "segmented" : "solid"}
          className="relative inline-flex h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-muted-foreground/20"
        >
          {view.fillPercent > 0 ? (
            <span
              data-slot="composer-context-bar-fill"
              className="flex h-full overflow-hidden rounded-full"
              style={{ width: `max(${view.fillPercent}%, 4px)` }}
            >
              {view.cachedSegmentPercent !== null && view.uncachedSegmentPercent !== null ? (
                <>
                  {view.cachedSegmentPercent > 0 ? (
                    <span
                      data-slot="composer-context-bar-cached"
                      className="h-full min-w-px bg-info"
                      style={{ width: `${view.cachedSegmentPercent}%` }}
                    />
                  ) : null}
                  {view.uncachedSegmentPercent > 0 ? (
                    <span
                      data-slot="composer-context-bar-uncached"
                      className="h-full min-w-px bg-warning"
                      style={{ width: `${view.uncachedSegmentPercent}%` }}
                    />
                  ) : null}
                </>
              ) : (
                <span
                  data-slot="composer-context-bar-solid"
                  className={cn(
                    "h-full w-full",
                    view.tone === "error"
                      ? "bg-error"
                      : view.tone === "warning"
                        ? "bg-warning"
                        : "bg-muted-foreground/75",
                  )}
                />
              )}
            </span>
          ) : null}
        </span>
      ) : null}
      <span
        data-slot="composer-context-bar-tokens"
        className="truncate font-medium tabular-nums text-foreground/75"
      >
        {view.tokenSummary}
      </span>
      {view.usedPercent !== null ? (
        <span
          data-slot="composer-context-bar-percent"
          className={cn(
            "shrink-0 tabular-nums",
            view.tone === "error"
              ? "font-medium text-error-foreground"
              : view.tone === "warning"
                ? "font-medium text-warning-foreground"
                : "text-muted-foreground",
          )}
        >
          {`${view.usedPercent}%`}
        </span>
      ) : null}
    </div>
  );
}

// Mounted only inside TooltipPopup so the 1s countdown clock subscribes only while hovered.
function ComposerContextTooltipContent({
  contextWindow,
  averageCacheHitRate,
  sessionMetrics,
}: {
  readonly contextWindow: ContextWindowSnapshot;
  readonly averageCacheHitRate: number | null;
  readonly sessionMetrics?: ProviderThreadSessionMetrics | null | undefined;
}) {
  const m = useMessages();
  const locale = useLocale();
  const nowMs = useNowSecond();
  const view = deriveComposerContextTooltipView({
    contextWindow,
    averageCacheHitRate,
    sessionMetrics,
    nowMs,
    resolve: m,
    locale,
  });

  return (
    <div
      data-slot="composer-context-tooltip"
      className="flex w-64 flex-col gap-1.5 py-0.5 text-2xs leading-snug"
    >
      {view.sections.map((section, index) => (
        <div
          key={section.id}
          data-slot="composer-context-tooltip-section"
          data-section-id={section.id}
          className={cn("flex flex-col gap-1", index > 0 && "border-t border-border/60 pt-1.5")}
        >
          {section.rows.map((row) => (
            <div
              key={row.id}
              data-slot="composer-context-tooltip-row"
              data-row-id={row.id}
              className="flex items-baseline justify-between gap-3"
            >
              <span className="shrink-0 text-muted-foreground">{row.label}</span>
              <span
                className={cn(
                  "min-w-0 truncate text-end font-medium text-foreground tabular-nums",
                  row.mono && "font-mono",
                )}
              >
                {row.value}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export interface ComposerUsageBarProps {
  readonly contextWindow: ContextWindowSnapshot | null;
  readonly averageCacheHitRate: number | null;
  readonly sessionMetrics?: ProviderThreadSessionMetrics | null | undefined;
  /** Optional custom left slot (for example, wrapping `ComposerContextCacheBar` with a tooltip). */
  readonly leading?: ReactNode;
  /** Optional right-aligned content such as provider quota indicators. */
  readonly trailing?: ReactNode;
  readonly className?: string;
}

export function ComposerUsageBar({
  contextWindow,
  averageCacheHitRate,
  sessionMetrics,
  leading,
  trailing,
  className,
}: ComposerUsageBarProps) {
  const effectiveCacheHitRate = averageCacheHitRate ?? sessionMetrics?.averageCacheHitRate ?? null;
  const leftContent =
    leading !== undefined ? (
      leading
    ) : contextWindow !== null ? (
      <Tooltip>
        <TooltipTrigger
          render={
            <div
              tabIndex={0}
              className="inline-flex min-w-0 cursor-default items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
        >
          <ComposerContextCacheBar
            contextWindow={contextWindow}
            averageCacheHitRate={effectiveCacheHitRate}
          />
        </TooltipTrigger>
        <TooltipPopup side="top" align="start" sideOffset={6}>
          <ComposerContextTooltipContent
            contextWindow={contextWindow}
            averageCacheHitRate={effectiveCacheHitRate}
            sessionMetrics={sessionMetrics}
          />
        </TooltipPopup>
      </Tooltip>
    ) : null;

  if (leftContent == null && trailing == null) return null;

  return (
    <div
      data-slot="composer-usage-bar"
      className={cn(
        "surface-glass relative flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2.5 pt-1.5 text-2xs leading-tight text-muted-foreground",
        className,
      )}
    >
      {leftContent != null ? (
        <div data-slot="composer-usage-bar-leading" className="flex min-w-0 items-center gap-2">
          {leftContent}
        </div>
      ) : null}
      {trailing != null ? (
        <div
          data-slot="composer-usage-bar-trailing"
          className="ml-auto flex min-w-0 items-center gap-2"
        >
          {trailing}
        </div>
      ) : null}
    </div>
  );
}
