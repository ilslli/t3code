import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import {
  OrchestratorMcpDelegateTaskResult,
  OrchestratorMcpThreadReadResult,
} from "./orchestratorMcp.ts";

const decodeThreadRead = Schema.decodeSync(OrchestratorMcpThreadReadResult);
const decodeTaskResult = Schema.decodeSync(OrchestratorMcpDelegateTaskResult);

it("decodes thread reads from peers predating context usage", () => {
  const result = decodeThreadRead({
    thread: {
      threadId: "thread:old",
      projectId: "project:old",
      title: "Old peer",
      createdBy: "user",
      creationSource: "web",
      status: "idle",
      latestRunId: null,
      activeRunId: null,
      providerInstanceId: "codex",
      model: "gpt-5",
      runtimeMode: "full-access",
      interactionMode: "default",
      linkedPullRequest: null,
      titleRegeneration: null,
      branch: null,
      worktreePath: null,
      parentThreadId: null,
      relationshipToParent: null,
      runCount: 0,
      itemCount: 0,
      pendingRequestCount: 0,
      archived: false,
      settled: false,
      settledAt: null,
      snoozed: false,
      snoozedUntil: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    recentRuns: [],
    items: [],
    nextPosition: null,
    hasMore: false,
  });
  expect(result.thread.contextUsage).toBeNull();
});

it("decodes task results from peers predating context usage", () => {
  const result = decodeTaskResult({
    taskId: "node:old",
    childThreadId: "thread:old",
    childRunId: null,
    childNodeId: "node:old",
    status: "starting",
    workState: "working",
    hasPendingChildRuns: false,
    latestTerminalRunId: null,
    latestTerminalStatus: null,
    latestTerminalSummary: null,
    latestTerminalResultContextTransferId: null,
    providerInstanceId: "codex",
    model: null,
    summary: null,
    resultContextTransferId: null,
    hasPendingQuestion: false,
    pendingApproval: null,
    waitTimedOut: false,
  });
  expect(result.contextUsage).toBeNull();
});
