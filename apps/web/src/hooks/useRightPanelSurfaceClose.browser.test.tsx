import "~/index.css";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, render } from "../../test/render";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { ConfirmDialogHost } from "../components/ConfirmDialogHost";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { useRightPanelSurfaceClose } from "./useRightPanelSurfaceClose";

const fixture = vi.hoisted(() => ({
  confirm: (_labels: readonly string[]): Promise<boolean> => Promise.resolve(false),
  allowed: new Set<string>(),
  sessions: new Map<string, string>(),
  failClose: false,
  previewSessions: {} as Record<string, unknown>,
  shells: new Map<string, unknown>(),
  agentBrowserMessage: null as string | null,
  confirmAgentBrowser: async (): Promise<boolean> => true,
  /** Paths of the host files with unsaved edits. */
  unsaved: new Set<string>(),
  failSave: new Set<string>(),
  fileActions: [] as string[],
}));
vi.mock("../lib/terminalCloseConfirm", () => ({
  confirmTerminalClose: (labels: readonly string[]) => fixture.confirm(labels),
}));
vi.mock("../components/ChatView.logic", () => ({
  agentControlledBrowserCloseConfirmation: () => fixture.agentBrowserMessage,
}));
vi.mock("../localApi", () => ({
  readLocalApi: () => ({ dialogs: { confirm: () => fixture.confirmAgentBrowser() } }),
}));
vi.mock("../components/files/fileSaveSessions", () => ({
  unsavedHostFileSurfaces: (
    _environmentId: string,
    _workspaceRoot: string | undefined,
    surfaces: ReadonlyArray<{ id: string; kind: string; relativePath?: string }>,
  ) =>
    surfaces.flatMap(({ id, relativePath }) =>
      relativePath !== undefined && fixture.unsaved.has(relativePath)
        ? [{ surfaceId: id, target: { relativePath } }]
        : [],
    ),
  saveFileSession: async ({ relativePath }: { relativePath: string }) => {
    fixture.fileActions.push(`save ${relativePath}`);
    return !fixture.failSave.has(relativePath);
  },
  discardFileSession: async ({ relativePath }: { relativePath: string }) => {
    fixture.fileActions.push(`discard ${relativePath}`);
  },
}));
vi.mock("../openFileTab", () => ({ readPanelWorkspaceRoot: () => "/repo" }));
vi.mock("../previewStateStore", () => ({
  readThreadPreviewState: () => ({ sessions: fixture.previewSessions, desktopByTabId: {} }),
  useThreadPreviewState: () => ({ sessions: fixture.previewSessions, desktopByTabId: {} }),
  setActivePreviewTab: () => {},
  beginPreviewSessionClose: () => {},
  cancelPreviewSessionClose: () => {},
}));
vi.mock("../browser/previewRuntime", () => ({ rendersServerTabNatively: () => false }));
vi.mock("../state/primaryEnvironment", async () => {
  const { Atom } = await import("effect/reactivity");
  return { primaryEnvironmentIdAtom: Atom.make(null) };
});
vi.mock("../state/session", () => ({
  useEnvironmentScope: (id: string) => fixture.allowed.has(id),
  readEnvironmentScope: (id: string) => fixture.allowed.has(id),
}));
vi.mock("../state/entities", () => ({
  useThreadWorkspace: () => null,
  useProject: () => null,
  readThreadShell: (ref: ScopedThreadRef) => fixture.shells.get(ref.threadId) ?? null,
  waitForThreadShellRemoval: async () => true,
}));
vi.mock("../state/terminalSessions", () => ({ useKnownTerminalSessions: () => null }));
vi.mock("../composerDraftStore", async () => {
  const Schema = await import("effect/Schema");
  return {
    useComposerDraftStore: () => null,
    DraftId: Schema.String.pipe(Schema.brand("DraftId")),
  };
});
vi.mock("../state/use-atom-command", () => ({
  useAtomCommand:
    (_command: unknown, label: string) =>
    async (request: {
      environmentId: string;
      input: { threadId: string; terminalId: string; data?: string };
    }) => {
      const key = `${request.environmentId}/${request.input.threadId}/${request.input.terminalId}`;
      if (label === "terminal close" && fixture.failClose) return { _tag: "Failure" };
      if (label === "terminal close" || label === "terminal write") fixture.sessions.delete(key);
      return { _tag: "Success" };
    },
}));
// The commands are replaced above; importing their runtime would connect a client.
vi.mock("../state/terminal", () => ({ terminalEnvironment: { open: {}, close: {}, write: {} } }));
vi.mock("../state/preview", () => ({ previewEnvironment: { close: {} } }));
vi.mock("../state/threads", () => ({ threadEnvironment: { delete: {} } }));
vi.mock("../state/shell", () => ({ environmentShell: { stateValueAtom: () => null } }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  isAtomCommandInterrupted: () => false,
}));

