import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";

import { useHostFilesSupported } from "~/components/chat/hostFilesSurface";
import { Spinner } from "~/components/ui/spinner";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import type { FileTabMode } from "~/rightPanelStore";
import { filesystemEnvironment, useFilesystemReadAccess } from "~/state/filesystem";
import { useEnvironmentQuery } from "~/state/query";

import FileBrowserPanel from "./FileBrowserPanel";
import { RENDER_MARKDOWN_STORAGE_KEY } from "./filePreviewMode";
import { FileSurfaceFailure } from "./fileSurfaceChrome";
import * as Schema from "effect/Schema";

/** The whole file system of the machine the environment's server runs on. */
export default function HostFilesPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly workspaceMutationId: string | null;
  readonly onOpenFile: (path: string, tabMode?: FileTabMode) => void;
}) {
  const { environmentId, onOpenFile } = props;
  const gt = useGT();
  const messages = useMessages();
  const supported = useHostFilesSupported(environmentId);
  const access = useFilesystemReadAccess(environmentId, messages);
  const roots = useEnvironmentQuery(
    supported && access.canReadFiles
      ? filesystemEnvironment.listRoots({ environmentId, input: {} })
      : null,
    messages,
  );
  const [, setRenderMarkdownPreferred] = useLocalStorage(
    RENDER_MARKDOWN_STORAGE_KEY,
    false,
    Schema.Boolean,
  );

  if (!access.canReadFiles && !access.isPending) {
    return (
      <FileSurfaceFailure message={access.error ?? gt`This connection cannot read host files.`} />
    );
  }
  if (access.canReadFiles && !supported) {
    return (
      <FileSurfaceFailure
        message={gt`Update this environment's T3 Code server to browse its root directory.`}
      />
    );
  }
  const root = roots.data?.roots[0];
  if (root === undefined) {
    if (roots.error !== null) {
      return <FileSurfaceFailure message={roots.error} onRetry={roots.refresh} />;
    }
    return (
      <div
        role="status"
        className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        <Spinner className="size-4" />
        <T>Loading files…</T>
      </div>
    );
  }
  return (
    <FileBrowserPanel
      key={`${environmentId}:${root.path}`}
      environmentId={environmentId}
      cwd={root.path}
      projectName={root.label ?? root.path}
      hostFolder
      selectedPath={null}
      selectedPathRevealId={0}
      onOpenFile={onOpenFile}
      onOpenFilePreview={(path) => {
        setRenderMarkdownPreferred(true);
        onOpenFile(path);
      }}
      answersPanelFind
      workspaceMutationId={props.workspaceMutationId}
    />
  );
}
