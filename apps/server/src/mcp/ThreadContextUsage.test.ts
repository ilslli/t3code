import { expect, it } from "@effect/vitest";
import {
  RunId,
  RunAttemptId,
  TurnItemId,
  ContextTransferId,
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
  type OrchestrationV2ProviderTurn,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { makeThread, makeProviderThread, makeRun } from "../../testkit/PersistenceFixtures.ts";
import { deriveThreadContextUsage } from "./ThreadContextUsage.ts";

const early = "2026-01-01T00:00:00.000Z";
const late = "2026-01-01T00:01:00.000Z";
const now = DateTime.makeUnsafe(early);
const threadId = ThreadId.make("thread:test");
const providerThreadId = ProviderThreadId.make("provider:active");
const empty = {
  thread: makeThread(threadId, now, { activeProviderThreadId: null }),
  runs: [],
  attempts: [],
  providerThreads: [],
  providerTurns: [],
  turnItems: [],
  contextTransfers: [],
};

it("reports unknown without usage", () => {
  expect(deriveThreadContextUsage(empty)).toBeNull();
});

function turn(ordinal: number, usedTokens: number, updatedAt = early): OrchestrationV2ProviderTurn {
  return {
    id: ProviderTurnId.make(`turn:${ordinal}`),
    providerThreadId,
    ordinal,
    nodeId: NodeId.make("node:test"),
    runAttemptId: null,
    nativeTurnRef: null,
    status: "completed",
    startedAt: now,
    completedAt: now,
    tokenUsage: { usedTokens, updatedAt },
  };
}

// Web: picks the newest report, not the last turn in snapshot order
it("takes the later entry on ties across providers without an active thread", () => {
  expect(
    deriveThreadContextUsage({
      ...empty,
      providerTurns: [
        turn(1, 20, late),
        {
          ...turn(2, 30, late),
          providerThreadId: ProviderThreadId.make("other"),
          tokenUsage: { usedTokens: 30, maxTokens: 0, updatedAt: late },
        },
        turn(3, 40),
      ],
    }),
  ).toEqual({ usedTokens: 30, maxTokens: null, autoCompactThreshold: null, updatedAt: late });
});

const active = {
  ...empty,
  thread: { ...empty.thread, activeProviderThreadId: providerThreadId },
  providerThreads: [makeProviderThread(threadId, providerThreadId, now)],
};
const retired = ProviderThreadId.make("retired");
const runId = RunId.make("run:discarded");
const attempt = {
  id: RunAttemptId.make("attempt:discarded"),
  runId,
  attemptOrdinal: 1,
  rootNodeId: NodeId.make("node:test"),
  providerInstanceId: empty.thread.modelSelection.instanceId,
  providerThreadId,
  providerTurnId: null,
  reason: "initial",
  status: "completed",
  startedAt: now,
  completedAt: now,
} as const;
const rewound = {
  ...active,
  runs: [makeRun(threadId, runId, now, { status: "rolled_back" })],
  attempts: [attempt],
};

// client-runtime: after the turn that filled it was rewound
it("ignores newer reports from retired providers and rewound attempts", () => {
  expect(
    deriveThreadContextUsage({
      ...rewound,
      providerTurns: [
        turn(1, 11),
        { ...turn(2, 22, late), providerThreadId: retired },
        { ...turn(3, 33, late), runAttemptId: attempt.id },
      ],
    })?.usedTokens,
  ).toBe(11);
});

it("falls back to the active thread report when limits are absent", () => {
  expect(
    deriveThreadContextUsage({
      ...active,
      providerThreads: [
        makeProviderThread(threadId, providerThreadId, now, {
          contextUsage: { usedTokens: 0 },
        }),
      ],
    }),
  ).toEqual({ usedTokens: 0, maxTokens: null, autoCompactThreshold: null, updatedAt: early });
});

// Web: keeps fork-point context and its cache expiry before the fork reports usage
it("inherits only a matching pending fork report", () => {
  const source = ThreadId.make("source");
  const transfer = {
    id: ContextTransferId.make("fork"),
    type: "fork",
    sourceThreadId: source,
    targetThreadId: threadId,
    sourcePoint: { threadId: source, runId },
    basePoint: null,
    sourceProviderInstanceId: empty.thread.modelSelection.instanceId,
    targetProviderInstanceId: null,
    targetRunId: null,
    status: "pending",
    resolution: null,
    createdBy: "user",
    error: null,
    createdAt: now,
    updatedAt: now,
    consumedAt: null,
    sourceTokenUsage: { usedTokens: 88, updatedAt: early },
  } as const;
  expect(
    deriveThreadContextUsage({
      ...empty,
      thread: { ...empty.thread, forkedFrom: { type: "run", threadId: source, runId } },
      contextTransfers: [
        {
          ...transfer,
          sourceProviderInstanceId: null,
          sourceTokenUsage: { usedTokens: 99, updatedAt: late },
        },
        transfer,
      ],
    })?.usedTokens,
  ).toBe(88);
});

const withoutCount = {
  type: "compaction",
  id: TurnItemId.make("compact"),
  threadId,
  runId: null,
  nodeId: null,
  providerThreadId,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed",
  title: null,
  driver: null,
  startedAt: now,
  updatedAt: DateTime.makeUnsafe(late),
  completedAt: DateTime.makeUnsafe(late),
} as const;

const compact = { ...withoutCount, afterTokenCount: 8 };

// Web: prefers a completed compaction over usage reported before it
it("uses the last visible completed compaction and preserves only the window limit", () => {
  const projection = {
    ...rewound,
    providerTurns: [
      {
        ...turn(1, 100),
        tokenUsage: {
          usedTokens: 100,
          maxTokens: 200,
          autoCompactThreshold: 150,
          updatedAt: early,
        },
      },
    ],
    turnItems: [
      compact,
      { ...compact, providerThreadId: retired, afterTokenCount: 50 },
      { ...compact, runId, afterTokenCount: 60 },
    ],
  };
  expect(deriveThreadContextUsage(projection)).toEqual({
    usedTokens: 8,
    maxTokens: 200,
    autoCompactThreshold: null,
    updatedAt: late,
  });
  expect(
    deriveThreadContextUsage({
      ...projection,
      turnItems: [{ ...withoutCount, completedAt: null }],
    }),
  ).toBeNull();
  // Web: prefers the provider's live report over compaction items
  expect(
    deriveThreadContextUsage({ ...projection, turnItems: [{ ...compact, completedAt: now }] })
      ?.usedTokens,
  ).toBe(100);
});

it("falls back to the last usable unfinished compaction at its start time", () => {
  const running = { ...compact, status: "running", completedAt: null } as const;
  expect(
    deriveThreadContextUsage({
      ...active,
      turnItems: [running, { ...withoutCount, status: "running", completedAt: null }],
    }),
  ).toEqual({ usedTokens: 8, maxTokens: null, autoCompactThreshold: null, updatedAt: early });
});
