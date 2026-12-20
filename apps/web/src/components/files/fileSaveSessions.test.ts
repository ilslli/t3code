import { projectFileKey } from "@t3tools/client-runtime/state/projects";
import { EnvironmentId } from "@t3tools/contracts";
import { Cause } from "effect";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { createFileSaveSessions, type FileSaveSessionDeps } from "./fileSaveSessions";
import { type FileSaveTarget, fileSaveTarget, unsavedTargetOf } from "./fileSaveTarget";

const target: FileSaveTarget = {
  environmentId: EnvironmentId.make("file-save-sessions"),
  cwd: "/workspace",
  relativePath: "file.txt",
};

function setup() {
  vi.useFakeTimers();
  const state = {
    writable: true,
    unsaved: null as string | null,
    onWritable: [] as Array<() => void>,
  };
  const persist = vi.fn<FileSaveSessionDeps["persist"]>(async () => AsyncResult.success(undefined));
  const confirm = vi.fn((_target: FileSaveTarget, _contents: string) => true);
  const onPendingChange = vi.fn();
  const dismissFailure = vi.fn();
  const reportFailure = vi.fn<FileSaveSessionDeps["reportFailure"]>(() => dismissFailure);
  const dropDraft = vi.fn<FileSaveSessionDeps["dropDraft"]>(() => {
    state.unsaved = null;
  });
  const onManualPendingChange = vi.fn<FileSaveSessionDeps["onManualPendingChange"]>();
  const sessions = createFileSaveSessions({
    debounceMs: 500,
    canPersist: () => state.writable,
    subscribeWritable: (_target, onWritable) => {
      state.onWritable.push(onWritable);
      return () => {
        state.onWritable = state.onWritable.filter((listener) => listener !== onWritable);
      };
    },
    persist,
    confirm,
    reportFailure,
    readUnsaved: () => state.unsaved,
    dropDraft,
    onManualPendingChange,
  });
  const writes = () => persist.mock.calls.map(([written, contents]) => [written, contents]);
  return {
    state,
    sessions,
    persist,
    confirm,
    reportFailure,
    dismissFailure,
    onPendingChange,
    dropDraft,
    onManualPendingChange,
    writes,
    [Symbol.dispose]: () => vi.useRealTimers(),
  };
}

describe("file save sessions", () => {
  it("debounces edits and clears the pending marker once confirmed", async () => {
    using h = setup();
    h.sessions.acquire(target, h.onPendingChange);
    h.sessions.change(target, "a");
    h.sessions.change(target, "ab");
    expect(h.onPendingChange).toHaveBeenLastCalledWith("file.txt", true);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.writes()).toEqual([[target, "ab"]]);
    expect(h.onPendingChange).toHaveBeenLastCalledWith("file.txt", false);
  });

  it("flushes on the last release and drops edits from retired editors", async () => {
    using h = setup();
    const releaseFirst = h.sessions.acquire(target, h.onPendingChange);
    const releaseSecond = h.sessions.acquire(target, h.onPendingChange);
    h.sessions.change(target, "pending edit");
    releaseFirst();
    expect(h.persist).not.toHaveBeenCalled();
    releaseSecond();
    h.sessions.change(target, "stale editor contents");
    await vi.runAllTimersAsync();
    expect(h.writes()).toEqual([[target, "pending edit"]]);
    expect(h.onPendingChange).toHaveBeenLastCalledWith("file.txt", false);
  });

  it("resumes an unsaved draft when a session is created", async () => {
    using h = setup();
    h.state.unsaved = "pending draft";
    h.sessions.acquire(target, h.onPendingChange);
    expect(h.onPendingChange).toHaveBeenLastCalledWith("file.txt", true);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.writes()).toEqual([[target, "pending draft"]]);
  });

  it("writes a rejoining surface's edit last, over the released session's queued draft", async () => {
    using h = setup();
    let finishWrite = () => {};
    h.persist.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWrite = () => resolve(AsyncResult.success(undefined));
        }),
    );
    const release = h.sessions.acquire(target, h.onPendingChange);
    h.sessions.change(target, "X");
    await vi.advanceTimersByTimeAsync(500);
    h.sessions.change(target, "Y");
    release();
    h.sessions.acquire(target, h.onPendingChange);
    h.sessions.change(target, "Z");
    await vi.advanceTimersByTimeAsync(500);
    finishWrite();
    await vi.runAllTimersAsync();
    expect(h.writes().at(-1)).toEqual([target, "Z"]);
  });

  it("shows one failure at a time and reports again once it is dismissed", async () => {
    using h = setup();
    const failure = AsyncResult.failure(Cause.fail("permission denied"));
    h.persist
      .mockResolvedValueOnce(AsyncResult.failure(Cause.interrupt()))
      .mockResolvedValueOnce(failure)
      .mockResolvedValueOnce(failure);
    h.sessions.acquire(target, h.onPendingChange);
    h.sessions.change(target, "a");
    await vi.advanceTimersByTimeAsync(500);
    expect(h.reportFailure).toHaveBeenCalledOnce();
    h.sessions.change(target, "ab");
    await vi.advanceTimersByTimeAsync(500);
    expect(h.reportFailure).toHaveBeenCalledOnce();

    const [, , dismiss] = h.reportFailure.mock.calls[0]!;
    dismiss();
    h.sessions.change(target, "abc");
    await vi.advanceTimersByTimeAsync(500);
    expect(h.reportFailure).toHaveBeenCalledTimes(2);
    expect(h.reportFailure).toHaveBeenLastCalledWith(target, failure, expect.any(Function));
    expect(h.onPendingChange).toHaveBeenLastCalledWith("file.txt", true);
  });

  it("keeps edits pending while unwritable and resumes them when access returns", async () => {
    using h = setup();
    h.sessions.acquire(target, h.onPendingChange);
    h.state.writable = false;
    h.sessions.change(target, "pending edit");
    h.state.unsaved = "pending edit";
    await vi.runAllTimersAsync();
    expect(h.persist).not.toHaveBeenCalled();
    expect(h.onPendingChange).toHaveBeenLastCalledWith("file.txt", true);

    h.state.writable = true;
    for (const onWritable of h.state.onWritable) onWritable();
    await vi.advanceTimersByTimeAsync(500);
    expect(h.writes()).toEqual([[target, "pending edit"]]);
    expect(h.onPendingChange).toHaveBeenLastCalledWith("file.txt", false);
  });
});

