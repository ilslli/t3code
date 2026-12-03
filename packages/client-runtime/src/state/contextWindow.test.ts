import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import {
  CLAUDE_RESUME_COMPACTION_NEVER_ANSWER,
  formatClaudeResumeCompactionQuestion,
} from "@t3tools/shared/claudeCompaction";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  compactBeforeSendTokens,
  deriveActiveProviderThreadCacheStats,
  type ProviderTurnCacheUsageInput,
} from "./contextWindow.ts";
import type { ThreadStructure } from "./models.ts";
import { v2Projection } from "./orchestrationV2TestFixtures.ts";

const claude = ProviderInstanceId.make("claudeAgent");
const claudeWork = ProviderInstanceId.make("claude_work");
const claudeOtherHome = ProviderInstanceId.make("claude_other_home");
const codex = ProviderInstanceId.make("codex");
const lastTurnAt = "2026-10-30T14:23:02.000Z";
const returnedAt = "2026-10-30T23:03:21.000Z";

function sendInput(
  overrides: {
    readonly usedTokens?: number;
    readonly promptCacheTtlMs?: number;
    readonly now?: string;
    readonly settings?: Partial<ServerSettings>;
    readonly source?: ProviderInstanceId;
    readonly selected?: ProviderInstanceId;
    readonly onlyEarlierConversationUsage?: boolean;
    readonly unstartedFork?: boolean;
    readonly slashCommands?: ReadonlyArray<string>;
    readonly dismissed?: boolean;
    readonly heldQueue?: boolean;
    readonly pendingRequest?: boolean;
    readonly onlyCompactMessages?: boolean;
    readonly promptOutsideWindow?: boolean;
    readonly text?: string;
    readonly threadIdle?: boolean;
  } = {},
) {
  const source = overrides.source ?? claude;
  const sourceSelection = {
    instanceId: source,
    model: source === codex ? "gpt-5.4" : "claude-opus-4-6",
  };
  const providers = [
    { instanceId: claude, driver: "claudeAgent", groupKey: "claude:~/.claude" },
    { instanceId: claudeWork, driver: "claudeAgent", groupKey: "claude:~/.claude" },
    { instanceId: claudeOtherHome, driver: "claudeAgent", groupKey: "claude:~/.claude-other" },
    { instanceId: codex, driver: "codex", groupKey: "codex:~/.codex" },
  ].map(({ instanceId, driver, groupKey }) => ({
    instanceId,
    driver: ProviderDriverKind.make(driver),
    continuation: { groupKey },
    slashCommands: (overrides.slashCommands ?? ["compact"]).map((name) => ({ name })),
  })) as unknown as ReadonlyArray<ServerProvider>;
  const providerThread = (id: string) => ({
    id: ProviderThreadId.make(id),
    driver: providers.find((provider) => provider.instanceId === source)!.driver,
    providerInstanceId: source,
    contextUsage: null,
    updatedAt: DateTime.makeUnsafe(lastTurnAt),
  });
  const visibleTurnItems =
    overrides.promptOutsideWindow === true
      ? [{ item: { type: "assistant_message", text: "Build fixed" } }]
      : [
          {
            item: {
              type: "user_message",
              runId: RunId.make("run-1"),
              text: overrides.onlyCompactMessages === true ? "/compact" : "Fix the build",
              attachments: [],
            },
          },
        ];
  const projection = {
    ...v2Projection,
    thread: {
      ...v2Projection.thread,
      providerInstanceId: source,
      modelSelection: sourceSelection,
      activeProviderThreadId: ProviderThreadId.make("provider-thread-current"),
    },
    providerThreads: [
      providerThread("provider-thread-earlier"),
      providerThread("provider-thread-current"),
    ],
    providerTurns: [
      {
        providerThreadId: ProviderThreadId.make(
          overrides.onlyEarlierConversationUsage === true
            ? "provider-thread-earlier"
            : "provider-thread-current",
        ),
        tokenUsage: {
          usedTokens: overrides.usedTokens ?? 293_611,
          updatedAt: lastTurnAt,
          ...(overrides.promptCacheTtlMs === undefined
            ? {}
            : { promptCacheTtlMs: overrides.promptCacheTtlMs }),
        },
      },
    ],
    runs: [
      {
        id: RunId.make("run-1"),
        ordinal: 1,
        providerInstanceId: source,
        modelSelection: sourceSelection,
        status: "completed",
        startedAt: "2026-10-30T14:20:00.000Z",
        contextHandoffId: null,
      },
      ...(overrides.heldQueue === true
        ? [{ id: RunId.make("queued-run"), status: "queued", queueHeld: true, startedAt: null }]
        : []),
    ],
    runtimeRequests: [
      ...(overrides.dismissed === true
        ? [
            {
              kind: "user_input",
              status: "resolved",
              answers: {
                [formatClaudeResumeCompactionQuestion({
                  ageMinutes: 90,
                  estimatedTokens: 250_000,
                })]: CLAUDE_RESUME_COMPACTION_NEVER_ANSWER,
              },
            },
          ]
        : []),
      ...(overrides.pendingRequest === true ? [{ kind: "approval", status: "pending" }] : []),
    ],
    visibleTurnItems,
  } as unknown as ThreadStructure;
  if (overrides.unstartedFork === true) {
    Object.assign(projection, {
      thread: {
        ...projection.thread,
        activeProviderThreadId: null,
        forkedFrom: { type: "run", threadId: "source-thread", runId: "source-run" },
      },
      runs: [],
      providerThreads: [],
      providerTurns: [],
      contextTransfers: [
        {
          type: "fork",
          targetThreadId: projection.thread.id,
          sourceThreadId: "source-thread",
          sourcePoint: { runId: "source-run" },
          sourceProviderInstanceId: source,
          status: "pending",
          sourceTokenUsage: { usedTokens: 293_611, updatedAt: lastTurnAt },
        },
      ],
    });
  }
  const selected = overrides.selected ?? claude;
  return {
    projection,
    visibleTurnItems: visibleTurnItems as never,
    selection: {
      instanceId: selected,
      model: selected === codex ? "gpt-5.4" : "claude-opus-4-6",
    },
    providers,
    settings: { ...DEFAULT_SERVER_SETTINGS, ...overrides.settings },
    text: overrides.text ?? "back again",
    threadIdle: overrides.threadIdle ?? true,
    now: overrides.now ?? returnedAt,
  };
}

