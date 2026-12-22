import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { projectFileKey } from "@t3tools/client-runtime/state/projects";
import {
  AuthFilesystemWriteScope,
  type EnvironmentId,
  FilesystemWriteFileError,
  type FilesystemWriteFileFailure,
} from "@t3tools/contracts";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { getMessages, msg } from "gt-react";
import { useEffect } from "react";

import { toastManager } from "~/components/ui/toast";
import type { MessageResolver } from "~/i18n/messages";
import type { RightPanelSurface } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { environmentSession, readEnvironmentScope, sessionHasScope } from "~/state/session";

import { FileSaveCoordinator } from "./fileSaveCoordinator";
import {
  type FileSaveTarget,
  fileSaveTarget,
  linkedFiles,
  savesManually,
  type UnsavedHostFiles,
  unsavedTargetOf,
} from "./fileSaveTarget";
import {
  clearProjectFileQueryData,
  confirmProjectFileQueryData,
  getProjectFileQueryAtom,
  getUnsavedProjectFileQueryData,
  optimisticFileAtom,
  showSavedProjectFileQueryData,
} from "./projectFilesQueryState";
import { holdPageForUnsavedChanges } from "./unsavedChangesPageGuard";

export type FilePendingListener = (relativePath: string, pending: boolean) => void;

export interface FileSaveSessionDeps {
  readonly debounceMs: number;
  readonly canPersist: (target: FileSaveTarget) => boolean;
  /** Calls `onWritable` each time the target environment regains write access. */
  readonly subscribeWritable: (target: FileSaveTarget, onWritable: () => void) => () => void;
  readonly persist: (
    target: FileSaveTarget,
    contents: string,
  ) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly confirm: (target: FileSaveTarget, contents: string) => boolean;
  /**
   * Shows a failed write until the user or a timeout dismisses it, then calls `onDismissed`.
   * Returns a function that dismisses it early.
   */
  readonly reportFailure: (
    target: FileSaveTarget,
    result: AtomCommandResult<unknown, unknown>,
    onDismissed: () => void,
  ) => () => void;
  readonly readUnsaved: (target: FileSaveTarget) => string | null;
  /** Shows the file as it is on disk again. */
  readonly dropDraft: (target: FileSaveTarget) => void;
  /** Follows the unsaved state of a file that saves manually, which outlives its session. */
  readonly onManualPendingChange: (target: FileSaveTarget, pending: boolean) => void;
}

interface FileSaveSession {
  readonly coordinator: FileSaveCoordinator;
  /** Lease count per listener; surfaces may share one listener. */
  readonly listeners: Map<FilePendingListener, number>;
  readonly unsubscribeWritable: () => void;
  leases: number;
  /** The last release flushed, and the session stays open until that settles. */
  flushingOnRelease: boolean;
}

/**
 * One ordered write queue per file. A released session stays open until its flush settles, so a
 * surface rejoining meanwhile reuses it. One that cannot write closes at once, and the next one, or
 * regained write access, resumes the draft. A file that `savesManually` is written only by `save`.
 */
