import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { buildMindMap, withoutBranch } from "../model";
import type { MindMap, NodeId } from "../model";
import { ImageInsertion } from "./imageInsertion";
import type { AttachmentFile } from "./imageInsertion";
import type { PastedImage, TextRange } from "./imagePaste";

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const MAP = buildMindMap([
  { id: "a", text: "A", parentId: null },
  { id: "b", text: "B", parentId: "a" },
]);
const AT: TextRange = { start: 1, end: 1 };
const SESSION = 7;
const SAVE_FAILED = "Could not save the image";

let epoch: number;
let map: MindMap;
let editing: { sessionId: number; nodeId: NodeId; draft: string } | null;
let pendingSaves: Deferred<string>[];
let savedFiles: AttachmentFile[];
let saveAttachment: Mock<(file: AttachmentFile) => Promise<string>>;
let notify: Mock<(message: string) => void>;
let insertIntoDraft: Mock<(sessionId: number, text: string, at: TextRange) => boolean>;
let appendToNodeText: Mock<(nodeId: NodeId, line: string) => void>;
let insertion: ImageInsertion;

interface TestHost {
  saveAttachment?: (file: AttachmentFile) => Promise<string>;
  pickVaultImage?: () => Promise<string | null>;
  pickDeviceImage?: () => Promise<AttachmentFile | null>;
  notify: (message: string) => void;
}

function createInsertion(host: TestHost): ImageInsertion {
  return new ImageInsertion({
    host,
    mapEpoch: () => epoch,
    getMap: () => map,
    insertIntoDraft,
    appendToNodeText,
    labels: { saveFailed: SAVE_FAILED },
  });
}