describe("compactBeforeSendTokens", () => {
  it.each([
    { name: "a stale Claude thread over 200K", expected: true },
    {
      name: "when the original prompt is outside the loaded window",
      promptOutsideWindow: true,
      expected: true,
    },
    {
      name: "when the environment compacts before the cache expires",
      settings: { idleCompaction: "beforeCacheExpires" },
      expected: true,
    },
    {
      name: "past a reported TTL shorter than the fallback",
      promptCacheTtlMs: 5 * 60_000,
      now: "2026-10-30T14:30:00.000Z",
      expected: true,
    },
    { name: "within the fallback TTL", now: "2026-10-30T15:23:02.000Z", expected: false },
    { name: "under 200K", usedTokens: 150_000, expected: false },
    { name: "with idle compaction off", settings: { idleCompaction: "off" }, expected: false },
    {
      name: "with the Claude instance overriding idle compaction to off",
      settings: {
        idleCompaction: "onReturn",
        providerInstances: {
          [claude]: {
            driver: ProviderDriverKind.make("claudeAgent"),
            config: { idleCompaction: "off" },
          },
        },
      },
      expected: false,
    },
    { name: "on a Codex thread", source: codex, selected: codex, expected: false },
    {
      name: "after switching a stale Codex thread to Claude",
      source: codex,
      selected: claude,
      expected: false,
    },
    {
      name: "after switching to a Claude instance that continues the conversation",
      selected: claudeWork,
      expected: true,
    },
    {
      name: "after switching to a Claude instance with another home",
      selected: claudeOtherHome,
      expected: false,
    },
    {
      name: "when only an earlier conversation reported usage",
      onlyEarlierConversationUsage: true,
      expected: false,
    },
    { name: "an unstarted fork resuming its source instance", unstartedFork: true, expected: true },
    {
      name: "an unstarted fork selecting another Claude home",
      unstartedFork: true,
      selected: claudeOtherHome,
      expected: false,
    },
    { name: "for a provider without /compact", slashCommands: [], expected: false },
    {
      name: "after Claude's resume dialog was answered Don't ask again",
      dismissed: true,
      expected: false,
    },
    { name: "while the queue is held", heldQueue: true, expected: false },
    { name: "while a request waits for an answer", pendingRequest: true, expected: false },
    { name: "while the thread is working", threadIdle: false, expected: false },
    { name: "with no conversation but /compact", onlyCompactMessages: true, expected: false },
    { name: "for a typed /compact", text: "/compact keep the plan", expected: false },
  ] as const)("$name", ({ name: _name, expected, ...overrides }) => {
    expect(compactBeforeSendTokens(sendInput(overrides as Parameters<typeof sendInput>[0]))).toBe(
      expected ? 293_611 : null,
    );
  });
});

