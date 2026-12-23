// oxlint-disable effecttsgo/node-builtin-import -- the write opens with O_NOFOLLOW and O_NONBLOCK and changes the file through one handle, which Effect's FileSystem cannot do
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";

import {
  FilesystemWriteFileError,
  type FilesystemWriteFileFailure,
  type FilesystemWriteFileInput,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import { makeIsServerInternalPath } from "../auth/serverInternalPaths.ts";
import { isInGitFolder } from "./gitFolder.ts";
import { toHostDrivePath } from "./hostDrivePath.ts";
import { isWithinRoot } from "./KnownWorkspaces.ts";
import { Realpath } from "./realpathWithFallback.ts";
import { withExistingBom } from "./utf8Bom.ts";

// Writing here changes kernel settings or a device, not a stored file.
const KERNEL_FOLDERS = ["/proc", "/sys", "/dev"];

/**
 * Builds the check for host files that are never written, which reads report as read-only. A caller
 * checks the path as requested and the real path it resolves to: either can be the protected one.
 */
export const makeIsProtectedHostPath = Effect.gen(function* () {
  const path = yield* Path.Path;
  const isServerInternalPath = yield* makeIsServerInternalPath;
  return Effect.fn("hostFileWrite.isProtectedHostPath")(function* (hostPath: string) {
    // First, since looking at a network path signs Windows in to its host.
    if (isNetworkPath(hostPath)) return true;
    const resolved = path.resolve(hostPath);
    if (
      (yield* HostProcess.Platform) !== "win32" &&
      KERNEL_FOLDERS.some((folder) => isWithinRoot(path, resolved, folder))
    ) {
      return true;
    }
    if (yield* isServerInternalPath(resolved)) return true;
    return yield* Effect.promise(() => isInGitFolder(path, resolved).catch(() => true));
  });
});

/** Overwrites in place, which keeps the file's mode, owner, hard links and the links to it. */
async function overwrite(realPath: string, contents: string): Promise<"written" | "not_a_file"> {
  // Opening a FIFO or a device can already act on it, so look before opening.
  if (!(await NodeFSP.stat(realPath)).isFile()) return "not_a_file";
  const handle = await NodeFSP.open(
    realPath,
    // No O_CREAT and no O_TRUNC: the file must exist, and stays whole until it proves regular.
    // A symlink swapped in after the check is not followed. Windows lacks both flags.
    NodeFS.constants.O_RDWR |
      (NodeFS.constants.O_NOFOLLOW ?? 0) |
      (NodeFS.constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return "not_a_file";
    const bytes = Buffer.from(await withExistingBom(handle, contents), "utf8");
    const writeRange = async (start: number, end: number) => {
      for (let offset = start; offset < end;) {
        offset += (await handle.write(bytes, offset, end - offset, offset)).bytesWritten;
      }
    };
    // Grow the file first: on a full disk this fails while the old contents are still whole.
    if (bytes.length > stat.size) {
      try {
        await writeRange(stat.size, bytes.length);
      } catch (error) {
        await handle.truncate(stat.size).catch(() => undefined);
        throw error;
      }
    }
    await writeRange(0, Math.min(stat.size, bytes.length));
    await handle.truncate(bytes.length);
    return "written";
  } finally {
    await handle.close();
  }
}

function failureOf(cause: unknown): FilesystemWriteFileFailure {
  switch ((cause as NodeJS.ErrnoException).code) {
    case "ENOENT":
    case "ENOTDIR":
      return "not_found";
    case "EACCES":
    case "EPERM":
    case "EROFS":
      return "permission_denied";
    default:
      return "operation_failed";
  }
}

/**
 * Writes a host file outside any workspace: an absolute path, a regular file that exists, and no
 * protected one. Files in a workspace go through `WorkspaceFileSystem.writeFile`.
 */
export const makeWriteHostFile = Effect.gen(function* () {
  const path = yield* Path.Path;
  const isProtectedHostPath = yield* makeIsProtectedHostPath;
  // Two clients saving one file would otherwise interleave their ranges.
  const writeLane = yield* Semaphore.make(1);

  return Effect.fn("hostFileWrite.writeHostFile")(function* (input: FilesystemWriteFileInput) {
    const refused = new FilesystemWriteFileError({ path: input.path, failure: "protected_path" });
    const attempt = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({
        try: run,
        catch: (cause) =>
          new FilesystemWriteFileError({ path: input.path, failure: failureOf(cause), cause }),
      });

    const resolveRealpath = yield* Realpath;
    const hostPath = yield* toHostDrivePath(input.path);
    if (!path.isAbsolute(hostPath) || (yield* isProtectedHostPath(hostPath))) {
      return yield* refused;
    }
    const realPath = yield* attempt(() => resolveRealpath(hostPath));
    if (yield* isProtectedHostPath(realPath)) return yield* refused;
    const outcome = yield* writeLane.withPermit(attempt(() => overwrite(realPath, input.contents)));
    if (outcome === "not_a_file") {
      return yield* new FilesystemWriteFileError({ path: input.path, failure: outcome });
    }
    return { path: input.path };
  });
});
