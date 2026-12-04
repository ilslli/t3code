import { DEFAULT_CLIENT_SETTINGS, type ClientSettingsPatch } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const saved = vi.hoisted(() => ({ patches: [] as ClientSettingsPatch[] }));
vi.mock(import("../../hooks/useSettings"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    updateClientSettings: (async (patch: ClientSettingsPatch) => {
      saved.patches.push(patch);
    }) as never,
  };
});

import { render } from "../../../test/render";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "../../hooks/useSettings";
import { THREAD_DETAILS_ITEMS } from "../chat/threadDetailsItems";
import { ThreadDetailsItemsRow } from "./ThreadDetailsItemsRow";

function setupLegacySettings() {
  saved.patches = [];
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    threadDetailsUsageEnabled: true,
    threadDetailsItems: { usage: true, context: true },
    threadDetailsOrder: ["usage", "context"],
  });
  return {
    [Symbol.dispose]: () => {
      __resetClientSettingsPersistenceForTests();
    },
  };
}

describe("ThreadDetailsItemsRow", () => {
  it("omits legacy usage and context switches, ignores legacy persisted keys, and strips them on save", async () => {
    using _fixture = setupLegacySettings();
    const defaultEnabled = THREAD_DETAILS_ITEMS.filter((item) => item.defaultVisible).length;
    await using screen = await render(<ThreadDetailsItemsRow />);

    const trigger = screen.getByRole("button", {
      name: `Thread details: ${defaultEnabled} of ${THREAD_DETAILS_ITEMS.length} on`,
    });
    await expect.element(trigger).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Reset thread details to default" }))
      .not.toBeInTheDocument();

    await userEvent.click(trigger);
    await expect.element(page.getByText("Show in thread details")).toBeVisible();
    await expect
      .element(page.getByRole("menuitemcheckbox", { name: "Usage limits" }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("menuitemcheckbox", { name: "Context window" }))
      .not.toBeInTheDocument();

    const tasksToggle = page.getByRole("menuitemcheckbox", { name: "Agent tasks" });
    await expect.element(tasksToggle).toBeVisible();
    await userEvent.click(tasksToggle);

    expect(saved.patches).toEqual([{ threadDetailsItems: { tasks: true } }]);
  });
});