describe("deriveActiveProviderThreadCacheStats", () => {
  const activeThreadId = ProviderThreadId.make("provider-thread-active");
  const retiredThreadId = ProviderThreadId.make("provider-thread-retired");
  const activeThread = { id: activeThreadId };

  it("computes input-weighted average cache hit rate across completed turns", () => {
    // Simple average of (0.2, 0.9) would be 0.55; weighted average is (200 + 9000) / (1000 + 10000) = 9200 / 11000.
    const turns: ReadonlyArray<ProviderTurnCacheUsageInput> = [
      {
        providerThreadId: activeThreadId,
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 1_000,
          outputTokens: 100,
          cachedInputTokens: 200,
          hasSubagents: false,
        },
      },
      {
        providerThreadId: activeThreadId,
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 10_000,
          outputTokens: 300,
          cachedInputTokens: 9_000,
          hasSubagents: false,
        },
      },
    ];

    const stats = deriveActiveProviderThreadCacheStats(turns, activeThread);
    expect(stats.totalInputTokens).toBe(11_000);
    expect(stats.totalCachedInputTokens).toBe(9_200);
    expect(stats.averageCacheHitRate).toBeCloseTo(9_200 / 11_000, 6);
  });

  it("returns null when no turn reports cachedInputTokens or input tokens are zero", () => {
    const unreportedTurns: ReadonlyArray<ProviderTurnCacheUsageInput> = [
      {
        providerThreadId: activeThreadId,
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 4_000,
          outputTokens: 250,
          hasSubagents: false,
        },
      },
      {
        providerThreadId: activeThreadId,
        tokenUsage: {
          usedTokens: 6_000,
          inputTokens: 5_500,
          updatedAt: lastTurnAt,
        },
      },
    ];

    expect(deriveActiveProviderThreadCacheStats(unreportedTurns, activeThread)).toEqual({
      totalInputTokens: 9_500,
      totalCachedInputTokens: 0,
      averageCacheHitRate: null,
    });
    expect(deriveActiveProviderThreadCacheStats([], activeThread)).toEqual({
      totalInputTokens: 0,
      totalCachedInputTokens: 0,
      averageCacheHitRate: null,
    });
  });

  it("distinguishes explicit zero cachedInputTokens from unreported cache metrics", () => {
    const coldCacheTurns: ReadonlyArray<ProviderTurnCacheUsageInput> = [
      {
        providerThreadId: activeThreadId,
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 8_000,
          outputTokens: 120,
          cachedInputTokens: 0,
          hasSubagents: false,
        },
      },
    ];

    expect(deriveActiveProviderThreadCacheStats(coldCacheTurns, activeThread)).toEqual({
      totalInputTokens: 8_000,
      totalCachedInputTokens: 0,
      averageCacheHitRate: 0,
    });
  });

  it("combines completed turnTokenUsage with in-flight streaming tokenUsage and prefers finalized turnTokenUsage", () => {
    const turns: ReadonlyArray<ProviderTurnCacheUsageInput> = [
      {
        providerThreadId: activeThreadId,
        // Both present: finalized turnTokenUsage (Codex/Claude turn total) wins over live snapshot.
        tokenUsage: {
          usedTokens: 5_000,
          inputTokens: 4_800,
          cachedInputTokens: 1_000,
          updatedAt: lastTurnAt,
        },
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 10_000,
          outputTokens: 400,
          cachedInputTokens: 8_000,
          hasSubagents: false,
        },
      },
      {
        providerThreadId: activeThreadId,
        // Still streaming: no turnTokenUsage yet, so live tokenUsage is included.
        tokenUsage: {
          usedTokens: 20_500,
          inputTokens: 20_000,
          cachedInputTokens: 16_000,
          updatedAt: returnedAt,
        },
      },
    ];

    const stats = deriveActiveProviderThreadCacheStats(turns, activeThread);
    expect(stats).toEqual({
      totalInputTokens: 30_000,
      totalCachedInputTokens: 24_000,
      averageCacheHitRate: 0.8,
    });
  });

  it("supports Antigravity turns where streaming tokenUsage omits cache fields until turnTokenUsage arrives", () => {
    const streamingTurn: ProviderTurnCacheUsageInput = {
      providerThreadId: activeThreadId,
      tokenUsage: {
        usedTokens: 14_323,
        maxTokens: 1_000_000,
        updatedAt: lastTurnAt,
      },
    };
    expect(deriveActiveProviderThreadCacheStats([streamingTurn], activeThread)).toEqual({
      totalInputTokens: 0,
      totalCachedInputTokens: 0,
      averageCacheHitRate: null,
    });

    const completedTurn: ProviderTurnCacheUsageInput = {
      ...streamingTurn,
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "complete",
        inputTokens: 14_300,
        outputTokens: 23,
        cachedInputTokens: 12_119,
        hasSubagents: false,
      },
    };
    const stats = deriveActiveProviderThreadCacheStats([completedTurn], activeThread);
    expect(stats.totalInputTokens).toBe(14_300);
    expect(stats.totalCachedInputTokens).toBe(12_119);
    expect(stats.averageCacheHitRate).toBeCloseTo(12_119 / 14_300, 6);
  });

  it("isolates the active provider thread and excludes dropped prompts and local commands", () => {
    const turns: ReadonlyArray<ProviderTurnCacheUsageInput> = [
      {
        providerThreadId: retiredThreadId,
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 50_000,
          outputTokens: 500,
          cachedInputTokens: 50_000,
          hasSubagents: false,
        },
      },
      {
        providerThreadId: activeThreadId,
        promptDropped: true,
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 20_000,
          outputTokens: 100,
          cachedInputTokens: 0,
          hasSubagents: false,
        },
      },
      {
        providerThreadId: activeThreadId,
        tokenUsage: {
          usedTokens: 30_000,
          inputTokens: 30_000,
          cachedInputTokens: 0,
          updatedAt: lastTurnAt,
        },
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 30_000,
          outputTokens: 50,
          cachedInputTokens: 0,
          localCommand: true,
          hasSubagents: false,
        },
      },
      {
        providerThreadId: activeThreadId,
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 10_000,
          outputTokens: 200,
          cachedInputTokens: 7_500,
          hasSubagents: false,
        },
      },
    ];

    expect(deriveActiveProviderThreadCacheStats(turns, activeThread)).toEqual({
      totalInputTokens: 10_000,
      totalCachedInputTokens: 7_500,
      averageCacheHitRate: 0.75,
    });
  });

  it("clamps per-turn cachedInputTokens to inputTokens when a provider over-reports cache reads", () => {
    const turns: ReadonlyArray<ProviderTurnCacheUsageInput> = [
      {
        providerThreadId: activeThreadId,
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 1_000,
          outputTokens: 50,
          cachedInputTokens: 1_500,
          hasSubagents: false,
        },
      },
    ];

    expect(deriveActiveProviderThreadCacheStats(turns, activeThread)).toEqual({
      totalInputTokens: 1_000,
      totalCachedInputTokens: 1_000,
      averageCacheHitRate: 1,
    });
  });
});
