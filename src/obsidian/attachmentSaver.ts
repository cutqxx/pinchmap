import type { AttachmentFile } from "../editor";
import { pastedImageName } from "./pastedImageName";

interface SavedFile {
  readonly path: string;
  readonly extension: string;
}

export interface AttachmentSaverDeps<F extends SavedFile> {
  /** A free path in the attachment folder from Obsidian's settings; the folder is created when missing. */
  getAvailablePath(filename: string, sourcePath: string): Promise<string>;
  /** Fails when the path is taken, so an existing file is never overwritten. */
  createBinary(path: string, data: ArrayBuffer): Promise<F>;
  linkTextFor(file: F, sourcePath: string): string;
  sourcePath(): string;
  now(): Date;
}

/** Link settings may yield a plain link; an attachment shown in a node must be an embed. */
export function asEmbedLink(link: string): string {
  return link.startsWith("!") ? link : `!${link}`;
}

/** Characters that end or split a wiki link target or a path segment, or are not allowed in file names. */
const UNSAFE_NAME_CHARACTERS = /[#^[\]|\\/:*?"<>]/g;
const NO_STEM = /^[\s.]*$/;

/**
 * The own name of a chosen file, made safe for a wiki link and a file system, with the extension
 * it is saved as (a device may hand over a file named just "image"). Null when no name is left.
 */
function attachmentName(name: string, extension: string): string | null {
  const safeName = name.replace(UNSAFE_NAME_CHARACTERS, "-").trim();
  const suffix = `.${extension.toLowerCase()}`;
  const hasExtension = safeName.toLowerCase().endsWith(suffix);
  const stem = hasExtension ? safeName.slice(0, -suffix.length) : safeName;
  if (NO_STEM.test(stem)) return null;
  return hasExtension ? safeName : `${safeName}.${extension}`;
}

/** Stores an attachment under a free path next to the map and resolves to the embed link for it. */
export function createAttachmentSaver<F extends SavedFile>(deps: AttachmentSaverDeps<F>): (file: AttachmentFile) => Promise<string> {
  return async (file) => {
    const sourcePath = deps.sourcePath();
    const ownName = file.name === null ? null : attachmentName(file.name, file.extension);
    const filename = ownName ?? pastedImageName(deps.now(), file.extension);
    const path = await deps.getAvailablePath(filename, sourcePath);
    const created = await deps.createBinary(path, file.data);
    return asEmbedLink(deps.linkTextFor(created, sourcePath));
  };
}
