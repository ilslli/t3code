import type { EnvironmentId, FilesystemRoot } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ChevronLeftIcon, HardDriveIcon } from "lucide-react";

import { useHostFilesSupported } from "~/components/chat/hostFilesSurface";
import { Button } from "~/components/ui/button";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import type { FileOrigin, FileTabMode } from "~/rightPanelStore";
import { filesystemEnvironment, useFilesystemReadAccess } from "~/state/filesystem";
import { useEnvironmentQuery } from "~/state/query";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";

import FileBrowserPanel from "./FileBrowserPanel";
import { RENDER_MARKDOWN_STORAGE_KEY } from "./filePreviewMode";
import { FILE_SURFACE_SUBHEADER_CLASS, FileSurfaceFailure } from "./fileSurfaceChrome";
import * as Schema from "effect/Schema";

function HostDriveList(props: {
  readonly drives: ReadonlyArray<FilesystemRoot>;
  readonly isPending: boolean;
  readonly error: string | null;
  readonly onRefresh: () => void;
  readonly onOpen: (path: string) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <div className={FILE_SURFACE_SUBHEADER_CLASS} data-surface-subheader>
        <h2 className="min-w-0 flex-1 truncate text-xs font-medium">{gt`Drives`}</h2>
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={gt`Refresh drives`}
              onClick={props.onRefresh}
            />
          }
          label={props.isPending ? gt`Refreshing…` : gt`Refresh drives`}
        >
          <RefreshIcon refreshing={props.isPending} />
        </SharedTooltipTrigger>
      </div>
      {props.error !== null && !props.isPending ? (
        <p role="alert" className="px-3 py-2 text-xs text-destructive">
          {props.error}
        </p>
      ) : null}
      <ul className="min-h-0 flex-1 overflow-y-auto p-1">
        {props.drives.map((drive) => (
          <li key={drive.path}>
            <button
              type="button"
              className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-sm px-2 text-left text-xs outline-none pointer-coarse:h-11 hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => props.onOpen(drive.path)}
            >
              <HardDriveIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              {/* Without the space the name reads as a path, `C:\Windows`. */}
              <span className="shrink-0">{drive.path}</span>{" "}
              {drive.label === undefined ? null : (
                <span className="truncate text-muted-foreground">{drive.label}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The whole file system of the machine the environment's server runs on. */
export default function HostFilesPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly workspaceMutationId: string | null;
  readonly onOpenFile: (path: string, tabMode?: FileTabMode, openedFrom?: FileOrigin) => void;
  /** The drive to show on a host with several roots. */
  readonly rootPath?: string | undefined;
  /** Shows one of the host's drives in the Root directory tab, or the list of them for null. */
  readonly onOpenRoot: (rootPath: string | null) => void;
  /** The open host file, when this tree stands beside it instead of filling its own tab. */
  readonly openFile?: {
    readonly path: string;
    readonly revealId: number;
    readonly onRefresh: () => void;
  };
}) {
  const { environmentId, onOpenFile, openFile } = props;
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
  if (roots.data === null) {
    if (roots.error !== null && !roots.isPending) {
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
  const backToDrives = gt`Back to drives`;
  const listed = roots.data.roots;
  const onlyRoot = listed.length === 1 && listed[0]!.path === "/" ? listed[0]! : null;
  const root =
    onlyRoot ??
    listed.find((candidate) =>
      openFile
        ? workspaceRelativeFilePath(openFile.path, candidate.path) !== null
        : candidate.path === props.rootPath,
    );
  if (root === undefined) {
    return (
      <HostDriveList
        drives={listed}
        isPending={roots.isPending}
        error={roots.error}
        onRefresh={roots.refresh}
        onOpen={props.onOpenRoot}
      />
    );
  }
  return (
    <FileBrowserPanel
      key={`${environmentId}:${root.path}`}
      environmentId={environmentId}
      cwd={root.path}
      projectName={root.path}
      hostFolder
      toolbarStart={
        onlyRoot === null ? (
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="xs"
                aria-label={`${root.path} ${backToDrives}`}
                onClick={() => props.onOpenRoot(null)}
              />
            }
            label={backToDrives}
          >
            <ChevronLeftIcon />
            {root.path}
          </SharedTooltipTrigger>
        ) : undefined
      }
      selectedPath={openFile ? workspaceRelativeFilePath(openFile.path, root.path) : null}
      selectedPathRevealId={openFile?.revealId ?? 0}
      onOpenFile={(path, tabMode) => onOpenFile(path, tabMode, "host-files")}
      onOpenFilePreview={(path) => {
        setRenderMarkdownPreferred(true);
        onOpenFile(path, "kept", "host-files");
      }}
      answersPanelFind={openFile === undefined}
      workspaceMutationId={props.workspaceMutationId}
      {...(openFile ? { onRefreshSelectedFile: openFile.onRefresh } : {})}
    />
  );
}
