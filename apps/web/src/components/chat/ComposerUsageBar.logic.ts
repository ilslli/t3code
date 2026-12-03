import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";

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

export function deriveComposerContextBarView(
  contextWindow: ContextWindowSnapshot,
  averageCacheHitRate: number | null,
): ComposerContextBarView {
  const usedTokens = Math.max(0, contextWindow.usedTokens);
  const usedLabel = formatContextWindowTokens(usedTokens);
  const maxTokens =
    contextWindow.maxTokens !== null &&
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
