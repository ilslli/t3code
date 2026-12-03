import "~/index.css";

import type {
  ContextWindowSnapshot,
  ProviderThreadSessionMetrics,
} from "@t3tools/client-runtime/state/context-window";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { TooltipProvider } from "../ui/tooltip";
import { ComposerSurface } from "./ComposerSurface";
import { ComposerUsageBar } from "./ComposerUsageBar";

function contextSnapshot(overrides: Partial<ContextWindowSnapshot> = {}): ContextWindowSnapshot {
  return {
    usedTokens: 120_000,
    totalProcessedTokens: null,
    maxTokens: 200_000,
    remainingTokens: 80_000,
    usedPercentage: 60,
    remainingPercentage: 40,
    inputTokens: 118_000,
    cachedInputTokens: 88_500,
    outputTokens: 2_000,
    reasoningOutputTokens: 0,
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

describe("ComposerUsageBar", () => {
  it("takes zero height when neither context nor quota content is present", async () => {
    await using screen = await render(
      <div data-testid="wrapper">
        <ComposerUsageBar contextWindow={null} averageCacheHitRate={null} />
      </div>,
    );

    expect(screen.container.querySelector('[data-slot="composer-usage-bar"]')).toBeNull();
    expect(screen.getByTestId("wrapper").element().getBoundingClientRect().height).toBe(0);
  });

  it("renders persistent segmented blue/orange cache bar below ComposerSurface.Main", async () => {
    await using screen = await render(
      <div style={{ width: 640 }}>
        <ComposerSurface.Shell contextRow>
          <ComposerSurface.Host>
            <ComposerSurface.Main>
              <div style={{ height: 48 }}>Composer body</div>
            </ComposerSurface.Main>
          </ComposerSurface.Host>
          <ComposerUsageBar contextWindow={contextSnapshot()} averageCacheHitRate={0.75} />
        </ComposerSurface.Shell>
      </div>,
    );

    const bar = screen.container.querySelector<HTMLElement>('[data-slot="composer-usage-bar"]');
    const main = screen.container.querySelector<HTMLElement>(
      '[data-chat-composer-main-surface="true"]',
    );
    expect(bar).not.toBeNull();
    expect(main).not.toBeNull();
    // Outside and strictly below the main composer surface so focus/collapse transitions stay isolated.
    expect(main!.contains(bar)).toBe(false);
    expect(bar!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      main!.getBoundingClientRect().bottom - 1,
    );

    await expect.element(screen.getByText("Context")).toBeVisible();
    await expect.element(screen.getByText("120k/200k")).toBeVisible();
    await expect.element(screen.getByText("60%")).toBeVisible();

    const track = screen.container.querySelector<HTMLElement>(
      '[data-slot="composer-context-bar-track"]',
    )!;
    const fill = screen.container.querySelector<HTMLElement>(
      '[data-slot="composer-context-bar-fill"]',
    )!;
    const cached = screen.container.querySelector<HTMLElement>(
      '[data-slot="composer-context-bar-cached"]',
    )!;
    const uncached = screen.container.querySelector<HTMLElement>(
      '[data-slot="composer-context-bar-uncached"]',
    )!;

    expect(track.dataset.segmentMode).toBe("segmented");
    expect(screen.container.querySelector('[data-slot="composer-context-bar-solid"]')).toBeNull();

    const trackWidth = track.getBoundingClientRect().width;
    const fillWidth = fill.getBoundingClientRect().width;
    const cachedWidth = cached.getBoundingClientRect().width;
    const uncachedWidth = uncached.getBoundingClientRect().width;

    expect(fillWidth / trackWidth).toBeCloseTo(0.6, 1);
    expect(cachedWidth / fillWidth).toBeCloseTo(0.75, 1);
    expect(uncachedWidth / fillWidth).toBeCloseTo(0.25, 1);
    expect(cached.getBoundingClientRect().left).toBeLessThan(uncached.getBoundingClientRect().left);
  });

  it("falls back to single solid fill when the provider reports no cache fields", async () => {
    await using screen = await render(
      <ComposerUsageBar contextWindow={contextSnapshot()} averageCacheHitRate={null} />,
    );

    const track = screen.container.querySelector<HTMLElement>(
      '[data-slot="composer-context-bar-track"]',
    )!;
    const solid = screen.container.querySelector<HTMLElement>(
      '[data-slot="composer-context-bar-solid"]',
    );

    expect(track.dataset.segmentMode).toBe("solid");
    expect(solid).not.toBeNull();
    expect(solid!.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(screen.container.querySelector('[data-slot="composer-context-bar-cached"]')).toBeNull();
    expect(
      screen.container.querySelector('[data-slot="composer-context-bar-uncached"]'),
    ).toBeNull();
  });

  it("degrades to used tokens only when maxTokens is unknown", async () => {
    await using screen = await render(
      <ComposerUsageBar
        contextWindow={contextSnapshot({
          usedTokens: 18_400,
          maxTokens: null,
          remainingTokens: null,
          usedPercentage: null,
          remainingPercentage: null,
        })}
        averageCacheHitRate={0.6}
      />,
    );

    await expect.element(screen.getByText("Context")).toBeVisible();
    await expect.element(screen.getByText("18k")).toBeVisible();
    expect(screen.container.querySelector('[data-slot="composer-context-bar-track"]')).toBeNull();
    expect(screen.container.querySelector('[data-slot="composer-context-bar-percent"]')).toBeNull();
  });

  it("aligns leading and trailing slots at opposite ends and wraps cleanly on narrow widths", async () => {
    const view = (width: number) => (
      <div style={{ width }}>
        <ComposerUsageBar
          contextWindow={contextSnapshot()}
          averageCacheHitRate={0.5}
          trailing={<span data-testid="quota-slot">Quota 92%</span>}
        />
      </div>
    );

    await using screen = await render(view(640));
    const leadingRect = screen.container
      .querySelector<HTMLElement>('[data-slot="composer-usage-bar-leading"]')!
      .getBoundingClientRect();
    const trailingRect = screen.getByTestId("quota-slot").element().getBoundingClientRect();
    expect(trailingRect.left).toBeGreaterThan(leadingRect.right);
    expect(Math.abs(trailingRect.top - leadingRect.top)).toBeLessThan(8);

    await screen.rerender(view(210));
    const narrowBar = screen.container.querySelector<HTMLElement>(
      '[data-slot="composer-usage-bar"]',
    )!;
    const narrowTrailingRect = screen.getByTestId("quota-slot").element().getBoundingClientRect();
    const narrowLeadingRect = screen.container
      .querySelector<HTMLElement>('[data-slot="composer-usage-bar-leading"]')!
      .getBoundingClientRect();
    expect(narrowTrailingRect.top).toBeGreaterThanOrEqual(narrowLeadingRect.bottom - 1);
    expect(narrowBar.scrollWidth).toBeLessThanOrEqual(narrowBar.clientWidth + 1);
  });

  it("renders Chinese context label, aria-label, and tooltip labels under zh locale", async () => {
    const metrics: ProviderThreadSessionMetrics = {
      usedTokens: 120_000,
      maxTokens: 200_000,
      remainingTokens: 80_000,
      usedPercentage: 60,
      autoCompactThreshold: 160_000,
      compactsAutomatically: true,
      compactionCount: 1,
      averageCacheHitRate: 0.8,
      totalCachedInputTokens: 40_000,
      totalCacheInputTokens: 50_000,
      totalCacheCreationTokens: 2_000,
      promptCacheExpiresAt: "2026-12-03T05:05:30.000Z",
      totalInputTokens: 50_000,
      totalOutputTokens: 1_000,
      totalReasoningTokens: 200,
      turnCount: 2,
      stepCount: 3,
      toolCallCount: 2,
      commandExecutionCount: 1,
      fileChangeCount: 0,
      subagentCount: 1,
      totalDurationMs: 65_000,
      effectiveGenerationMs: 20_000,
      outputTokensPerSecond: 50,
      models: ["claude-opus-4-6"],
      cost: { amount: 0.25, currency: "USD" },
    };

    const quotaWindows: ServerProviderUsageWindow[] = [
      {
        id: "gemini-five-hour",
        kind: "session",
        label: "Gemini · 5 hours",
        usedPercent: 6,
        windowDurationMins: 300,
        resetsAt: "2026-12-03T07:15:00.000Z",
      },
    ];

    using _now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-03T05:01:18.000Z"));
    await using screen = await render(
      <TooltipProvider delay={0}>
        <div style={{ paddingTop: 280 }}>
          <ComposerUsageBar
            contextWindow={contextSnapshot({ autoCompactThreshold: 160_000 })}
            averageCacheHitRate={0.8}
            sessionMetrics={metrics}
            quotaWindows={quotaWindows}
            onRefreshQuota={vi.fn()}
          />
        </div>
      </TooltipProvider>,
      { locale: "zh" },
    );

    await expect.element(screen.getByText("上下文")).toBeVisible();
    await expect
      .element(screen.getByRole("progressbar", { name: "上下文：已使用 60%，缓存命中 80%" }))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "刷新用量限制" })).toBeVisible();

    const trigger = screen.container.querySelector<HTMLElement>(
      '[data-slot="composer-context-cache-bar"]',
    )!;
    await userEvent.hover(trigger);

    await expect.element(page.getByText("自动压缩阈值")).toBeVisible();
    await expect.element(page.getByText("压缩次数")).toBeVisible();
    await expect.element(page.getByText("缓存命中")).toBeVisible();
    await expect.element(page.getByText("缓存写入")).toBeVisible();
    await expect.element(page.getByText("缓存过期")).toBeVisible();
    await expect.element(page.getByText("4 分 12 秒")).toBeVisible();
    await expect.element(page.getByText("累计输入")).toBeVisible();
    await expect.element(page.getByText("累计输出")).toBeVisible();
    await expect.element(page.getByText("推理 token")).toBeVisible();
    await expect.element(page.getByText("输出速度")).toBeVisible();
    await expect.element(page.getByText("执行模型")).toBeVisible();
    await expect.element(page.getByText("费用")).toBeVisible();
  });

  it("shows a structured session metrics tooltip on hover over the context bar", async () => {
    const fullMetrics: ProviderThreadSessionMetrics = {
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
    };

    using _now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-03T05:01:18.000Z"));
    await using screen = await render(
      <TooltipProvider delay={0}>
        <div style={{ paddingTop: 280 }}>
          <ComposerUsageBar
            contextWindow={contextSnapshot({
              usedTokens: 125_000,
              maxTokens: 200_000,
              usedPercentage: 62.5,
              autoCompactThreshold: 160_000,
            })}
            averageCacheHitRate={0.8}
            sessionMetrics={fullMetrics}
          />
        </div>
      </TooltipProvider>,
    );

    expect(document.querySelector('[data-slot="composer-context-tooltip"]')).toBeNull();

    const trigger = screen.container.querySelector<HTMLElement>(
      '[data-slot="composer-context-cache-bar"]',
    )!;
    await userEvent.hover(trigger);

    await expect.element(page.getByText("125,000 / 200,000 (63%)")).toBeVisible();
    await expect.element(page.getByText("Auto-compact")).toBeVisible();
    await expect.element(page.getByText("160,000")).toBeVisible();
    await expect.element(page.getByText("Compactions")).toBeVisible();
    await expect.element(page.getByText("80% (40K / 50K)")).toBeVisible();
    await expect.element(page.getByText("Cache write")).toBeVisible();
    await expect.element(page.getByText("4.20K")).toBeVisible();
    await expect.element(page.getByText("Cache expires")).toBeVisible();
    await expect.element(page.getByText("4m 12s")).toBeVisible();
    await expect.element(page.getByText("Input tokens")).toBeVisible();
    await expect.element(page.getByText("Output tokens")).toBeVisible();
    await expect.element(page.getByText("1.50K")).toBeVisible();
    await expect.element(page.getByText("Reasoning")).toBeVisible();
    await expect.element(page.getByText("450")).toBeVisible();
    await expect.element(page.getByText("Turns")).toBeVisible();
    await expect.element(page.getByText("Steps")).toBeVisible();
    await expect.element(page.getByText("Subagents")).toBeVisible();
    await expect.element(page.getByText("Duration")).toBeVisible();
    await expect.element(page.getByText("2m 5s")).toBeVisible();
    await expect.element(page.getByText("Output speed")).toBeVisible();
    await expect.element(page.getByText("75 tok/s")).toBeVisible();
    await expect.element(page.getByText("claude-opus-4-6")).toBeVisible();
    await expect.element(page.getByText("$0.42")).toBeVisible();

    const sections = document.querySelectorAll('[data-slot="composer-context-tooltip-section"]');
    expect(sections.length).toBe(5);
  });

  it("omits empty sections and rows in the hover tooltip when optional metrics are absent", async () => {
    const emptyMetrics: ProviderThreadSessionMetrics = {
      usedTokens: 18_400,
      maxTokens: null,
      remainingTokens: null,
      usedPercentage: null,
      autoCompactThreshold: null,
      compactsAutomatically: null,
      compactionCount: 0,
      averageCacheHitRate: null,
      totalCachedInputTokens: 0,
      totalCacheInputTokens: 0,
      totalCacheCreationTokens: null,
      promptCacheExpiresAt: null,
      totalInputTokens: null,
      totalOutputTokens: null,
      totalReasoningTokens: null,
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
    };

    await using screen = await render(
      <TooltipProvider delay={0}>
        <div style={{ paddingTop: 120 }}>
          <ComposerUsageBar
            contextWindow={contextSnapshot({
              usedTokens: 18_400,
              maxTokens: null,
              remainingTokens: null,
              usedPercentage: null,
              remainingPercentage: null,
              autoCompactThreshold: null,
            })}
            averageCacheHitRate={null}
            sessionMetrics={emptyMetrics}
          />
        </div>
      </TooltipProvider>,
    );

    const trigger = screen.container.querySelector<HTMLElement>(
      '[data-slot="composer-context-cache-bar"]',
    )!;
    await userEvent.hover(trigger);

    await expect.element(page.getByText("18,400 tokens")).toBeVisible();

    const tooltip = document.querySelector<HTMLElement>('[data-slot="composer-context-tooltip"]')!;
    expect(tooltip.querySelectorAll('[data-slot="composer-context-tooltip-section"]').length).toBe(
      1,
    );
    expect(tooltip.querySelectorAll('[data-slot="composer-context-tooltip-row"]').length).toBe(1);
    expect(tooltip.textContent).not.toContain("Cache hit");
    expect(tooltip.textContent).not.toContain("Output speed");
    expect(tooltip.textContent).not.toContain("Cost");
  });

  it("renders quota rings without pace dots, applies 3-tier dynamic tones, and separates items with ·", async () => {
    const quotaWindows: ServerProviderUsageWindow[] = [
      {
        id: "gemini-five-hour",
        kind: "session",
        label: "Gemini · 5 hours",
        usedPercent: 2,
        windowDurationMins: 300,
        resetsAt: "2026-12-03T07:15:00.000Z",
      },
      {
        id: "gemini-weekly",
        kind: "weekly",
        label: "Gemini · Weekly",
        usedPercent: 80,
        windowDurationMins: 10_080,
        resetsAt: "2026-12-08T08:22:00.000Z",
      },
      {
        id: "monthly-cap",
        kind: "monthly",
        label: "Monthly",
        usedPercent: 90,
        windowDurationMins: 43_200,
      },
    ];

    await using screen = await render(
      <TooltipProvider delay={0}>
        <div style={{ width: 640 }}>
          <ComposerUsageBar
            contextWindow={contextSnapshot()}
            averageCacheHitRate={0.75}
            quotaWindows={quotaWindows}
          />
        </div>
      </TooltipProvider>,
    );

    await expect.element(screen.getByText("5h")).toBeVisible();
    await expect.element(screen.getByText("98%")).toBeVisible();
    await expect.element(screen.getByText("7d")).toBeVisible();
    await expect.element(screen.getByText("20%")).toBeVisible();
    await expect.element(screen.getByText("30d")).toBeVisible();
    await expect.element(screen.getByText("10%")).toBeVisible();

    const items = screen.container.querySelectorAll<HTMLElement>(
      '[data-slot="composer-quota-ring-item"]',
    );
    expect(items.length).toBe(3);
    expect(items[0]?.dataset.tone).toBe("healthy");
    expect(items[1]?.dataset.tone).toBe("warning");
    expect(items[2]?.dataset.tone).toBe("error");

    const separators = screen.container.querySelectorAll('[data-slot="composer-quota-separator"]');
    expect(separators.length).toBe(2);
    expect(separators[0]?.textContent).toBe("·");

    for (const item of items) {
      const svg = item.querySelector<SVGSVGElement>('[data-slot="composer-quota-ring-svg"]');
      expect(svg).not.toBeNull();
      // Only track + remaining arc circles: strictly no pace dot.
      const circles = svg!.querySelectorAll("circle");
      expect(circles.length).toBe(2);
      expect(circles[0]?.getAttribute("data-slot")).toBe("composer-quota-ring-track");
      expect(circles[1]?.getAttribute("data-slot")).toBe("composer-quota-ring-arc");
      expect(svg!.querySelector('[data-slot*="pace"]')).toBeNull();
    }

    const healthyArc = items[0]!.querySelector<SVGCircleElement>(
      '[data-slot="composer-quota-ring-arc"]',
    )!;
    const warningArc = items[1]!.querySelector<SVGCircleElement>(
      '[data-slot="composer-quota-ring-arc"]',
    )!;
    const errorArc = items[2]!.querySelector<SVGCircleElement>(
      '[data-slot="composer-quota-ring-arc"]',
    )!;
    expect(getComputedStyle(healthyArc).stroke).not.toBe(getComputedStyle(warningArc).stroke);
    expect(getComputedStyle(warningArc).stroke).not.toBe(getComputedStyle(errorArc).stroke);
    expect(getComputedStyle(healthyArc).stroke).not.toBe(getComputedStyle(errorArc).stroke);
  });

  it("shows reset countdown in quota hover tooltip and omits reset line for unactivated windows", async () => {
    const quotaWindows: ServerProviderUsageWindow[] = [
      {
        id: "gemini-five-hour",
        kind: "session",
        label: "Gemini · 5 hours",
        usedPercent: 6,
        windowDurationMins: 300,
        resetsAt: "2026-12-03T07:15:00.000Z",
      },
      {
        id: "claude-gpt-five-hour",
        kind: "session",
        label: "Claude and GPT · 5 hours",
        usedPercent: 0,
        windowDurationMins: 300,
      },
    ];

    using _now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-03T05:00:00.000Z"));
    await using screen = await render(
      <TooltipProvider delay={0}>
        <div style={{ paddingTop: 180, width: 640 }}>
          <ComposerUsageBar
            contextWindow={null}
            averageCacheHitRate={null}
            quotaWindows={quotaWindows}
          />
        </div>
      </TooltipProvider>,
    );

    const activeRing = screen.container.querySelector<HTMLElement>(
      '[data-window-id="gemini-five-hour"]',
    )!;
    await userEvent.hover(activeRing);

    await expect.element(page.getByText("Gemini · 5 hours")).toBeVisible();
    await expect.element(page.getByText("94% left")).toBeVisible();
    await expect.element(page.getByText(/Resets in 2h 15m/)).toBeVisible();

    const unactivatedRing = screen.container.querySelector<HTMLElement>(
      '[data-window-id="claude-gpt-five-hour"]',
    )!;
    await userEvent.hover(unactivatedRing);

    await expect.element(page.getByText("Claude and GPT · 5 hours")).toBeVisible();
    await expect.element(page.getByText("100% left")).toBeVisible();
    expect(document.querySelector('[data-slot="composer-quota-tooltip-reset"]')).toBeNull();
  });

  it("navigates to /usage when clicking a quota ring and triggers manual refresh on click", async () => {
    const onRefreshQuota = vi.fn().mockResolvedValue(undefined);
    const quotaWindows: ServerProviderUsageWindow[] = [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent: 10,
        windowDurationMins: 300,
        resetsAt: "2026-12-03T08:00:00.000Z",
      },
    ];

    await using screen = await render(
      <TooltipProvider delay={0}>
        <ComposerUsageBar
          contextWindow={null}
          averageCacheHitRate={null}
          quotaWindows={quotaWindows}
          onRefreshQuota={onRefreshQuota}
        />
      </TooltipProvider>,
      { router: "/threads/1" },
    );

    const refreshButton = screen.getByRole("button", { name: "Refresh usage limits" });
    await expect.element(refreshButton).toBeVisible();
    await userEvent.click(refreshButton);
    expect(onRefreshQuota).toHaveBeenCalledTimes(1);

    const ringLink = screen.container.querySelector<HTMLElement>('[data-window-id="five_hour"]')!;
    await userEvent.click(ringLink);
    await vi.waitFor(() => {
      expect(screen.router?.state.location.pathname).toBe("/usage");
    });
  });

  it("silently hides the right quota area when no quota windows are available", async () => {
    await using screen = await render(
      <ComposerUsageBar
        contextWindow={contextSnapshot()}
        averageCacheHitRate={0.5}
        quotaWindows={[]}
      />,
    );

    await expect.element(screen.getByText("Context")).toBeVisible();
    expect(screen.container.querySelector('[data-slot="composer-quota-rings"]')).toBeNull();
    expect(screen.container.querySelector('[data-slot="composer-usage-bar-trailing"]')).toBeNull();
  });
});