beforeEach(() => {
  epoch = 1;
  map = MAP;
  editing = { sessionId: SESSION, nodeId: "a", draft: "A" };
  pendingSaves = [];
  savedFiles = [];
  saveAttachment = vi.fn((file: AttachmentFile) => {
    savedFiles.push(file);
    const save = deferred<string>();
    pendingSaves.push(save);
    return save.promise;
  });
  notify = vi.fn();
  insertIntoDraft = vi.fn((sessionId: number, text: string, at: TextRange) => {
    if (editing?.sessionId !== sessionId) return false;
    editing.draft = editing.draft.slice(0, at.start) + text + editing.draft.slice(at.end);
    return true;
  });
  appendToNodeText = vi.fn();
  insertion = createInsertion({ saveAttachment, notify });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function image(name: string, type: string, bytes = 1): PastedImage {
  return { name, type, arrayBuffer: () => Promise.resolve(new ArrayBuffer(bytes)) };
}

/** Lets every queued promise callback run, so the insertion reaches its next await. */
async function settle(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

async function resolveSave(index: number, link: string): Promise<void> {
  await settle();
  pendingSaves[index]?.resolve(link);
  await settle();
}

describe("ImageInsertion.insertPasted", () => {
  it("saves the pasted image as an unnamed attachment with its extension and bytes", async () => {
    const done = insertion.insertPasted("a", [image("", "image/png", 3)], AT, SESSION);
    await resolveSave(0, "![[Pasted image.png]]");
    await done;

    expect(savedFiles).toHaveLength(1);
    expect(savedFiles[0]?.name).toBeNull();
    expect(savedFiles[0]?.extension).toBe("png");
    expect(savedFiles[0]?.data.byteLength).toBe(3);
  });

  it("puts the link into the draft at the cursor position of the paste", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT, SESSION);
    await resolveSave(0, "![[x.png]]");
    await done;

    expect(insertIntoDraft).toHaveBeenCalledExactlyOnceWith(SESSION, "![[x.png]]", AT);
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("saves every image in clipboard order and inserts one link per line in that order", async () => {
    const done = insertion.insertPasted("a", [image("one.png", "image/png"), image("two.jpg", "image/jpeg")], AT, SESSION);
    await resolveSave(0, "![[one.png]]");
    expect(savedFiles.map((file) => file.extension)).toEqual(["png", "jpg"]);
    await resolveSave(1, "![[two.jpg]]");
    await done;

    expect(insertIntoDraft).toHaveBeenCalledExactlyOnceWith(SESSION, "![[one.png]]\n![[two.jpg]]", AT);
  });

  it("shows the reason when saving fails and leaves the text alone", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT, SESSION);
    await settle();
    pendingSaves[0]?.reject(new Error("disk full"));
    await done;

    expect(notify).toHaveBeenCalledExactlyOnceWith(`${SAVE_FAILED}: disk full`);
    expect(insertIntoDraft).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
    expect(editing?.draft).toBe("A");
  });

  it("inserts nothing when a later image fails, keeping the files already saved", async () => {
    const done = insertion.insertPasted("a", [image("one.png", "image/png"), image("two.png", "image/png")], AT, SESSION);
    await resolveSave(0, "![[one.png]]");
    pendingSaves[1]?.reject("no space");
    await done;

    expect(saveAttachment).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledExactlyOnceWith(`${SAVE_FAILED}: no space`);
    expect(insertIntoDraft).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("reports a clipboard image that cannot be read like a failed save", async () => {
    const unreadable: PastedImage = { name: "x.png", type: "image/png", arrayBuffer: () => Promise.reject(new Error("gone")) };

    await insertion.insertPasted("a", [unreadable], AT, SESSION);

    expect(saveAttachment).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledExactlyOnceWith(`${SAVE_FAILED}: gone`);
  });

  it("appends the link to the end of the node text when the input ended before the save finished", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT, SESSION);
    await settle();
    editing = null;
    await resolveSave(0, "![[x.png]]");
    await done;

    expect(appendToNodeText).toHaveBeenCalledExactlyOnceWith("a", "![[x.png]]");
    expect(editing).toBeNull();
  });

  it("appends to the end of the node instead of the old cursor when a later input of the same node is open", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT, SESSION);
    await settle();
    editing = { sessionId: SESSION + 1, nodeId: "a", draft: "A typed again" };
    await resolveSave(0, "![[x.png]]");
    await done;

    expect(editing.draft).toBe("A typed again");
    expect(appendToNodeText).toHaveBeenCalledExactlyOnceWith("a", "![[x.png]]");
  });

  it("knows a node is awaiting a pasted image until its save settles", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT, SESSION);
    await settle();
    expect(insertion.isSavingPasteFor("a")).toBe(true);
    expect(insertion.isSavingPasteFor("b")).toBe(false);

    await resolveSave(0, "![[x.png]]");
    await done;

    expect(insertion.isSavingPasteFor("a")).toBe(false);
  });

  it("stops awaiting the image when its save fails", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT, SESSION);
    await settle();
    pendingSaves[0]?.reject(new Error("disk full"));
    await done;

    expect(insertion.isSavingPasteFor("a")).toBe(false);
  });

  it("logs the failure with its cause for the developer console", async () => {
    const failure = new Error("disk full");
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT, SESSION);
    await settle();
    pendingSaves[0]?.reject(failure);
    await done;

    expect(console.error).toHaveBeenCalledExactlyOnceWith("Pinchmap: image insertion failed", failure);
  });

  it("names the saved file left unlinked when its node is gone", async () => {
    const done = insertion.insertPasted("b", [image("x.png", "image/png")], AT, SESSION);
    await settle();
    map = withoutBranch(MAP, "b");
    await resolveSave(0, "![[x.png]]");
    await done;

    expect(console.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("![[x.png]]"));
  });

  it("names the files already saved as unlinked when a later image of the same paste fails", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png"), image("y.png", "image/png")], AT, SESSION);
    await resolveSave(0, "![[x.png]]");
    await settle();
    pendingSaves[1]?.reject(new Error("disk full"));
    await done;

    expect(console.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("![[x.png]]"));
    expect(notify).toHaveBeenCalledExactlyOnceWith(`${SAVE_FAILED}: disk full`);
    expect(insertIntoDraft).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("does not warn about unlinked files when the first image is the one that fails", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT, SESSION);
    await settle();
    pendingSaves[0]?.reject(new Error("disk full"));
    await done;

    expect(console.warn).not.toHaveBeenCalled();
  });

  it("appends to its own node and leaves the draft of another node being edited untouched", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png"), image("y.png", "image/png")], AT, SESSION);
    await settle();
    editing = { sessionId: SESSION + 1, nodeId: "b", draft: "B draft" };
    await resolveSave(0, "![[x.png]]");
    await resolveSave(1, "![[y.png]]");
    await done;

    expect(editing.draft).toBe("B draft");
    expect(appendToNodeText).toHaveBeenCalledExactlyOnceWith("a", "![[x.png]]\n![[y.png]]");
  });

  it("inserts the link nowhere when the node was deleted while saving, and keeps the file", async () => {
    const done = insertion.insertPasted("b", [image("x.png", "image/png")], AT, SESSION);
    await settle();
    map = withoutBranch(MAP, "b");
    await resolveSave(0, "![[x.png]]");
    await done;

    expect(saveAttachment).toHaveBeenCalledTimes(1);
    expect(insertIntoDraft).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("inserts the link nowhere when the map was reloaded or closed while saving, and keeps the file", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT, SESSION);
    await settle();
    epoch = 2;
    await resolveSave(0, "![[x.png]]");
    await done;

    expect(saveAttachment).toHaveBeenCalledTimes(1);
    expect(insertIntoDraft).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("checks the map only after the last save, so a reload between two saves still blocks the insert", async () => {
    const done = insertion.insertPasted("a", [image("one.png", "image/png"), image("two.png", "image/png")], AT, SESSION);
    await resolveSave(0, "![[one.png]]");
    epoch = 2;
    await resolveSave(1, "![[two.png]]");
    await done;

    expect(insertIntoDraft).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("does nothing when the host cannot save attachments", async () => {
    insertion = createInsertion({ notify });

    await insertion.insertPasted("a", [image("x.png", "image/png")], AT, SESSION);

    expect(insertIntoDraft).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("ImageInsertion.insertFromMenu", () => {
  const DEVICE_FILE: AttachmentFile = { name: "photo.png", extension: "png", data: new ArrayBuffer(4) };
  let pendingVaultPick: Deferred<string | null>;
  let pendingDevicePick: Deferred<AttachmentFile | null>;

  beforeEach(() => {
    pendingVaultPick = deferred();
    pendingDevicePick = deferred();
    insertion = createInsertion({
      saveAttachment,
      pickVaultImage: () => pendingVaultPick.promise,
      pickDeviceImage: () => pendingDevicePick.promise,
      notify,
    });
  });

  it("appends the vault link at the end of the node text as one edit, without saving a copy", async () => {
    const done = insertion.insertFromMenu("a", "vault");
    pendingVaultPick.resolve("![[Photos/cat.png]]");
    await done;

    expect(appendToNodeText).toHaveBeenCalledExactlyOnceWith("a", "![[Photos/cat.png]]");
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(insertIntoDraft).not.toHaveBeenCalled();
  });

  it("changes nothing when the vault chooser is closed without a choice", async () => {
    const done = insertion.insertFromMenu("a", "vault");
    pendingVaultPick.resolve(null);
    await done;

    expect(appendToNodeText).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("changes nothing when the device chooser is closed without a choice and saves nothing", async () => {
    const done = insertion.insertFromMenu("a", "device");
    pendingDevicePick.resolve(null);
    await done;

    expect(saveAttachment).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("saves the chosen device file under its own name and appends the returned link", async () => {
    const done = insertion.insertFromMenu("a", "device");
    pendingDevicePick.resolve(DEVICE_FILE);
    await resolveSave(0, "![[photo.png]]");
    await done;

    expect(savedFiles).toEqual([DEVICE_FILE]);
    expect(appendToNodeText).toHaveBeenCalledExactlyOnceWith("a", "![[photo.png]]");
  });

  it("saves nothing when the node was deleted while the device chooser was open", async () => {
    const done = insertion.insertFromMenu("b", "device");
    map = withoutBranch(MAP, "b");
    pendingDevicePick.resolve(DEVICE_FILE);
    await done;

    expect(saveAttachment).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("saves nothing when the map was reloaded while the device chooser was open", async () => {
    const done = insertion.insertFromMenu("a", "device");
    epoch = 2;
    pendingDevicePick.resolve(DEVICE_FILE);
    await done;

    expect(saveAttachment).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("appends nothing when the map was reloaded while the vault chooser was open", async () => {
    const done = insertion.insertFromMenu("a", "vault");
    epoch = 2;
    pendingVaultPick.resolve("![[Photos/cat.png]]");
    await done;

    expect(appendToNodeText).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("keeps the saved file and appends nothing when the node was deleted while saving", async () => {
    const done = insertion.insertFromMenu("b", "device");
    pendingDevicePick.resolve(DEVICE_FILE);
    await settle();
    map = withoutBranch(MAP, "b");
    await resolveSave(0, "![[photo.png]]");
    await done;

    expect(saveAttachment).toHaveBeenCalledTimes(1);
    expect(appendToNodeText).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("![[photo.png]]"));
  });

  it("keeps the saved file and appends nothing when the map was reloaded while saving", async () => {
    const done = insertion.insertFromMenu("a", "device");
    pendingDevicePick.resolve(DEVICE_FILE);
    await settle();
    epoch = 2;
    await resolveSave(0, "![[photo.png]]");
    await done;

    expect(saveAttachment).toHaveBeenCalledTimes(1);
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("shows the reason and leaves the map alone when the device file cannot be saved", async () => {
    const done = insertion.insertFromMenu("a", "device");
    pendingDevicePick.resolve(DEVICE_FILE);
    await settle();
    pendingSaves[0]?.reject(new Error("disk full"));
    await done;

    expect(notify).toHaveBeenCalledExactlyOnceWith(`${SAVE_FAILED}: disk full`);
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("shows the reason when the chooser itself fails", async () => {
    insertion = createInsertion({ pickVaultImage: () => Promise.reject(new Error("no vault")), notify });

    await insertion.insertFromMenu("a", "vault");

    expect(notify).toHaveBeenCalledExactlyOnceWith(`${SAVE_FAILED}: no vault`);
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("does nothing when the host has no chooser for the source", async () => {
    insertion = createInsertion({ saveAttachment, notify });

    await insertion.insertFromMenu("a", "vault");
    await insertion.insertFromMenu("a", "device");

    expect(saveAttachment).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
  });
});
