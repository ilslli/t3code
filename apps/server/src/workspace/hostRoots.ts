import { type FilesystemListRootsResult, FilesystemListRootsError } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";

/** Whether {@link listHostRoots} can answer on this platform; gates the `hostFiles` capability. */
export const canListHostRoots = (platform: NodeJS.Platform): boolean => platform !== "win32";

/** The top of the host's file system, read by the server so a client never guesses it from its own OS. */
export const listHostRoots = Effect.fn("hostRoots.listHostRoots")(function* (): Effect.fn.Return<
  FilesystemListRootsResult,
  FilesystemListRootsError
> {
  const platform = yield* HostProcess.Platform;
  // Windows has a root per drive, and `/` there would mean whichever drive the server runs from.
  if (!canListHostRoots(platform)) return yield* new FilesystemListRootsError({ platform });
  return { roots: [{ path: "/" }] };
});
