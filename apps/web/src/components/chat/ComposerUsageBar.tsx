import type {
  ContextWindowSnapshot,
  ProviderThreadSessionMetrics,
} from "@t3tools/client-runtime/state/context-window";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { Fragment, useState, type ReactNode } from "react";

import { useNowSecond } from "../../hooks/useNowSecond";
import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  deriveComposerContextBarView,
  deriveComposerContextTooltipView,
  deriveComposerQuotaRingItems,
  deriveComposerQuotaTooltipView,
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

export interface ComposerQuotaRingsProps {
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  readonly onRefresh?: (() => void | Promise<unknown>) | undefined;
  readonly className?: string;
}

const QUOTA_RING_RADIUS = 4.5;
const QUOTA_RING_CIRCUMFERENCE = 2 * Math.PI * QUOTA_RING_RADIUS;

// Mounted only inside TooltipPopup so the countdown clock subscribes only while hovered.
function ComposerQuotaTooltipContent({ window }: { readonly window: ServerProviderUsageWindow }) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const nowMs = useNowSecond();
  const view = deriveComposerQuotaTooltipView({
    window,
    nowMs,
    timestampFormat,
    resolve: m,
  });

  return (
    <div
      data-slot="composer-quota-tooltip"
      className="flex flex-col gap-0.5 py-0.5 text-2xs leading-snug"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium text-foreground">{view.label}</span>
        <span className="shrink-0 font-medium text-foreground tabular-nums">
          {view.remainingLabel}
        </span>
      </div>
      {view.resetLine !== null ? (
        <span data-slot="composer-quota-tooltip-reset" className="text-muted-foreground">
          {view.resetLine}
        </span>
      ) : null}
      <span className="text-muted-foreground">{gt`Open usage`}</span>
    </div>
  );
}

export function ComposerQuotaRings({ windows, onRefresh, className }: ComposerQuotaRingsProps) {
  const gt = useGT();
  const [refreshing, setRefreshing] = useState(false);
  const items = deriveComposerQuotaRingItems(windows);
  if (items.length === 0) return null;

  const refreshLabel = gt`Refresh usage limits`;
  const handleRefresh = () => {
    if (refreshing || !onRefresh) return;
    setRefreshing(true);
    void Promise.resolve(onRefresh()).then(
      () => setRefreshing(false),
      () => setRefreshing(false),
    );
  };

  return (
    <div
      data-slot="composer-quota-rings"
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 text-2xs leading-tight font-normal text-muted-foreground",
        className,
      )}
    >
      {items.map((item, index) => {
        const dashOffset = QUOTA_RING_CIRCUMFERENCE * (1 - item.remainingPercent / 100);
        return (
          <Fragment key={item.key}>
            {index > 0 ? (
              <span
                aria-hidden
                data-slot="composer-quota-separator"
                className="text-muted-foreground/50"
              >
                ·
              </span>
            ) : null}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Link
                    to="/usage"
                    data-slot="composer-quota-ring-item"
                    data-window-id={item.id}
                    data-tone={item.tone}
                    aria-label={gt`${{ label: item.label }}: ${{ remaining: item.remainingPercent }}% left`}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  />
                }
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  aria-hidden="true"
                  data-slot="composer-quota-ring-svg"
                  className="size-3 shrink-0"
                >
                  <circle
                    cx="6"
                    cy="6"
                    r={QUOTA_RING_RADIUS}
                    fill="none"
                    strokeWidth="1.5"
                    data-slot="composer-quota-ring-track"
                    className="stroke-muted-foreground/25"
                  />
                  {item.remainingPercent > 0 ? (
                    <circle
                      cx="6"
                      cy="6"
                      r={QUOTA_RING_RADIUS}
                      fill="none"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeDasharray={QUOTA_RING_CIRCUMFERENCE}
                      strokeDashoffset={dashOffset}
                      transform="rotate(-90 6 6)"
                      data-slot="composer-quota-ring-arc"
                      data-tone={item.tone}
                      className={
                        item.tone === "error"
                          ? "stroke-error"
                          : item.tone === "warning"
                            ? "stroke-warning"
                            : "stroke-success"
                      }
                    />
                  ) : null}
                </svg>
                <span
                  data-slot="composer-quota-ring-label"
                  className="shrink-0 text-muted-foreground"
                >
                  {item.shortLabel}
                </span>
                <span
                  data-slot="composer-quota-ring-percent"
                  className={cn(
                    "shrink-0 font-medium tabular-nums",
                    item.tone === "error"
                      ? "text-error-foreground"
                      : item.tone === "warning"
                        ? "text-warning-foreground"
                        : "text-success-foreground",
                  )}
                >
                  {`${item.remainingPercent}%`}
                </span>
              </TooltipTrigger>
              <TooltipPopup side="top" align="end" sideOffset={6}>
                <ComposerQuotaTooltipContent window={item.window} />
              </TooltipPopup>
            </Tooltip>
          </Fragment>
        );
      })}
      {onRefresh ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-tiny"
                variant="ghost-muted"
                aria-label={refreshLabel}
                disabled={refreshing}
                data-slot="composer-quota-refresh"
                onClick={handleRefresh}
              />
            }
          >
            <RefreshIcon size="xs" refreshing={refreshing} />
          </TooltipTrigger>
          <TooltipPopup side="top" align="end" sideOffset={6}>
            {refreshLabel}
          </TooltipPopup>
        </Tooltip>
      ) : null}
    </div>
  );
}

export interface ComposerUsageBarProps {
  readonly contextWindow: ContextWindowSnapshot | null;
  readonly averageCacheHitRate: number | null;
  readonly sessionMetrics?: ProviderThreadSessionMetrics | null | undefined;
  readonly quotaWindows?: ReadonlyArray<ServerProviderUsageWindow> | undefined;
  readonly onRefreshQuota?: (() => void | Promise<unknown>) | undefined;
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
  quotaWindows,
  onRefreshQuota,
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

  const rightContent =
    trailing !== undefined ? (
      trailing
    ) : quotaWindows && quotaWindows.length > 0 ? (
      <ComposerQuotaRings windows={quotaWindows} onRefresh={onRefreshQuota} />
    ) : null;

  if (leftContent == null && rightContent == null) return null;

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
      {rightContent != null ? (
        <div
          data-slot="composer-usage-bar-trailing"
          className="ml-auto flex min-w-0 items-center gap-2"
        >
          {rightContent}
        </div>
      ) : null}
    </div>
  );
}
