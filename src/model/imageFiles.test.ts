import { describe, expect, it } from "vitest";
import { IMAGE_EXTENSIONS, imageExtensionOf, isImageFileName } from "./imageFiles";

const SUPPORTED_EXTENSIONS = ["avif", "bmp", "gif", "jpeg", "jpg", "png", "svg", "webp"];

describe("IMAGE_EXTENSIONS", () => {
  it("lists exactly the image types the spec supports", () => {
    expect([...IMAGE_EXTENSIONS]).toEqual(SUPPORTED_EXTENSIONS);
  });
});

describe("isImageFileName", () => {
  it.each(SUPPORTED_EXTENSIONS)("accepts a .%s file", (extension) => {
    expect(isImageFileName(`photo.${extension}`)).toBe(true);
  });

  it("ignores the case of the extension", () => {
    expect(isImageFileName("Photo.PNG")).toBe(true);
    expect(isImageFileName("scan.JpEg")).toBe(true);
  });

  it("looks at the last extension of a path with dots", () => {
    expect(isImageFileName("folder.v2/my.photo.webp")).toBe(true);
  });

  it.each(["report.pdf", "Note", "song.mp3", "archive.png.zip", "png", ".png.bak", ""])("rejects %s", (name) => {
    expect(isImageFileName(name)).toBe(false);
  });
});

describe("imageExtensionOf", () => {
  it("takes the extension from the file name first, lower-cased", () => {
    expect(imageExtensionOf({ name: "Shot.PNG", type: "image/jpeg" })).toBe("png");
  });

  it("falls back to the MIME type when the name has no image extension", () => {
    expect(imageExtensionOf({ name: "image", type: "image/png" })).toBe("png");
    expect(imageExtensionOf({ name: "", type: "image/jpeg" })).toBe("jpg");
    expect(imageExtensionOf({ name: "blob", type: "image/svg+xml" })).toBe("svg");
    expect(imageExtensionOf({ name: "blob", type: "image/webp" })).toBe("webp");
  });

  it.each([
    ["image/gif", "gif"],
    ["image/bmp", "bmp"],
    ["image/avif", "avif"],
    ["IMAGE/GIF", "gif"],
  ])("maps the MIME type %s to .%s when the name has no image extension", (type, extension) => {
    expect(imageExtensionOf({ name: "image", type })).toBe(extension);
  });

  it("returns null for files that are not images", () => {
    expect(imageExtensionOf({ name: "doc.pdf", type: "application/pdf" })).toBeNull();
    expect(imageExtensionOf({ name: "noext", type: "" })).toBeNull();
    expect(imageExtensionOf({ name: "movie.mp4", type: "video/mp4" })).toBeNull();
  });
});