export function createFileSaveSessions(deps: FileSaveSessionDeps) {
  const sessions = new Map<string, FileSaveSession>();
  /** Dismisses each file's visible failure; it outlives the session that reported it. */
  const visibleFailures = new Map<string, () => void>();

  const recover = (target: FileSaveTarget, coordinator: FileSaveCoordinator) => {
    // A manual session takes the draft back without writing it, so it needs no write access.
    if (!savesManually(target) && !deps.canPersist(target)) return;
    const unsaved = deps.readUnsaved(target);
    if (unsaved !== null) coordinator.change(unsaved);
  };

  const create = (key: string, target: FileSaveTarget): FileSaveSession => {
    const listeners = new Map<FilePendingListener, number>();
    const manual = savesManually(target);
    const coordinator: FileSaveCoordinator = new FileSaveCoordinator({
      debounceMs: deps.debounceMs,
      manual,
      // A manual save was asked for, so one without write access has to fail out loud.
      canPersist: () => manual || deps.canPersist(target),
      // The last surface's listeners outlive it: a flush that settles after
      // the session is released still has to clear the pending marker.
      onPendingChange: (pending) => {
        if (manual) deps.onManualPendingChange(target, pending);
        for (const listener of listeners.keys()) listener(target.relativePath, pending);
      },
      persist: (contents) => deps.persist(target, contents),
      // A successful write means the file saves again, so an earlier failure is outdated.
      onConfirmed: (contents) => {
        const dismissFailure = visibleFailures.get(key);
        visibleFailures.delete(key);
        dismissFailure?.();
        return deps.confirm(target, contents);
      },
      // One visible error per file: a draft that keeps failing while the user types does not stack errors.
      // A manual save was asked for, so its failure replaces the earlier one.
      onFailed: (result) => {
        if (manual) visibleFailures.get(key)?.();
        else if (visibleFailures.has(key)) return;
        const dismiss = deps.reportFailure(target, result, () => {
          if (visibleFailures.get(key) === dismiss) visibleFailures.delete(key);
        });
        visibleFailures.set(key, dismiss);
      },
      onSettled: () => {
        if (!session.flushingOnRelease) return;
        session.flushingOnRelease = false;
        if (session.leases === 0) {
          if (sessions.get(key) === session) sessions.delete(key);
          session.unsubscribeWritable();
        } else if (!manual && coordinator.unconfirmedContents !== null) {
          // A surface rejoined while the release flush failed; retry it once.
          recover(target, coordinator);
        }
      },
    });
    const unsubscribeWritable = manual
      ? () => {}
      : deps.subscribeWritable(target, () => recover(target, coordinator));
    const session: FileSaveSession = {
      coordinator,
      listeners,
      unsubscribeWritable,
      leases: 0,
      flushingOnRelease: false,
    };
    return session;
  };

  const acquire = (target: FileSaveTarget, onPendingChange: FilePendingListener): (() => void) => {
    const key = projectFileKey(target);
    const existing = sessions.get(key);
    const session = existing ?? create(key, target);
    sessions.set(key, session);
    session.leases += 1;
    session.listeners.set(onPendingChange, (session.listeners.get(onPendingChange) ?? 0) + 1);
    if (!existing) recover(target, session.coordinator);
    else if (session.coordinator.unconfirmedContents !== null) {
      onPendingChange(target.relativePath, true);
    }

    let released = false;
    return () => {
      if (released) return;
      released = true;
      session.leases -= 1;
      if (session.leases > 0) {
        const count = (session.listeners.get(onPendingChange) ?? 1) - 1;
        if (count > 0) session.listeners.set(onPendingChange, count);
        else session.listeners.delete(onPendingChange);
        return;
      }
      session.flushingOnRelease = true;
      session.coordinator.flush();
    };
  };

  return {
    /** Holds the file's session open until the returned release runs. */
    acquire,
    /** Edits for a file nobody holds open are dropped, so retired editors stay inert. */
    change(target: FileSaveTarget, contents: string): void {
      const session = sessions.get(projectFileKey(target));
      if (session && session.leases > 0) session.coordinator.change(contents);
    },
    /**
     * Writes the file's draft now. Resolves with whether the file has no unsaved edits left; a
     * failed write was reported by then.
     */
    async save(target: FileSaveTarget): Promise<boolean> {
      // Views without an editor, such as a rendered table, hold no session for the draft they show.
      const release = acquire(target, () => {});
      const saved = await sessions.get(projectFileKey(target))?.coordinator.save();
      release();
      return saved === true;
    },
    /** Drops the file's draft at once, or after the write that is using it. */
    async discard(target: FileSaveTarget): Promise<void> {
      const key = projectFileKey(target);
      const release = acquire(target, () => {});
      const coordinator = sessions.get(key)?.coordinator;
      while (coordinator?.isSaving) await coordinator.writeEnd();
      coordinator?.discard();
      deps.dropDraft(target);
      visibleFailures.get(key)?.();
      visibleFailures.delete(key);
      release();
    },
  };
}

const isFilesystemWriteFileError = Schema.is(FilesystemWriteFileError);

const HOST_WRITE_FAILURES: Record<FilesystemWriteFileFailure, string> = {
  permission_denied: msg("T3 Code does not have permission to change this file."),
  not_found: msg("The file no longer exists."),
  protected_path: msg("This file is protected and cannot be changed here."),
  not_a_file: msg("The path is a directory or special file, not a regular file."),
  operation_failed: msg("The file could not be written."),
};

