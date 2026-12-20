import type { EnvironmentId } from "@t3tools/contracts";
import {
  hostFilePathKey,
  isAbsolutePath,
  isHostPath,
  isNetworkPath,
  workspaceRelativeFilePath,
} from "@t3tools/shared/path";

/** What a file's read, draft and save queue are keyed by. */
export interface FileSaveTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
}

// The server reads an absolute path without its `cwd`, so host files name the same one everywhere.
const HOST_FILE_CWD = "/";

const hostFileSpellings = new Map<string, string>();

/**
 * Names the file a tab of the workspace at `cwd` shows. A file outside that workspace gets one
 * target in every thread and project. `C:\a` and `c:/a` are one file too: the spelling seen first
 * stands for both, and not a folded one, which a case-sensitive folder would not find.
 */
export function fileSaveTarget(
  environmentId: EnvironmentId,
  cwd: string,
  path: string,
): FileSaveTarget {
  if (!isAbsolutePath(path) || isNetworkPath(path)) {
    return { environmentId, cwd, relativePath: path };
  }
  const workspacePath = workspaceRelativeFilePath(path, cwd);
  if (workspacePath !== null) {
    return { environmentId, cwd, relativePath: workspacePath === "." ? path : workspacePath };
  }
  const key = hostFileKey(environmentId, path);
  const spelling = hostFileSpellings.get(key) ?? path;
  hostFileSpellings.set(key, spelling);
  return { environmentId, cwd: HOST_FILE_CWD, relativePath: spelling };
}

/** The same for every spelling of one host file, in any thread or project. */
export function hostFileKey(environmentId: EnvironmentId, path: string): string {
  return `${environmentId}\u0000${hostFilePathKey(path)}`;
}

/**
 * Project files save as they are edited, which Git can undo. Nothing undoes a half-typed system
 * configuration, so a file outside the workspace is only written when the user presses Save.
 */
export function savesManually(target: FileSaveTarget): boolean {
  return isHostPath(target.relativePath);
}
