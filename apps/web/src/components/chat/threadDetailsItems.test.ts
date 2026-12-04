import { describe, expect, it } from "vite-plus/test";

import {
  isDefaultThreadDetailsOrder,
  isDefaultThreadDetailsVisibility,
  moveThreadDetailsBlock,
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  setThreadDetailsItem,
  THREAD_DETAILS_BLOCKS,
  THREAD_DETAILS_ITEMS,
} from "./threadDetailsItems";

const servers = THREAD_DETAILS_ITEMS.find((item) => item.id === "servers")!;
const tasks = THREAD_DETAILS_ITEMS.find((item) => item.id === "tasks")!;

describe("thread details items", () => {
  it("excludes retired usage and context items and blocks", () => {
    const itemIds: ReadonlyArray<string> = THREAD_DETAILS_ITEMS.map((item) => item.id);
    const blockIds: ReadonlyArray<string> = THREAD_DETAILS_BLOCKS.map((block) => block.id);
    expect(itemIds).not.toContain("usage");
    expect(itemIds).not.toContain("context");
    expect(blockIds).not.toContain("usage");
    expect(blockIds).not.toContain("context");
  });

  it("silently ignores legacy usage/context keys and the retired Labs flag when resolving visibility", () => {
    const visibility = resolveThreadDetailsVisibility({
      threadDetailsItems: { usage: true, context: true, retired: false, tasks: true },
      threadDetailsUsageEnabled: true,
    });
    expect("usage" in visibility).toBe(false);
    expect("context" in visibility).toBe(false);
    expect("retired" in visibility).toBe(false);
    expect(visibility.tasks).toBe(true);
    expect(visibility.servers).toBe(true);
    expect(visibility.machineLoad).toBe(false);

    const legacyOnly = resolveThreadDetailsVisibility({
      threadDetailsItems: { usage: true, context: false },
      threadDetailsUsageEnabled: true,
    });
    expect(isDefaultThreadDetailsVisibility(legacyOnly)).toBe(true);
  });

  it("stores only choices that differ from the default and strips retired keys on save", () => {
    const withLegacy = {
      threadDetailsItems: { usage: true, context: true, retired: false, servers: false },
      threadDetailsUsageEnabled: true,
    };
    expect(setThreadDetailsItem(withLegacy, tasks, true)).toEqual({
      servers: false,
      tasks: true,
    });
    expect(setThreadDetailsItem(withLegacy, servers, true)).toEqual({});
    expect(setThreadDetailsItem(withLegacy, tasks, false)).toEqual({
      servers: false,
    });
  });

  it("orders blocks from the saved list, silently ignoring legacy usage/context and unknown ids", () => {
    expect(
      resolveThreadDetailsOrder({
        threadDetailsOrder: [
          "usage",
          "relationships",
          "context",
          "retired",
          "environment",
          "branch",
          "relationships",
        ],
      }),
    ).toEqual([
      "relationships",
      "tasks",
      "machineLoad",
      "environment",
      "openIn",
      "scripts",
      "branch",
      "git",
      "repositories",
      "servers",
      "automations",
    ]);

    const legacyOnlyOrder = resolveThreadDetailsOrder({
      threadDetailsOrder: ["usage", "context"],
    });
    expect(isDefaultThreadDetailsOrder(legacyOnlyOrder)).toBe(true);
  });

  it("saves an order equal to the default as empty", () => {
    const order = resolveThreadDetailsOrder({ threadDetailsOrder: [] });
    const moved = moveThreadDetailsBlock(order, "machineLoad", "environment");
    expect(moved[0]).toBe("machineLoad");
    expect(
      moveThreadDetailsBlock(
        resolveThreadDetailsOrder({ threadDetailsOrder: moved }),
        "machineLoad",
        "tasks",
      ),
    ).toEqual([]);
    expect(moveThreadDetailsBlock(order, "environment", "openIn").slice(0, 2)).toEqual([
      "openIn",
      "environment",
    ]);
  });
});
