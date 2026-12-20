import { useGT } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";

import { saveFileSession } from "./fileSaveSessions";
import type { FileSaveTarget } from "./fileSaveTarget";

/** The only thing that writes a file outside the workspace. */
export function HostFileSaveButton({ target }: { readonly target: FileSaveTarget }) {
  const gt = useGT();
  const [saving, setSaving] = useState(false);
  return (
    <Button
      type="button"
      size="xs"
      disabled={saving}
      onClick={() => {
        setSaving(true);
        void saveFileSession(target).finally(() => setSaving(false));
      }}
    >
      {gt({ context: "verb, writes the edited file to disk" })`Save`}
    </Button>
  );
}
