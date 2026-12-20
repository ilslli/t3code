import { isNetworkPath } from "@t3tools/shared/path";
import type * as Path from "effect/Path";

import { isWithinRoot } from "./KnownWorkspaces.ts";
import { realpathWithFallback } from "./realpathWithFallback.ts";

/**
 * The `/`-separated path that the workspace at `cwd` has for a host file, whichever links either
 * was reached through, or null for a file outside it. `realPath` is what `hostPath` resolves to.
 */
export async function linkedWorkspacePath(
  path: Path.Path,
  input: { readonly cwd: string; readonly hostPath: string; readonly realPath: string },
): Promise<string | null> {
  const { cwd, realPath } = input;
  // Looking at a network path signs Windows in to its host.
  if (isNetworkPath(cwd) || isNetworkPath(realPath)) return null;
  const realRoot = await realpathWithFallback(path.resolve(cwd)).catch(() => null);
  if (realRoot === null || realRoot === path.dirname(realRoot)) return null;
  if (!isWithinRoot(path, realPath, realRoot)) return null;

  const inWorkspace = (relativePath: string) => relativePath.replaceAll(path.sep, "/");
  // A file that is itself a link inside the workspace keeps the name it has there.
  const hostPath = path.resolve(input.hostPath);
  for (let folder = path.dirname(hostPath); ; folder = path.dirname(folder)) {
    const realFolder = await realpathWithFallback(folder).catch(() => null);
    if (realFolder === realRoot) {
      const named = path.relative(folder, hostPath);
      const realNamed = await realpathWithFallback(path.join(realRoot, named)).catch(() => null);
      if (realNamed === realPath) return inWorkspace(named);
    }
    if (folder === path.dirname(folder)) break;
  }
  return inWorkspace(path.relative(realRoot, realPath)) || null;
}
