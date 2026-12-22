import {
  isDeliveredProviderTurn,
  resolveIdleCompaction,
  type ModelSelection,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2ProviderTurnTokenUsage,
  type OrchestrationV2ProviderThread,
  type ServerProvider,
  type ServerSettings,
  type ThreadTokenUsageSnapshot,
} from "@t3tools/contracts";
import {
  CLAUDE_RESUME_COMPACTION_NEVER_ANSWER,
  COMPACTION_SUGGESTION_MIN_TOKENS,
  isClaudeResumeCompactionQuestion,
} from "@t3tools/shared/claudeCompaction";
import * as DateTime from "effect/DateTime";

import { resolvePendingHandoff } from "../handoff.ts";
import type { ThreadStructure, ThreadStructureTurnItem } from "./models.ts";

// Fallback TTL: Claude's 1h cache plus slack.
const CLAUDE_RESUME_COMPACTION_FALLBACK_MS = 70 * 60_000;
// Avoid misleading tok/s spikes when tool execution covers almost the entire turn.
const MIN_EFFECTIVE_GENERATION_MS = 500;
const WORKSPACE_PREPARATION_INPUT = "Preparing workspace";

// A typed `/compact`, with or without instructions, is already the compaction. Queueing a
// bare one ahead of it would run an uninstructed compaction first and charge for two.
export const COMPACT_COMMAND_PATTERN = /^\/compact(?:\s|$)/i;

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toEpochMs(value: DateTime.Utc | string | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const ms = DateTime.toEpochMillis(value);
  return Number.isFinite(ms) ? ms : null;
}

function mergeIntervalDurationMs(intervals: ReadonlyArray<readonly [number, number]>): number {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  let total = 0;
  let [currentStart, currentEnd] = sorted[0]!;
  for (let index = 1; index < sorted.length; index += 1) {
    const [nextStart, nextEnd] = sorted[index]!;
    if (nextStart <= currentEnd) {
      if (nextEnd > currentEnd) currentEnd = nextEnd;
    } else {
      total += currentEnd - currentStart;
      currentStart = nextStart;
      currentEnd = nextEnd;
    }
  }
  return total + (currentEnd - currentStart);
}

type NullableContextWindowUsage = {
  readonly [Key in keyof ThreadTokenUsageSnapshot]: undefined extends ThreadTokenUsageSnapshot[Key]
    ? Exclude<ThreadTokenUsageSnapshot[Key], undefined> | null
    : ThreadTokenUsageSnapshot[Key];
};

export type ContextWindowSnapshot = NullableContextWindowUsage & {
  readonly remainingTokens: number | null;
  readonly usedPercentage: number | null;
  readonly remainingPercentage: number | null;
  readonly updatedAt: string;
};

export type ProviderTurnCacheUsageInput = Pick<
  OrchestrationV2ProviderTurn,
  "providerThreadId" | "promptDropped" | "tokenUsage" | "turnTokenUsage"
> & {
  readonly status?: OrchestrationV2ProviderTurn["status"] | undefined;
};

export interface ProviderThreadCacheStats {
  readonly totalInputTokens: number;
  readonly totalCachedInputTokens: number;
  readonly averageCacheHitRate: number | null;
}

export type ProviderTurnSessionMetricInput = Pick<
  OrchestrationV2ProviderTurn,
  | "id"
  | "providerThreadId"
  | "status"
  | "startedAt"
  | "completedAt"
  | "promptDropped"
  | "tokenUsage"
  | "turnTokenUsage"
  | "model"
>;

export type ProviderThreadTurnItemMetricInput = Pick<
  ThreadStructureTurnItem,
  "type" | "status" | "providerThreadId" | "providerTurnId" | "startedAt" | "completedAt"
> & {
  readonly updatedAt?: DateTime.Utc | string | null | undefined;
  readonly input?: unknown;
};

export interface ProviderThreadSessionMetricsInput {
  readonly turns: ReadonlyArray<ProviderTurnSessionMetricInput>;
  /** From `keptProviderTurns`. Other turns, and the tool calls they made, are left out. */
  readonly keptTurns?: ReadonlyArray<Pick<OrchestrationV2ProviderTurn, "id">> | undefined;
  readonly turnItems: ReadonlyArray<ProviderThreadTurnItemMetricInput>;
  readonly providerThread?:
    | Pick<OrchestrationV2ProviderThread, "id" | "contextUsage" | "updatedAt">
    | null
    | undefined;
  readonly contextWindow?: ContextWindowSnapshot | null | undefined;
  readonly nowMs?: number | undefined;
}

