import type { ScopedThreadRef } from "@t3tools/contracts";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";

import { useComposerDraftStore } from "./composerDraftStore";
import {
  type FileOrigin,
  type FileTabMode,
  rightPanelHostRef,
  useRightPanelStore,
} from "./rightPanelStore";
import { readProject, readThreadShell } from "./state/entities";

/** The folder that the panel `ref` opens its files in reads relative paths from. */
export function readPanelWorkspaceRoot(ref: ScopedThreadRef): string | undefined {
  const host = rightPanelHostRef(ref);
  const thread =
    readThreadShell(host) ?? useComposerDraftStore.getState().getDraftThreadByRef(host);
  if (!thread) return undefined;
  return (
    thread.worktreePath ??
    readProject({ environmentId: host.environmentId, projectId: thread.projectId })?.workspaceRoot
  );
}

/** A workspace file named by its absolute path opens the tab, draft and autosave it has in Files. */
export function openFileTab(
  ref: ScopedThreadRef,
  path: string,
  workspaceRoot: string | undefined,
  tabMode?: FileTabMode,
  openedFrom?: FileOrigin,
): void {
  useRightPanelStore
    .getState()
    .openFile(
      ref,
      workspaceRelativeFilePath(path, workspaceRoot) ?? path,
      undefined,
      tabMode,
      openedFrom,
    );
}

/** Opens a path that did not come from the panel itself, such as one named in a message. */
export function openLinkedFileTab(ref: ScopedThreadRef, path: string, line?: number): void {
  const relativePath = workspaceRelativeFilePath(path, readPanelWorkspaceRoot(ref));
  useRightPanelStore.getState().openFile(ref, relativePath ?? path, line);
}
