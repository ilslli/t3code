import "~/index.css";

import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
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

  it("renders Chinese context label and aria-label under zh locale", async () => {
    await using screen = await render(
      <ComposerUsageBar contextWindow={contextSnapshot()} averageCacheHitRate={0.8} />,
      { locale: "zh" },
    );

    await expect.element(screen.getByText("上下文")).toBeVisible();
    await expect
      .element(screen.getByRole("progressbar", { name: "上下文：已使用 60%，缓存命中 80%" }))
      .toBeVisible();
  });
});