export interface ProviderThreadSessionMetrics {
  readonly usedTokens: number | null;
  readonly maxTokens: number | null;
  readonly remainingTokens: number | null;
  readonly usedPercentage: number | null;
  readonly autoCompactThreshold: number | null;
  readonly compactsAutomatically: boolean | null;
  readonly compactionCount: number;
  readonly averageCacheHitRate: number | null;
  readonly totalCachedInputTokens: number;
  readonly totalCacheInputTokens: number;
  readonly totalCacheCreationTokens: number | null;
  readonly promptCacheExpiresAt: string | null;
  readonly totalInputTokens: number | null;
  readonly totalOutputTokens: number | null;
  readonly totalReasoningTokens: number | null;
  readonly turnCount: number;
  readonly stepCount: number;
  readonly toolCallCount: number;
  readonly commandExecutionCount: number;
  readonly fileChangeCount: number;
  readonly subagentCount: number;
  readonly totalDurationMs: number | null;
  readonly effectiveGenerationMs: number | null;
  readonly outputTokensPerSecond: number | null;
  readonly models: ReadonlyArray<string>;
  readonly cost: { readonly amount: number; readonly currency: string } | null;
}

function isEligibleSessionTurn(
  turn: ProviderTurnCacheUsageInput,
  providerThread: Pick<OrchestrationV2ProviderThread, "id"> | null | undefined,
): boolean {
  return (
    providerThread !== null &&
    (providerThread === undefined || turn.providerThreadId === providerThread.id) &&
    isDeliveredProviderTurn(turn) &&
    turn.turnTokenUsage?.localCommand !== true
  );
}

function provisionalSessionTurnUsage(turn: ProviderTurnCacheUsageInput) {
  return turn.turnTokenUsage === undefined && turn.status === "running"
    ? turn.tokenUsage
    : undefined;
}

const EMPTY_CACHE_TOTALS = {
  totalInputTokens: 0,
  totalCachedInputTokens: 0,
  hasReportedCache: false,
};

function accumulateCacheUsage(
  totals: typeof EMPTY_CACHE_TOTALS,
  inputTokens: number | null,
  cachedInputTokens: number | undefined,
): void {
  if (inputTokens === null || inputTokens <= 0) return;

  totals.totalInputTokens += inputTokens;
  const rawCached = asFiniteNumber(cachedInputTokens);
  if (rawCached !== null) {
    totals.hasReportedCache = true;
    totals.totalCachedInputTokens += Math.min(inputTokens, Math.max(0, rawCached));
  }
}

function summarizeCacheUsage({
  totalInputTokens,
  totalCachedInputTokens,
  hasReportedCache,
}: typeof EMPTY_CACHE_TOTALS): ProviderThreadCacheStats {
  return {
    totalInputTokens,
    totalCachedInputTokens,
    averageCacheHitRate:
      totalInputTokens > 0 && hasReportedCache ? totalCachedInputTokens / totalInputTokens : null,
  };
}

/**
 * Summarizes session-wide context, cache, token, activity, timing, and effective output-speed
 * metrics for the active provider thread, excluding dropped prompts and local-command turns.
 */
function resolveTurnPromptCacheExpiresAt(turn: ProviderTurnSessionMetricInput): string | null {
  const usage = turn.tokenUsage;
  if (usage === undefined) return null;
  if (usage.promptCacheExpiresAt !== undefined) {
    return Number.isFinite(Date.parse(usage.promptCacheExpiresAt))
      ? usage.promptCacheExpiresAt
      : null;
  }
  if (
    usage.promptCacheTtlMs !== undefined &&
    Number.isFinite(usage.promptCacheTtlMs) &&
    usage.promptCacheTtlMs > 0
  ) {
    const baseMs = toEpochMs(turn.startedAt) ?? toEpochMs(usage.updatedAt);
    if (baseMs !== null) {
      return DateTime.formatIso(DateTime.makeUnsafe(baseMs + usage.promptCacheTtlMs));
    }
  }
  return null;
}

