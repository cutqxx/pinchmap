import { isImageFileName } from "../model";

/** The files whose name has a supported image extension, in their original order. */
export function imageFilesOf<T extends { readonly path: string; readonly name?: string }>(files: readonly T[]): T[] {
  return files.filter((file) => isImageFileName(file.name ?? file.path));
}
