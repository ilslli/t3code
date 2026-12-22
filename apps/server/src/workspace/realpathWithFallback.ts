// oxlint-disable effecttsgo/node-builtin-import -- callers resolve paths inside async scans and compare Node error codes
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";

import { isWindowsDrivePath } from "@t3tools/shared/path";
import * as Context from "effect/Context";

/**
 * Windows' native realpath fails on some drives whose files open fine: with UNKNOWN on FUSE drives
 * (rclone over WinFsp), and with ENOENT on drives without a mount-manager name (some USB and
 * RAM-disk drivers). Node's JS realpath walks the path with lstat and resolves them.
 */
export const realpathWithFallback = (target: string): Promise<string> =>
  NodeFSP.realpath(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOTDIR" || (error.code === "ENOENT" && !isWindowsDrivePath(target))) {
      throw error;
    }
    return new Promise<string>((resolve, reject) =>
      NodeFS.realpath(target, (cause, resolved) => (cause ? reject(cause) : resolve(resolved))),
    );
  });

export const Realpath = Context.Reference<(target: string) => Promise<string>>(
  "t3/workspace/WorkspaceFileSystem/Realpath",
  {
    defaultValue: () => realpathWithFallback,
  },
);