export function deriveActiveProviderThreadSessionMetrics(
  input: ProviderThreadSessionMetricsInput,
): ProviderThreadSessionMetrics {
  const { turns, keptTurns, turnItems, providerThread, contextWindow, nowMs } = input;
  const keptTurnIds = keptTurns && new Set(keptTurns.map((turn) => turn.id));
  const cacheTotals = { ...EMPTY_CACHE_TOTALS };

  const eligibleTurns: Array<ProviderTurnSessionMetricInput> = [];
  const eligibleTurnIds = new Set<OrchestrationV2ProviderTurn["id"]>();
  const excludedTurnIds = new Set<OrchestrationV2ProviderTurn["id"]>();

  let hasInput = false;
  let totalInputTokens = 0;
  let hasOutput = false;
  let totalOutputTokens = 0;
  let hasReasoning = false;
  let totalReasoningTokens = 0;
  let hasCacheCreation = false;
  let totalCacheCreationTokens = 0;

  let latestLiveTurn: ProviderTurnSessionMetricInput | null = null;
  let latestLiveUpdatedAtMs = Number.NEGATIVE_INFINITY;
  let promptCacheExpiresAt: string | null = null;
  let latestCacheExpiryUpdatedAtMs = Number.NEGATIVE_INFINITY;
  const models: Array<string> = [];
  const seenModels = new Set<string>();

  const recordModel = (raw: string | undefined) => {
    const trimmed = raw?.trim();
    if (!trimmed || seenModels.has(trimmed)) return;
    seenModels.add(trimmed);
    models.push(trimmed);
  };

  for (const turn of turns) {
    if (keptTurnIds?.has(turn.id) === false || !isEligibleSessionTurn(turn, providerThread)) {
      excludedTurnIds.add(turn.id);
      continue;
    }

    eligibleTurns.push(turn);
    eligibleTurnIds.add(turn.id);

    const provisionalUsage = provisionalSessionTurnUsage(turn);
    const turnInput = asFiniteNumber(
      turn.turnTokenUsage?.inputTokens ?? provisionalUsage?.inputTokens,
    );
    if (turnInput !== null && turnInput >= 0) {
      hasInput = true;
      totalInputTokens += turnInput;
    }
    accumulateCacheUsage(
      cacheTotals,
      turnInput,
      turn.turnTokenUsage?.cachedInputTokens ?? provisionalUsage?.cachedInputTokens,
    );

    const turnOutput = asFiniteNumber(
      turn.turnTokenUsage?.outputTokens ?? provisionalUsage?.outputTokens,
    );
    if (turnOutput !== null && turnOutput >= 0) {
      hasOutput = true;
      totalOutputTokens += turnOutput;
    }

    const turnReasoning = asFiniteNumber(
      turn.turnTokenUsage?.reasoningTokens ?? provisionalUsage?.reasoningOutputTokens,
    );
    if (turnReasoning !== null && turnReasoning >= 0) {
      hasReasoning = true;
      totalReasoningTokens += turnReasoning;
    }

    const turnCacheCreation = asFiniteNumber(turn.turnTokenUsage?.cacheCreationTokens);
    if (turnCacheCreation !== null && turnCacheCreation >= 0) {
      hasCacheCreation = true;
      totalCacheCreationTokens += turnCacheCreation;
    }

    if (turn.tokenUsage !== undefined) {
      const updatedAtMs = Date.parse(turn.tokenUsage.updatedAt);
      if (
        latestLiveTurn === null ||
        (Number.isFinite(updatedAtMs) && updatedAtMs >= latestLiveUpdatedAtMs)
      ) {
        latestLiveTurn = turn;
        latestLiveUpdatedAtMs = Number.isFinite(updatedAtMs) ? updatedAtMs : latestLiveUpdatedAtMs;
      }
    }

    const turnCacheExpiry = resolveTurnPromptCacheExpiresAt(turn);
    if (turnCacheExpiry !== null) {
      const updatedAtMs = toEpochMs(turn.tokenUsage?.updatedAt) ?? toEpochMs(turn.startedAt);
      if (
        promptCacheExpiresAt === null ||
        (updatedAtMs !== null && updatedAtMs >= latestCacheExpiryUpdatedAtMs)
      ) {
        promptCacheExpiresAt = turnCacheExpiry;
        latestCacheExpiryUpdatedAtMs = updatedAtMs ?? latestCacheExpiryUpdatedAtMs;
      }
    }

    recordModel(turn.model);
    for (const reportedModel of turn.turnTokenUsage?.models ?? []) {
      recordModel(reportedModel);
    }
  }

  let compactionCount = 0;
  let toolCallCount = 0;
  let commandExecutionCount = 0;
  let fileChangeCount = 0;
  let subagentCount = 0;

  const toolItemsByTurn = new Map<
    OrchestrationV2ProviderTurn["id"],
    Array<ProviderThreadTurnItemMetricInput>
  >();
  const unassignedToolItems: Array<ProviderThreadTurnItemMetricInput> = [];

  for (const item of turnItems) {
    if (item.type === "command_execution" && item.input === WORKSPACE_PREPARATION_INPUT) {
      continue;
    }
    if (providerThread === null) continue;
    if (providerThread !== undefined) {
      if (item.providerThreadId != null) {
        if (item.providerThreadId !== providerThread.id) continue;
      } else if (item.providerTurnId == null || !eligibleTurnIds.has(item.providerTurnId)) {
        continue;
      }
    }
    if (item.providerTurnId != null && excludedTurnIds.has(item.providerTurnId)) {
      continue;
    }

    if (item.type === "compaction") {
      if (item.status === "completed") compactionCount += 1;
      continue;
    }

    let isToolStep = false;
    switch (item.type) {
      case "dynamic_tool":
      case "file_search":
      case "web_search":
        toolCallCount += 1;
        isToolStep = true;
        break;
      case "command_execution":
        commandExecutionCount += 1;
        isToolStep = true;
        break;
      case "file_change":
        fileChangeCount += 1;
        isToolStep = true;
        break;
      case "subagent":
        subagentCount += 1;
        break;
      default:
        break;
    }

    if (isToolStep) {
      if (item.providerTurnId != null) {
        const list = toolItemsByTurn.get(item.providerTurnId);
        if (list !== undefined) list.push(item);
        else toolItemsByTurn.set(item.providerTurnId, [item]);
      } else {
        unassignedToolItems.push(item);
      }
    }
  }

  let hasTimedTurn = false;
  let totalDurationMs = 0;
  let effectiveGenerationMs = 0;
  let speedOutputTokens = 0;
  let speedEffectiveMs = 0;

  for (const turn of eligibleTurns) {
    if (turn.status !== "completed") continue;
    const turnStartMs = toEpochMs(turn.startedAt);
    const turnEndMs = toEpochMs(turn.completedAt);
    if (turnStartMs === null || turnEndMs === null || turnEndMs <= turnStartMs) {
      continue;
    }

    const turnDurationMs = turnEndMs - turnStartMs;
    hasTimedTurn = true;
    totalDurationMs += turnDurationMs;

    const candidateItems = [...(toolItemsByTurn.get(turn.id) ?? []), ...unassignedToolItems];
    const toolIntervals: Array<readonly [number, number]> = [];
    for (const item of candidateItems) {
      const rawStart = toEpochMs(item.startedAt);
      if (rawStart === null) continue;
      const rawEnd =
        toEpochMs(item.completedAt) ??
        (item.status === "running" || item.status === "waiting"
          ? (nowMs ?? toEpochMs(item.updatedAt))
          : toEpochMs(item.updatedAt));
      if (rawEnd === null) continue;
      const clampedStart = Math.max(turnStartMs, rawStart);
      const clampedEnd = Math.min(turnEndMs, rawEnd);
      if (clampedEnd > clampedStart) {
        toolIntervals.push([clampedStart, clampedEnd]);
      }
    }

    const mergedToolMs = mergeIntervalDurationMs(toolIntervals);
    const turnEffectiveMs = Math.max(0, turnDurationMs - mergedToolMs);
    effectiveGenerationMs += turnEffectiveMs;

    const turnOutput = asFiniteNumber(turn.turnTokenUsage?.outputTokens);
    if (turnOutput !== null && turnOutput >= 0) {
      speedOutputTokens += turnOutput;
      speedEffectiveMs += turnEffectiveMs;
    }
  }

  const latestLiveUsage = latestLiveTurn?.tokenUsage;
  const fallbackUsage = providerThread?.contextUsage;
  const rawCost = contextWindow?.cost ?? fallbackUsage?.cost ?? null;
  const cost =
    rawCost !== null &&
    Number.isFinite(rawCost.amount) &&
    rawCost.amount >= 0 &&
    rawCost.currency.trim().length > 0
      ? { amount: rawCost.amount, currency: rawCost.currency.trim() }
      : null;

  const computedStepCount = toolCallCount + commandExecutionCount + fileChangeCount;
  const fallbackToolUses = asFiniteNumber(contextWindow?.toolUses ?? fallbackUsage?.toolUses);
  const stepCount =
    computedStepCount > 0
      ? computedStepCount
      : fallbackToolUses !== null && fallbackToolUses > 0
        ? fallbackToolUses
        : 0;

  const fallbackDurationMs = asFiniteNumber(contextWindow?.durationMs ?? fallbackUsage?.durationMs);
  const resolvedTotalDurationMs = hasTimedTurn
    ? totalDurationMs
    : fallbackDurationMs !== null && fallbackDurationMs > 0
      ? fallbackDurationMs
      : null;
  const cacheStats = summarizeCacheUsage(cacheTotals);

  return {
    usedTokens: contextWindow?.usedTokens ?? asFiniteNumber(fallbackUsage?.usedTokens),
    maxTokens: contextWindow?.maxTokens ?? asFiniteNumber(fallbackUsage?.maxTokens),
    remainingTokens: contextWindow?.remainingTokens ?? null,
    usedPercentage: contextWindow?.usedPercentage ?? null,
    autoCompactThreshold:
      contextWindow?.autoCompactThreshold ??
      asFiniteNumber(latestLiveUsage?.autoCompactThreshold) ??
      asFiniteNumber(fallbackUsage?.autoCompactThreshold),
    compactsAutomatically:
      contextWindow?.compactsAutomatically ?? fallbackUsage?.compactsAutomatically ?? null,
    compactionCount,
    averageCacheHitRate: cacheStats.averageCacheHitRate,
    totalCachedInputTokens: cacheStats.totalCachedInputTokens,
    totalCacheInputTokens: cacheStats.totalInputTokens,
    totalCacheCreationTokens: hasCacheCreation ? totalCacheCreationTokens : null,
    promptCacheExpiresAt,
    totalInputTokens: hasInput
      ? totalInputTokens
      : (contextWindow?.inputTokens ?? asFiniteNumber(fallbackUsage?.inputTokens)),
    totalOutputTokens: hasOutput
      ? totalOutputTokens
      : (contextWindow?.outputTokens ?? asFiniteNumber(fallbackUsage?.outputTokens)),
    totalReasoningTokens: hasReasoning
      ? totalReasoningTokens
      : (contextWindow?.reasoningOutputTokens ??
        asFiniteNumber(fallbackUsage?.reasoningOutputTokens)),
    turnCount: eligibleTurns.length,
    stepCount,
    toolCallCount,
    commandExecutionCount,
    fileChangeCount,
    subagentCount,
    totalDurationMs: resolvedTotalDurationMs,
    effectiveGenerationMs: hasTimedTurn ? effectiveGenerationMs : null,
    outputTokensPerSecond:
      speedOutputTokens > 0 && speedEffectiveMs >= MIN_EFFECTIVE_GENERATION_MS
        ? speedOutputTokens / (speedEffectiveMs / 1_000)
        : null,
    models,
    cost,
  };
}

