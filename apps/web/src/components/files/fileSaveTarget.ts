import { projectFileKey, type ResolvedProjectFile } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  hostFilePathKey,
  isAbsolutePath,
  isHostPath,
  isNetworkPath,
  resolveWorkspaceFilePath,
  workspaceRelativeFilePath,
} from "@t3tools/shared/path";

/** What a file's read, draft and save queue are keyed by. */
export interface FileSaveTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
}

/** Names the file that a tab of the workspace at `cwd` shows, by the path it was opened by. */
export function fileSaveTarget(
  environmentId: EnvironmentId,
  cwd: string,
  path: string,
): FileSaveTarget {
  if (!isAbsolutePath(path) || isNetworkPath(path)) {
    return { environmentId, cwd, relativePath: path };
  }
  const workspacePath = workspaceRelativeFilePath(path, cwd);
  return {
    environmentId,
    cwd,
    relativePath: workspacePath === null || workspacePath === "." ? path : workspacePath,
  };
}

/**
 * Project files save as they are edited, which Git can undo. Nothing undoes a half-typed system
 * configuration, so a file outside the workspace is only written when the user presses Save.
 */
export function savesManually(target: FileSaveTarget): boolean {
  return isHostPath(target.relativePath);
}

/** The unsaved host files by `projectFileKey`, and what the server said each path leads to. */
export interface UnsavedHostFiles {
  readonly targets: ReadonlyMap<string, FileSaveTarget>;
  readonly resolvedFiles: ReadonlyMap<string, ResolvedProjectFile>;
}

/**
 * The target holding unsaved edits of the file that `target` names. Another thread may have opened
 * it by another path, through a link, or as a file of its workspace. Every tab of the file then
 * reads and saves through that one target, so there is one draft and one way of saving it.
 */
export function unsavedTargetOf(
  target: FileSaveTarget,
  { targets, resolvedFiles }: UnsavedHostFiles,
): FileSaveTarget | undefined {
  // By key first: a link can lead elsewhere by now, and its tab still has to show its edits.
  const own = targets.get(projectFileKey(target));
  if (own !== undefined) return own;
  const pathsOf = (file: FileSaveTarget) => {
    const realPath = resolvedFiles.get(projectFileKey(file))?.realPath;
    const named = hostFilePathKey(resolveWorkspaceFilePath(file.relativePath, file.cwd));
    return realPath === undefined ? [named] : [named, hostFilePathKey(realPath)];
  };
  const paths = pathsOf(target);
  for (const unsaved of targets.values()) {
    if (unsaved.environmentId !== target.environmentId) continue;
    if (pathsOf(unsaved).some((path) => paths.includes(path))) return unsaved;
  }
  return undefined;
}

/** The other paths this client has read `target`'s file by, whose reads a write leaves outdated. */
export function linkedFiles(
  target: FileSaveTarget,
  resolvedFiles: ReadonlyMap<string, ResolvedProjectFile>,
): ReadonlyArray<ResolvedProjectFile> {
  const key = projectFileKey(target);
  const realPath = resolvedFiles.get(key)?.realPath;
  if (realPath === undefined) return [];
  return [...resolvedFiles].flatMap(([otherKey, file]) =>
    otherKey !== key &&
    file.realPath === realPath &&
    file.target.environmentId === target.environmentId
      ? [file]
      : [],
  );
}