function saveFailureReason(error: unknown, resolve: MessageResolver): string | null {
  return isFilesystemWriteFileError(error)
    ? resolve(HOST_WRITE_FAILURES[error.failure])
    : thrownErrorMessage(error, resolve);
}

const unsavedTargetsAtom = Atom.make<ReadonlyMap<string, FileSaveTarget>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("unsaved-host-files"),
);

/** Null while nothing is unsaved, so the panel does not follow every file read until then. */
const unsavedHostFilesAtom = Atom.make((get): UnsavedHostFiles | null => {
  const targets = get(unsavedTargetsAtom);
  return targets.size === 0
    ? null
    : { targets, resolvedFiles: get(projectEnvironment.resolvedFiles) };
});

const fileSaveSessions = createFileSaveSessions({
  debounceMs: 500,
  canPersist: ({ environmentId }) => readEnvironmentScope(environmentId, AuthFilesystemWriteScope),
  subscribeWritable: ({ environmentId }, onWritable) => {
    const sessionStateAtom = environmentSession.sessionStateAtom(environmentId);
    // A dropped connection keeps the stale grant while waiting, and reconnecting
    // resolves the same grant, so only a settled grant counts as regained access.
    const settledWritable = (state: Parameters<typeof sessionHasScope>[0]) =>
      !state.waiting && sessionHasScope(state, AuthFilesystemWriteScope);
    let writable = settledWritable(appAtomRegistry.get(sessionStateAtom));
    return appAtomRegistry.subscribe(sessionStateAtom, (state) => {
      const next = settledWritable(state);
      if (next && !writable) onWritable();
      writable = next;
    });
  },
  persist: (target, contents) => {
    const { environmentId, cwd, relativePath } = target;
    return savesManually(target)
      ? runAtomCommand(appAtomRegistry, projectEnvironment.writeHostFile, {
          environmentId,
          input: { path: relativePath, contents },
        })
      : runAtomCommand(appAtomRegistry, projectEnvironment.writeFile, {
          environmentId,
          input: { cwd, relativePath, contents },
        });
  },
  confirm: (target, contents) => {
    const { environmentId, cwd, relativePath } = target;
    if (!confirmProjectFileQueryData(environmentId, cwd, relativePath, contents)) return false;
    // Otherwise a tab of another path would show, and could edit, what the file held before.
    for (const file of linkedFiles(target, appAtomRegistry.get(projectEnvironment.resolvedFiles))) {
      showSavedProjectFileQueryData(file.target, {
        contents,
        truncated: false,
        readOnly: file.readOnly,
      });
    }
    return true;
  },
  reportFailure: (_target, result, onDismissed) => {
    let closed = false;
    let dismiss: (() => void) | undefined;
    void getMessages().then((m) => {
      if (closed) return;
      const reason =
        result._tag === "Failure" && !isAtomCommandInterrupted(result)
          ? saveFailureReason(squashAtomCommandFailure(result), m)
          : null;
      const toastId = toastManager.add({
        type: "error",
        title: m(msg("Could not save file")),
        description: reason ?? m(msg("Please try again.")),
        onRemove: onDismissed,
      });
      dismiss = () => toastManager.close(toastId);
    });
    return () => {
      closed = true;
      dismiss?.();
    };
  },
  readUnsaved: ({ environmentId, cwd, relativePath }) =>
    getUnsavedProjectFileQueryData(environmentId, cwd, relativePath)?.contents ?? null,
  dropDraft: (target) => {
    clearProjectFileQueryData(target.environmentId, target.cwd, target.relativePath);
    const linked = linkedFiles(target, appAtomRegistry.get(projectEnvironment.resolvedFiles));
    for (const file of [target, ...linked.map((entry) => entry.target)]) {
      appAtomRegistry.refresh(
        getProjectFileQueryAtom(file.environmentId, file.cwd, file.relativePath),
      );
    }
  },
  onManualPendingChange: (target, pending) => {
    const key = projectFileKey(target);
    const current = appAtomRegistry.get(unsavedTargetsAtom);
    if (current.has(key) === pending) return;
    const next = new Map(current);
    if (pending) next.set(key, target);
    else next.delete(key);
    appAtomRegistry.set(unsavedTargetsAtom, next);
    if (next.size === 0 || current.size === 0) holdPageForUnsavedChanges(next.size > 0);
  },
});

