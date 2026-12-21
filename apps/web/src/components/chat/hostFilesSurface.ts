import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";
import { HardDrive } from "lucide-react";

import { useFilesystemReadAccess } from "~/state/filesystem";
import { serverEnvironment } from "~/state/server";

export interface HostFilesSurfaceOption {
  /** Null while the surface can be opened. */
  readonly disabledReason: string | null;
  readonly onAdd: () => void;
}

export function useHostFilesSupported(environmentId: EnvironmentId | null): boolean {
  return (
    useAtomValue(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
      .hostFiles === true
  );
}

/** The panel's Root directory entry, or undefined where the server cannot list its host's roots. */
export function useHostFilesSurfaceOption(input: {
  readonly environmentId: EnvironmentId | null;
  readonly projectOpen: boolean;
  readonly onAdd: () => void;
}): HostFilesSurfaceOption | undefined {
  const gt = useGT();
  const supported = useHostFilesSupported(input.environmentId);
  const access = useFilesystemReadAccess(input.environmentId, useMessages());
  if (!supported) return undefined;
  const disabledReason = !input.projectOpen
    ? gt`Available when a project is open.`
    : access.canReadFiles
      ? null
      : access.isPending
        ? gt`Checking file access…`
        : (access.error ?? gt`This connection cannot read host files.`);
  return { disabledReason, onAdd: input.onAdd };
}

/** The entry's row in the panel's add menus, as a list so a menu can spread an absent one. */
export function hostFilesSurfaceActions(option: HostFilesSurfaceOption | undefined) {
  if (option === undefined) return [];
  return [
    {
      label: msg("Root directory"),
      icon: HardDrive,
      shortcut: "R",
      available: option.disabledReason === null,
      disabledReason: option.disabledReason ?? "",
      onClick: option.onAdd,
    },
  ];
}