describe("host file save sessions", () => {
  const hostFile = fileSaveTarget(target.environmentId, "/workspace", "/etc/app.conf");

  it("writes a host file only when it is saved", async () => {
    using h = setup();
    const edit = (contents: string) => {
      h.sessions.change(hostFile, contents);
      h.state.unsaved = contents;
    };
    const release = h.sessions.acquire(hostFile, h.onPendingChange);
    edit("typed");
    await vi.runAllTimersAsync();
    release();
    await vi.runAllTimersAsync();

    h.state.writable = false;
    h.sessions.acquire(hostFile, h.onPendingChange);
    expect(h.onPendingChange).toHaveBeenLastCalledWith("/etc/app.conf", true);
    h.state.writable = true;
    for (const onWritable of h.state.onWritable) onWritable();
    await vi.runAllTimersAsync();
    expect(h.writes()).toEqual([]);
    expect(h.onManualPendingChange).toHaveBeenLastCalledWith(hostFile, true);

    await h.sessions.save(hostFile);
    await vi.runAllTimersAsync();
    expect(h.writes()).toEqual([[hostFile, "typed"]]);
    expect(h.onManualPendingChange).toHaveBeenLastCalledWith(hostFile, false);
  });

  it("leaves edits made during a save for the next one", async () => {
    using h = setup();
    let finishWrite = () => {};
    h.persist.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWrite = () => resolve(AsyncResult.success(undefined));
        }),
    );
    h.confirm.mockImplementation((_target, contents) => contents === h.state.unsaved);
    const release = h.sessions.acquire(hostFile, h.onPendingChange);
    h.sessions.change(hostFile, "saved");
    const saving = h.sessions.save(hostFile);
    h.sessions.change(hostFile, "half-typ");
    h.state.unsaved = "half-typ";
    release();
    finishWrite();
    expect(await saving, "the edits made meanwhile are not on disk").toBe(false);
    await vi.runAllTimersAsync();
    expect(h.writes()).toEqual([[hostFile, "saved"]]);
    expect(h.onManualPendingChange).toHaveBeenLastCalledWith(hostFile, true);
  });

  it("keeps the draft after a failed save, and reports each failure", async () => {
    using h = setup();
    const failure = AsyncResult.failure(Cause.fail("permission denied"));
    h.persist.mockResolvedValueOnce(failure).mockResolvedValueOnce(failure);
    h.sessions.acquire(hostFile, h.onPendingChange);
    h.sessions.change(hostFile, "edit");
    expect(await h.sessions.save(hostFile)).toBe(false);
    await vi.runAllTimersAsync();
    expect(h.writes()).toHaveLength(1);
    expect(h.onManualPendingChange).toHaveBeenLastCalledWith(hostFile, true);

    await h.sessions.save(hostFile);
    expect(h.dismissFailure).toHaveBeenCalledOnce();
    expect(h.reportFailure).toHaveBeenCalledTimes(2);
    expect(await h.sessions.save(hostFile)).toBe(true);
    expect(h.writes()).toEqual([
      [hostFile, "edit"],
      [hostFile, "edit"],
      [hostFile, "edit"],
    ]);
    expect(h.onManualPendingChange).toHaveBeenLastCalledWith(hostFile, false);
  });

  it("saves the newest edit after a write that was already running", async () => {
    using h = setup();
    const finishWrite: Array<(result: AsyncResult.AsyncResult<unknown, unknown>) => void> = [];
    h.persist.mockImplementation(
      () => new Promise((resolve) => finishWrite.push(resolve as (typeof finishWrite)[number])),
    );
    h.confirm.mockImplementation((_target, contents) => contents === h.state.unsaved);
    const edit = (contents: string) => {
      h.sessions.change(hostFile, contents);
      h.state.unsaved = contents;
    };
    h.sessions.acquire(hostFile, h.onPendingChange);
    edit("first");
    const firstSave = h.sessions.save(hostFile);
    edit("second");
    const closingSaves = [h.sessions.save(hostFile), h.sessions.save(hostFile)];
    expect(h.persist).toHaveBeenCalledOnce();
    finishWrite[0]!(AsyncResult.success(undefined));
    expect(await firstSave).toBe(false);
    await vi.runAllTimersAsync();
    expect(h.persist).toHaveBeenCalledTimes(2);
    finishWrite[1]!(AsyncResult.success(undefined));
    expect(await Promise.all(closingSaves)).toEqual([true, true]);
    expect(h.writes()).toEqual([
      [hostFile, "first"],
      [hostFile, "second"],
    ]);
    expect(h.onManualPendingChange).toHaveBeenLastCalledWith(hostFile, false);
  });

  it("drops a draft nobody shows, and waits for a running write before dropping the rest", async () => {
    using h = setup();
    h.state.unsaved = "draft of a closed tab";
    void h.sessions.discard(hostFile);
    expect(h.dropDraft).toHaveBeenCalledOnce();
    expect(h.onManualPendingChange).toHaveBeenLastCalledWith(hostFile, false);

    let finishWrite = () => {};
    h.persist.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWrite = () => resolve(AsyncResult.failure(Cause.fail("disk full")));
        }),
    );
    h.sessions.acquire(hostFile, h.onPendingChange);
    h.sessions.change(hostFile, "edit");
    h.state.unsaved = "edit";
    void h.sessions.save(hostFile);
    const discarding = h.sessions.discard(hostFile);
    expect(h.dropDraft, "the running write still needs its draft").toHaveBeenCalledOnce();
    finishWrite();
    await discarding;
    expect(h.dropDraft).toHaveBeenCalledTimes(2);
    expect(h.dismissFailure).toHaveBeenCalledOnce();
    expect(h.onManualPendingChange).toHaveBeenLastCalledWith(hostFile, false);
    expect(await h.sessions.save(hostFile)).toBe(true);
    expect(h.writes()).toEqual([[hostFile, "edit"]]);
  });

  it("shares unsaved edits between the paths that lead to one file", () => {
    const { environmentId } = target;
    const at = (cwd: string, path: string) => fileSaveTarget(environmentId, cwd, path);
    const draftFor = (
      draft: FileSaveTarget,
      shown: FileSaveTarget,
      realPaths: ReadonlyArray<readonly [FileSaveTarget, string]> = [],
    ) =>
      unsavedTargetOf(shown, {
        targets: new Map([[projectFileKey(draft), draft]]),
        resolvedFiles: new Map(
          realPaths.map(([file, realPath]) => [
            projectFileKey(file),
            { target: file, realPath, readOnly: false },
          ]),
        ),
      });

    expect(draftFor(hostFile, at("/other", "/etc//app.conf"))).toBe(hostFile);
    expect(draftFor(hostFile, at("/etc", "app.conf")), "its thread moved to /etc").toBe(hostFile);
    expect(draftFor(hostFile, at("/workspace", "/etc/APP.conf"))).toBeUndefined();
    const log = at("D:\\repo", "c:/Logs/app.log");
    expect(draftFor(log, at("C:\\repo", "C:\\logs\\App.log"))).toBe(log);

    const link = at("/workspace", "/opt/app/current.conf");
    expect(draftFor(hostFile, link)).toBeUndefined();
    expect(draftFor(hostFile, link, [[link, "/etc/app.conf"]])).toBe(hostFile);
    expect(draftFor(link, hostFile, [[link, "/etc/app.conf"]])).toBe(link);
    const gitBash = at("D:\\repo", "/c/Logs/app.log");
    expect(draftFor(log, gitBash, [[gitBash, "C:\\Logs\\app.log"]])).toBe(log);

    const linkedProject = at("/home/dev/repo", "src/app.ts");
    const edited = at("/workspace", "/data/repo/src/app.ts");
    const realPath = "/data/repo/src/app.ts";
    expect(draftFor(edited, linkedProject, [[linkedProject, realPath]])).toBe(edited);
    expect(
      draftFor(link, link, [[link, "/etc/rotated.conf"]]),
      "the link leads elsewhere since the edit",
    ).toBe(link);
    const elsewhere = { ...hostFile, environmentId: EnvironmentId.make("another-machine") };
    expect(draftFor(hostFile, elsewhere)).toBeUndefined();
  });
});
