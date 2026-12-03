import type {
  ContextWindowSnapshot,
  ProviderThreadSessionMetrics,
} from "@t3tools/client-runtime/state/context-window";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveComposerContextBarView,
  deriveComposerContextTooltipView,
  deriveComposerQuotaRingItems,
  deriveComposerQuotaTone,
  deriveComposerQuotaTooltipView,
  formatSessionCost,
  formatShortQuotaWindowLabel,
} from "./ComposerUsageBar.logic";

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

function sessionMetrics(
  overrides: Partial<ProviderThreadSessionMetrics> = {},
): ProviderThreadSessionMetrics {
  return {
    usedTokens: 125_000,
    maxTokens: 200_000,
    remainingTokens: 75_000,
    usedPercentage: 62.5,
    autoCompactThreshold: 160_000,
    compactsAutomatically: true,
    compactionCount: 2,
    averageCacheHitRate: 0.8,
    totalCachedInputTokens: 40_000,
    totalCacheInputTokens: 50_000,
    totalCacheCreationTokens: 4_200,
    promptCacheExpiresAt: "2026-12-03T05:05:30.000Z",
    totalInputTokens: 50_000,
    totalOutputTokens: 1_500,
    totalReasoningTokens: 450,
    turnCount: 3,
    stepCount: 6,
    toolCallCount: 3,
    commandExecutionCount: 2,
    fileChangeCount: 1,
    subagentCount: 1,
    totalDurationMs: 125_000,
    effectiveGenerationMs: 20_000,
    outputTokensPerSecond: 75,
    models: ["claude-opus-4-6"],
    cost: { amount: 0.42, currency: "USD" },
    ...overrides,
  };
}

