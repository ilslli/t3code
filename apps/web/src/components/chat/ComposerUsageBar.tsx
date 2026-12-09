import type {
  ContextWindowSnapshot,
  ProviderThreadSessionMetrics,
} from "@t3tools/client-runtime/state/context-window";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { Fragment, useState } from "react";

import { useNowSecond } from "../../hooks/useNowSecond";
import { usePrimarySettings } from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { Tooltip, TooltipPopup, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import {
  type ComposerCacheExpiryTone,
  type ComposerContextTone,
  type ComposerQuotaTone,
  deriveComposerContextBarView,
  deriveComposerContextTooltipView,
  deriveComposerQuotaRingItems,
  deriveComposerQuotaTooltipView,
} from "./ComposerUsageBar.logic";

const QUOTA_TONE_CLASSES: Record<
  ComposerQuotaTone,
  { readonly stroke: string; readonly fill: string; readonly text: string }
> = {
  healthy: { stroke: "stroke-success", fill: "bg-success", text: "text-success-foreground" },
  warning: { stroke: "stroke-warning", fill: "bg-warning", text: "text-warning-foreground" },
  error: { stroke: "stroke-error", fill: "bg-error", text: "text-error-foreground" },
};

const CONTEXT_TONE_CLASSES: Record<ComposerContextTone, string> = {
  normal: "text-foreground",
  warning: "text-warning-foreground",
  error: "text-error-foreground",
};

const CACHE_EXPIRY_TONE_CLASSES: Record<ComposerCacheExpiryTone, string> = {
  live: "text-success-foreground",
  expiring: "text-warning-foreground",
  expired: "text-muted-foreground",
};

interface ComposerContextCacheBarProps {
  readonly contextWindow: ContextWindowSnapshot;
  readonly averageCacheHitRate: number | null;
  readonly className?: string;
}

function ComposerContextCacheBar({
  contextWindow,
  averageCacheHitRate,
  className,
}: ComposerContextCacheBarProps) {
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const view = deriveComposerContextBarView(contextWindow, averageCacheHitRate, formattingLocale);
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
                  className="h-full w-full bg-muted-foreground/75"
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
          className="shrink-0 tabular-nums text-muted-foreground"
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
  const formattingLocale = useFormattingLocale();
  const nowMs = useNowSecond();
  const view = deriveComposerContextTooltipView({
    contextWindow,
    averageCacheHitRate,
    sessionMetrics,
    nowMs,
    resolve: m,
    locale,
    formattingLocale,
  });
  const { hero, cache, tokens, activity, footer } = view;
  const showThresholdTick =
    hero.autoCompactPercent !== null &&
    hero.autoCompactPercent > 0 &&
    hero.autoCompactPercent < 100;
  const hasHeroLegend =
    hero.cachedLegendLabel !== null ||
    hero.uncachedLegendLabel !== null ||
    hero.autoCompactLabel !== null;
  const tokenGridCols =
    tokens.length >= 3 ? "grid-cols-3" : tokens.length === 2 ? "grid-cols-2" : "grid-cols-1";
  const activityStatsCols = activity && activity.stats.length >= 2 ? "grid-cols-2" : "grid-cols-1";

  return (
    <div
      data-slot="composer-context-tooltip"
      className="flex w-76 max-w-full flex-col gap-2.5 p-1 text-xs leading-snug"
    >
      <div
        data-slot="composer-context-tooltip-section"
        data-section-id="context"
        className="flex flex-col gap-1.5"
      >
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="font-semibold text-foreground">{hero.title}</span>
            {hero.compactionsLabel !== null && hero.compactionsValue !== null ? (
              <span
                data-slot="composer-context-tooltip-compactions"
                className="inline-flex shrink-0 items-baseline gap-1 rounded-full bg-foreground/[0.06] px-1.5 py-0.5 text-2xs text-muted-foreground tabular-nums"
              >
                <span>{hero.compactionsLabel}</span>
                <span className="font-semibold text-foreground">{hero.compactionsValue}</span>
              </span>
            ) : null}
          </div>
          {hero.usedPercent !== null ? (
            <span
              data-slot="composer-context-tooltip-percent"
              data-tone={hero.tone}
              className={cn(
                "shrink-0 text-base leading-none font-semibold tracking-tight tabular-nums",
                CONTEXT_TONE_CLASSES[hero.tone],
              )}
            >
              {`${hero.usedPercent}%`}
            </span>
          ) : null}
        </div>

        <div className="flex items-baseline justify-between gap-2 tabular-nums">
          <span
            data-slot="composer-context-tooltip-tokens"
            className="min-w-0 truncate text-xs text-muted-foreground"
          >
            {hero.maxTokensLabel !== null ? (
              <>
                <span className="font-medium text-foreground">{hero.usedTokensLabel}</span>
                {` / ${hero.maxTokensLabel}`}
              </>
            ) : (
              <span className="font-medium text-foreground">{hero.tokenSummary}</span>
            )}
          </span>
          {hero.remainingLabel !== null ? (
            <span className="shrink-0 text-2xs text-muted-foreground">{hero.remainingLabel}</span>
          ) : null}
        </div>

        {hero.fillPercent !== null ? (
          <div
            aria-hidden="true"
            data-slot="composer-context-tooltip-bar"
            className="relative h-2 w-full rounded-full bg-muted-foreground/20"
          >
            {hero.fillPercent > 0 ? (
              <div
                className="flex h-full overflow-hidden rounded-full"
                style={{ width: `max(${hero.fillPercent}%, 4px)` }}
              >
                {hero.cachedSegmentPercent !== null && hero.uncachedSegmentPercent !== null ? (
                  <>
                    {hero.cachedSegmentPercent > 0 ? (
                      <div
                        className="h-full min-w-px bg-info"
                        style={{ width: `${hero.cachedSegmentPercent}%` }}
                      />
                    ) : null}
                    {hero.uncachedSegmentPercent > 0 ? (
                      <div
                        className="h-full min-w-px bg-warning"
                        style={{ width: `${hero.uncachedSegmentPercent}%` }}
                      />
                    ) : null}
                  </>
                ) : (
                  <div className="h-full w-full bg-muted-foreground/75" />
                )}
              </div>
            ) : null}
            {showThresholdTick ? (
              <span
                data-slot="composer-context-tooltip-threshold"
                className="pointer-events-none absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground/75"
                style={{ left: `${hero.autoCompactPercent}%` }}
              />
            ) : null}
          </div>
        ) : null}

        {hasHeroLegend ? (
          <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 text-2xs text-muted-foreground tabular-nums">
            {hero.cachedLegendLabel !== null && hero.uncachedLegendLabel !== null ? (
              <div className="inline-flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1">
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-info" />
                  <span>{hero.cachedLegendLabel}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
                  <span>{hero.uncachedLegendLabel}</span>
                </span>
              </div>
            ) : null}
            {hero.autoCompactLabel !== null && hero.autoCompactValue !== null ? (
              <span
                data-slot="composer-context-tooltip-auto-compact"
                className="inline-flex items-center gap-1"
              >
                {showThresholdTick ? (
                  <span
                    aria-hidden="true"
                    className="inline-block h-2 w-0.5 shrink-0 rounded-full bg-foreground/70"
                  />
                ) : null}
                <span>{hero.autoCompactLabel}</span>
                <span className="font-medium text-foreground">{hero.autoCompactValue}</span>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {cache !== null ? (
        <div
          data-slot="composer-context-tooltip-section"
          data-section-id="cache"
          className="flex flex-col gap-1.5 rounded-lg border border-border/55 bg-foreground/[0.04] px-2.5 py-2"
        >
          {cache.hitPercentLabel !== null ? (
            <div className="flex items-baseline justify-between gap-2 tabular-nums">
              <span className="shrink-0 text-2xs text-muted-foreground">{cache.hitLabel}</span>
              <span className="inline-flex min-w-0 items-baseline gap-1.5 truncate">
                <span className="font-semibold text-info-foreground">{cache.hitPercentLabel}</span>
                {cache.hitDetailLabel !== null ? (
                  <span className="truncate text-2xs text-muted-foreground">
                    {`(${cache.hitDetailLabel})`}
                  </span>
                ) : null}
              </span>
            </div>
          ) : null}
          {cache.writeValue !== null || cache.expiresValue !== null ? (
            <div
              className={cn(
                "flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-2xs tabular-nums",
                cache.hitPercentLabel !== null && "border-t border-border/45 pt-1.5",
              )}
            >
              {cache.writeLabel !== null && cache.writeValue !== null ? (
                <span className="inline-flex items-baseline gap-1.5">
                  <span className="text-muted-foreground">{cache.writeLabel}</span>
                  <span className="font-medium text-foreground">{cache.writeValue}</span>
                </span>
              ) : null}
              {cache.expiresLabel !== null && cache.expiresValue !== null ? (
                <span className="inline-flex items-baseline gap-1.5">
                  <span className="text-muted-foreground">{cache.expiresLabel}</span>
                  <span
                    data-slot="composer-context-tooltip-cache-expires"
                    data-tone={cache.expiresTone ?? undefined}
                    className={cn(
                      "font-medium",
                      cache.expiresTone !== null
                        ? CACHE_EXPIRY_TONE_CLASSES[cache.expiresTone]
                        : "text-foreground",
                    )}
                  >
                    {cache.expiresValue}
                  </span>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {tokens.length > 0 ? (
        <div
          data-slot="composer-context-tooltip-section"
          data-section-id="tokens"
          className={cn("grid gap-1.5", tokenGridCols)}
        >
          {tokens.map((tile) => (
            <div
              key={tile.id}
              data-slot="composer-context-tooltip-tile"
              data-tile-id={tile.id}
              className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border/45 bg-foreground/[0.035] px-2 py-1.5"
            >
              <span className="truncate text-2xs text-muted-foreground">{tile.label}</span>
              <span className="truncate text-xs font-semibold text-foreground tabular-nums">
                {tile.value}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {activity !== null ? (
        <div
          data-slot="composer-context-tooltip-section"
          data-section-id="activity"
          className="flex flex-col gap-1.5"
        >
          {activity.counts.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {activity.counts.map((chip) => (
                <span
                  key={chip.id}
                  data-slot="composer-context-tooltip-chip"
                  data-chip-id={chip.id}
                  className="inline-flex items-baseline gap-1 rounded-md bg-foreground/[0.05] px-2 py-0.5 text-2xs text-muted-foreground tabular-nums"
                >
                  <span>{chip.label}</span>
                  <span className="font-semibold text-foreground">{chip.value}</span>
                </span>
              ))}
            </div>
          ) : null}
          {activity.stats.length > 0 ? (
            <div className={cn("grid gap-1.5", activityStatsCols)}>
              {activity.stats.map((stat) => (
                <div
                  key={stat.id}
                  data-slot="composer-context-tooltip-stat"
                  data-stat-id={stat.id}
                  className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border/45 bg-foreground/[0.035] px-2 py-1.5"
                >
                  <span className="truncate text-2xs text-muted-foreground">{stat.label}</span>
                  <span className="truncate text-xs font-semibold text-foreground tabular-nums">
                    {stat.value}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {footer !== null ? (
        <div
          data-slot="composer-context-tooltip-section"
          data-section-id="model"
          className="flex items-end justify-between gap-3 border-t border-border/55 pt-2"
        >
          {footer.modelLabel !== null && footer.models !== null ? (
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-2xs text-muted-foreground">{footer.modelLabel}</span>
              <span className="truncate rounded-sm bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-2xs font-medium text-foreground">
                {footer.models}
              </span>
            </div>
          ) : null}
          {footer.costLabel !== null && footer.costValue !== null ? (
            <div
              className={cn(
                "flex shrink-0 flex-col gap-0.5",
                footer.models !== null && "items-end",
              )}
            >
              <span className="text-2xs text-muted-foreground">{footer.costLabel}</span>
              <span className="text-xs font-semibold text-foreground tabular-nums">
                {footer.costValue}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface ComposerQuotaRingsProps {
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
  const toneClasses = QUOTA_TONE_CLASSES[view.tone];

  return (
    <div
      data-slot="composer-quota-tooltip"
      className="flex w-64 max-w-full flex-col gap-2 p-1 text-xs leading-snug"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium text-foreground">{view.label}</span>
        <span className={cn("shrink-0 font-semibold tabular-nums", toneClasses.text)}>
          {view.remainingLabel}
        </span>
      </div>
      <div
        aria-hidden="true"
        data-slot="composer-quota-tooltip-bar"
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted-foreground/20"
      >
        {view.fillPercent > 0 ? (
          <div
            className={cn("h-full rounded-full", toneClasses.fill)}
            style={{ width: `max(${view.fillPercent}%, 4px)` }}
          />
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
        {view.resetLine !== null ? (
          <span data-slot="composer-quota-tooltip-reset" className="min-w-0 truncate tabular-nums">
            {view.resetLine}
          </span>
        ) : (
          <span />
        )}
        <span className="shrink-0 text-foreground/75">{gt`Open usage`}</span>
      </div>
    </div>
  );
}

function ComposerQuotaRings({ windows, onRefresh, className }: ComposerQuotaRingsProps) {
  const gt = useGT();
  const m = useMessages();
  const [refreshing, setRefreshing] = useState(false);
  const items = deriveComposerQuotaRingItems(windows, m);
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
        const toneClasses = QUOTA_TONE_CLASSES[item.tone];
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
                      className={toneClasses.stroke}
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
                  className={cn("shrink-0 font-medium tabular-nums", toneClasses.text)}
                >
                  {`${item.remainingPercent}%`}
                </span>
              </TooltipTrigger>
              <TooltipPopup side="top" align="end" sideOffset={6} variant="glass">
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
  readonly className?: string;
}

const COMPOSER_USAGE_TOOLTIP_DELAY_MS = 150;

export function ComposerUsageBar({
  contextWindow,
  averageCacheHitRate,
  sessionMetrics,
  quotaWindows,
  onRefreshQuota,
  className,
}: ComposerUsageBarProps) {
  const effectiveCacheHitRate = averageCacheHitRate ?? sessionMetrics?.averageCacheHitRate ?? null;
  const leftContent =
    contextWindow !== null ? (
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
        <TooltipPopup side="top" align="start" sideOffset={6} variant="glass">
          <ComposerContextTooltipContent
            contextWindow={contextWindow}
            averageCacheHitRate={effectiveCacheHitRate}
            sessionMetrics={sessionMetrics}
          />
        </TooltipPopup>
      </Tooltip>
    ) : null;

  const rightContent =
    quotaWindows && quotaWindows.length > 0 ? (
      <ComposerQuotaRings windows={quotaWindows} onRefresh={onRefreshQuota} />
    ) : null;

  if (leftContent == null && rightContent == null) return null;

  return (
    <TooltipProvider delay={COMPOSER_USAGE_TOOLTIP_DELAY_MS}>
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
    </TooltipProvider>
  );
}
