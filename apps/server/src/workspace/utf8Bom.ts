// oxlint-disable effecttsgo/node-builtin-import -- callers read through the Node handle they write with
import type * as NodeFSP from "node:fs/promises";

const UTF8_BOM = "\uFEFF";

/**
 * The contents an editor save writes over `handle`'s file. Reading a file decodes its BOM away, so
 * the save would otherwise drop it.
 */
export async function withExistingBom(
  handle: NodeFSP.FileHandle,
  contents: string,
): Promise<string> {
  if (contents.startsWith(UTF8_BOM)) return contents;
  const { bytesRead, buffer } = await handle.read(Buffer.alloc(3), 0, 3, 0);
  const hasBom = bytesRead === 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
  return hasBom ? UTF8_BOM + contents : contents;
}