describe("deriveComposerContextTooltipView", () => {
  it("builds all five structured sections when full session metrics are present", () => {
    const view = deriveComposerContextTooltipView({
      contextWindow: snapshot({
        usedTokens: 125_000,
        maxTokens: 200_000,
        usedPercentage: 62.5,
        autoCompactThreshold: 160_000,
      }),
      averageCacheHitRate: 0.8,
      sessionMetrics: sessionMetrics(),
      nowMs: Date.parse("2026-12-03T05:01:18.000Z"),
      locale: "en",
    });

    expect(view.sections).toEqual([
      {
        id: "context",
        rows: [
          { id: "context-usage", label: "Context", value: "125,000 / 200,000 (63%)" },
          { id: "auto-compact", label: "Auto-compact", value: "160,000" },
          { id: "compactions", label: "Compactions", value: "2" },
        ],
      },
      {
        id: "cache",
        rows: [
          { id: "cache-hit", label: "Cache hit", value: "80% (40K / 50K)" },
          { id: "cache-write", label: "Cache write", value: "4.20K" },
          { id: "cache-expires", label: "Cache expires", value: "4m 12s" },
        ],
      },
      {
        id: "tokens",
        rows: [
          { id: "tokens-input", label: "Input tokens", value: "50K" },
          { id: "tokens-output", label: "Output tokens", value: "1.50K" },
          { id: "tokens-reasoning", label: "Reasoning", value: "450" },
        ],
      },
      {
        id: "activity",
        rows: [
          { id: "turns", label: "Turns", value: "3" },
          { id: "steps", label: "Steps", value: "6" },
          { id: "subagents", label: "Subagents", value: "1" },
          { id: "duration", label: "Duration", value: "2m 5s" },
          { id: "output-speed", label: "Output speed", value: "75 tok/s" },
        ],
      },
      {
        id: "model",
        rows: [
          { id: "model", label: "Model", value: "claude-opus-4-6", mono: true },
          { id: "cost", label: "Cost", value: "$0.42" },
        ],
      },
    ]);
  });

  it("omits empty sections and optional rows with missing or zero values", () => {
    const view = deriveComposerContextTooltipView({
      contextWindow: snapshot({
        usedTokens: 18_400,
        maxTokens: null,
        usedPercentage: null,
        autoCompactThreshold: null,
      }),
      averageCacheHitRate: null,
      sessionMetrics: sessionMetrics({
        usedTokens: 18_400,
        maxTokens: null,
        usedPercentage: null,
        autoCompactThreshold: null,
        compactionCount: 0,
        averageCacheHitRate: null,
        totalCachedInputTokens: 0,
        totalCacheInputTokens: 0,
        totalCacheCreationTokens: 0,
        promptCacheExpiresAt: null,
        totalInputTokens: null,
        totalOutputTokens: null,
        totalReasoningTokens: 0,
        turnCount: 0,
        stepCount: 0,
        toolCallCount: 0,
        commandExecutionCount: 0,
        fileChangeCount: 0,
        subagentCount: 0,
        totalDurationMs: null,
        effectiveGenerationMs: null,
        outputTokensPerSecond: null,
        models: [],
        cost: null,
      }),
      nowMs: Date.parse("2026-12-03T05:01:18.000Z"),
      locale: "en",
    });

    expect(view.sections).toEqual([
      {
        id: "context",
        rows: [{ id: "context-usage", label: "Context", value: "18,400 tokens" }],
      },
    ]);
  });

  it("shows Expired when promptCacheExpiresAt is in the past and formats small and custom currency costs", () => {
    const view = deriveComposerContextTooltipView({
      contextWindow: snapshot(),
      averageCacheHitRate: 0,
      sessionMetrics: sessionMetrics({
        averageCacheHitRate: 0,
        totalCachedInputTokens: 0,
        totalCacheInputTokens: 8_000,
        totalCacheCreationTokens: null,
        promptCacheExpiresAt: "2026-12-03T05:00:00.000Z",
        outputTokensPerSecond: 42.34,
        cost: { amount: 0.0042, currency: "USD" },
      }),
      nowMs: Date.parse("2026-12-03T05:01:00.000Z"),
      locale: "en",
    });

    const cacheSection = view.sections.find((section) => section.id === "cache");
    expect(cacheSection?.rows).toEqual([
      { id: "cache-hit", label: "Cache hit", value: "0% (0 / 8K)" },
      { id: "cache-expires", label: "Cache expires", value: "Expired" },
    ]);

    const speedRow = view.sections
      .find((section) => section.id === "activity")
      ?.rows.find((row) => row.id === "output-speed");
    expect(speedRow?.value).toBe("42.3 tok/s");

    const costRow = view.sections
      .find((section) => section.id === "model")
      ?.rows.find((row) => row.id === "cost");
    expect(costRow?.value).toBe("$0.0042");

    expect(formatSessionCost({ amount: 1.5, currency: "credits" }, "en")).toBe("1.50 credits");
  });
});

describe("deriveComposerQuotaTone", () => {
  it.each([
    [0, "error"],
    [10, "error"],
    [11, "warning"],
    [20, "warning"],
    [21, "healthy"],
    [98, "healthy"],
    [100, "healthy"],
  ] as const)("maps %i% remaining to %s", (remaining, expected) => {
    expect(deriveComposerQuotaTone(remaining)).toBe(expected);
  });
});

describe("formatShortQuotaWindowLabel", () => {
  it.each([
    [
      { id: "five_hour", kind: "session" as const, label: "Session", windowDurationMins: 300 },
      "5h",
    ],
    [
      {
        id: "gemini-weekly",
        kind: "weekly" as const,
        label: "Gemini · Weekly",
        windowDurationMins: 10_080,
      },
      "7d",
    ],
    [
      { id: "monthly", kind: "monthly" as const, label: "Monthly", windowDurationMins: 43_200 },
      "30d",
    ],
    [{ id: "hourly", kind: "session" as const, label: "Hourly", windowDurationMins: 60 }, "1h"],
    [{ id: "custom", kind: "other" as const, label: "Burst", windowDurationMins: 90 }, "90m"],
    [{ id: "session_fallback", kind: "session" as const, label: "Session" }, "5h"],
    [{ id: "weekly_fallback", kind: "weekly" as const, label: "Weekly" }, "7d"],
    [{ id: "monthly_spend", kind: "monthly" as const, label: "Monthly spend" }, "30d"],
    [{ id: "custom_other", kind: "other" as const, label: "Credits" }, "Credits"],
  ])("formats %j as %s", (window, expected) => {
    expect(formatShortQuotaWindowLabel(window)).toBe(expected);
  });
});