function setup(mode: "single" | "all") {
  fixture.allowed = new Set(["environment-a", "environment-b"]);
  fixture.sessions = new Map();
  fixture.failClose = false;
  useRightPanelStore.setState({ byThreadKey: {} });
  useTerminalUiStateStore.setState({ terminalUiStateByThreadKey: {} });
  const original: ScopedThreadRef = {
    environmentId: EnvironmentId.make("environment-a"),
    threadId: ThreadId.make("thread-a"),
  };
  const other: ScopedThreadRef = {
    environmentId: EnvironmentId.make("environment-b"),
    threadId: ThreadId.make("thread-b"),
  };
  for (const ref of [original, other]) {
    fixture.sessions.set(`${ref.environmentId}/${ref.threadId}/term-1`, "history to preserve");
    useRightPanelStore.getState().openTerminal(ref, "term-1");
  }
  const surface = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, original)
    .surfaces[0]!;
  let resolve!: (confirmed: boolean) => void;
  const confirmation = new Promise<boolean>((done) => {
    resolve = done;
  });
  fixture.confirm = () => confirmation;
  function Harness({ threadRef }: { threadRef: ScopedThreadRef }) {
    const { closeSurface, closeAllSurfaces } = useRightPanelSurfaceClose({
      threadRef,
      terminalLabelsById: new Map(),
    });
    return (
      <button onClick={() => (mode === "all" ? closeAllSurfaces() : closeSurface(surface))}>
        Close original terminal
      </button>
    );
  }
  return { original, other, Harness, resolve };
}

it.each([
  { mode: "single", failClose: false },
  { mode: "all", failClose: false },
] as const)(
  "keeps a pending $mode close on its original environment and thread, fallback=$failClose",
  async ({ mode, failClose }) => {
    const { original, other, Harness, resolve } = setup(mode);
    fixture.failClose = failClose;
    await using screen = await render(<Harness threadRef={original} />);
    await screen.getByRole("button").click();
    expect(fixture.sessions.size).toBe(2);
    await screen.rerender(<Harness threadRef={other} />);
    await act(async () => {
      resolve(true);
    });
    expect([...fixture.sessions]).toEqual([
      ["environment-b/thread-b/term-1", "history to preserve"],
    ]);
    const panels = useRightPanelStore.getState().byThreadKey;
    expect(selectThreadRightPanelState(panels, original).surfaces).toEqual([]);
    expect(selectThreadRightPanelState(panels, other).surfaces).toHaveLength(1);
  },
);

it.each([
  { mode: "single", outcome: "cancel" },
  { mode: "single", outcome: "revoked" },
  { mode: "all", outcome: "cancel" },
  { mode: "all", outcome: "revoked" },
] as const)(
  "leaves both sessions intact when $mode confirmation is $outcome",
  async ({ mode, outcome }) => {
    const { original, other, Harness, resolve } = setup(mode);
    await using screen = await render(<Harness threadRef={original} />);
    await screen.getByRole("button").click();
    expect(fixture.sessions.size).toBe(2);
    await screen.rerender(<Harness threadRef={other} />);
    if (outcome === "revoked") fixture.allowed.delete(original.environmentId);
    await act(async () => {
      resolve(outcome !== "cancel");
    });
    expect(fixture.sessions.size).toBe(2);
    expect(
      useRightPanelStore.getState().byThreadKey[scopedThreadKey(other)]?.surfaces,
    ).toHaveLength(1);
  },
);

function setupFiles(unsaved: readonly string[]) {
  fixture.allowed = new Set(["environment-a"]);
  fixture.sessions = new Map();
  fixture.confirm = async () => true;
  fixture.agentBrowserMessage = null;
  fixture.confirmAgentBrowser = async () => true;
  fixture.unsaved = new Set(unsaved);
  fixture.failSave = new Set();
  fixture.fileActions = [];
  useRightPanelStore.setState({ byThreadKey: {} });
  useTerminalUiStateStore.setState({ terminalUiStateByThreadKey: {} });
  const threadRef: ScopedThreadRef = {
    environmentId: EnvironmentId.make("environment-a"),
    threadId: ThreadId.make("thread-a"),
  };
  const store = useRightPanelStore.getState();
  store.openFile(threadRef, "src/app.ts");
  for (const path of ["/etc/a.conf", "/etc/b.conf", "/etc/clean.conf"]) {
    store.openFile(threadRef, path);
  }
  store.openTerminal(threadRef, "term-1");
  fixture.sessions.set("environment-a/thread-a/term-1", "running");
  const surfaces = () =>
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, threadRef).surfaces;
  const fileNames = () =>
    surfaces().map((surface) => (surface.kind === "file" ? surface.relativePath : surface.kind));
  const surfaceFor = (path: string) =>
    surfaces().find((surface) => surface.kind === "file" && surface.relativePath === path)!;
  type Close = ReturnType<typeof useRightPanelSurfaceClose>;
  function Harness({ close }: { close: (actions: Close) => void }) {
    const actions = useRightPanelSurfaceClose({ threadRef, terminalLabelsById: new Map() });
    return (
      <>
        <button onClick={() => close(actions)}>Close tabs</button>
        <ConfirmDialogHost />
      </>
    );
  }
  return { Harness, fileNames, surfaceFor };
}

