import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

import * as HostProcess from "@t3tools/shared/HostProcess";
import type * as Electron from "electron";
import { msg } from "gt-i18n";

import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { m } from "../i18n/messages.ts";
import * as DesktopState from "./DesktopState.ts";

/** Asks before the app page goes away with edits that exist only in that page. */
export class DesktopUnsavedChanges extends Context.Service<
  DesktopUnsavedChanges,
  {
    /** Keep keyboard focus until the held quit shortcut is released. */
    readonly concealPendingQuitWindow: (window: Electron.BrowserWindow) => void;
    /** The main window's page says whether it holds unsaved edits. */
    readonly report: (unsaved: boolean) => Effect.Effect<void>;
    /**
     * Quitting destroys the windows, so the page never gets to hold back its unload.
     * Succeeds with false when the user stays. Asks nothing once the app is already quitting.
     */
    readonly confirmQuit: Effect.Effect<boolean>;
    /** Asks on reload and close. Electron otherwise cancels a held-back unload without a word. */
    readonly guardUnload: (window: Electron.BrowserWindow) => Effect.Effect<void>;
  }
>()("@t3tools/desktop/app/DesktopUnsavedChanges") {}

const LEAVE = 0;
const STAY = 1;

const leaveQuestion = () => ({
  type: "question" as const,
  buttons: [
    m(msg({ context: "button, leaves a page with unsaved changes" })`Leave`),
    m(msg({ context: "button, stays on a page with unsaved changes" })`Stay`),
  ],
  defaultId: STAY,
  cancelId: STAY,
  message: m(msg("Leave without saving your file changes?")),
  detail: m(msg("Files outside the workspace have edits that are not saved. They will be lost.")),
});

/** @public */
export const make = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  const dialog = yield* ElectronDialog.ElectronDialog;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const { quitting } = yield* DesktopState.DesktopState;
  const context = yield* Effect.context<never>();
  let pageHasUnsavedEdits = false;
  const concealed = new Map<Electron.BrowserWindow, { opacity: number; fullScreen: boolean }>();

  const concealPendingQuitWindow = (window: Electron.BrowserWindow) => {
    if (window.isDestroyed() || concealed.has(window)) return;
    const fullScreen = window.isFullScreen();
    concealed.set(window, { opacity: window.getOpacity(), fullScreen });
    if (fullScreen) window.setFullScreen(false);
    // Linux lacks Electron window opacity; release-gated quits remain visible there.
    window.setOpacity(0);
  };

  // A box owned by the app window took no mouse input on Windows.
  const ownerFor = (window: Electron.BrowserWindow) => (platform === "win32" ? undefined : window);

  const confirmQuit = Effect.gen(function* () {
    if (yield* Ref.get(quitting)) return true;
    const window = yield* electronWindow.main;
    if (Option.isNone(window) || !pageHasUnsavedEdits) return true;
    // Holding the quit shortcut already made the window transparent.
    yield* Effect.sync(() => window.value.setOpacity(1));
    yield* electronWindow.reveal(window.value);
    const { response } = yield* dialog.showMessageBox(leaveQuestion(), ownerFor(window.value));
    return response === LEAVE;
  }).pipe(
    // Without an answer the app must still be able to quit.
    Effect.catchCause((cause) =>
      Effect.logWarning("could not ask about unsaved changes", cause).pipe(Effect.as(true)),
    ),
    Effect.tap((leaves) => {
      if (leaves) return Effect.void;
      return Effect.forEach(
        concealed,
        ([window, previous]) =>
          Effect.sync(() => {
            concealed.delete(window);
            if (window.isDestroyed()) return;
            window.setOpacity(previous.opacity);
            if (previous.fullScreen) window.setFullScreen(true);
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("could not restore window after cancelled quit", cause),
            ),
          ),
        { discard: true },
      );
    }),
    Effect.withSpan("desktop.unsavedChanges.confirmQuit"),
  );

  const confirmUnload = Effect.fn("desktop.unsavedChanges.confirmUnload")(function* (
    window: Electron.BrowserWindow,
  ) {
    if (yield* Ref.get(quitting)) return true;
    return yield* dialog.showMessageBoxSync(leaveQuestion(), ownerFor(window)).pipe(
      Effect.map((response) => response === LEAVE),
      Effect.orElseSucceed(() => true),
    );
  });

  return DesktopUnsavedChanges.of({
    concealPendingQuitWindow,
    report: Effect.fn("desktop.unsavedChanges.report")(function* (unsaved) {
      yield* Effect.sync(() => {
        pageHasUnsavedEdits = unsaved;
      });
    }),
    confirmQuit,
    guardUnload: Effect.fn("desktop.unsavedChanges.guardUnload")(function* (window) {
      yield* Effect.sync(() => {
        const contents = window.webContents;
        // Electron unloads the page only if this prevents the default before it returns.
        contents.on("will-prevent-unload", (event) => {
          if (Effect.runSyncWith(context)(confirmUnload(window))) event.preventDefault();
        });
        // The edits went with the page that held them.
        const forget = () => {
          pageHasUnsavedEdits = false;
        };
        contents.on("did-navigate", forget);
        contents.on("render-process-gone", forget);
      });
    }),
  });
});

export const layer = Layer.effect(DesktopUnsavedChanges, make);
