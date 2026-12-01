import { describe, expect, it } from "vitest";
import { imageFilesOf } from "./vaultImages";

describe("imageFilesOf", () => {
  it.each(["avif", "bmp", "gif", "jpeg", "jpg", "png", "svg", "webp"])("keeps .%s files", (extension) => {
    const file = { path: `Pics/a.${extension}`, name: `a.${extension}` };

    expect(imageFilesOf([file])).toEqual([file]);
  });

  it("matches extensions case-insensitively", () => {
    const file = { path: "Pics/A.PNG", name: "A.PNG" };

    expect(imageFilesOf([file])).toEqual([file]);
  });

  it("drops notes, documents and files without an image extension", () => {
    const files = [
      { path: "note.md", name: "note.md" },
      { path: "doc.pdf", name: "doc.pdf" },
      { path: "png", name: "png" },
      { path: "archive.png.zip", name: "archive.png.zip" },
    ];

    expect(imageFilesOf(files)).toEqual([]);
  });

  it("keeps the original order and falls back to the path when the name is missing", () => {
    const first = { path: "b/one.jpg" };
    const second = { path: "a/two.webp", name: "two.webp" };

    expect(imageFilesOf([first, { path: "x.txt" }, second])).toEqual([first, second]);
  });
});
