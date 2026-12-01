import { beforeEach, describe, expect, it, vi } from "vitest";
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
const SAVE_FAILED = "Could not save the image";

let epoch: number;
let map: MindMap;
let editing: { nodeId: NodeId; draft: string } | null;
let pendingSaves: Deferred<string>[];
let savedFiles: AttachmentFile[];
let saveAttachment: Mock<(file: AttachmentFile) => Promise<string>>;
let notify: Mock<(message: string) => void>;
let insertIntoDraft: Mock<(nodeId: NodeId, text: string, at: TextRange) => boolean>;
let appendToNodeText: Mock<(nodeId: NodeId, line: string) => void>;
let insertion: ImageInsertion;

function createInsertion(host: { saveAttachment?: (file: AttachmentFile) => Promise<string>; notify: (message: string) => void }): ImageInsertion {
  return new ImageInsertion({
    host,
    mapEpoch: () => epoch,
    getMap: () => map,
    isEditing: (nodeId) => editing?.nodeId === nodeId,
    insertIntoDraft,
    appendToNodeText,
    labels: { saveFailed: SAVE_FAILED },
  });
}

beforeEach(() => {
  epoch = 1;
  map = MAP;
  editing = { nodeId: "a", draft: "A" };
  pendingSaves = [];
  savedFiles = [];
  saveAttachment = vi.fn((file: AttachmentFile) => {
    savedFiles.push(file);
    const save = deferred<string>();
    pendingSaves.push(save);
    return save.promise;
  });
  notify = vi.fn();
  insertIntoDraft = vi.fn((nodeId: NodeId, text: string, at: TextRange) => {
    if (editing?.nodeId !== nodeId) return false;
    editing.draft = editing.draft.slice(0, at.start) + text + editing.draft.slice(at.end);
    return true;
  });
  appendToNodeText = vi.fn();
  insertion = createInsertion({ saveAttachment, notify });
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
    const done = insertion.insertPasted("a", [image("", "image/png", 3)], AT);
    await resolveSave(0, "![[Pasted image.png]]");
    await done;

    expect(savedFiles).toHaveLength(1);
    expect(savedFiles[0]?.name).toBeNull();
    expect(savedFiles[0]?.extension).toBe("png");
    expect(savedFiles[0]?.data.byteLength).toBe(3);
  });

  it("puts the link into the draft at the cursor position of the paste", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT);
    await resolveSave(0, "![[x.png]]");
    await done;

    expect(insertIntoDraft).toHaveBeenCalledExactlyOnceWith("a", "![[x.png]]", AT);
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("saves every image in clipboard order and inserts one link per line in that order", async () => {
    const done = insertion.insertPasted("a", [image("one.png", "image/png"), image("two.jpg", "image/jpeg")], AT);
    await resolveSave(0, "![[one.png]]");
    expect(savedFiles.map((file) => file.extension)).toEqual(["png", "jpg"]);
    await resolveSave(1, "![[two.jpg]]");
    await done;

    expect(insertIntoDraft).toHaveBeenCalledExactlyOnceWith("a", "![[one.png]]\n![[two.jpg]]", AT);
  });

  it("shows the reason when saving fails and leaves the text alone", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT);
    await settle();
    pendingSaves[0]?.reject(new Error("disk full"));
    await done;

    expect(notify).toHaveBeenCalledExactlyOnceWith(`${SAVE_FAILED}: disk full`);
    expect(insertIntoDraft).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
    expect(editing?.draft).toBe("A");
  });

  it("inserts nothing when a later image fails, keeping the files already saved", async () => {
    const done = insertion.insertPasted("a", [image("one.png", "image/png"), image("two.png", "image/png")], AT);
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

    await insertion.insertPasted("a", [unreadable], AT);

    expect(saveAttachment).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledExactlyOnceWith(`${SAVE_FAILED}: gone`);
  });

  it("appends the link to the end of the node text when the input ended before the save finished", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT);
    await settle();
    editing = null;
    await resolveSave(0, "![[x.png]]");
    await done;

    expect(appendToNodeText).toHaveBeenCalledExactlyOnceWith("a", "![[x.png]]");
    expect(insertIntoDraft).not.toHaveBeenCalledWith("a", expect.anything(), expect.anything());
  });

  it("appends to its own node and leaves the draft of another node being edited untouched", async () => {
    const done = insertion.insertPasted("a", [image("x.png", "image/png"), image("y.png", "image/png")], AT);
    await settle();
    editing = { nodeId: "b", draft: "B draft" };
    await resolveSave(0, "![[x.png]]");
    await resolveSave(1, "![[y.png]]");
    await done;

    expect(editing.draft).toBe("B draft");
    expect(appendToNodeText).toHaveBeenCalledExactlyOnceWith("a", "![[x.png]]\n![[y.png]]");
  });

  it("inserts the link nowhere when the node was deleted while saving, and keeps the file", async () => {
    const done = insertion.insertPasted("b", [image("x.png", "image/png")], AT);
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
    const done = insertion.insertPasted("a", [image("x.png", "image/png")], AT);
    await settle();
    epoch = 2;
    await resolveSave(0, "![[x.png]]");
    await done;

    expect(saveAttachment).toHaveBeenCalledTimes(1);
    expect(insertIntoDraft).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("checks the map only after the last save, so a reload between two saves still blocks the insert", async () => {
    const done = insertion.insertPasted("a", [image("one.png", "image/png"), image("two.png", "image/png")], AT);
    await resolveSave(0, "![[one.png]]");
    epoch = 2;
    await resolveSave(1, "![[two.png]]");
    await done;

    expect(insertIntoDraft).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
  });

  it("does nothing when the host cannot save attachments", async () => {
    insertion = createInsertion({ notify });

    await insertion.insertPasted("a", [image("x.png", "image/png")], AT);

    expect(insertIntoDraft).not.toHaveBeenCalled();
    expect(appendToNodeText).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
