import type {
  ContextWindowSnapshot,
  ProviderThreadSessionMetrics,
} from "@t3tools/client-runtime/state/context-window";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { formatCount, formatTokens } from "@t3tools/shared/usageFormat";
import { remainingPercent, windowLimitsModel } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { formatUpcomingTimestamp } from "../../timestampFormat";

export interface ComposerContextBarView {
  readonly usedLabel: string;
  readonly maxLabel: string | null;
  readonly tokenSummary: string;
  readonly fillPercent: number | null;
  readonly usedPercent: number | null;
  readonly cachedSegmentPercent: number | null;
  readonly uncachedSegmentPercent: number | null;
  readonly cacheHitPercent: number | null;
}

export type ComposerContextTone = "normal" | "warning" | "error";

export type ComposerCacheExpiryTone = "live" | "expiring" | "expired";

export interface ComposerContextHeroView {
  readonly title: string;
  readonly usedTokensLabel: string;
  readonly maxTokensLabel: string | null;
  readonly tokenSummary: string;
  readonly remainingLabel: string | null;
  readonly fillPercent: number | null;
  readonly usedPercent: number | null;
  readonly tone: ComposerContextTone;
  readonly cachedSegmentPercent: number | null;
  readonly uncachedSegmentPercent: number | null;
  readonly cachedLegendLabel: string | null;
  readonly uncachedLegendLabel: string | null;
  readonly autoCompactLabel: string | null;
  readonly autoCompactValue: string | null;
  readonly autoCompactPercent: number | null;
  readonly compactionsLabel: string | null;
  readonly compactionsValue: string | null;
}

export interface ComposerContextCacheView {
  readonly hitLabel: string;
  readonly hitPercentLabel: string | null;
  readonly hitDetailLabel: string | null;
  readonly writeLabel: string | null;
  readonly writeValue: string | null;
  readonly expiresLabel: string | null;
  readonly expiresValue: string | null;
  readonly expiresTone: ComposerCacheExpiryTone | null;
}

export interface ComposerContextTokenTile {
  readonly id: "tokens-input" | "tokens-output" | "tokens-reasoning";
  readonly label: string;
  readonly value: string;
}

export interface ComposerContextActivityChip {
  readonly id: "turns" | "steps" | "subagents";
  readonly label: string;
  readonly value: string;
}

export interface ComposerContextActivityStat {
  readonly id: "duration" | "output-speed";
  readonly label: string;
  readonly value: string;
}

export interface ComposerContextActivityView {
  readonly counts: ReadonlyArray<ComposerContextActivityChip>;
  readonly stats: ReadonlyArray<ComposerContextActivityStat>;
}

export interface ComposerContextFooterView {
  readonly modelLabel: string | null;
  readonly models: string | null;
  readonly costLabel: string | null;
  readonly costValue: string | null;
}

export interface ComposerContextTooltipView {
  readonly hero: ComposerContextHeroView;
  readonly cache: ComposerContextCacheView | null;
  readonly tokens: ReadonlyArray<ComposerContextTokenTile>;
  readonly activity: ComposerContextActivityView | null;
  readonly footer: ComposerContextFooterView | null;
}

function deriveContextOccupancyPercent(
  contextWindow: ContextWindowSnapshot,
  usedTokens: number,
  maxTokens: number | null,
): number | null {
  if (maxTokens === null) return null;
  const raw =
    contextWindow.usedPercentage !== null && Number.isFinite(contextWindow.usedPercentage)
      ? contextWindow.usedPercentage
      : (usedTokens / maxTokens) * 100;
  return Math.max(0, Math.min(100, raw));
}

export function deriveComposerContextBarView(
  contextWindow: ContextWindowSnapshot,
  averageCacheHitRate: number | null,
  formattingLocale: string | undefined,
): ComposerContextBarView {
  const usedTokens = Math.max(0, contextWindow.usedTokens);
  const usedLabel = formatContextWindowTokens(usedTokens, formattingLocale);
  const maxTokens =
    contextWindow.maxTokens != null &&
    Number.isFinite(contextWindow.maxTokens) &&
    contextWindow.maxTokens > 0
      ? contextWindow.maxTokens
      : null;
  const maxLabel =
    maxTokens !== null ? formatContextWindowTokens(maxTokens, formattingLocale) : null;
  const tokenSummary = maxLabel !== null ? `${usedLabel}/${maxLabel}` : usedLabel;

  const fillPercent = deriveContextOccupancyPercent(contextWindow, usedTokens, maxTokens);
  const usedPercent = fillPercent !== null ? Math.round(fillPercent) : null;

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
  };
}

