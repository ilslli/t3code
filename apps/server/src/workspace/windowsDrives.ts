import * as HostProcess from "@t3tools/shared/HostProcess";
import { windowsPowerShellPath } from "@t3tools/shared/windowsSystem";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

interface WindowsDrive {
  /** The drive's root, such as `C:\`. */
  readonly path: string;
  readonly label?: string;
}

function parseWindowsDrives(output: string): ReadonlyArray<WindowsDrive> {
  const drives = new Map<string, WindowsDrive>();
  for (const line of output.split(/\r?\n/)) {
    const [name = "", ...rest] = line.split("\t");
    if (!/^[A-Za-z]:\\?$/.test(name.trim())) continue;
    const path = `${name.trim()[0]!.toUpperCase()}:\\`;
    const label = rest.join("\t").trim();
    if (!drives.has(path)) drives.set(path, { path, ...(label ? { label } : {}) });
  }
  return [...drives.values()];
}

/** The ready drives of the given types; naming them leaves network drives out. */
export const listWindowsDrives = Effect.fn("windowsDrives.listWindowsDrives")(function* (
  driveTypes: ReadonlyArray<"Fixed" | "Removable">,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const ofType = driveTypes.map((type) => `$_.DriveType -eq '${type}'`).join(" -or ");
  const output = yield* (
    spawner
      .string(
        ChildProcess.make(
          windowsPowerShellPath(yield* HostProcess.Environment),
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            // The type comes first: IsReady signs in to a mapped drive's share, or hangs on a lost one.
            `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); [System.IO.DriveInfo]::GetDrives() | Where-Object { (${ofType}) -and $_.IsReady } | ForEach-Object { "$($_.Name)\`t$($_.VolumeLabel)" }`,
          ],
          { stdin: "ignore", stderr: "ignore" },
        ),
      )
      // Windows PowerShell often needs several seconds to cold-start.
      .pipe(Effect.timeout("15 seconds"))
  );
  return parseWindowsDrives(output);
});
