import type { ConfirmDialogOptions, ConfirmDialogVariant } from "@t3tools/contracts";

import { useThreadPopoutStore } from "./threadPopoutStore";

/** Closing unsaved files has a second way to go ahead besides confirming. */
export type ConfirmDialogAnswer = "confirm" | "discard" | "cancel";

type Confirmation = {
  readonly message: string;
  readonly kind?: "unsaved-changes";
  readonly variant: ConfirmDialogVariant;
  readonly initialFocus: ConfirmDialogOptions["initialFocus"];
};

type ConfirmDialogState =
  | { readonly status: "idle" }
  | (Confirmation & { readonly status: "confirming" | "closing" });

const idleState: ConfirmDialogState = { status: "idle" };

function createConfirmDialogQueue() {
  let state: ConfirmDialogState = idleState;
  const pending: Array<Confirmation & { resolve: (answer: ConfirmDialogAnswer) => void }> = [];
  const listeners = new Set<() => void>();

  function publish(next: ConfirmDialogState) {
    state = next;
    for (const listener of listeners) listener();
  }

  function showNext() {
    const next = pending[0];
    if (!next) return publish(idleState);
    const { resolve: _resolve, ...confirmation } = next;
    publish({ status: "confirming", ...confirmation });
  }

  function reset() {
    listeners.clear();
    for (const confirmation of pending.splice(0)) confirmation.resolve("cancel");
    state = idleState;
  }

  function ask(confirmation: Confirmation) {
    if (listeners.size === 0) return undefined;
    return new Promise<ConfirmDialogAnswer>((resolve) => {
      pending.push({ ...confirmation, resolve });
      if (state.status === "idle") showNext();
    });
  }

  return {
    read: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        if (listeners.delete(listener) && listeners.size === 0) reset();
      };
    },
    request(message: string, options?: ConfirmDialogOptions) {
      return ask({
        message,
        variant: options?.variant ?? "default",
        initialFocus: options?.initialFocus,
      })?.then((answer) => answer === "confirm");
    },
    requestUnsavedChanges: (message: string) =>
      ask({ message, kind: "unsaved-changes", variant: "default", initialFocus: "confirm" }),
    // A late click or animation callback must never answer the next question.
    respond(shown: ConfirmDialogState, answer: ConfirmDialogAnswer) {
      if (state !== shown || state.status !== "confirming") return;
      pending.shift()?.resolve(answer);
      publish({ ...state, status: "closing" });
    },
    completeClose(shown: ConfirmDialogState) {
      if (state === shown && state.status === "closing") showNext();
    },
    reset,
  };
}

const mainQueue = createConfirmDialogQueue();
const popoutQueues = new WeakMap<Window, typeof mainQueue>();

/** Each window mounts its own host. Unmounting cancels its active and queued questions. */
export function confirmDialogsFor(view: Window) {
  if (view === globalThis.window) return mainQueue;
  let queue = popoutQueues.get(view);
  if (!queue) {
    queue = createConfirmDialogQueue();
    popoutQueues.set(view, queue);
  }
  return queue;
}

function workingWindow() {
  const { popouts, workingKey } = useThreadPopoutStore.getState();
  return popouts.find((popout) => popout.key === workingKey)?.window ?? globalThis.window;
}

/** Undefined means no themed host is available. */
export function requestConfirmDialog(
  message: string,
  options?: ConfirmDialogOptions,
  view = workingWindow(),
): Promise<boolean> | undefined {
  if (view?.closed) return undefined;
  return confirmDialogsFor(view).request(message, options);
}

/** Asks whether to save, discard or keep editing. A window without a host keeps the edits. */
export async function requestUnsavedChangesDialog(
  message: string,
  view: Window,
): Promise<"save" | "discard" | "cancel"> {
  if (view.closed) return "cancel";
  const answer = (await confirmDialogsFor(view).requestUnsavedChanges(message)) ?? "cancel";
  return answer === "confirm" ? "save" : answer;
}

export function isConfirmDialogActive(): boolean {
  return confirmDialogsFor(workingWindow()).read().status !== "idle";
}

export const resetConfirmDialogForTests = mainQueue.reset;