/**
 * Input-weighted average cache hit rate across the active provider thread's delivered model turns.
 * Uses live `tokenUsage` for running turns without `turnTokenUsage`. The hit rate is `null` when
 * no turn with positive input reports `cachedInputTokens`.
 */
export function deriveActiveProviderThreadCacheStats(
  turns: ReadonlyArray<ProviderTurnCacheUsageInput>,
  providerThread?: Pick<OrchestrationV2ProviderThread, "id"> | null,
): ProviderThreadCacheStats {
  const cacheTotals = { ...EMPTY_CACHE_TOTALS };
  for (const turn of turns) {
    if (!isEligibleSessionTurn(turn, providerThread)) continue;

    const provisionalUsage = provisionalSessionTurnUsage(turn);
    accumulateCacheUsage(
      cacheTotals,
      asFiniteNumber(turn.turnTokenUsage?.inputTokens ?? provisionalUsage?.inputTokens),
      turn.turnTokenUsage?.cachedInputTokens ?? provisionalUsage?.cachedInputTokens,
    );
  }
  return summarizeCacheUsage(cacheTotals);
}

/** Provider turns outside rewound runs, whose usage describes context the conversation dropped. */
export function keptProviderTurns(
  projection: Pick<ThreadStructure, "providerTurns" | "runs" | "attempts">,
): ThreadStructure["providerTurns"] {
  const rolledBackRuns = new Set(
    projection.runs.filter((run) => run.status === "rolled_back").map((run) => run.id),
  );
  if (rolledBackRuns.size === 0) return projection.providerTurns;
  const discardedAttempts = new Set(
    projection.attempts
      .filter((attempt) => rolledBackRuns.has(attempt.runId))
      .map((attempt) => attempt.id),
  );
  return projection.providerTurns.filter(
    (turn) => turn.runAttemptId === null || !discardedAttempts.has(turn.runAttemptId),
  );
}

