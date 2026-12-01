import { describe, expect, it } from "vitest";
import { asOwnLines, clampRange, pastedImagesOf } from "./imagePaste";
import type { PastedImage } from "./imagePaste";

function file(name: string, type: string): PastedImage {
  return { name, type, arrayBuffer: () => Promise.resolve(new ArrayBuffer(1)) };
}

function clipboard(options: { files?: PastedImage[]; items?: { kind: string; file: PastedImage | null }[]; text?: string }) {
  return {
    files: options.files,
    items: options.items?.map((item) => ({ kind: item.kind, getAsFile: () => item.file })),
    getData: (type: string) => (type === "text/plain" ? (options.text ?? "") : ""),
  };
}

describe("pastedImagesOf", () => {
  it("returns the image files of the clipboard in clipboard order", () => {
    const first = file("image.png", "image/png");
    const second = file("photo.jpeg", "image/jpeg");

    expect(pastedImagesOf(clipboard({ files: [first, second] }))).toEqual([first, second]);
  });

  it("recognises an unnamed screenshot by its MIME type", () => {
    const screenshot = file("", "image/png");

    expect(pastedImagesOf(clipboard({ files: [screenshot] }))).toEqual([screenshot]);
  });

  it("leaves out files that are not images", () => {
    const image = file("a.webp", "image/webp");

    const images = pastedImagesOf(clipboard({ files: [file("doc.pdf", "application/pdf"), image, file("notes.txt", "text/plain")] }));

    expect(images).toEqual([image]);
  });

  it("returns nothing when the clipboard also holds non-empty plain text", () => {
    expect(pastedImagesOf(clipboard({ files: [file("a.png", "image/png")], text: "caption" }))).toEqual([]);
  });

  it("still takes the images when the plain text is blank", () => {
    const image = file("a.png", "image/png");

    expect(pastedImagesOf(clipboard({ files: [image], text: "" }))).toEqual([image]);
  });

  it("reads file items when the clipboard lists no files", () => {
    const image = file("a.gif", "image/gif");

    const images = pastedImagesOf(
      clipboard({ files: [], items: [{ kind: "string", file: null }, { kind: "file", file: image }, { kind: "file", file: null }] }),
    );

    expect(images).toEqual([image]);
  });

  it("returns nothing for text only or a missing clipboard", () => {
    expect(pastedImagesOf(clipboard({ text: "plain words" }))).toEqual([]);
    expect(pastedImagesOf(null)).toEqual([]);
  });
});

describe("clampRange", () => {
  it("keeps a range that fits the text", () => {
    expect(clampRange({ start: 1, end: 3 }, 5)).toEqual({ start: 1, end: 3 });
  });

  it("pulls a range past the end of a shorter text back to the end", () => {
    expect(clampRange({ start: 7, end: 9 }, 4)).toEqual({ start: 4, end: 4 });
  });

  it("never lets the end come before the start", () => {
    expect(clampRange({ start: 3, end: 1 }, 5)).toEqual({ start: 3, end: 3 });
  });
});

describe("asOwnLines", () => {
  it("adds line breaks around the inserted text when it lands inside a line", () => {
    expect(asOwnLines("![[a.png]]", "beforeafter", { start: 6, end: 6 })).toBe("\n![[a.png]]\n");
  });

  it("adds no line break at the very start or end of the text", () => {
    expect(asOwnLines("![[a.png]]", "", { start: 0, end: 0 })).toBe("![[a.png]]");
    expect(asOwnLines("![[a.png]]", "text", { start: 4, end: 4 })).toBe("\n![[a.png]]");
    expect(asOwnLines("![[a.png]]", "text", { start: 0, end: 0 })).toBe("![[a.png]]\n");
  });

  it("adds no line break next to an existing line break", () => {
    expect(asOwnLines("![[a.png]]", "one\ntwo", { start: 4, end: 4 })).toBe("![[a.png]]\n");
    expect(asOwnLines("![[a.png]]", "one\n\ntwo", { start: 4, end: 4 })).toBe("![[a.png]]");
  });

  it("looks at the characters around a selected range, not inside it", () => {
    expect(asOwnLines("![[a.png]]", "aXb", { start: 1, end: 2 })).toBe("\n![[a.png]]\n");
  });
});