const ALL_TABS = ["src/app.ts", "/etc/a.conf", "/etc/b.conf", "/etc/clean.conf", "terminal"];

it.each([
  {
    name: "one tab",
    close: (c, tab) => c.closeSurface(tab("/etc/a.conf")),
    asked: ["/etc/a.conf"],
    left: ["src/app.ts", "/etc/b.conf", "/etc/clean.conf", "terminal"],
  },
  {
    name: "the other tabs",
    close: (c, tab) => c.closeOtherSurfaces(tab("/etc/a.conf")),
    asked: ["/etc/b.conf"],
    left: ["/etc/a.conf"],
  },
  {
    name: "the tabs to the right",
    close: (c, tab) => c.closeSurfacesToRight(tab("/etc/a.conf")),
    asked: ["/etc/b.conf"],
    left: ["src/app.ts", "/etc/a.conf"],
  },
  {
    name: "the selected tabs",
    close: (c, tab) => c.closeSelectedSurfaces([tab("/etc/a.conf"), tab("src/app.ts")]),
    asked: ["/etc/a.conf"],
    left: ["/etc/b.conf", "/etc/clean.conf", "terminal"],
  },
  {
    name: "every tab",
    close: (c) => c.closeAllSurfaces(),
    asked: ["/etc/a.conf", "/etc/b.conf"],
    left: [],
  },
] satisfies ReadonlyArray<{
  name: string;
  close: (
    actions: ReturnType<typeof useRightPanelSurfaceClose>,
    tab: ReturnType<typeof setupFiles>["surfaceFor"],
  ) => void;
  asked: string[];
  left: string[];
}>)("asks once about unsaved host files when closing $name", async ({ close, asked, left }) => {
  const { Harness, fileNames, surfaceFor } = setupFiles(["/etc/a.conf", "/etc/b.conf"]);
  await using screen = await render(<Harness close={(actions) => close(actions, surfaceFor)} />);
  const closeTabs = screen.getByRole("button", { name: "Close tabs" });
  const dialog = page.getByRole("alertdialog");

  await closeTabs.click();
  for (const path of asked) await expect.element(dialog).toMatchTextContent(path);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(fileNames()).toEqual(ALL_TABS);
  expect(fixture.fileActions).toEqual([]);

  await closeTabs.click();
  await dialog.getByRole("button", { name: "Discard changes" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(fixture.fileActions).toEqual(asked.map((path) => `discard ${path}`));
  expect(fileNames()).toEqual(left);
});

it("keeps only the tab whose save failed", async () => {
  const { Harness, fileNames } = setupFiles(["/etc/a.conf", "/etc/b.conf"]);
  fixture.failSave.add("/etc/b.conf");
  await using screen = await render(<Harness close={(actions) => actions.closeAllSurfaces()} />);
  await screen.getByRole("button", { name: "Close tabs" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Save" }).click();
  await vi.waitFor(() => expect(fileNames()).toEqual(["/etc/b.conf"]));
  expect(fixture.fileActions).toEqual(["save /etc/a.conf", "save /etc/b.conf"]);
});

it.each(["agent browser", "terminal"])(
  "neither asks about nor touches unsaved files after the %s question is cancelled",
  async (question) => {
    const { Harness, fileNames } = setupFiles(["/etc/a.conf"]);
    const cancelled = Promise.resolve(false);
    if (question === "terminal") fixture.confirm = () => cancelled;
    else {
      fixture.agentBrowserMessage = "Close the browser?";
      fixture.confirmAgentBrowser = () => cancelled;
    }
    await using screen = await render(<Harness close={(actions) => actions.closeAllSurfaces()} />);
    await screen.getByRole("button", { name: "Close tabs" }).click();
    await act(async () => void (await cancelled));
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
    expect(fixture.fileActions).toEqual([]);
    expect(fileNames()).toEqual(ALL_TABS);
  },
);

it("closes project files and saved host files without asking", async () => {
  const { Harness, fileNames, surfaceFor } = setupFiles([]);
  await using screen = await render(
    <Harness
      close={(actions) =>
        actions.closeSelectedSurfaces([surfaceFor("src/app.ts"), surfaceFor("/etc/a.conf")])
      }
    />,
  );
  await screen.getByRole("button", { name: "Close tabs" }).click();
  expect(fileNames()).toEqual(["/etc/b.conf", "/etc/clean.conf", "terminal"]);
});
