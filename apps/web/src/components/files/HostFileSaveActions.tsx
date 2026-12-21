import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";

import { discardFileSession, saveFileSession } from "./fileSaveSessions";
import type { FileSaveTarget } from "./fileSaveTarget";

/** Save and discard for a file outside the workspace, which nothing else writes while it is open. */
export function HostFileSaveActions({
  target,
  canSave,
}: {
  readonly target: FileSaveTarget;
  /** An edit outlives lost write access; it can then only be discarded. */
  readonly canSave: boolean;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const run = (action: (target: FileSaveTarget) => Promise<unknown>) => {
    setBusy(true);
    void action(target).finally(() => setBusy(false));
  };
  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={busy}
        onClick={() => run(discardFileSession)}
      >
        <T>Discard changes</T>
      </Button>
      {canSave ? (
        <Button type="button" size="xs" disabled={busy} onClick={() => run(saveFileSession)}>
          {gt({ context: "verb, writes the edited file to disk" })`Save`}
        </Button>
      ) : null}
    </>
  );
}
