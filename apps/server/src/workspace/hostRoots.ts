import { type FilesystemListRootsResult, FilesystemListRootsError } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { listWindowsDrives } from "./windowsDrives.ts";

/** The top of the host's file system, read by the server so a client never guesses it from its own OS. */
export const listHostRoots = Effect.fn("hostRoots.listHostRoots")(function* (): Effect.fn.Return<
  FilesystemListRootsResult,
  FilesystemListRootsError,
  ChildProcessSpawner.ChildProcessSpawner
> {
  const platform = yield* HostProcess.Platform;
  if (platform !== "win32") return { roots: [{ path: "/" }] };
  const roots = yield* listWindowsDrives(["Fixed", "Removable"]).pipe(
    Effect.mapError((cause) => new FilesystemListRootsError({ platform, cause })),
  );
  // Windows runs from a drive, so none listed means PowerShell failed without saying so.
  if (roots.length === 0) return yield* new FilesystemListRootsError({ platform });
  return { roots };
});
