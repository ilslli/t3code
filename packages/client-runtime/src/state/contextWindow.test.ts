import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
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
  deriveActiveProviderThreadSessionMetrics,
  type ContextWindowSnapshot,
  type ProviderThreadTurnItemMetricInput,
  type ProviderTurnCacheUsageInput,
  type ProviderTurnSessionMetricInput,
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
        status: "running",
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
        status: "running",
        tokenUsage: {
          usedTokens: 20_500,
          inputTokens: 20_000,
          cachedInputTokens: 16_000,
          updatedAt: returnedAt,
        },
      },
    ];

    const staleUsage = {
      providerThreadId: activeThreadId,
      tokenUsage: {
        usedTokens: 5_000,
        inputTokens: 5_000,
        cachedInputTokens: 0,
        updatedAt: returnedAt,
      },
    };
    const stats = deriveActiveProviderThreadCacheStats(
      [...turns, staleUsage, { ...staleUsage, status: "completed" }],
      activeThread,
    );
    expect(stats).toEqual({
      totalInputTokens: 30_000,
      totalCachedInputTokens: 24_000,
      averageCacheHitRate: 0.8,
    });
  });

  it("supports Antigravity turns where streaming tokenUsage omits cache fields until turnTokenUsage arrives", () => {
    const streamingTurn: ProviderTurnCacheUsageInput = {
      providerThreadId: activeThreadId,
      status: "running",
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
      status: "completed",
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
    expect(deriveActiveProviderThreadCacheStats(turns, null)).toEqual({
      totalInputTokens: 0,
      totalCachedInputTokens: 0,
      averageCacheHitRate: null,
    });
    expect(deriveActiveProviderThreadCacheStats(turns)).toEqual({
      totalInputTokens: 60_000,
      totalCachedInputTokens: 57_500,
      averageCacheHitRate: 57_500 / 60_000,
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

describe("deriveActiveProviderThreadSessionMetrics", () => {
  const activeThreadId = ProviderThreadId.make("provider-thread-active");
  const retiredThreadId = ProviderThreadId.make("provider-thread-retired");
  const turn1Id = ProviderTurnId.make("provider-turn-1");
  const turn2Id = ProviderTurnId.make("provider-turn-2");
  const droppedTurnId = ProviderTurnId.make("provider-turn-dropped");
  const localCmdTurnId = ProviderTurnId.make("provider-turn-local");
  const retiredTurnId = ProviderTurnId.make("provider-turn-retired");

  const ts = (iso: string) => DateTime.makeUnsafe(iso);

  const sampleContextWindow = (
    overrides: Partial<ContextWindowSnapshot> = {},
  ): ContextWindowSnapshot => ({
    usedTokens: 125_000,
    totalProcessedTokens: null,
    maxTokens: 200_000,
    remainingTokens: 75_000,
    usedPercentage: 62.5,
    remainingPercentage: 37.5,
    inputTokens: 120_000,
    cachedInputTokens: 90_000,
    outputTokens: 5_000,
    reasoningOutputTokens: 0,
    lastUsedTokens: null,
    lastInputTokens: null,
    lastCachedInputTokens: null,
    lastOutputTokens: null,
    lastReasoningOutputTokens: null,
    toolUses: null,
    durationMs: null,
    compactsAutomatically: true,
    autoCompactThreshold: 160_000,
    cost: null,
    updatedAt: "2026-12-03T05:01:00.000Z",
    ...overrides,
  });

  it("aggregates active provider thread metrics while excluding retired threads, dropped prompts, local commands, and workspace prep", () => {
    const providerThread = {
      id: activeThreadId,
      contextUsage: {
        usedTokens: 125_000,
        maxTokens: 200_000,
        cost: { amount: 0.42, currency: "USD" },
      },
      updatedAt: ts("2026-12-03T05:01:00.000Z"),
    };

    const turns: ReadonlyArray<ProviderTurnSessionMetricInput> = [
      {
        id: retiredTurnId,
        providerThreadId: retiredThreadId,
        status: "completed",
        startedAt: ts("2026-12-03T04:00:00.000Z"),
        completedAt: ts("2026-12-03T04:00:30.000Z"),
        model: "gpt-5.4",
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 50_000,
          outputTokens: 2_000,
          cachedInputTokens: 40_000,
          cacheCreationTokens: 5_000,
          reasoningTokens: 500,
          hasSubagents: false,
        },
      },
      {
        id: droppedTurnId,
        providerThreadId: activeThreadId,
        status: "failed",
        startedAt: ts("2026-12-03T04:59:00.000Z"),
        completedAt: ts("2026-12-03T04:59:10.000Z"),
        promptDropped: true,
        model: "claude-dropped",
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 10_000,
          outputTokens: 100,
          cachedInputTokens: 0,
          hasSubagents: false,
        },
      },
      {
        id: localCmdTurnId,
        providerThreadId: activeThreadId,
        status: "completed",
        startedAt: ts("2026-12-03T04:59:30.000Z"),
        completedAt: ts("2026-12-03T04:59:32.000Z"),
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 5_000,
          outputTokens: 50,
          cachedInputTokens: 0,
          localCommand: true,
          hasSubagents: false,
        },
      },
      {
        id: turn1Id,
        providerThreadId: activeThreadId,
        status: "completed",
        startedAt: ts("2026-12-03T05:00:00.000Z"),
        completedAt: ts("2026-12-03T05:00:10.000Z"),
        model: "claude-sonnet-4-6",
        tokenUsage: {
          usedTokens: 20_000,
          inputTokens: 19_000,
          cachedInputTokens: 10_000,
          outputTokens: 400,
          promptCacheExpiresAt: "2026-12-03T05:05:00.000Z",
          updatedAt: "2026-12-03T05:00:10.000Z",
        },
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 20_000,
          outputTokens: 600,
          cachedInputTokens: 15_000,
          cacheCreationTokens: 2_500,
          reasoningTokens: 150,
          models: ["claude-sonnet-4-6"],
          hasSubagents: true,
        },
      },
      {
        id: turn2Id,
        providerThreadId: activeThreadId,
        status: "completed",
        startedAt: ts("2026-12-03T05:00:30.000Z"),
        completedAt: ts("2026-12-03T05:00:40.000Z"),
        model: "claude-opus-4-6",
        tokenUsage: {
          usedTokens: 125_000,
          inputTokens: 30_000,
          cachedInputTokens: 25_000,
          outputTokens: 400,
          promptCacheExpiresAt: "2026-12-03T05:06:00.000Z",
          updatedAt: "2026-12-03T05:00:40.000Z",
        },
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          inputTokens: 30_000,
          outputTokens: 400,
          cachedInputTokens: 25_000,
          cacheCreationTokens: 1_500,
          reasoningTokens: 250,
          models: ["claude-opus-4-6"],
          hasSubagents: false,
        },
      },
    ];

    const turnItems: ReadonlyArray<ProviderThreadTurnItemMetricInput> = [
      // Workspace prep should never be counted as a command step.
      {
        type: "command_execution",
        status: "completed",
        providerThreadId: null,
        providerTurnId: null,
        startedAt: ts("2026-12-03T04:59:50.000Z"),
        completedAt: ts("2026-12-03T04:59:55.000Z"),
        updatedAt: ts("2026-12-03T04:59:55.000Z"),
        input: "Preparing workspace",
      },
      // Retired thread items are excluded.
      {
        type: "compaction",
        status: "completed",
        providerThreadId: retiredThreadId,
        providerTurnId: retiredTurnId,
        startedAt: ts("2026-12-03T04:00:05.000Z"),
        completedAt: ts("2026-12-03T04:00:06.000Z"),
        updatedAt: ts("2026-12-03T04:00:06.000Z"),
      },
      {
        type: "dynamic_tool",
        status: "completed",
        providerThreadId: retiredThreadId,
        providerTurnId: retiredTurnId,
        startedAt: ts("2026-12-03T04:00:10.000Z"),
        completedAt: ts("2026-12-03T04:00:12.000Z"),
        updatedAt: ts("2026-12-03T04:00:12.000Z"),
      },
      // Dropped/local turn items are excluded.
      {
        type: "command_execution",
        status: "completed",
        providerThreadId: activeThreadId,
        providerTurnId: localCmdTurnId,
        startedAt: ts("2026-12-03T04:59:30.000Z"),
        completedAt: ts("2026-12-03T04:59:31.000Z"),
        updatedAt: ts("2026-12-03T04:59:31.000Z"),
      },
      {
        type: "compaction",
        status: "completed",
        providerThreadId: null,
        providerTurnId: null,
        startedAt: null,
        completedAt: null,
      },
      // Active thread compactions: 1 completed, 1 running (not counted).
      {
        type: "compaction",
        status: "completed",
        providerThreadId: activeThreadId,
        providerTurnId: turn1Id,
        startedAt: ts("2026-12-03T05:00:01.000Z"),
        completedAt: ts("2026-12-03T05:00:02.000Z"),
        updatedAt: ts("2026-12-03T05:00:02.000Z"),
      },
      {
        type: "compaction",
        status: "running",
        providerThreadId: activeThreadId,
        providerTurnId: turn2Id,
        startedAt: ts("2026-12-03T05:00:31.000Z"),
        completedAt: null,
        updatedAt: ts("2026-12-03T05:00:32.000Z"),
      },
      // Active thread steps: 2 tool calls (dynamic_tool + web_search), 1 command, 1 file change, 1 subagent.
      {
        type: "dynamic_tool",
        status: "completed",
        providerThreadId: activeThreadId,
        providerTurnId: turn1Id,
        startedAt: ts("2026-12-03T05:00:02.000Z"),
        completedAt: ts("2026-12-03T05:00:04.000Z"),
        updatedAt: ts("2026-12-03T05:00:04.000Z"),
      },
      {
        type: "web_search",
        status: "completed",
        providerThreadId: null,
        providerTurnId: turn1Id,
        startedAt: ts("2026-12-03T05:00:05.000Z"),
        completedAt: ts("2026-12-03T05:00:06.000Z"),
        updatedAt: ts("2026-12-03T05:00:06.000Z"),
      },
      {
        type: "command_execution",
        status: "completed",
        providerThreadId: activeThreadId,
        providerTurnId: turn2Id,
        startedAt: ts("2026-12-03T05:00:32.000Z"),
        completedAt: ts("2026-12-03T05:00:35.000Z"),
        updatedAt: ts("2026-12-03T05:00:35.000Z"),
      },
      {
        type: "file_change",
        status: "completed",
        providerThreadId: activeThreadId,
        providerTurnId: turn2Id,
        startedAt: ts("2026-12-03T05:00:36.000Z"),
        completedAt: ts("2026-12-03T05:00:37.000Z"),
        updatedAt: ts("2026-12-03T05:00:37.000Z"),
      },
      {
        type: "subagent",
        status: "completed",
        providerThreadId: activeThreadId,
        providerTurnId: turn1Id,
        startedAt: ts("2026-12-03T05:00:01.000Z"),
        completedAt: ts("2026-12-03T05:00:09.000Z"),
        updatedAt: ts("2026-12-03T05:00:09.000Z"),
      },
      // Non-step items must not be counted.
      {
        type: "assistant_message",
        status: "completed",
        providerThreadId: activeThreadId,
        providerTurnId: turn1Id,
        startedAt: ts("2026-12-03T05:00:00.000Z"),
        completedAt: ts("2026-12-03T05:00:10.000Z"),
        updatedAt: ts("2026-12-03T05:00:10.000Z"),
      },
    ];

    const metrics = deriveActiveProviderThreadSessionMetrics({
      turns,
      turnItems,
      providerThread,
      contextWindow: sampleContextWindow(),
    });

    expect(metrics).toEqual({
      usedTokens: 125_000,
      maxTokens: 200_000,
      remainingTokens: 75_000,
      usedPercentage: 62.5,
      autoCompactThreshold: 160_000,
      compactsAutomatically: true,
      compactionCount: 1,
      averageCacheHitRate: 0.8,
      totalCachedInputTokens: 40_000,
      totalCacheInputTokens: 50_000,
      totalCacheCreationTokens: 4_000,
      promptCacheExpiresAt: "2026-12-03T05:06:00.000Z",
      totalInputTokens: 50_000,
      totalOutputTokens: 1_000,
      totalReasoningTokens: 400,
      turnCount: 2,
      stepCount: 4,
      toolCallCount: 2,
      commandExecutionCount: 1,
      fileChangeCount: 1,
      subagentCount: 1,
      totalDurationMs: 20_000,
      // Turn 1: 10s - (2s + 1s) = 7s; Turn 2: 10s - (3s + 1s) = 6s => 13s effective
      effectiveGenerationMs: 13_000,
      outputTokensPerSecond: 1_000 / 13,
      models: ["claude-sonnet-4-6", "claude-opus-4-6"],
      cost: { amount: 0.42, currency: "USD" },
    });

    expect(
      deriveActiveProviderThreadSessionMetrics({ turns, turnItems, providerThread: null }),
    ).toMatchObject({
      turnCount: 0,
      compactionCount: 0,
      stepCount: 0,
      totalCacheInputTokens: 0,
      totalCachedInputTokens: 0,
      averageCacheHitRate: null,
    });
    expect(
      deriveActiveProviderThreadSessionMetrics({
        turns,
        turnItems,
        providerThread: null,
        contextWindow: sampleContextWindow({ toolUses: 3 }),
      }).stepCount,
    ).toBe(3);
  });

  it("merges overlapping and out-of-bounds tool/command intervals before computing output tok/s", () => {
    const turn: ProviderTurnSessionMetricInput = {
      id: turn1Id,
      providerThreadId: activeThreadId,
      status: "completed",
      // 20s turn: [00, 20]
      startedAt: ts("2026-12-03T05:00:00.000Z"),
      completedAt: ts("2026-12-03T05:00:20.000Z"),
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "complete",
        inputTokens: 5_000,
        outputTokens: 400,
        hasSubagents: false,
      },
    };
    const items: ReadonlyArray<ProviderThreadTurnItemMetricInput> = [
      // Starts before turn (-2s..+4s) -> clamped to [00, 04]
      {
        type: "dynamic_tool",
        status: "completed",
        providerThreadId: activeThreadId,
        providerTurnId: turn1Id,
        startedAt: ts("2026-12-03T04:59:58.000Z"),
        completedAt: ts("2026-12-03T05:00:04.000Z"),
        updatedAt: ts("2026-12-03T05:00:04.000Z"),
      },
      // Overlaps with dynamic_tool: [02, 10] -> merged with [00, 04] => [00, 10] (10s)
      {
        type: "command_execution",
        status: "completed",
        providerThreadId: activeThreadId,
        providerTurnId: turn1Id,
        startedAt: ts("2026-12-03T05:00:02.000Z"),
        completedAt: ts("2026-12-03T05:00:10.000Z"),
        updatedAt: ts("2026-12-03T05:00:10.000Z"),
      },
      // Fully nested inside [00, 10]: [03, 06] -> adds 0s
      {
        type: "file_search",
        status: "completed",
        providerThreadId: activeThreadId,
        providerTurnId: turn1Id,
        startedAt: ts("2026-12-03T05:00:03.000Z"),
        completedAt: ts("2026-12-03T05:00:06.000Z"),
        updatedAt: ts("2026-12-03T05:00:06.000Z"),
      },
      // Disjoint interval [14, 16] (2s) -> total merged tool time = 12s, effective = 8s
      {
        type: "file_change",
        status: "completed",
        providerThreadId: activeThreadId,
        providerTurnId: turn1Id,
        startedAt: ts("2026-12-03T05:00:14.000Z"),
        completedAt: ts("2026-12-03T05:00:16.000Z"),
        updatedAt: ts("2026-12-03T05:00:16.000Z"),
      },
    ];

    const metrics = deriveActiveProviderThreadSessionMetrics({
      turns: [turn],
      turnItems: items,
      providerThread: {
        id: activeThreadId,
        contextUsage: null,
        updatedAt: ts("2026-12-03T05:00:20.000Z"),
      },
    });

    expect(metrics.totalDurationMs).toBe(20_000);
    expect(metrics.effectiveGenerationMs).toBe(8_000);
    expect(metrics.outputTokensPerSecond).toBeCloseTo(50, 6);
    expect(metrics.stepCount).toBe(4);
    expect(metrics.toolCallCount).toBe(2);
    expect(metrics.commandExecutionCount).toBe(1);
    expect(metrics.fileChangeCount).toBe(1);
  });

  it("hides outputTokensPerSecond when output tokens are zero or effective generation duration is too short", () => {
    const shortEffective = deriveActiveProviderThreadSessionMetrics({
      turns: [
        {
          id: turn1Id,
          providerThreadId: activeThreadId,
          status: "completed",
          startedAt: ts("2026-12-03T05:00:00.000Z"),
          completedAt: ts("2026-12-03T05:00:10.000Z"),
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 1_000,
            outputTokens: 120,
            hasSubagents: false,
          },
        },
      ],
      turnItems: [
        {
          type: "command_execution",
          status: "completed",
          providerThreadId: activeThreadId,
          providerTurnId: turn1Id,
          startedAt: ts("2026-12-03T05:00:00.100Z"),
          completedAt: ts("2026-12-03T05:00:09.800Z"),
          updatedAt: ts("2026-12-03T05:00:09.800Z"),
        },
      ],
      providerThread: {
        id: activeThreadId,
        contextUsage: null,
        updatedAt: ts("2026-12-03T05:00:10.000Z"),
      },
    });

    expect(shortEffective.effectiveGenerationMs).toBe(300);
    expect(shortEffective.outputTokensPerSecond).toBeNull();

    const zeroOutput = deriveActiveProviderThreadSessionMetrics({
      turns: [
        {
          id: turn1Id,
          providerThreadId: activeThreadId,
          status: "completed",
          startedAt: ts("2026-12-03T05:00:00.000Z"),
          completedAt: ts("2026-12-03T05:00:10.000Z"),
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 1_000,
            outputTokens: 0,
            hasSubagents: false,
          },
        },
      ],
      turnItems: [],
      providerThread: {
        id: activeThreadId,
        contextUsage: null,
        updatedAt: ts("2026-12-03T05:00:10.000Z"),
      },
    });

    expect(zeroOutput.effectiveGenerationMs).toBe(10_000);
    expect(zeroOutput.outputTokensPerSecond).toBeNull();
  });

  it("excludes untimed turns from output speed numerator while keeping them in totalOutputTokens", () => {
    const metrics = deriveActiveProviderThreadSessionMetrics({
      turns: [
        {
          id: turn1Id,
          providerThreadId: activeThreadId,
          status: "completed",
          startedAt: ts("2026-12-03T05:00:00.000Z"),
          completedAt: ts("2026-12-03T05:00:05.000Z"),
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 2_000,
            outputTokens: 250,
            hasSubagents: false,
          },
        },
        {
          id: turn2Id,
          providerThreadId: activeThreadId,
          status: "completed",
          startedAt: null,
          completedAt: null,
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 3_000,
            outputTokens: 1_000,
            hasSubagents: false,
          },
        },
      ],
      turnItems: [],
      providerThread: {
        id: activeThreadId,
        contextUsage: null,
        updatedAt: ts("2026-12-03T05:00:05.000Z"),
      },
    });

    expect(metrics.totalOutputTokens).toBe(1_250);
    expect(metrics.outputTokensPerSecond).toBeCloseTo(50, 6);
  });

  it.each(["completed", "failed", "interrupted"] as const)(
    "excludes provisional token counts when a turn is %s without finalized usage",
    (status) => {
      const metrics = deriveActiveProviderThreadSessionMetrics({
        turns: [
          {
            id: turn1Id,
            providerThreadId: activeThreadId,
            status,
            startedAt: ts("2026-12-03T05:00:00.000Z"),
            completedAt: ts("2026-12-03T05:00:05.000Z"),
            tokenUsage: {
              usedTokens: 2_000,
              inputTokens: 2_000,
              cachedInputTokens: 1_500,
              outputTokens: 250,
              reasoningOutputTokens: 100,
              updatedAt: "2026-12-03T05:00:05.000Z",
            },
          },
        ],
        turnItems: [],
      });

      expect(metrics).toMatchObject({
        turnCount: 1,
        averageCacheHitRate: null,
        totalCachedInputTokens: 0,
        totalCacheInputTokens: 0,
        totalInputTokens: null,
        totalOutputTokens: null,
        totalReasoningTokens: null,
        totalDurationMs: status === "completed" ? 5_000 : null,
        effectiveGenerationMs: status === "completed" ? 5_000 : null,
        outputTokensPerSecond: null,
      });
    },
  );

  it("degrades cleanly when optional fields are missing and supports promptCacheTtlMs and contextUsage fallbacks", () => {
    const minimal = deriveActiveProviderThreadSessionMetrics({
      turns: [],
      turnItems: [],
      providerThread: {
        id: activeThreadId,
        contextUsage: {
          usedTokens: 12_000,
          autoCompactThreshold: 150_000,
          toolUses: 3,
          durationMs: 4_500,
          cost: { amount: 0.0035, currency: "USD" },
        },
        updatedAt: ts("2026-12-03T05:00:00.000Z"),
      },
    });

    expect(minimal).toEqual({
      usedTokens: 12_000,
      maxTokens: null,
      remainingTokens: null,
      usedPercentage: null,
      autoCompactThreshold: 150_000,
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
      stepCount: 3,
      toolCallCount: 0,
      commandExecutionCount: 0,
      fileChangeCount: 0,
      subagentCount: 0,
      totalDurationMs: 4_500,
      effectiveGenerationMs: null,
      outputTokensPerSecond: null,
      models: [],
      cost: { amount: 0.0035, currency: "USD" },
    });

    const ttlFallback = deriveActiveProviderThreadSessionMetrics({
      turns: [
        {
          id: turn1Id,
          providerThreadId: activeThreadId,
          status: "running",
          startedAt: ts("2026-12-03T05:00:00.000Z"),
          completedAt: null,
          tokenUsage: {
            usedTokens: 15_000,
            outputTokens: 300,
            promptCacheTtlMs: 300_000,
            updatedAt: "2026-12-03T05:00:06.000Z",
          },
        },
      ],
      turnItems: [],
      providerThread: {
        id: activeThreadId,
        contextUsage: null,
        updatedAt: ts("2026-12-03T05:00:06.000Z"),
      },
      nowMs: Date.parse("2026-12-03T05:00:06.000Z"),
    });

    expect(ttlFallback.promptCacheExpiresAt).toBe("2026-12-03T05:05:00.000Z");
    expect(ttlFallback.totalOutputTokens).toBe(300);
    expect(ttlFallback.totalDurationMs).toBeNull();
    expect(ttlFallback.effectiveGenerationMs).toBeNull();
    expect(ttlFallback.outputTokensPerSecond).toBeNull();
  });

  it("retains the latest valid promptCacheExpiresAt when a newer turn reports usage without cache expiry", () => {
    const metrics = deriveActiveProviderThreadSessionMetrics({
      turns: [
        {
          id: turn1Id,
          providerThreadId: activeThreadId,
          status: "completed",
          startedAt: ts("2026-12-03T05:00:00.000Z"),
          completedAt: ts("2026-12-03T05:00:10.000Z"),
          tokenUsage: {
            usedTokens: 20_000,
            promptCacheExpiresAt: "2026-12-03T05:05:00.000Z",
            updatedAt: "2026-12-03T05:00:10.000Z",
          },
        },
        {
          id: turn2Id,
          providerThreadId: activeThreadId,
          status: "completed",
          startedAt: ts("2026-12-03T05:01:00.000Z"),
          completedAt: ts("2026-12-03T05:01:05.000Z"),
          tokenUsage: {
            usedTokens: 24_000,
            updatedAt: "2026-12-03T05:01:05.000Z",
          },
        },
      ],
      turnItems: [],
      providerThread: {
        id: activeThreadId,
        contextUsage: null,
        updatedAt: ts("2026-12-03T05:01:05.000Z"),
      },
    });

    expect(metrics.promptCacheExpiresAt).toBe("2026-12-03T05:05:00.000Z");
  });
});
