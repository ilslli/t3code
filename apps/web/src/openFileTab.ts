import type { ScopedThreadRef } from "@t3tools/contracts";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";

import { type FileOrigin, type FileTabMode, useRightPanelStore } from "./rightPanelStore";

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