function intlLocaleOf(locale: string | undefined): string {
  return locale === undefined || locale === "en" ? "en-US" : locale;
}

function formatWholeSecondsDuration(totalSeconds: number, resolve: MessageResolver): string {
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

export function formatElapsedDuration(ms: number, resolve: MessageResolver): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  if (safeMs < 10_000) {
    const seconds = (Math.max(100, safeMs) / 1_000).toFixed(1).replace(/\.0$/, "");
    return resolve(msg`${{ seconds }}s`);
  }
  return formatWholeSecondsDuration(Math.round(safeMs / 1_000), resolve);
}

export function formatCacheCountdown(
  expiresAt: string,
  nowMs: number,
  resolve: MessageResolver,
): string | null {
  const expiresAtMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresAtMs)) return null;
  const remainingMs = expiresAtMs - nowMs;
  if (remainingMs <= 0) {
    return resolve(msg("Expired"));
  }
  return formatWholeSecondsDuration(Math.ceil(remainingMs / 1_000), resolve);
}

export function formatOutputSpeed(tokensPerSecond: number, resolve: MessageResolver): string {
  const formatted =
    tokensPerSecond >= 100
      ? `${Math.round(tokensPerSecond)}`
      : tokensPerSecond.toFixed(1).replace(/\.0$/, "");
  return resolve(msg`${{ speed: formatted }} tok/s`);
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

export function deriveComposerContextTone(
  fillPercent: number | null,
  autoCompactPercent: number | null,
): ComposerContextTone {
  if (fillPercent === null || !Number.isFinite(fillPercent)) return "normal";
  if (fillPercent >= 90 || (autoCompactPercent !== null && fillPercent >= autoCompactPercent)) {
    return "error";
  }
  if (
    fillPercent >= 80 ||
    (autoCompactPercent !== null && fillPercent >= Math.max(autoCompactPercent - 10, 75))
  ) {
    return "warning";
  }
  return "normal";
}

function deriveRawQuotaRemaining(window: ServerProviderUsageWindow): number {
  return Number.isFinite(window.usedPercent)
    ? Math.max(0, Math.min(100, 100 - (window.usedPercent ?? 0)))
    : 100;
}

export function deriveComposerContextTooltipView(input: {
  readonly contextWindow: ContextWindowSnapshot;
  readonly averageCacheHitRate: number | null;
  readonly sessionMetrics?: ProviderThreadSessionMetrics | null | undefined;
  readonly nowMs: number;
  readonly resolve: MessageResolver;
  readonly locale: string;
  readonly formattingLocale?: string | undefined;
}): ComposerContextTooltipView {
  const { resolve, locale } = input;
  const intlLocale = intlLocaleOf(locale);
  const formattingLocale = input.formattingLocale ?? locale;
  const { contextWindow, sessionMetrics } = input;

  const rawUsedTokens = Math.max(0, contextWindow.usedTokens);
  const usedTokens = Math.round(rawUsedTokens);
  const rawMaxTokens =
    contextWindow.maxTokens != null &&
    Number.isFinite(contextWindow.maxTokens) &&
    contextWindow.maxTokens > 0
      ? contextWindow.maxTokens
      : null;
  const maxTokens = rawMaxTokens !== null ? Math.round(rawMaxTokens) : null;
  const occupancyPercent = deriveContextOccupancyPercent(
    contextWindow,
    rawUsedTokens,
    rawMaxTokens,
  );
  const usedPercent = occupancyPercent !== null ? Math.round(occupancyPercent) : null;

  const usedTokensLabel = usedTokens.toLocaleString(intlLocale);
  const maxTokensLabel = maxTokens !== null ? maxTokens.toLocaleString(intlLocale) : null;
  const tokenSummary =
    maxTokensLabel !== null
      ? `${usedTokensLabel} / ${maxTokensLabel}`
      : resolve(msg`${{ tokens: usedTokensLabel }} tokens`);

  const remainingTokens =
    rawMaxTokens !== null && rawMaxTokens > rawUsedTokens ? rawMaxTokens - rawUsedTokens : null;
  const remainingLabel =
    remainingTokens !== null
      ? resolve(
          msg`${{ tokens: formatContextWindowTokens(remainingTokens, formattingLocale) }} left`,
        )
      : null;

  const effectiveCacheHitRate =
    input.averageCacheHitRate ?? sessionMetrics?.averageCacheHitRate ?? null;
  const clampedCacheRate =
    effectiveCacheHitRate !== null && Number.isFinite(effectiveCacheHitRate)
      ? Math.max(0, Math.min(1, effectiveCacheHitRate))
      : null;
  const cachedSegmentPercent = clampedCacheRate !== null ? clampedCacheRate * 100 : null;
  const uncachedSegmentPercent = cachedSegmentPercent !== null ? 100 - cachedSegmentPercent : null;
  const cachedPercentRounded =
    cachedSegmentPercent !== null ? Math.round(cachedSegmentPercent) : null;
  const uncachedPercentRounded =
    cachedPercentRounded !== null ? Math.max(0, 100 - cachedPercentRounded) : null;

  const rawAutoCompactThreshold =
    sessionMetrics?.autoCompactThreshold ?? contextWindow.autoCompactThreshold;
  const validAutoCompactThreshold =
    rawAutoCompactThreshold != null &&
    Number.isFinite(rawAutoCompactThreshold) &&
    rawAutoCompactThreshold > 0
      ? rawAutoCompactThreshold
      : null;
  const autoCompactPercent =
    validAutoCompactThreshold !== null && rawMaxTokens !== null
      ? Math.max(0, Math.min(100, (validAutoCompactThreshold / rawMaxTokens) * 100))
      : null;

  const compactionCount = sessionMetrics?.compactionCount ?? 0;

  const hero: ComposerContextHeroView = {
    title: resolve(msg("Context window")),
    usedTokensLabel,
    maxTokensLabel,
    tokenSummary,
    remainingLabel,
    fillPercent: occupancyPercent,
    usedPercent,
    tone: deriveComposerContextTone(occupancyPercent, autoCompactPercent),
    cachedSegmentPercent,
    uncachedSegmentPercent,
    cachedLegendLabel:
      cachedPercentRounded !== null
        ? resolve(msg`Cached ${{ percent: cachedPercentRounded }}%`)
        : null,
    uncachedLegendLabel:
      uncachedPercentRounded !== null
        ? resolve(msg`Uncached ${{ percent: uncachedPercentRounded }}%`)
        : null,
    autoCompactLabel: validAutoCompactThreshold !== null ? resolve(msg("Auto-compact")) : null,
    autoCompactValue:
      validAutoCompactThreshold !== null
        ? formatContextWindowTokens(validAutoCompactThreshold, formattingLocale)
        : null,
    autoCompactPercent,
    compactionsLabel: compactionCount > 0 ? resolve(msg("Compactions")) : null,
    compactionsValue: compactionCount > 0 ? formatCount(compactionCount, intlLocale) : null,
  };

  let hitPercentLabel: string | null = null;
  let hitDetailLabel: string | null = null;
  if (cachedPercentRounded !== null) {
    const totalCacheInput = sessionMetrics?.totalCacheInputTokens ?? 0;
    const totalCached = sessionMetrics?.totalCachedInputTokens ?? 0;
    hitPercentLabel = `${cachedPercentRounded}%`;
    if (totalCacheInput > 0) {
      hitDetailLabel = `${Math.round(totalCached).toLocaleString(intlLocale)} / ${Math.round(totalCacheInput).toLocaleString(intlLocale)}`;
    }
  }

  const cacheCreationTokens = sessionMetrics?.totalCacheCreationTokens ?? null;
  const hasCacheWrite =
    cacheCreationTokens !== null && Number.isFinite(cacheCreationTokens) && cacheCreationTokens > 0;

  let expiresValue: string | null = null;
  let expiresTone: ComposerCacheExpiryTone | null = null;
  const promptCacheExpiresAt = sessionMetrics?.promptCacheExpiresAt ?? null;
  if (promptCacheExpiresAt !== null) {
    const countdown = formatCacheCountdown(promptCacheExpiresAt, input.nowMs, resolve);
    if (countdown !== null) {
      expiresValue = countdown;
      const remainingMs = Date.parse(promptCacheExpiresAt) - input.nowMs;
      expiresTone = remainingMs <= 0 ? "expired" : remainingMs <= 60_000 ? "expiring" : "live";
    }
  }

  const cache: ComposerContextCacheView | null =
    hitPercentLabel !== null || hasCacheWrite || expiresValue !== null
      ? {
          hitLabel: resolve(msg("Cache hit")),
          hitPercentLabel,
          hitDetailLabel,
          writeLabel: hasCacheWrite ? resolve(msg("Cache write")) : null,
          writeValue: hasCacheWrite ? formatTokens(cacheCreationTokens) : null,
          expiresLabel: expiresValue !== null ? resolve(msg("Cache expires")) : null,
          expiresValue,
          expiresTone,
        }
      : null;

  const tokens: Array<ComposerContextTokenTile> = [];
  const totalInputTokens = sessionMetrics?.totalInputTokens ?? null;
  if (totalInputTokens !== null && Number.isFinite(totalInputTokens) && totalInputTokens > 0) {
    tokens.push({
      id: "tokens-input",
      label: resolve(msg("Input tokens")),
      value: formatTokens(totalInputTokens),
    });
  }
  const totalOutputTokens = sessionMetrics?.totalOutputTokens ?? null;
  if (totalOutputTokens !== null && Number.isFinite(totalOutputTokens) && totalOutputTokens > 0) {
    tokens.push({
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
    tokens.push({
      id: "tokens-reasoning",
      label: resolve(msg("Reasoning")),
      value: formatTokens(totalReasoningTokens),
    });
  }

  const activityCounts: Array<ComposerContextActivityChip> = [];
  const turnCount = sessionMetrics?.turnCount ?? 0;
  if (turnCount > 0) {
    activityCounts.push({
      id: "turns",
      label: resolve(msg("Turns")),
      value: formatCount(turnCount, intlLocale),
    });
  }
  const stepCount = sessionMetrics?.stepCount ?? 0;
  if (stepCount > 0) {
    activityCounts.push({
      id: "steps",
      label: resolve(msg("Steps")),
      value: formatCount(stepCount, intlLocale),
    });
  }
  const subagentCount = sessionMetrics?.subagentCount ?? 0;
  if (subagentCount > 0) {
    activityCounts.push({
      id: "subagents",
      label: resolve(msg("Subagents")),
      value: formatCount(subagentCount, intlLocale),
    });
  }

  const activityStats: Array<ComposerContextActivityStat> = [];
  const totalDurationMs = sessionMetrics?.totalDurationMs ?? null;
  if (totalDurationMs !== null && Number.isFinite(totalDurationMs) && totalDurationMs > 0) {
    activityStats.push({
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
    activityStats.push({
      id: "output-speed",
      label: resolve(msg("Output speed")),
      value: formatOutputSpeed(outputTokensPerSecond, resolve),
    });
  }

  const activity: ComposerContextActivityView | null =
    activityCounts.length > 0 || activityStats.length > 0
      ? { counts: activityCounts, stats: activityStats }
      : null;

  const modelsList = sessionMetrics?.models ?? [];
  const models = modelsList.length > 0 ? modelsList.join(", ") : null;
  const cost = sessionMetrics?.cost ?? contextWindow.cost ?? null;
  const hasCost = cost !== null && Number.isFinite(cost.amount) && cost.amount >= 0;

  const footer: ComposerContextFooterView | null =
    models !== null || hasCost
      ? {
          modelLabel:
            models !== null
              ? resolve(msg({ context: "model that executed the session" })`Model`)
              : null,
          models,
          costLabel: hasCost ? resolve(msg("Cost")) : null,
          costValue: hasCost ? formatSessionCost(cost, intlLocale) : null,
        }
      : null;

  return { hero, cache, tokens, activity, footer };
}

export type ComposerQuotaTone = "healthy" | "warning" | "error";

export interface ComposerQuotaRingItem {
  readonly key: string;
  readonly id: string;
  readonly shortLabel: string;
  readonly label: string;
  readonly remainingPercent: number;
  readonly tone: ComposerQuotaTone;
  readonly resetsAt: string | undefined;
  readonly window: ServerProviderUsageWindow;
}

export interface ComposerQuotaTooltipView {
  readonly label: string;
  readonly remainingPercent: number;
  readonly fillPercent: number;
  readonly tone: ComposerQuotaTone;
  readonly remainingLabel: string;
  readonly resetLine: string | null;
}

export function deriveComposerQuotaTone(remaining: number): ComposerQuotaTone {
  const clamped = Number.isFinite(remaining) ? Math.max(0, Math.min(100, remaining)) : 0;
  if (clamped <= 10) return "error";
  if (clamped <= 20) return "warning";
  return "healthy";
}

export function formatShortQuotaWindowLabel(
  window: Pick<ServerProviderUsageWindow, "id" | "kind" | "label" | "windowDurationMins">,
  resolve: MessageResolver,
): string {
  const formatDays = (days: number) =>
    resolve(msg({ context: "compact day count, e.g. 7d quota window" })`${{ days }}d`);
  const formatHours = (hours: number) =>
    resolve(msg({ context: "compact hour count, e.g. 5h quota window" })`${{ hours }}h`);
  const formatMinutes = (minutes: number) =>
    resolve(msg({ context: "compact minute count, e.g. 30m quota window" })`${{ minutes }}m`);

  const mins = window.windowDurationMins;
  if (mins !== undefined && Number.isFinite(mins) && mins > 0) {
    if (mins >= 1440 && mins % 1440 === 0) return formatDays(mins / 1440);
    if (mins >= 60 && mins % 60 === 0) return formatHours(mins / 60);
    if (mins >= 1440) return formatDays(Math.round(mins / 1440));
    return formatMinutes(Math.round(mins));
  }
  switch (window.kind) {
    case "session":
      return formatHours(5);
    case "weekly":
      return formatDays(7);
    case "monthly":
      return formatDays(30);
    default:
      return window.label;
  }
}

export function deriveComposerQuotaRingItems(
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  resolve: MessageResolver,
): ReadonlyArray<ComposerQuotaRingItem> {
  const baseLabels = windows.map((window) => formatShortQuotaWindowLabel(window, resolve));
  const labelCounts = new Map<string, number>();
  for (const label of baseLabels) {
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  }
  const idCounts = new Map<string, number>();
  for (const window of windows) {
    idCounts.set(window.id, (idCounts.get(window.id) ?? 0) + 1);
  }

  return windows.map((window, index) => {
    const baseLabel = baseLabels[index]!;
    let shortLabel = baseLabel;
    if ((labelCounts.get(baseLabel) ?? 0) > 1) {
      // Only a model-scoped window spares an unknown model. Newer servers label it by
      // model name alone ("Fable"), older ones as "Weekly · Fable".
      const modelScoped = !windowLimitsModel(window, null);
      const suffix = window.label
        .split("·")
        .at(modelScoped ? -1 : 1)
        ?.trim();
      if (suffix) {
        shortLabel = `${baseLabel} ${suffix}`;
      }
    }
    const left = remainingPercent(window);
    const rawRemaining = deriveRawQuotaRemaining(window);
    return {
      key: (idCounts.get(window.id) ?? 0) > 1 ? `${window.id}:${index}` : window.id,
      id: window.id,
      shortLabel,
      label: window.label,
      remainingPercent: left,
      tone: deriveComposerQuotaTone(rawRemaining),
      resetsAt: window.resetsAt,
      window,
    };
  });
}

export function deriveComposerQuotaTooltipView(input: {
  readonly window: ServerProviderUsageWindow;
  readonly nowMs: number;
  readonly timestampFormat: TimestampFormat;
  readonly resolve: MessageResolver;
}): ComposerQuotaTooltipView {
  const { resolve } = input;
  const remaining = remainingPercent(input.window);
  const rawRemaining = deriveRawQuotaRemaining(input.window);
  const remainingLabel = resolve(msg`${{ remaining }}% left`);
  const resetsAtMs = input.window.resetsAt ? Date.parse(input.window.resetsAt) : Number.NaN;

  let resetLine: string | null = null;
  if (input.window.resetsAt && Number.isFinite(resetsAtMs) && resetsAtMs > input.nowMs) {
    const time = formatUpcomingTimestamp(
      input.window.resetsAt,
      input.timestampFormat,
      input.nowMs,
      undefined,
      resolve,
    );
    const remainingMs = resetsAtMs - input.nowMs;
    resetLine =
      remainingMs < 60_000
        ? resolve(msg`Resets momentarily · ${{ time }}`)
        : resolve(
            msg`Resets in ${{ duration: formatDuration(remainingMs, resolve) }} · ${{ time }}`,
          );
  }

  return {
    label: input.window.label,
    remainingPercent: remaining,
    fillPercent: rawRemaining,
    tone: deriveComposerQuotaTone(rawRemaining),
    remainingLabel,
    resetLine,
  };
}
