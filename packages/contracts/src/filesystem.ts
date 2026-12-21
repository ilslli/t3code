import * as Schema from "effect/Schema";
import { NonBlankString, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

const FILESYSTEM_BROWSE_PATH_MAX_LENGTH = 4096;
export const FILESYSTEM_METADATA_PATH_MAX_LENGTH = 4096;
const FILESYSTEM_WRITE_PATH_MAX_LENGTH = 4096;

export const FILESYSTEM_METADATA_BATCH_LIMIT = 64;

export const FilesystemGetMetadataInput = Schema.Struct({
  // Absolute host paths, including ~/; clients must anchor relative paths.
  paths: Schema.Array(
    NonBlankString.check(Schema.isMaxLength(FILESYSTEM_METADATA_PATH_MAX_LENGTH)),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(FILESYSTEM_METADATA_BATCH_LIMIT)),
});
export type FilesystemGetMetadataInput = typeof FilesystemGetMetadataInput.Type;

export const FilesystemEntryMetadata = Schema.Struct({
  kind: Schema.Literals(["file", "directory", "other"]),
  byteLength: Schema.optionalKey(NonNegativeInt),
  mimeType: Schema.optionalKey(TrimmedNonEmptyString),
});
export type FilesystemEntryMetadata = typeof FilesystemEntryMetadata.Type;

// Entries follow request order; null means missing, unreadable, or unsupported.
export const FilesystemGetMetadataResult = Schema.Struct({
  entries: Schema.Array(Schema.NullOr(FilesystemEntryMetadata)),
});
export type FilesystemGetMetadataResult = typeof FilesystemGetMetadataResult.Type;

export const FilesystemBrowseInput = Schema.Struct({
  partialPath: TrimmedNonEmptyString.check(Schema.isMaxLength(FILESYSTEM_BROWSE_PATH_MAX_LENGTH)),
  cwd: Schema.optional(NonBlankString.check(Schema.isMaxLength(FILESYSTEM_BROWSE_PATH_MAX_LENGTH))),
});
export type FilesystemBrowseInput = typeof FilesystemBrowseInput.Type;

export const FilesystemBrowseEntry = Schema.Struct({
  name: Schema.NonEmptyString,
  fullPath: Schema.NonEmptyString,
});
export type FilesystemBrowseEntry = typeof FilesystemBrowseEntry.Type;

export const FilesystemBrowseResult = Schema.Struct({
  parentPath: NonBlankString,
  entries: Schema.Array(FilesystemBrowseEntry),
});
export type FilesystemBrowseResult = typeof FilesystemBrowseResult.Type;

export const FilesystemBrowseFailure = Schema.Literals([
  "windows_path_unsupported",
  "current_project_required",
  "read_directory_failed",
]);
export type FilesystemBrowseFailure = typeof FilesystemBrowseFailure.Type;

function decodedFilesystemBrowseErrorMessage(props: object): string | undefined {
  if (!("message" in props)) return undefined;
  return typeof props.message === "string" ? props.message : undefined;
}

export class FilesystemBrowseError extends Schema.TaggedError<FilesystemBrowseError>()(
  "FilesystemBrowseError",
  {
    partialPath: Schema.optional(TrimmedNonEmptyString),
    cwd: Schema.optional(NonBlankString),
    failure: Schema.optional(FilesystemBrowseFailure),
    parentPath: Schema.optional(NonBlankString),
    platform: Schema.optional(TrimmedNonEmptyString),
    /** Set when the directory does not exist; older clients ignore it. */
    pathMissing: Schema.optional(Schema.Boolean),
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  // oxlint-disable-next-line effecttsgo/overridden-schema-constructor -- derives `message` from the other fields so callers do not pass it
  constructor(props: {
    readonly partialPath: string;
    readonly cwd?: string | undefined;
    readonly failure: FilesystemBrowseFailure;
    readonly parentPath?: string;
    readonly platform?: string;
    readonly pathMissing?: boolean;
    readonly cause?: unknown;
  }) {
    const cwd = props.cwd === undefined ? "" : ` from '${props.cwd}'`;
    super({
      ...props,
      message:
        decodedFilesystemBrowseErrorMessage(props) ??
        `Failed to browse filesystem path '${props.partialPath}'${cwd}.`,
    } as any);
  }
}

export const FilesystemListRootsInput = Schema.Struct({});
export type FilesystemListRootsInput = typeof FilesystemListRootsInput.Type;

export const FilesystemRoot = Schema.Struct({
  /** Absolute host path in the server's own spelling, such as `/` or `C:\`. */
  path: NonBlankString,
  label: Schema.optionalKey(TrimmedNonEmptyString),
});
export type FilesystemRoot = typeof FilesystemRoot.Type;

export const FilesystemListRootsResult = Schema.Struct({
  roots: Schema.Array(FilesystemRoot),
});
export type FilesystemListRootsResult = typeof FilesystemListRootsResult.Type;

export class FilesystemListRootsError extends Schema.TaggedError<FilesystemListRootsError>()(
  "FilesystemListRootsError",
  {
    platform: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return "Failed to list the top-level folders of this machine.";
  }
}

export const FilesystemWriteFileInput = Schema.Struct({
  /** Absolute path of a file that exists. `~/` paths and relative paths are refused. */
  path: Schema.NonEmptyString.check(Schema.isMaxLength(FILESYSTEM_WRITE_PATH_MAX_LENGTH)),
  contents: Schema.String,
});
export type FilesystemWriteFileInput = typeof FilesystemWriteFileInput.Type;

export const FilesystemWriteFileResult = Schema.Struct({
  path: Schema.NonEmptyString,
});
export type FilesystemWriteFileResult = typeof FilesystemWriteFileResult.Type;

export const FilesystemWriteFileFailure = Schema.Literals([
  "permission_denied",
  "not_found",
  /** A path no client may write, or one the server could not check. */
  "protected_path",
  "not_a_file",
  "operation_failed",
]);
export type FilesystemWriteFileFailure = typeof FilesystemWriteFileFailure.Type;

export class FilesystemWriteFileError extends Schema.TaggedError<FilesystemWriteFileError>()(
  "FilesystemWriteFileError",
  {
    path: Schema.NonEmptyString,
    failure: FilesystemWriteFileFailure,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Failed to write host file '${this.path}' (${this.failure}).`;
  }
}
