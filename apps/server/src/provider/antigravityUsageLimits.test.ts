import { expect, it } from "@effect/vitest";

import { parseAntigravityUsageLimits } from "./antigravityUsageLimits.ts";

const quotaRows = [
  "Gemini Models          Weekly Limit Remaining     91%   2026-12-08 08:22 UTC",
  "Gemini Models          Five Hour Limit Remaining  94%   2026-12-03 05:47 UTC",
  "Claude and GPT models  Weekly Limit Remaining     100%  1970-01-01 00:00 UTC",
  "Claude and GPT models  Five Hour Limit Remaining  81.5% 2026-11-31 04:00 UTC",
];
const checkedAt = "2026-12-03T04:00:00.000Z";

it.each([
  ["\n", false],
  ["\r\n", true],
] as const)("reads all quota windows with newline %j and ANSI colors %s", (newline, colors) => {
  const output = ["Quota:", ...quotaRows]
    .map((line) => (colors ? `\u001b[33m${line}\u001b[0m` : line))
    .join(newline);
  const limits = parseAntigravityUsageLimits(output, checkedAt);
  expect(limits?.checkedAt).toBe(checkedAt);
  expect(limits?.windows).toEqual([
    {
      id: "claude-gpt-five-hour",
      label: "Claude and GPT · 5 hours",
      kind: "session",
      windowDurationMins: 300,
      usedPercent: 18.5,
    },
    {
      id: "gemini-five-hour",
      label: "Gemini · 5 hours",
      kind: "session",
      windowDurationMins: 300,
      usedPercent: 6,
      resetsAt: "2026-12-03T05:47:00.000Z",
    },
    {
      id: "claude-gpt-weekly",
      label: "Claude and GPT · Weekly",
      kind: "weekly",
      windowDurationMins: 10_080,
      usedPercent: 0,
    },
    {
      id: "gemini-weekly",
      label: "Gemini · Weekly",
      kind: "weekly",
      windowDurationMins: 10_080,
      usedPercent: 9,
      resetsAt: "2026-12-08T08:22:00.000Z",
    },
  ]);
});

it("omits past reset times and rejects partial or invalid quota reports", () => {
  const output = quotaRows.join("\n");
  expect(
    parseAntigravityUsageLimits(output, "2026-12-03T06:00:00.000Z")?.windows.find(
      (window) => window.id === "gemini-five-hour",
    )?.resetsAt,
  ).toBeUndefined();
  expect(parseAntigravityUsageLimits(quotaRows.slice(0, 3).join("\n"), checkedAt)).toBeUndefined();
  expect(parseAntigravityUsageLimits(output.replace("91%", "101%"), checkedAt)).toBeUndefined();
});

it("parses non-TTY tab-separated output with ISO-8601 reset timestamps and filters 1970 epoch", () => {
  const tsv = [
    "Gemini Models\tWeekly Limit Remaining\t91%\t2026-12-08T08:22:44Z",
    "Gemini Models\tFive Hour Limit Remaining\t15%\t2026-12-03T16:35:17Z",
    "Claude and GPT models\tWeekly Limit Remaining\t100%\t1970-01-01T00:00:00Z",
    "Claude and GPT models\tFive Hour Limit Remaining\t100%\t1970-01-01T00:00:00Z",
  ].join("\n");
  const limits = parseAntigravityUsageLimits(tsv, checkedAt);
  expect(limits?.windows).toEqual([
    {
      id: "claude-gpt-five-hour",
      label: "Claude and GPT · 5 hours",
      kind: "session",
      windowDurationMins: 300,
      usedPercent: 0,
    },
    {
      id: "gemini-five-hour",
      label: "Gemini · 5 hours",
      kind: "session",
      windowDurationMins: 300,
      usedPercent: 85,
      resetsAt: "2026-12-03T16:35:17.000Z",
    },
    {
      id: "claude-gpt-weekly",
      label: "Claude and GPT · Weekly",
      kind: "weekly",
      windowDurationMins: 10_080,
      usedPercent: 0,
    },
    {
      id: "gemini-weekly",
      label: "Gemini · Weekly",
      kind: "weekly",
      windowDurationMins: 10_080,
      usedPercent: 9,
      resetsAt: "2026-12-08T08:22:44.000Z",
    },
  ]);
});