/**
 * Newest report by timestamp among the active provider thread's turns, since a provider switch leaves
 * the previous provider's report behind. Without an active provider thread, every turn is a candidate.
 */
export function latestProviderTurnTokenUsage(
  turns: ReadonlyArray<Pick<OrchestrationV2ProviderTurn, "providerThreadId" | "tokenUsage">>,
  projection?: Pick<ThreadStructure, "thread" | "contextTransfers"> | null,
  providerThread?: Pick<OrchestrationV2ProviderThread, "id" | "contextUsage"> | null,
): OrchestrationV2ProviderTurnTokenUsage | null {
  let latest: OrchestrationV2ProviderTurnTokenUsage | null = null;
  let latestMs = 0;
  for (const { providerThreadId, tokenUsage } of turns) {
    if (tokenUsage === undefined) continue;
    if (providerThread != null && providerThreadId !== providerThread.id) continue;
    const ms = Date.parse(tokenUsage.updatedAt);
    // Ties go to the later entry, since live upserts append.
    if (latest === null || ms >= latestMs) {
      latest = tokenUsage;
      latestMs = ms;
    }
  }
  if (latest !== null || projection == null || providerThread?.contextUsage != null) return latest;
  const forkedFrom = projection.thread.forkedFrom;
  if (forkedFrom?.type !== "run") return null;
  return (
    projection.contextTransfers.find(
      (transfer) =>
        transfer.type === "fork" &&
        transfer.targetThreadId === projection.thread.id &&
        transfer.sourceThreadId === forkedFrom.threadId &&
        transfer.sourcePoint.runId === forkedFrom.runId &&
        transfer.sourceProviderInstanceId === projection.thread.modelSelection.instanceId &&
        (transfer.status === "pending" || transfer.resolution?.strategy === "native_fork"),
    )?.sourceTokenUsage ?? null
  );
}

