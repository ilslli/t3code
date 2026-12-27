import { createOrchestrationV2TurnItemVisibility } from "@t3tools/shared/orchestrationV2Timeline";
import * as DateTime from "effect/DateTime";
import type {
  OrchestrationV2ProviderTurnTokenUsage,
  OrchestrationV2ThreadProjection,
  OrchestratorMcpContextUsage,
} from "@t3tools/contracts";

type Records = Pick<
  OrchestrationV2ThreadProjection,
  | "thread"
  | "runs"
  | "attempts"
  | "providerThreads"
  | "providerTurns"
  | "turnItems"
  | "contextTransfers"
>;

function positive(value: number | null | undefined) {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

type Compaction = Extract<Records["turnItems"][number], { type: "compaction" }>;

function compacted(
  item: Compaction,
  maxTokens: number | null,
  time: DateTime.Utc,
): OrchestratorMcpContextUsage | null {
  const usedTokens = item.afterTokenCount;
  if (usedTokens === undefined || !Number.isFinite(usedTokens) || usedTokens < 0) return null;
  return { usedTokens, maxTokens, autoCompactThreshold: null, updatedAt: DateTime.formatIso(time) };
}

export function deriveThreadContextUsage(records: Records): OrchestratorMcpContextUsage | null {
  const activeId = records.thread.activeProviderThreadId;
  const discardedRuns = new Set(
    records.runs.filter((run) => run.status === "rolled_back").map((run) => run.id),
  );
  const discardedAttempts = new Set(
    records.attempts
      .filter((attempt) => discardedRuns.has(attempt.runId))
      .map((attempt) => attempt.id),
  );
  let latest: OrchestrationV2ProviderTurnTokenUsage | undefined;
  for (const { tokenUsage, providerThreadId, runAttemptId } of records.providerTurns) {
    if (activeId !== null && providerThreadId !== activeId) continue;
    if (runAttemptId !== null && discardedAttempts.has(runAttemptId)) continue;
    if (tokenUsage && (!latest || Date.parse(tokenUsage.updatedAt) >= Date.parse(latest.updatedAt)))
      latest = tokenUsage;
  }
  const provider = records.providerThreads.find((row) => row.id === activeId);
  const { forkedFrom, id, modelSelection } = records.thread;
  if (!latest && !provider?.contextUsage && forkedFrom?.type === "run") {
    latest = records.contextTransfers.find(
      (transfer) =>
        transfer.type === "fork" &&
        transfer.targetThreadId === id &&
        transfer.sourceThreadId === forkedFrom.threadId &&
        transfer.sourcePoint.runId === forkedFrom.runId &&
        transfer.sourceProviderInstanceId === modelSelection.instanceId &&
        (transfer.status === "pending" || transfer.resolution?.strategy === "native_fork"),
    )?.sourceTokenUsage;
  }
  const usage = latest ?? provider?.contextUsage;
  const updatedAt =
    latest?.updatedAt ?? (provider?.contextUsage ? DateTime.formatIso(provider.updatedAt) : null);
  // Unlike the client timeline, only this thread's items participate, never inherited fork items.
  const visible = createOrchestrationV2TurnItemVisibility({
    runs: records.runs,
    attempts: records.attempts,
    items: records.turnItems,
  });
  const compactions = records.turnItems.filter(
    (item): item is Compaction =>
      item.type === "compaction" &&
      (activeId === null || item.providerThreadId === null || item.providerThreadId === activeId) &&
      visible(item),
  );
  const completed = compactions.findLast((item) => item.status === "completed");
  if (completed) {
    const time = completed.completedAt ?? completed.updatedAt;
    if (updatedAt === null || DateTime.toEpochMillis(time) > Date.parse(updatedAt)) {
      return compacted(
        completed,
        positive(latest?.maxTokens ?? provider?.contextUsage?.maxTokens),
        time,
      );
    }
  }
  if (usage && updatedAt !== null)
    return {
      usedTokens: Math.max(0, usage.usedTokens),
      maxTokens: positive(usage.maxTokens),
      autoCompactThreshold: positive(usage.autoCompactThreshold),
      updatedAt,
    };
  for (let index = compactions.length - 1; index >= 0; index--) {
    const item = compactions[index]!;
    const snapshot = compacted(item, null, item.startedAt ?? item.updatedAt);
    if (snapshot) return snapshot;
  }
  return null;
}
