import type {
  ContextWindowSnapshot,
  ProviderThreadSessionMetrics,
} from "@t3tools/client-runtime/state/context-window";
import { formatCount, formatTokens } from "@t3tools/shared/usageFormat";
import { msg } from "gt-react";

import { getActiveLocale, m, type MessageResolver } from "../../i18n/messages";
import { formatContextWindowTokens } from "../../lib/contextWindow";

export type ComposerContextBarTone = "error" | "warning" | null;

export interface ComposerContextBarView {
  readonly usedLabel: string;
  readonly maxLabel: string | null;
  readonly tokenSummary: string;
  readonly fillPercent: number | null;
  readonly usedPercent: number | null;
  readonly cachedSegmentPercent: number | null;
  readonly uncachedSegmentPercent: number | null;
  readonly cacheHitPercent: number | null;
  readonly tone: ComposerContextBarTone;
}

export type ComposerContextTooltipRowId =
  | "context-usage"
  | "auto-compact"
  | "compactions"
  | "cache-hit"
  | "cache-write"
  | "cache-expires"
  | "tokens-input"
  | "tokens-output"
  | "tokens-reasoning"
  | "turns"
  | "steps"
  | "subagents"
  | "duration"
  | "output-speed"
  | "model"
  | "cost";

export interface ComposerContextTooltipRow {
  readonly id: ComposerContextTooltipRowId;
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
}

export interface ComposerContextTooltipSection {
  readonly id: "context" | "cache" | "tokens" | "activity" | "model";
  readonly rows: ReadonlyArray<ComposerContextTooltipRow>;
}

export interface ComposerContextTooltipView {
  readonly sections: ReadonlyArray<ComposerContextTooltipSection>;
}

export function deriveComposerContextBarView(
  contextWindow: ContextWindowSnapshot,
  averageCacheHitRate: number | null,
): ComposerContextBarView {
  const usedTokens = Math.max(0, contextWindow.usedTokens);
  const usedLabel = formatContextWindowTokens(usedTokens);
  const maxTokens =
    contextWindow.maxTokens != null &&
    Number.isFinite(contextWindow.maxTokens) &&
    contextWindow.maxTokens > 0
      ? contextWindow.maxTokens
      : null;
  const maxLabel = maxTokens !== null ? formatContextWindowTokens(maxTokens) : null;
  const tokenSummary = maxLabel !== null ? `${usedLabel}/${maxLabel}` : usedLabel;

  const fillPercent =
    maxTokens === null
      ? null
      : Math.max(
          0,
          Math.min(
            100,
            contextWindow.usedPercentage !== null && Number.isFinite(contextWindow.usedPercentage)
              ? contextWindow.usedPercentage
              : (usedTokens / maxTokens) * 100,
          ),
        );
  const usedPercent = fillPercent !== null ? Math.round(fillPercent) : null;
  const tone: ComposerContextBarTone =
    usedPercent === null
      ? null
      : usedPercent >= 90
        ? "error"
        : usedPercent >= 80
          ? "warning"
          : null;

  const clampedCacheRate =
    averageCacheHitRate !== null && Number.isFinite(averageCacheHitRate)
      ? Math.max(0, Math.min(1, averageCacheHitRate))
      : null;
  const cachedSegmentPercent = clampedCacheRate !== null ? clampedCacheRate * 100 : null;
  const uncachedSegmentPercent = cachedSegmentPercent !== null ? 100 - cachedSegmentPercent : null;
  const cacheHitPercent = cachedSegmentPercent !== null ? Math.round(cachedSegmentPercent) : null;

  return {
    usedLabel,
    maxLabel,
    tokenSummary,
    fillPercent,
    usedPercent,
    cachedSegmentPercent,
    uncachedSegmentPercent,
    cacheHitPercent,
    tone,
  };
}

function intlLocaleOf(locale: string | undefined): string {
  return locale === undefined || locale === "en" ? "en-US" : locale;
}

export function formatElapsedDuration(ms: number, resolve: MessageResolver = m): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  if (safeMs < 10_000) {
    const seconds = (Math.max(100, safeMs) / 1_000).toFixed(1).replace(/\.0$/, "");
    return resolve(msg`${{ seconds }}s`);
  }
  const totalSeconds = Math.round(safeMs / 1_000);
  if (totalSeconds < 60) {
    return resolve(msg`${{ seconds: totalSeconds }}s`);
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  if (totalMinutes < 60) {
    return remainingSeconds > 0
      ? resolve(msg`${{ minutes: totalMinutes }}m ${{ seconds: remainingSeconds }}s`)
      : resolve(msg`${{ minutes: totalMinutes }}m`);
  }
  const hours = Math.floor(totalMinutes / 60);
  const remainingMinutes = totalMinutes % 60;
  return remainingMinutes > 0
    ? resolve(msg`${{ hours }}h ${{ minutes: remainingMinutes }}m`)
    : resolve(msg`${{ hours }}h`);
}