type CompactionItem = Extract<ThreadStructureTurnItem, { readonly type: "compaction" }>;

// A retired provider thread's items say nothing about the active conversation.
function isRetiredProviderThreadItem(
  item: CompactionItem,
  providerThread: Pick<OrchestrationV2ProviderThread, "id"> | null | undefined,
): boolean {
  return (
    providerThread != null &&
    item.providerThreadId != null &&
    item.providerThreadId !== providerThread.id
  );
}

function compactionSnapshot(
  item: CompactionItem,
  maxTokens: number | null,
  updatedAt: string,
): ContextWindowSnapshot | null {
  const usedTokens = asFiniteNumber(item.afterTokenCount);
  if (usedTokens === null || usedTokens < 0) return null;
  const usedPercentage =
    maxTokens !== null && maxTokens > 0 ? Math.min(100, (usedTokens / maxTokens) * 100) : null;
  return {
    usedTokens,
    totalProcessedTokens: asFiniteNumber(item.beforeTokenCount),
    maxTokens,
    remainingTokens: maxTokens !== null ? Math.max(0, Math.round(maxTokens - usedTokens)) : null,
    usedPercentage,
    remainingPercentage: usedPercentage !== null ? Math.max(0, 100 - usedPercentage) : null,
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
    updatedAt,
  };
}

