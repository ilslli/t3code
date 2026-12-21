import { T } from "gt-react";

import { useHasUnsavedHostFiles } from "../files/fileSaveSessions";

/**
 * Goes inside the description of a question whose answer relaunches the desktop app. The relaunch
 * never asks about unsaved files, and their drafts are only in memory.
 */
export function UnsavedFilesRestartWarning() {
  if (!useHasUnsavedHostFiles()) return null;
  return (
    <span className="mt-2 block text-warning-foreground">
      <T>Unsaved changes to files outside your projects will be lost when T3 Code restarts.</T>
    </span>
  );
}