describe("deriveComposerQuotaRingItems", () => {
  it("builds ring items with remaining percent, tone, short labels, and disambiguates scoped collisions", () => {
    const windows: ServerProviderUsageWindow[] = [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent: 2,
        windowDurationMins: 300,
        resetsAt: "2026-12-03T10:00:00.000Z",
      },
      {
        id: "seven_day",
        kind: "weekly",
        label: "Weekly",
        usedPercent: 80,
        windowDurationMins: 10_080,
        resetsAt: "2026-12-08T08:00:00.000Z",
      },
      {
        id: "seven_day_sonnet",
        kind: "weekly",
        label: "Weekly · Sonnet",
        usedPercent: 90,
        windowDurationMins: 10_080,
        resetsAt: "2026-12-08T08:00:00.000Z",
      },
    ];

    const items = deriveComposerQuotaRingItems(windows);
    expect(
      items.map(({ id, shortLabel, remainingPercent, tone }) => ({
        id,
        shortLabel,
        remainingPercent,
        tone,
      })),
    ).toEqual([
      { id: "five_hour", shortLabel: "5h", remainingPercent: 98, tone: "healthy" },
      { id: "seven_day", shortLabel: "7d", remainingPercent: 20, tone: "warning" },
      { id: "seven_day_sonnet", shortLabel: "7d Sonnet", remainingPercent: 10, tone: "error" },
    ]);
  });
});

describe("deriveComposerQuotaTooltipView", () => {
  const nowMs = Date.parse("2026-12-03T05:00:00.000Z");

  it("includes full label, remaining percent, reset countdown, and formatted reset time", () => {
    const view = deriveComposerQuotaTooltipView({
      window: {
        id: "gemini-five-hour",
        kind: "session",
        label: "Gemini · 5 hours",
        usedPercent: 6,
        windowDurationMins: 300,
        resetsAt: "2026-12-03T07:15:00.000Z",
      },
      nowMs,
      timestampFormat: "24-hour",
    });

    expect(view.label).toBe("Gemini · 5 hours");
    expect(view.remainingLabel).toBe("94% left");
    expect(view.resetLine).toContain("Resets in 2h 15m");
    expect(view.resetLine).toContain("·");
  });

  it("omits resetLine for unactivated windows without resetsAt or with past resetsAt", () => {
    const unactivated = deriveComposerQuotaTooltipView({
      window: {
        id: "claude-gpt-five-hour",
        kind: "session",
        label: "Claude and GPT · 5 hours",
        usedPercent: 0,
        windowDurationMins: 300,
      },
      nowMs,
      timestampFormat: "24-hour",
    });
    expect(unactivated.label).toBe("Claude and GPT · 5 hours");
    expect(unactivated.remainingLabel).toBe("100% left");
    expect(unactivated.resetLine).toBeNull();

    const expired = deriveComposerQuotaTooltipView({
      window: {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent: 10,
        windowDurationMins: 300,
        resetsAt: "2026-12-03T04:59:00.000Z",
      },
      nowMs,
      timestampFormat: "24-hour",
    });
    expect(expired.resetLine).toBeNull();
  });

  it("formats sub-minute resets as momentarily", () => {
    const momentary = deriveComposerQuotaTooltipView({
      window: {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent: 95,
        windowDurationMins: 300,
        resetsAt: "2026-12-03T05:00:30.000Z",
      },
      nowMs,
      timestampFormat: "24-hour",
    });
    expect(momentary.resetLine).toContain("Resets momentarily");
    expect(momentary.resetLine).toContain("·");
  });
});