export function deriveLatestContextWindowSnapshot(
  entries: ReadonlyArray<{
    readonly item: ThreadStructureTurnItem;
  }>,
  liveUsage?: OrchestrationV2ProviderTurnTokenUsage | null,
  providerThread?: Pick<OrchestrationV2ProviderThread, "id" | "contextUsage" | "updatedAt"> | null,
): ContextWindowSnapshot | null {
  const latestCompletedCompaction = entries.findLast(
    (entry): entry is { readonly item: CompactionItem } =>
      entry.item.type === "compaction" &&
      entry.item.status === "completed" &&
      !isRetiredProviderThreadItem(entry.item, providerThread),
  )?.item;
  const usageUpdatedAt =
    liveUsage?.updatedAt ??
    (providerThread?.contextUsage != null ? DateTime.formatIso(providerThread.updatedAt) : null);
  if (latestCompletedCompaction !== undefined) {
    const compactedAt = DateTime.formatIso(
      latestCompletedCompaction.completedAt ?? latestCompletedCompaction.updatedAt,
    );
    // Usage reported before the compaction describes the context it just discarded; usage at
    // the same instant is the provider's own post-compaction report.
    if (usageUpdatedAt === null || Date.parse(compactedAt) > Date.parse(usageUpdatedAt)) {
      return compactionSnapshot(
        latestCompletedCompaction,
        liveUsage?.maxTokens ?? asFiniteNumber(providerThread?.contextUsage?.maxTokens),
        compactedAt,
      );
    }
  }

  if (liveUsage != null) {
    const usedTokens = Math.max(0, liveUsage.usedTokens);
    const maxTokens = liveUsage.maxTokens ?? null;
    const usedPercentage =
      maxTokens !== null && maxTokens > 0 ? Math.min(100, (usedTokens / maxTokens) * 100) : null;
    const remainingTokens =
      maxTokens !== null ? Math.max(0, Math.round(maxTokens - usedTokens)) : null;
    const remainingPercentage = usedPercentage !== null ? Math.max(0, 100 - usedPercentage) : null;
    return {
      usedTokens,
      totalProcessedTokens: null,
      maxTokens,
      remainingTokens,
      usedPercentage,
      remainingPercentage,
      inputTokens: liveUsage.inputTokens ?? null,
      cachedInputTokens: liveUsage.cachedInputTokens ?? null,
      outputTokens: liveUsage.outputTokens ?? null,
      reasoningOutputTokens: liveUsage.reasoningOutputTokens ?? null,
      lastUsedTokens: null,
      lastInputTokens: null,
      lastCachedInputTokens: null,
      lastOutputTokens: null,
      lastReasoningOutputTokens: null,
      toolUses: null,
      durationMs: null,
      compactsAutomatically: true,
      autoCompactThreshold: liveUsage.autoCompactThreshold ?? null,
      cost: null,
      updatedAt: liveUsage.updatedAt,
    };
  }
  const providerUsage = providerThread?.contextUsage;
  const providerUsageUpdatedAt = providerThread?.updatedAt;
  if (
    providerUsage !== null &&
    providerUsage !== undefined &&
    providerUsageUpdatedAt !== undefined
  ) {
    const maxTokens = asFiniteNumber(providerUsage.maxTokens);
    const usedTokens = providerUsage.usedTokens;
    const usedPercentage =
      maxTokens !== null && maxTokens > 0 ? Math.min(100, (usedTokens / maxTokens) * 100) : null;
    return {
      usedTokens,
      totalProcessedTokens: asFiniteNumber(providerUsage.totalProcessedTokens),
      maxTokens,
      remainingTokens: maxTokens === null ? null : Math.max(0, Math.round(maxTokens - usedTokens)),
      usedPercentage,
      remainingPercentage: usedPercentage === null ? null : Math.max(0, 100 - usedPercentage),
      inputTokens: asFiniteNumber(providerUsage.inputTokens),
      cachedInputTokens: asFiniteNumber(providerUsage.cachedInputTokens),
      outputTokens: asFiniteNumber(providerUsage.outputTokens),
      reasoningOutputTokens: asFiniteNumber(providerUsage.reasoningOutputTokens),
      lastUsedTokens: asFiniteNumber(providerUsage.lastUsedTokens),
      lastInputTokens: asFiniteNumber(providerUsage.lastInputTokens),
      lastCachedInputTokens: asFiniteNumber(providerUsage.lastCachedInputTokens),
      lastOutputTokens: asFiniteNumber(providerUsage.lastOutputTokens),
      lastReasoningOutputTokens: asFiniteNumber(providerUsage.lastReasoningOutputTokens),
      toolUses: asFiniteNumber(providerUsage.toolUses),
      durationMs: asFiniteNumber(providerUsage.durationMs),
      compactsAutomatically: providerUsage.compactsAutomatically ?? null,
      cost: providerUsage.cost ?? null,
      autoCompactThreshold: providerUsage.autoCompactThreshold ?? null,
      updatedAt: DateTime.formatIso(providerUsageUpdatedAt),
    };
  }
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const item = entries[index]?.item;
    if (item?.type !== "compaction" || isRetiredProviderThreadItem(item, providerThread)) {
      continue;
    }
    const snapshot = compactionSnapshot(
      item,
      null,
      DateTime.formatIso(item.startedAt ?? item.updatedAt),
    );
    if (snapshot !== null) return snapshot;
  }

  return null;
}

export function hasDismissedResumeCompaction(
  activities: ReadonlyArray<{ readonly kind: string; readonly payload: unknown }>,
): boolean {
  return activities.some((activity) => {
    if (activity.kind !== "user-input.resolved") return false;
    const payload = activity.payload;
    if (!payload || typeof payload !== "object") return false;
    const answers = (payload as { readonly answers?: unknown }).answers;
    if (!answers || typeof answers !== "object" || Array.isArray(answers)) return false;

    return Object.entries(answers).some(
      ([question, answer]) =>
        isClaudeResumeCompactionQuestion(question) &&
        answer === CLAUDE_RESUME_COMPACTION_NEVER_ANSWER,
    );
  });
}

