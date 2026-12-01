import { imageExtensionOf } from "../model";

/** A file from the clipboard; a DOM `File` fits this shape. */
export interface PastedImage {
  readonly name: string;
  readonly type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** A clipboard as a paste event exposes it; a DOM `DataTransfer` fits this shape. */
export interface PastedClipboard {
  readonly files?: ArrayLike<PastedImage>;
  readonly items?: ArrayLike<{ readonly kind: string; getAsFile(): PastedImage | null }>;
  getData(type: string): string;
}

/** A text position or selection, as `selectionStart`/`selectionEnd` of a text input. */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

function clipboardFilesOf(clipboard: PastedClipboard): PastedImage[] {
  const files = Array.from(clipboard.files ?? []);
  if (files.length > 0) return files;
  return Array.from(clipboard.items ?? [])
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((file): file is PastedImage => file !== null);
}

/**
 * The images to take over a paste with. A clipboard that also holds text (an image copied from a web page)
 * is left to the normal text paste, so it yields no images.
 */
export function pastedImagesOf(clipboard: PastedClipboard | null): PastedImage[] {
  if (clipboard === null || clipboard.getData("text/plain") !== "") return [];
  return clipboardFilesOf(clipboard).filter((file) => imageExtensionOf(file) !== null);
}

/** The range moved inside a text of the given length; the end never comes before the start. */
export function clampRange(range: TextRange, length: number): TextRange {
  const start = Math.min(Math.max(range.start, 0), length);
  const end = Math.min(Math.max(range.end, start), length);
  return { start, end };
}

/** The text with the line breaks it needs to stand on its own lines when it replaces `range` of `value`. */
export function asOwnLines(text: string, value: string, range: TextRange): string {
  const { start, end } = clampRange(range, value.length);
  const before = start > 0 && value[start - 1] !== "\n" ? "\n" : "";
  const after = end < value.length && value[end] !== "\n" ? "\n" : "";
  return before + text + after;
}
