import type { EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-react";

import { requestUnsavedChangesDialog } from "~/confirmDialog";
import type { MessageResolver } from "~/i18n/messages";
import type { RightPanelSurface } from "~/rightPanelStore";

import { discardFileSession, saveFileSession, unsavedHostFileSurfaces } from "./fileSaveSessions";

const askingWindows = new WeakSet<Window>();

/** Whether a question about unsaved files is open, so a repeated close does not stack another. */
export function isUnsavedFileCloseAsked(view: Window): boolean {
  return askingWindows.has(view);
}

/**
 * Calls `close` with the surfaces that may close. Host files with unsaved edits are asked about
 * once for all of them: cancelling closes nothing, and a file that could not be saved stays open.
 * Ask every other question first, since the answer to this one is carried out at once.
 */
export function closeWithUnsavedHostFiles(
  input: {
    readonly environmentId: EnvironmentId;
    /** The folder that the surfaces' relative paths are in. */
    readonly workspaceRoot: string | undefined;
    readonly surfaces: readonly RightPanelSurface[];
    readonly view: Window;
    /** Passed in so that the question opens before anything else can be edited. */
    readonly resolve: MessageResolver;
  },
  close: (surfaces: readonly RightPanelSurface[]) => void,
): void {
  const { environmentId, workspaceRoot, surfaces, view, resolve } = input;
  const files = unsavedHostFileSurfaces(environmentId, workspaceRoot, surfaces);
  if (files.length === 0) {
    close(surfaces);
    return;
  }
  if (askingWindows.has(view)) return;
  askingWindows.add(view);
  void (async () => {
    const answer = await requestUnsavedChangesDialog(
      // Two tabs can show one file by different paths.
      unsavedFilesQuestion([...new Set(files.map(({ target }) => target.relativePath))], resolve),
      view,
    ).finally(() => askingWindows.delete(view));
    if (answer === "cancel") return;
    if (answer === "discard") {
      for (const { target } of files) void discardFileSession(target);
      close(surfaces);
      return;
    }
    const saved = await Promise.all(files.map(({ target }) => saveFileSession(target)));
    const unsavedIds = new Set(
      files.filter((_, index) => !saved[index]).map(({ surfaceId }) => surfaceId),
    );
    close(surfaces.filter((surface) => !unsavedIds.has(surface.id)));
  })();
}

function unsavedFilesQuestion(paths: readonly string[], resolve: MessageResolver): string {
  const [path] = paths;
  return [
    paths.length === 1
      ? resolve(msg("Save changes to this file before closing it?"))
      : resolve(msg`Save changes to ${{ count: paths.length }} files before closing them?`),
    paths.length === 1 ? path : paths.join("\n"),
    resolve(msg("Discarded changes cannot be recovered.")),
  ].join("\n");
}