export function resumeCompactionAvailableAtMs(input: {
  readonly provider: string | null | undefined;
  readonly usedTokens: number | null | undefined;
  readonly updatedAt: string | null | undefined;
  readonly promptCacheTtlMs?: number | undefined;
}): number | null {
  if (
    input.provider !== "claudeAgent" ||
    (input.usedTokens ?? 0) < COMPACTION_SUGGESTION_MIN_TOKENS
  ) {
    return null;
  }

  const updatedAt = Date.parse(input.updatedAt ?? "");
  if (!Number.isFinite(updatedAt)) return null;
  return updatedAt + (input.promptCacheTtlMs ?? CLAUDE_RESUME_COMPACTION_FALLBACK_MS);
}

export function shouldOfferResumeCompaction(input: {
  readonly provider: string | null | undefined;
  readonly usedTokens: number | null | undefined;
  readonly updatedAt: string | null | undefined;
  readonly promptCacheTtlMs?: number | undefined;
  readonly now: string;
}): boolean {
  const availableAt = resumeCompactionAvailableAtMs(input);
  const now = Date.parse(input.now);
  return availableAt !== null && Number.isFinite(now) && now >= availableAt;
}

/**
 * The tokens a plain send into an idle thread compacts first, as web's composer does under
 * "When you return", or null when it sends as is. Web reads the same state for its "Compact and
 * send" button. A send that hands off to another conversation starts that one fresh, so only the
 * resumed one counts.
 */
export function compactBeforeSendTokens(input: {
  readonly projection: Pick<
    ThreadStructure,
    | "thread"
    | "contextTransfers"
    | "providerThreads"
    | "providerTurns"
    | "runtimeRequests"
    | "runs"
    | "attempts"
    | "visibleTurnItems"
  >;
  readonly visibleTurnItems: ReadonlyArray<{ readonly item: ThreadStructureTurnItem }>;
  readonly selection: ModelSelection;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<
    ServerSettings,
    "providerInstances" | "compactIdleThreads" | "idleCompaction"
  >;
  readonly text: string;
  readonly threadIdle: boolean;
  readonly now: string;
}): number | null {
  const { projection } = input;
  const provider = input.providers.find((entry) => entry.instanceId === input.selection.instanceId);
  if (
    provider === undefined ||
    !input.threadIdle ||
    COMPACT_COMMAND_PATTERN.test(input.text) ||
    resolveIdleCompaction(input.settings, provider.instanceId) === "off" ||
    !provider.slashCommands.some((command) => command.name === "compact") ||
    resolvePendingHandoff(projection, input.selection, input.providers) !== null ||
    projection.runtimeRequests.some((request) => request.status === "pending") ||
    projection.runs.some((run) => run.status === "queued" && run.queueHeld === true) ||
    (!input.visibleTurnItems.some(
      ({ item }) =>
        item.type === "user_message" &&
        (item.text.trim().toLowerCase() !== "/compact" || item.attachments.length > 0),
    ) &&
      !projection.runs.some(
        (run) =>
          run.status !== "rolled_back" &&
          run.startedAt !== null &&
          !input.visibleTurnItems.some(
            ({ item }) => item.type === "user_message" && item.runId === run.id,
          ),
      )) ||
    hasDismissedResumeCompaction(
      projection.runtimeRequests
        .filter((request) => request.kind === "user_input" && request.status === "resolved")
        .map((request) => ({ kind: "user-input.resolved", payload: { answers: request.answers } })),
    )
  ) {
    return null;
  }
  const activeProviderThreadId = projection.thread.activeProviderThreadId;
  const providerThread = projection.providerThreads.find(
    (thread) => thread.id === activeProviderThreadId,
  );
  const liveUsage = latestProviderTurnTokenUsage(
    keptProviderTurns(projection).filter(
      (turn) => turn.providerThreadId === activeProviderThreadId,
    ),
    input.selection.instanceId === projection.thread.modelSelection.instanceId ? projection : null,
    providerThread,
  );
  const contextWindow = deriveLatestContextWindowSnapshot(
    input.visibleTurnItems,
    liveUsage,
    providerThread,
  );
  return contextWindow !== null &&
    shouldOfferResumeCompaction({
      provider: provider.driver,
      usedTokens: contextWindow.usedTokens,
      updatedAt: contextWindow.updatedAt,
      promptCacheTtlMs: liveUsage?.promptCacheTtlMs,
      now: input.now,
    })
    ? contextWindow.usedTokens
    : null;
}
