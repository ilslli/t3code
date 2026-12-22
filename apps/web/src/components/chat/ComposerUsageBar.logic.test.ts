import type {
  ContextWindowSnapshot,
  ProviderThreadSessionMetrics,
} from "@t3tools/client-runtime/state/context-window";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import type { MessageResolver } from "../../i18n/messages";
import {
  deriveComposerContextBarView,
  deriveComposerContextTone,
  deriveComposerContextTooltipView,
  deriveComposerQuotaRingItems,
  deriveComposerQuotaTone,
  deriveComposerQuotaTooltipView,
  formatCacheCountdown,
  formatElapsedDuration,
  formatOutputSpeed,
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
      "en",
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
    });
  });

  it("falls back to solid mode when averageCacheHitRate is null", () => {
    const view = deriveComposerContextBarView(
      snapshot({ usedTokens: 170_000, maxTokens: 200_000, usedPercentage: 85 }),
      null,
      "en",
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
    });
  });

  it("uses the formatting locale for fractional compact token counts without a maximum", () => {
    const view = deriveComposerContextBarView(
      snapshot({
        usedTokens: 1_240,
        maxTokens: null,
        remainingTokens: null,
        usedPercentage: null,
        remainingPercentage: null,
      }),
      0.5,
      "de",
    );
    expect(view).toEqual({
      usedLabel: "1,2k",
      maxLabel: null,
      tokenSummary: "1,2k",
      fillPercent: null,
      usedPercent: null,
      cachedSegmentPercent: 50,
      uncachedSegmentPercent: 50,
      cacheHitPercent: 50,
    });
  });

  it("clamps occupancy and cache hit rate within 0..100 without adding tone", () => {
    const view = deriveComposerContextBarView(
      snapshot({ usedTokens: 240_000, maxTokens: 200_000, usedPercentage: 120 }),
      1.4,
      "en",
    );
    expect(view).toEqual({
      usedLabel: "240k",
      maxLabel: "200k",
      tokenSummary: "240k/200k",
      fillPercent: 100,
      usedPercent: 100,
      cachedSegmentPercent: 100,
      uncachedSegmentPercent: 0,
      cacheHitPercent: 100,
    });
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

describe("deriveComposerContextTone", () => {
  it("classifies context occupancy tone with and without auto-compact thresholds", () => {
    expect(deriveComposerContextTone(null, null)).toBe("normal");
    expect(deriveComposerContextTone(62.5, 80)).toBe("normal");
    expect(deriveComposerContextTone(75, 80)).toBe("warning");
    expect(deriveComposerContextTone(80, 80)).toBe("error");
    expect(deriveComposerContextTone(79.5, null)).toBe("normal");
    expect(deriveComposerContextTone(80, null)).toBe("warning");
    expect(deriveComposerContextTone(90, null)).toBe("error");
  });
});

describe("deriveComposerContextTooltipView", () => {
  it("builds structured hero, cache, token, activity, and footer views when full session metrics are present", () => {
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
      resolve: mSource,
      locale: "en",
    });

    expect(view).toEqual({
      hero: {
        title: "Context window",
        usedTokensLabel: "125,000",
        maxTokensLabel: "200,000",
        tokenSummary: "125,000 / 200,000",
        remainingLabel: "75k left",
        fillPercent: 62.5,
        usedPercent: 63,
        tone: "normal",
        cachedSegmentPercent: 80,
        uncachedSegmentPercent: 20,
        cachedLegendLabel: "Cached 80%",
        uncachedLegendLabel: "Uncached 20%",
        autoCompactLabel: "Auto-compact",
        autoCompactValue: "160k",
        autoCompactPercent: 80,
        compactionsLabel: "Compactions",
        compactionsValue: "2",
      },
      cache: {
        hitLabel: "Cache hit",
        hitPercentLabel: "80%",
        hitDetailLabel: "40,000 / 50,000",
        writeLabel: "Cache write",
        writeValue: "4.20K",
        expiresLabel: "Cache expires",
        expiresValue: "4m 12s",
        expiresTone: "live",
      },
      tokens: [
        { id: "tokens-input", label: "Input tokens", value: "50K" },
        { id: "tokens-output", label: "Output tokens", value: "1.50K" },
        { id: "tokens-reasoning", label: "Reasoning", value: "450" },
      ],
      activity: {
        counts: [
          { id: "turns", label: "Turns", value: "3" },
          { id: "steps", label: "Steps", value: "6" },
          { id: "subagents", label: "Subagents", value: "1" },
        ],
        stats: [
          { id: "duration", label: "Duration", value: "2m 5s" },
          { id: "output-speed", label: "Output speed", value: "75 tok/s" },
        ],
      },
      footer: {
        modelLabel: "Model",
        models: "claude-opus-4-6",
        costLabel: "Cost",
        costValue: "$0.42",
      },
    });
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
      resolve: mSource,
      locale: "en",
    });

    expect(view).toEqual({
      hero: {
        title: "Context window",
        usedTokensLabel: "18,400",
        maxTokensLabel: null,
        tokenSummary: "18,400 tokens",
        remainingLabel: null,
        fillPercent: null,
        usedPercent: null,
        tone: "normal",
        cachedSegmentPercent: null,
        uncachedSegmentPercent: null,
        cachedLegendLabel: null,
        uncachedLegendLabel: null,
        autoCompactLabel: null,
        autoCompactValue: null,
        autoCompactPercent: null,
        compactionsLabel: null,
        compactionsValue: null,
      },
      cache: null,
      tokens: [],
      activity: null,
      footer: null,
    });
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
      resolve: mSource,
      locale: "en",
    });

    expect(view.cache).toEqual({
      hitLabel: "Cache hit",
      hitPercentLabel: "0%",
      hitDetailLabel: "0 / 8,000",
      writeLabel: null,
      writeValue: null,
      expiresLabel: "Cache expires",
      expiresValue: "Expired",
      expiresTone: "expired",
    });

    const speedStat = view.activity?.stats.find((stat) => stat.id === "output-speed");
    expect(speedStat?.value).toBe("42.3 tok/s");

    expect(view.footer?.costValue).toBe("$0.0042");
    expect(formatSessionCost({ amount: 1.5, currency: "credits" }, "en")).toBe("1.50 credits");
  });

  it("resolves output speed through the provided message resolver", () => {
    const taggedResolve = ((message, values) =>
      `[loc:${mSource(message, values)}]`) as MessageResolver;
    expect(formatOutputSpeed(75, taggedResolve)).toBe("[loc:75 tok/s]");

    const view = deriveComposerContextTooltipView({
      contextWindow: snapshot(),
      averageCacheHitRate: null,
      sessionMetrics: sessionMetrics({ outputTokensPerSecond: 120.4 }),
      nowMs: Date.parse("2026-12-03T05:01:00.000Z"),
      resolve: taggedResolve,
      locale: "en",
    });
    const speedStat = view.activity?.stats.find((stat) => stat.id === "output-speed");
    expect(speedStat?.value).toBe("[loc:120 tok/s]");
  });

  it("matches bar occupancy percentage with tooltip occupancy for fractional token inputs", () => {
    const fractional = snapshot({
      usedTokens: 100.4,
      maxTokens: 200.9,
      usedPercentage: null,
    });
    const bar = deriveComposerContextBarView(fractional, null, undefined);
    const tooltip = deriveComposerContextTooltipView({
      contextWindow: fractional,
      averageCacheHitRate: null,
      nowMs: Date.parse("2026-12-03T05:01:00.000Z"),
      resolve: mSource,
      locale: "en",
    });
    expect(bar.usedPercent).toBe(50);
    expect(tooltip.hero.usedPercent).toBe(50);
    expect(tooltip.hero.tokenSummary).toBe("100 / 201");
  });
});

