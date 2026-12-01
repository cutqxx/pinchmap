import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { asEmbedLink, createAttachmentSaver } from "./attachmentSaver";

interface SavedFile {
  readonly path: string;
  readonly extension: string;
}

const DATA = new ArrayBuffer(4);
const NOW = new Date(2026, 11, 1, 9, 8, 7);

let getAvailablePath: Mock<(filename: string, sourcePath: string) => Promise<string>>;
let createBinary: Mock<(path: string, data: ArrayBuffer) => Promise<SavedFile>>;
let linkTextFor: Mock<(file: SavedFile, sourcePath: string) => string>;

function saver() {
  return createAttachmentSaver({
    getAvailablePath,
    createBinary,
    linkTextFor,
    sourcePath: () => "Maps/Project.md",
    now: () => NOW,
  });
}

beforeEach(() => {
  getAvailablePath = vi.fn((filename: string) => Promise.resolve(`attachments/${filename}`));
  createBinary = vi.fn((path: string) => Promise.resolve({ path, extension: path.slice(path.lastIndexOf(".") + 1) }));
  linkTextFor = vi.fn((file: SavedFile) => `![[${file.path}]]`);
});

describe("createAttachmentSaver", () => {
  it("names a pasted image by the current time and asks for a free path next to the map", async () => {
    await saver()({ name: null, extension: "png", data: DATA });

    expect(getAvailablePath).toHaveBeenCalledExactlyOnceWith("Pasted image 20261201090807.png", "Maps/Project.md");
  });

  it("keeps the own name of a named file", async () => {
    await saver()({ name: "holiday.jpeg", extension: "jpeg", data: DATA });

    expect(getAvailablePath).toHaveBeenCalledExactlyOnceWith("holiday.jpeg", "Maps/Project.md");
  });

  it.each([
    ["image", "png", "image.png"],
    ["photo.HEIC", "jpg", "photo.HEIC.jpg"],
    ["scan.PNG", "png", "scan.PNG"],
  ])("gives the file %s the .%s extension it is saved as: %s", async (name, extension, filename) => {
    await saver()({ name, extension, data: DATA });

    expect(getAvailablePath).toHaveBeenCalledExactlyOnceWith(filename, "Maps/Project.md");
  });

  it("replaces characters that are unsafe in file names with dashes", async () => {
    await saver()({ name: 'a:b*c?d"e<f>g.png', extension: "png", data: DATA });

    expect(getAvailablePath).toHaveBeenCalledExactlyOnceWith("a-b-c-d-e-f-g.png", "Maps/Project.md");
  });

  it.each([
    ["", "png"],
    [".png", "png"],
    ["  ", "jpg"],
    [".", "png"],
  ])("falls back to the timestamp name when the own name %j has nothing but an extension", async (name, extension) => {
    await saver()({ name, extension, data: DATA });

    expect(getAvailablePath).toHaveBeenCalledExactlyOnceWith(`Pasted image 20261201090807.${extension}`, "Maps/Project.md");
  });

  it("replaces characters that break wiki links in the own name with dashes", async () => {
    await saver()({ name: "a#b^c[d]e|f\\g/h.png", extension: "png", data: DATA });

    expect(getAvailablePath).toHaveBeenCalledExactlyOnceWith("a-b-c-d-e-f-g-h.png", "Maps/Project.md");
  });

  it("writes the bytes to exactly the free path it was given", async () => {
    getAvailablePath.mockResolvedValue("attachments/Pasted image 20261201090807 1.png");

    await saver()({ name: null, extension: "png", data: DATA });

    expect(createBinary).toHaveBeenCalledExactlyOnceWith("attachments/Pasted image 20261201090807 1.png", DATA);
  });

  it("returns the link built for the new file from the map's path", async () => {
    const link = await saver()({ name: null, extension: "png", data: DATA });

    expect(linkTextFor).toHaveBeenCalledExactlyOnceWith(
      { path: "attachments/Pasted image 20261201090807.png", extension: "png" },
      "Maps/Project.md",
    );
    expect(link).toBe("![[attachments/Pasted image 20261201090807.png]]");
  });

  it("passes on the error when the file cannot be created, without retrying over an existing file", async () => {
    createBinary.mockRejectedValue(new Error("File already exists."));

    await expect(saver()({ name: "a.png", extension: "png", data: DATA })).rejects.toThrow("File already exists.");
    expect(createBinary).toHaveBeenCalledTimes(1);
    expect(linkTextFor).not.toHaveBeenCalled();
  });

  it("turns a plain link into an embed", async () => {
    linkTextFor.mockReturnValue("[[a.png]]");

    expect(await saver()({ name: "a.png", extension: "png", data: DATA })).toBe("![[a.png]]");
  });
});

describe("asEmbedLink", () => {
  it.each([
    ["[[a.png]]", "![[a.png]]"],
    ["![[a.png]]", "![[a.png]]"],
    ["[](attachments/a%20b.png)", "![](attachments/a%20b.png)"],
    ["![](a.png)", "![](a.png)"],
  ])("makes %s an embed: %s", (link, embed) => {
    expect(asEmbedLink(link)).toBe(embed);
  });
});