export function formatCacheCountdown(
  expiresAt: string,
  nowMs: number,
  resolve: MessageResolver = m,
): string | null {
  const expiresAtMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresAtMs)) return null;
  const remainingMs = expiresAtMs - nowMs;
  if (remainingMs <= 0) {
    return resolve(msg("Expired"));
  }
  const totalSeconds = Math.ceil(remainingMs / 1_000);
  if (totalSeconds < 60) {
    return resolve(msg`${{ seconds: totalSeconds }}s`);
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  if (totalMinutes < 60) {
    return remainingSeconds > 0
      ? resolve(msg`${{ minutes: totalMinutes }}m ${{ seconds: remainingSeconds }}s`)
      : resolve(msg`${{ minutes: totalMinutes }}m`);
  }
  const hours = Math.floor(totalMinutes / 60);
  const remainingMinutes = totalMinutes % 60;
  return remainingMinutes > 0
    ? resolve(msg`${{ hours }}h ${{ minutes: remainingMinutes }}m`)
    : resolve(msg`${{ hours }}h`);
}

export function formatOutputSpeed(tokensPerSecond: number): string {
  const formatted =
    tokensPerSecond >= 100
      ? `${Math.round(tokensPerSecond)}`
      : tokensPerSecond.toFixed(1).replace(/\.0$/, "");
  return `${formatted} tok/s`;
}

