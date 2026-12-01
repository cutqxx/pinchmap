export const IMAGE_EXTENSIONS = ["avif", "bmp", "gif", "jpeg", "jpg", "png", "svg", "webp"] as const;

const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/svg+xml": "svg",
  "image/webp": "webp",
};

function extensionOfName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

function isImageExtension(extension: string): boolean {
  return (IMAGE_EXTENSIONS as readonly string[]).includes(extension);
}

/** True when the file name ends with one of the supported image extensions (case-insensitive). */
export function isImageFileName(name: string): boolean {
  return isImageExtension(extensionOfName(name));
}

/** The image extension of a file: from its name first, else from its MIME type; null for non-images. */
export function imageExtensionOf(file: { readonly name: string; readonly type: string }): string | null {
  const fromName = extensionOfName(file.name);
  if (isImageExtension(fromName)) return fromName;
  return MIME_EXTENSIONS[file.type.toLowerCase()] ?? null;
}
