import * as NodeUtil from "node:util";

import type { ServerProviderUsageLimits, ServerProviderUsageWindow } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { collectUint8StreamText } from "@t3tools/provider-core/server/collectStreamText";
import { makeUsageLimits } from "@t3tools/provider-core/server/usageLimits";
import {
  ANTIGRAVITY_USAGE_WINDOW_IDS,
  type AntigravityUsageWindowId,
} from "@t3tools/shared/usageLimits";

function resetTime(value: string | undefined, now: number): string | undefined {
  const trimmed = value?.trim() ?? "";
  let iso: string | undefined;
  const humanUtc = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC$/.exec(trimmed);
  if (humanUtc) {
    iso = `${humanUtc[1]}T${humanUtc[2]}:00.000Z`;
  } else {
    const isoMatch = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(trimmed);
    if (isoMatch) {
      iso = `${isoMatch[1]}.${(isoMatch[2] ?? "0").padEnd(3, "0")}Z`;
    }
  }
  if (!iso) return undefined;
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp) || timestamp <= Math.max(0, now)) return undefined;
  // Date.parse normalizes nonexistent calendar dates.
  return DateTime.formatIso(DateTime.makeUnsafe(timestamp)) === iso ? iso : undefined;
}

export function parseAntigravityUsageLimits(
  output: string,
  checkedAt: string,
): ServerProviderUsageLimits | undefined {
  const windows = new Map<AntigravityUsageWindowId, ServerProviderUsageWindow>();
  const now = Date.parse(checkedAt);
  for (const line of NodeUtil.stripVTControlCharacters(output).split(/\r?\n/u)) {
    const row =
      /^(Gemini Models|Claude and GPT models)\s+(Weekly|Five Hour) Limit Remaining\s+(\d+(?:\.\d+)?)%(?:\s+(.*))?$/i.exec(
        line.trim(),
      );
    if (!row) continue;
    const remaining = Number(row[3]);
    if (remaining > 100) return undefined;
    const gemini = row[1]?.toLowerCase() === "gemini models";
    const weekly = row[2]?.toLowerCase() === "weekly";
    const kind = weekly ? "weekly" : "session";
    const family = gemini
      ? ANTIGRAVITY_USAGE_WINDOW_IDS.gemini
      : ANTIGRAVITY_USAGE_WINDOW_IDS.claudeGpt;
    const id = family[kind];
    if (windows.has(id)) return undefined;
    const resetsAt = resetTime(row[4], now);
    windows.set(id, {
      id,
      kind,
      label: `${gemini ? "Gemini" : "Claude and GPT"} · ${weekly ? "Weekly" : "5 hours"}`,
      usedPercent: 100 - remaining,
      windowDurationMins: weekly ? 10_080 : 300,
      ...(resetsAt ? { resetsAt } : {}),
    });
  }
  return windows.size === 4 ? makeUsageLimits({ checkedAt, windows: windows.values() }) : undefined;
}

export const readAntigravityUsageLimits = Effect.fn("AntigravityUsageLimits.read")(
  function* (input: {
    readonly command: string;
    readonly cwd: string;
    readonly env?: NodeJS.ProcessEnv | undefined;
  }) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const env = Object.fromEntries(
      Object.entries(input.env ?? {}).filter(([key]) => !/^(DISPLAY|WAYLAND_DISPLAY)$/i.test(key)),
    );
    const child = yield* spawner.spawn(
      ChildProcess.make(input.command, ["--print", "/usage"], {
        cwd: input.cwd,
        env,
        extendEnv: false,
        shell: false,
        windowsHide: true,
        forceKillAfter: "2 seconds",
        stdin: "ignore",
        stderr: "ignore",
      }),
    );
    const [stdout, exitCode] = yield* Effect.all(
      [collectUint8StreamText({ stream: child.stdout, maxBytes: 64_000 }), child.exitCode],
      { concurrency: "unbounded" },
    );
    if (exitCode !== 0 || stdout.truncated || stdout.invalidUtf8) return undefined;
    return parseAntigravityUsageLimits(stdout.text, DateTime.formatIso(yield* DateTime.now));
  },
);