/**
 * Where the file that `target` names is read and saved now: `target` itself, unless another path of
 * the file holds unsaved edits. Edits of a host file come first even in the workspace's own tab of
 * it, which saves by itself again once they are settled.
 */
export function useFileSaveTarget(target: FileSaveTarget): {
  readonly target: FileSaveTarget;
  readonly hostFileUnsaved: boolean;
} {
  const unsaved = useAtomValue(unsavedHostFilesAtom);
  const draft = useAtomValue(
    optimisticFileAtom(target.environmentId, target.cwd, target.relativePath),
  );
  // Edits that still wait to save by themselves are not hidden behind someone else's.
  const hasOwnDraft = !savesManually(target) && draft?.saved === false;
  const unsavedTarget =
    unsaved === null || hasOwnDraft ? undefined : unsavedTargetOf(target, unsaved);
  return {
    target:
      unsavedTarget === undefined || projectFileKey(unsavedTarget) === projectFileKey(target)
        ? target
        : unsavedTarget,
    hostFileUnsaved: unsavedTarget !== undefined,
  };
}

/** The tabs among `surfaces` that show a host file with unsaved edits, and what to save for each. */
export function unsavedHostFileSurfaces(
  environmentId: EnvironmentId,
  workspaceRoot: string | undefined,
  surfaces: ReadonlyArray<RightPanelSurface>,
): ReadonlyArray<{ readonly surfaceId: string; readonly target: FileSaveTarget }> {
  return matchUnsavedHostFiles(
    appAtomRegistry.get(unsavedHostFilesAtom),
    environmentId,
    workspaceRoot,
    surfaces,
  );
}

function matchUnsavedHostFiles(
  unsaved: UnsavedHostFiles | null,
  environmentId: EnvironmentId,
  workspaceRoot: string | undefined,
  surfaces: ReadonlyArray<RightPanelSurface>,
) {
  if (unsaved === null || workspaceRoot === undefined) return [];
  return surfaces.flatMap((surface) => {
    if (surface.kind !== "file" || surface.attachment !== undefined) return [];
    const target = unsavedTargetOf(
      fileSaveTarget(environmentId, workspaceRoot, surface.relativePath),
      unsaved,
    );
    return target === undefined ? [] : [{ surfaceId: surface.id, target }];
  });
}

/** Adds the tabs of unsaved host files, whichever thread or project the edits were made in. */
export function usePendingFileSurfaceIds(
  environmentId: EnvironmentId,
  workspaceRoot: string | undefined,
  surfaces: ReadonlyArray<RightPanelSurface>,
  projectSurfaceIds: ReadonlySet<string>,
): ReadonlySet<string> {
  const unsaved = useAtomValue(unsavedHostFilesAtom);
  const hostSurfaceIds = matchUnsavedHostFiles(unsaved, environmentId, workspaceRoot, surfaces).map(
    ({ surfaceId }) => surfaceId,
  );
  return hostSurfaceIds.length === 0
    ? projectSurfaceIds
    : new Set([...projectSurfaceIds, ...hostSurfaceIds]);
}

/** Whether any file outside a workspace has unsaved edits, which a restart of the app loses. */
export function useHasUnsavedHostFiles(): boolean {
  return useAtomValue(unsavedTargetsAtom).size > 0;
}

/** Holds the file's save session while the surface is mounted; the last surface to leave flushes. */
export function useFileSaveSession(
  { environmentId, cwd, relativePath }: FileSaveTarget,
  onPendingChange: FilePendingListener,
): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the lease is a mount-scoped external resource; React runs every unmount cleanup before mount setups, so a surface switch flushes before the next surface recovers.
  useEffect(
    () => fileSaveSessions.acquire({ environmentId, cwd, relativePath }, onPendingChange),
    [environmentId, cwd, relativePath, onPendingChange],
  );
}

export function changeFileSaveSession(target: FileSaveTarget, contents: string): void {
  fileSaveSessions.change(target, contents);
}

/** Writes a manually saved file's draft. Resolves with false if unsaved edits remain. */
export function saveFileSession(target: FileSaveTarget): Promise<boolean> {
  return fileSaveSessions.save(target);
}

/** Drops a manually saved file's draft and reads the file from disk again. */
export function discardFileSession(target: FileSaveTarget): Promise<void> {
  return fileSaveSessions.discard(target);
}
