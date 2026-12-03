import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { describe, expect, it } from "vite-plus/test";

import { deriveComposerContextBarView } from "./ComposerUsageBar.logic";

function snapshot(overrides: Partial<ContextWindowSnapshot> = {}): ContextWindowSnapshot {
  return {
    usedTokens: 60_000,
    totalProcessedTokens: null,
    maxTokens: 200_000,
    remainingTokens: 140_000,
    usedPercentage: 30,
    remainingPercentage: 70,
    inputTokens: null,
    cachedInputTokens: null,
    outputTokens: null,
    reasoningOutputTokens: null,
    lastUsedTokens: null,
    lastInputTokens: null,
    lastCachedInputTokens: null,
    lastOutputTokens: null,
    lastReasoningOutputTokens: null,
    toolUses: null,
    durationMs: null,
    compactsAutomatically: true,
    autoCompactThreshold: null,
    cost: null,
    updatedAt: "2026-12-03T04:00:00.000Z",
    ...overrides,
  };
}

describe("deriveComposerContextBarView", () => {
  it("formats compact used/max, rounded percentage, and blue/orange cache split", () => {
    const view = deriveComposerContextBarView(
      snapshot({ usedTokens: 45_200, maxTokens: 200_000, usedPercentage: 22.6 }),
      0.75,
    );
    expect(view).toEqual({
      usedLabel: "45k",
      maxLabel: "200k",
      tokenSummary: "45k/200k",
      fillPercent: 22.6,
      usedPercent: 23,
      cachedSegmentPercent: 75,
      uncachedSegmentPercent: 25,
      cacheHitPercent: 75,
      tone: null,
    });
  });

  it("falls back to solid mode when averageCacheHitRate is null", () => {
    const view = deriveComposerContextBarView(
      snapshot({ usedTokens: 170_000, maxTokens: 200_000, usedPercentage: 85 }),
      null,
    );
    expect(view).toEqual({
      usedLabel: "170k",
      maxLabel: "200k",
      tokenSummary: "170k/200k",
      fillPercent: 85,
      usedPercent: 85,
      cachedSegmentPercent: null,
      uncachedSegmentPercent: null,
      cacheHitPercent: null,
      tone: "warning",
    });
  });

  it("degrades to used tokens only when maxTokens is unknown", () => {
    const view = deriveComposerContextBarView(
      snapshot({
        usedTokens: 12_400,
        maxTokens: null,
        remainingTokens: null,
        usedPercentage: null,
        remainingPercentage: null,
      }),
      0.5,
    );
    expect(view).toEqual({
      usedLabel: "12k",
      maxLabel: null,
      tokenSummary: "12k",
      fillPercent: null,
      usedPercent: null,
      cachedSegmentPercent: 50,
      uncachedSegmentPercent: 50,
      cacheHitPercent: 50,
      tone: null,
    });
  });

  it("clamps occupancy and cache hit rate and marks >=90% as error tone", () => {
    const view = deriveComposerContextBarView(
      snapshot({ usedTokens: 240_000, maxTokens: 200_000, usedPercentage: 120 }),
      1.4,
    );
    expect(view.fillPercent).toBe(100);
    expect(view.usedPercent).toBe(100);
    expect(view.cachedSegmentPercent).toBe(100);
    expect(view.uncachedSegmentPercent).toBe(0);
    expect(view.tone).toBe("error");
  });
});