describe("duration formatting helpers", () => {
  it("formats elapsed durations across sub-10s, seconds, minutes, and hours", () => {
    expect(formatElapsedDuration(4_500, mSource)).toBe("4.5s");
    expect(formatElapsedDuration(45_000, mSource)).toBe("45s");
    expect(formatElapsedDuration(120_000, mSource)).toBe("2m");
    expect(formatElapsedDuration(125_000, mSource)).toBe("2m 5s");
    expect(formatElapsedDuration(3_600_000, mSource)).toBe("1h");
    expect(formatElapsedDuration(5_400_000, mSource)).toBe("1h 30m");
  });

  it("formats cache countdown across expired, seconds, minutes, and hours", () => {
    const nowMs = Date.parse("2026-12-03T05:00:00.000Z");
    expect(formatCacheCountdown("2026-12-03T05:00:00.000Z", nowMs, mSource)).toBe("Expired");
    expect(formatCacheCountdown("2026-12-03T05:00:30.000Z", nowMs, mSource)).toBe("30s");
    expect(formatCacheCountdown("2026-12-03T05:04:00.000Z", nowMs, mSource)).toBe("4m");
    expect(formatCacheCountdown("2026-12-03T05:04:12.000Z", nowMs, mSource)).toBe("4m 12s");
    expect(formatCacheCountdown("2026-12-03T07:00:00.000Z", nowMs, mSource)).toBe("2h");
    expect(formatCacheCountdown("2026-12-03T07:15:00.000Z", nowMs, mSource)).toBe("2h 15m");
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
    expect(formatShortQuotaWindowLabel(window, mSource)).toBe(expected);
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

    const items = deriveComposerQuotaRingItems(windows, mSource);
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

  it("names Claude's per-model weekly allowance when the server labels it by model alone", () => {
    const windows: ServerProviderUsageWindow[] = [
      {
        id: "seven_day",
        kind: "weekly",
        label: "Weekly",
        usedPercent: 40,
        windowDurationMins: 10_080,
      },
      {
        id: "seven_day_fable",
        kind: "weekly",
        label: "Fable",
        usedPercent: 60,
        windowDurationMins: 10_080,
      },
    ];

    const items = deriveComposerQuotaRingItems(windows, mSource);
    expect(items.map(({ id, shortLabel }) => ({ id, shortLabel }))).toEqual([
      { id: "seven_day", shortLabel: "7d" },
      { id: "seven_day_fable", shortLabel: "7d Fable" },
    ]);
  });

  it("classifies quota ring tones from unrounded remaining percentage while rounding displayed text", () => {
    const windows: ServerProviderUsageWindow[] = [
      {
        id: "just-above-warning",
        kind: "session",
        label: "Session",
        usedPercent: 79.6,
        windowDurationMins: 300,
      },
      {
        id: "exact-warning",
        kind: "session",
        label: "Session",
        usedPercent: 80,
        windowDurationMins: 300,
      },
      {
        id: "just-above-error",
        kind: "weekly",
        label: "Weekly",
        usedPercent: 89.6,
        windowDurationMins: 10_080,
      },
      {
        id: "exact-error",
        kind: "weekly",
        label: "Weekly",
        usedPercent: 90,
        windowDurationMins: 10_080,
      },
    ];

    const items = deriveComposerQuotaRingItems(windows, mSource);
    expect(items.map(({ id, remainingPercent, tone }) => ({ id, remainingPercent, tone }))).toEqual(
      [
        { id: "just-above-warning", remainingPercent: 20, tone: "healthy" },
        { id: "exact-warning", remainingPercent: 20, tone: "warning" },
        { id: "just-above-error", remainingPercent: 10, tone: "warning" },
        { id: "exact-error", remainingPercent: 10, tone: "error" },
      ],
    );
  });

  it("disambiguates duplicate short labels generically without checking vendor ID prefixes", () => {
    const windows: ServerProviderUsageWindow[] = [
      {
        id: "weekly_pro",
        kind: "weekly",
        label: "Weekly · Pro",
        usedPercent: 15,
        windowDurationMins: 10_080,
      },
      {
        id: "weekly_flash",
        kind: "weekly",
        label: "Weekly · Flash",
        usedPercent: 25,
        windowDurationMins: 10_080,
      },
    ];

    const items = deriveComposerQuotaRingItems(windows, mSource);
    expect(items.map(({ id, shortLabel }) => ({ id, shortLabel }))).toEqual([
      { id: "weekly_pro", shortLabel: "7d Pro" },
      { id: "weekly_flash", shortLabel: "7d Flash" },
    ]);
  });

  it("resolves compact quota window labels through the provided message resolver", () => {
    const taggedResolve = ((message, values) =>
      `[loc:${mSource(message, values)}]`) as MessageResolver;
    const windows: ServerProviderUsageWindow[] = [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent: 10,
        windowDurationMins: 300,
      },
      {
        id: "weekly",
        kind: "weekly",
        label: "Weekly",
        usedPercent: 20,
        windowDurationMins: 10_080,
      },
      { id: "burst", kind: "other", label: "Burst", usedPercent: 30, windowDurationMins: 90 },
    ];

    expect(formatShortQuotaWindowLabel(windows[0]!, taggedResolve)).toBe("[loc:5h]");
    const items = deriveComposerQuotaRingItems(windows, taggedResolve);
    expect(items.map((item) => item.shortLabel)).toEqual(["[loc:5h]", "[loc:7d]", "[loc:90m]"]);
  });
});

describe("deriveComposerQuotaTooltipView", () => {
  const nowMs = Date.parse("2026-12-03T05:00:00.000Z");

  it("includes full label, remaining percent, reset countdown, and formatted reset time", () => {
    const view = deriveComposerQuotaTooltipView({
      window: {
        id: "gemini-5h",
        kind: "session",
        label: "Gemini · 5 hours",
        usedPercent: 6,
        windowDurationMins: 300,
        resetsAt: "2026-12-03T07:15:00.000Z",
      },
      nowMs,
      timestampFormat: "24-hour",
      resolve: mSource,
    });

    expect(view.label).toBe("Gemini · 5 hours");
    expect(view.remainingPercent).toBe(94);
    expect(view.fillPercent).toBe(94);
    expect(view.tone).toBe("healthy");
    expect(view.remainingLabel).toBe("94% left");
    expect(view.resetLine).toContain("Resets in 2h 15m");
    expect(view.resetLine).toContain("·");
  });

  it("omits resetLine for unactivated windows without resetsAt or with past resetsAt", () => {
    const unactivated = deriveComposerQuotaTooltipView({
      window: {
        id: "3p-5h",
        kind: "session",
        label: "Claude and GPT · 5 hours",
        usedPercent: 0,
        windowDurationMins: 300,
      },
      nowMs,
      timestampFormat: "24-hour",
      resolve: mSource,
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
      resolve: mSource,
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
      resolve: mSource,
    });
    expect(momentary.resetLine).toContain("Resets momentarily");
    expect(momentary.resetLine).toContain("·");
  });
});