export function formatSessionCost(
  cost: { readonly amount: number; readonly currency: string },
  locale?: string,
): string {
  const digits = cost.amount > 0 && cost.amount < 0.01 ? 4 : 2;
  const currency = cost.currency.trim();
  const intlLocale = intlLocaleOf(locale);
  if (/^[A-Za-z]{3}$/.test(currency)) {
    try {
      return new Intl.NumberFormat(intlLocale, {
        style: "currency",
        currency: currency.toUpperCase(),
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(cost.amount);
    } catch {
      // Fall through to plain numeric + currency code formatting.
    }
  }
  return `${cost.amount.toFixed(digits)} ${currency}`;
}

export function deriveComposerContextTooltipView(input: {
  readonly contextWindow: ContextWindowSnapshot;
  readonly averageCacheHitRate: number | null;
  readonly sessionMetrics?: ProviderThreadSessionMetrics | null | undefined;
  readonly nowMs: number;
  readonly resolve?: MessageResolver | undefined;
  readonly locale?: string | undefined;
}): ComposerContextTooltipView {
  const resolve = input.resolve ?? m;
  const locale = input.locale ?? getActiveLocale();
  const intlLocale = intlLocaleOf(locale);
  const { contextWindow, sessionMetrics } = input;

  const usedTokens = Math.max(0, Math.round(contextWindow.usedTokens));
  const maxTokens =
    contextWindow.maxTokens != null &&
    Number.isFinite(contextWindow.maxTokens) &&
    contextWindow.maxTokens > 0
      ? Math.round(contextWindow.maxTokens)
      : null;
  const usedPercent =
    maxTokens === null
      ? null
      : Math.round(
          Math.max(
            0,
            Math.min(
              100,
              contextWindow.usedPercentage !== null && Number.isFinite(contextWindow.usedPercentage)
                ? contextWindow.usedPercentage
                : (usedTokens / maxTokens) * 100,
            ),
          ),
        );

  const sections: Array<ComposerContextTooltipSection> = [];

  const contextRows: Array<ComposerContextTooltipRow> = [
    {
      id: "context-usage",
      label: resolve(msg({ context: "context window row label" })`Context`),
      value:
        maxTokens !== null
          ? `${usedTokens.toLocaleString(intlLocale)} / ${maxTokens.toLocaleString(intlLocale)}${
              usedPercent !== null ? ` (${usedPercent}%)` : ""
            }`
          : resolve(msg`${{ tokens: usedTokens.toLocaleString(intlLocale) }} tokens`),
    },
  ];
  const autoCompactThreshold =
    sessionMetrics?.autoCompactThreshold ?? contextWindow.autoCompactThreshold;
  if (
    autoCompactThreshold != null &&
    Number.isFinite(autoCompactThreshold) &&
    autoCompactThreshold > 0
  ) {
    contextRows.push({
      id: "auto-compact",
      label: resolve(msg("Auto-compact")),
      value: Math.round(autoCompactThreshold).toLocaleString(intlLocale),
    });
  }
  const compactionCount = sessionMetrics?.compactionCount ?? 0;
  if (compactionCount > 0) {
    contextRows.push({
      id: "compactions",
      label: resolve(msg("Compactions")),
      value: formatCount(compactionCount, intlLocale),
    });
  }
  sections.push({ id: "context", rows: contextRows });

  const cacheRows: Array<ComposerContextTooltipRow> = [];
  const effectiveCacheHitRate =
    input.averageCacheHitRate ?? sessionMetrics?.averageCacheHitRate ?? null;
  if (effectiveCacheHitRate !== null && Number.isFinite(effectiveCacheHitRate)) {
    const pct = Math.round(Math.max(0, Math.min(1, effectiveCacheHitRate)) * 100);
    const totalCacheInput = sessionMetrics?.totalCacheInputTokens ?? 0;
    const totalCached = sessionMetrics?.totalCachedInputTokens ?? 0;
    cacheRows.push({
      id: "cache-hit",
      label: resolve(msg("Cache hit")),
      value:
        totalCacheInput > 0
          ? `${pct}% (${formatTokens(totalCached)} / ${formatTokens(totalCacheInput)})`
          : `${pct}%`,
    });
  }
  const cacheCreationTokens = sessionMetrics?.totalCacheCreationTokens ?? null;
  if (
    cacheCreationTokens !== null &&
    Number.isFinite(cacheCreationTokens) &&
    cacheCreationTokens > 0
  ) {
    cacheRows.push({
      id: "cache-write",
      label: resolve(msg("Cache write")),
      value: formatTokens(cacheCreationTokens),
    });
  }
  const promptCacheExpiresAt = sessionMetrics?.promptCacheExpiresAt ?? null;
  if (promptCacheExpiresAt !== null) {
    const countdown = formatCacheCountdown(promptCacheExpiresAt, input.nowMs, resolve);
    if (countdown !== null) {
      cacheRows.push({
        id: "cache-expires",
        label: resolve(msg("Cache expires")),
        value: countdown,
      });
    }
  }
  if (cacheRows.length > 0) {
    sections.push({ id: "cache", rows: cacheRows });
  }

  const tokenRows: Array<ComposerContextTooltipRow> = [];
  const totalInputTokens = sessionMetrics?.totalInputTokens ?? null;
  if (totalInputTokens !== null && Number.isFinite(totalInputTokens) && totalInputTokens > 0) {
    tokenRows.push({
      id: "tokens-input",
      label: resolve(msg("Input tokens")),
      value: formatTokens(totalInputTokens),
    });
  }
  const totalOutputTokens = sessionMetrics?.totalOutputTokens ?? null;
  if (totalOutputTokens !== null && Number.isFinite(totalOutputTokens) && totalOutputTokens > 0) {
    tokenRows.push({
      id: "tokens-output",
      label: resolve(msg("Output tokens")),
      value: formatTokens(totalOutputTokens),
    });
  }
  const totalReasoningTokens = sessionMetrics?.totalReasoningTokens ?? null;
  if (
    totalReasoningTokens !== null &&
    Number.isFinite(totalReasoningTokens) &&
    totalReasoningTokens > 0
  ) {
    tokenRows.push({
      id: "tokens-reasoning",
      label: resolve(msg("Reasoning")),
      value: formatTokens(totalReasoningTokens),
    });
  }
  if (tokenRows.length > 0) {
    sections.push({ id: "tokens", rows: tokenRows });
  }

  const activityRows: Array<ComposerContextTooltipRow> = [];
  const turnCount = sessionMetrics?.turnCount ?? 0;
  if (turnCount > 0) {
    activityRows.push({
      id: "turns",
      label: resolve(msg("Turns")),
      value: formatCount(turnCount, intlLocale),
    });
  }
  const stepCount = sessionMetrics?.stepCount ?? 0;
  if (stepCount > 0) {
    activityRows.push({
      id: "steps",
      label: resolve(msg("Steps")),
      value: formatCount(stepCount, intlLocale),
    });
  }
  const subagentCount = sessionMetrics?.subagentCount ?? 0;
  if (subagentCount > 0) {
    activityRows.push({
      id: "subagents",
      label: resolve(msg("Subagents")),
      value: formatCount(subagentCount, intlLocale),
    });
  }
  const totalDurationMs = sessionMetrics?.totalDurationMs ?? null;
  if (totalDurationMs !== null && Number.isFinite(totalDurationMs) && totalDurationMs > 0) {
    activityRows.push({
      id: "duration",
      label: resolve(msg("Duration")),
      value: formatElapsedDuration(totalDurationMs, resolve),
    });
  }
  const outputTokensPerSecond = sessionMetrics?.outputTokensPerSecond ?? null;
  if (
    outputTokensPerSecond !== null &&
    Number.isFinite(outputTokensPerSecond) &&
    outputTokensPerSecond > 0
  ) {
    activityRows.push({
      id: "output-speed",
      label: resolve(msg("Output speed")),
      value: formatOutputSpeed(outputTokensPerSecond),
    });
  }
  if (activityRows.length > 0) {
    sections.push({ id: "activity", rows: activityRows });
  }

  const modelRows: Array<ComposerContextTooltipRow> = [];
  const models = sessionMetrics?.models ?? [];
  if (models.length > 0) {
    modelRows.push({
      id: "model",
      label: resolve(msg({ context: "model that executed the session" })`Model`),
      value: models.join(", "),
      mono: true,
    });
  }
  const cost = sessionMetrics?.cost ?? contextWindow.cost ?? null;
  if (cost !== null && Number.isFinite(cost.amount) && cost.amount >= 0) {
    modelRows.push({
      id: "cost",
      label: resolve(msg("Cost")),
      value: formatSessionCost(cost, intlLocale),
    });
  }
  if (modelRows.length > 0) {
    sections.push({ id: "model", rows: modelRows });
  }

  return { sections };
}
