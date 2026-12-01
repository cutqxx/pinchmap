// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { buildMindMap, getNode } from "../model";
import type { MindMap } from "../model";
import { MapEditor } from "./mapEditor";
import type { MapHost } from "./mapEditor";
import type { AttachmentFile } from "./imageInsertion";
import type { PastedImage } from "./imagePaste";

class FakeResizeObserver {
  observe(): void {}
  disconnect(): void {}
}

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

const SAMPLE = buildMindMap([
  { id: "r1", text: "Root", parentId: null },
  { id: "a", text: "Hello world", parentId: "r1" },
  { id: "b", text: "B", parentId: "r1" },
]);

interface FakeHost extends MapHost {
  onMapChanged: Mock<() => void>;
  notify: Mock<(message: string) => void>;
  saveAttachment?: Mock<(file: AttachmentFile) => Promise<string>>;
}

let container: HTMLElement;
let editor: MapEditor;
let host: FakeHost;
let pendingFrames: (() => void)[];
let pendingSaves: Deferred<string>[];

function createEditor(withAttachments: boolean, saveFailedLabel?: string): void {
  host = {
    onMapChanged: vi.fn(),
    onTextEditEnded: vi.fn(),
    showMenu: vi.fn(),
    notify: vi.fn(),
  };
  if (withAttachments) {
    host.saveAttachment = vi.fn(() => {
      const save = deferred<string>();
      pendingSaves.push(save);
      return save.promise;
    });
  }
  editor = new MapEditor({
    container,
    host,
    requestFrame: (callback) => pendingFrames.push(callback),
    attachmentSaveFailedLabel: saveFailedLabel,
  });
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  container = document.createElement("div");
  document.body.appendChild(container);
  pendingFrames = [];
  pendingSaves = [];
  createEditor(true);
});

afterEach(() => {
  editor.destroy();
  container.remove();
  vi.unstubAllGlobals();
});

function flushFrames(): void {
  while (pendingFrames.length > 0) pendingFrames.shift()?.();
}

function openMap(map: MindMap): void {
  editor.loadMap(map);
  flushFrames();
}

function textarea(): HTMLTextAreaElement {
  const element = container.querySelector("textarea");
  if (element === null) throw new Error("no text input is open");
  return element;
}

function canvas(): HTMLElement {
  const element = container.querySelector<HTMLElement>(".pinchmap-canvas");
  if (element === null) throw new Error("canvas not rendered");
  return element;
}

function image(name: string, type: string): PastedImage {
  return { name, type, arrayBuffer: () => Promise.resolve(new ArrayBuffer(2)) };
}

function paste(options: { files?: PastedImage[]; text?: string }, cursor?: number): Event {
  const input = textarea();
  if (cursor !== undefined) input.setSelectionRange(cursor, cursor);
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { files: options.files ?? [], items: [], getData: (type: string) => (type === "text/plain" ? (options.text ?? "") : "") },
  });
  input.dispatchEvent(event);
  return event;
}

function pressEscape(): void {
  textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  flushFrames();
}

/** Lets every queued promise callback run: a macrotask runs only after the microtask queue is empty. */
async function settle(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

async function finishSave(index: number, link: string): Promise<void> {
  await settle();
  pendingSaves[index]?.resolve(link);
  await settle();
  flushFrames();
}

function textOf(id: string): string {
  return getNode(editor.getMap(), id).text;
}

describe("MapEditor pasting an image while typing", () => {
  it("takes over the paste and puts the link on its own line at the cursor", async () => {
    openMap(SAMPLE);
    editor.beginEditingNode("a");

    const event = paste({ files: [image("", "image/png")] }, 5);
    await finishSave(0, "![[Pasted image 20261201120000.png]]");

    expect(event.defaultPrevented).toBe(true);
    expect(textarea().value).toBe("Hello\n![[Pasted image 20261201120000.png]]\n world");
    expect(textarea().selectionStart).toBe("Hello\n![[Pasted image 20261201120000.png]]\n".length);
  });

  it("saves each pasted image and inserts the links in clipboard order, one per line", async () => {
    openMap(SAMPLE);
    editor.beginEditingNode("b");

    paste({ files: [image("one.png", "image/png"), image("two.webp", "image/webp")] }, 1);
    await finishSave(0, "![[one.png]]");
    await finishSave(1, "![[two.webp]]");
    pressEscape();

    expect(host.saveAttachment).toHaveBeenCalledTimes(2);
    expect(textOf("b")).toBe("B\n![[one.png]]\n![[two.webp]]");
  });

  it("leaves a clipboard without images to the normal text paste", () => {
    openMap(SAMPLE);
    editor.beginEditingNode("a");

    const event = paste({ text: "plain words" });

    expect(event.defaultPrevented).toBe(false);
    expect(host.saveAttachment).not.toHaveBeenCalled();
  });

  it("leaves an image that comes with text to the normal text paste", () => {
    openMap(SAMPLE);
    editor.beginEditingNode("a");

    const event = paste({ files: [image("x.png", "image/png")], text: "alt text" });

    expect(event.defaultPrevented).toBe(false);
    expect(host.saveAttachment).not.toHaveBeenCalled();
  });

  it("neither saves nor links a pasted file that is not an image", () => {
    openMap(SAMPLE);
    editor.beginEditingNode("a");

    const event = paste({ files: [image("report.pdf", "application/pdf")] });

    expect(event.defaultPrevented).toBe(false);
    expect(host.saveAttachment).not.toHaveBeenCalled();
  });

  it("does not take over the paste when the host cannot save attachments", () => {
    editor.destroy();
    createEditor(false);
    openMap(SAMPLE);
    editor.beginEditingNode("a");

    const event = paste({ files: [image("x.png", "image/png")] });

    expect(event.defaultPrevented).toBe(false);
  });

  it("shows the reason when the save fails and leaves the node text unchanged", async () => {
    editor.destroy();
    createEditor(true, "Не удалось сохранить картинку");
    openMap(SAMPLE);
    editor.beginEditingNode("a");

    paste({ files: [image("x.png", "image/png")] }, 11);
    await settle();
    pendingSaves[0]?.reject(new Error("read-only"));
    await settle();
    pressEscape();

    expect(host.notify).toHaveBeenCalledExactlyOnceWith("Не удалось сохранить картинку: read-only");
    expect(textOf("a")).toBe("Hello world");
  });

  it("appends the link as a new last line in one undo step when the input ended first", async () => {
    openMap(SAMPLE);
    editor.beginEditingNode("a");
    paste({ files: [image("x.png", "image/png")] }, 5);
    textarea().value = "Hello there";
    textarea().dispatchEvent(new Event("input", { bubbles: true }));
    pressEscape();

    await finishSave(0, "![[x.png]]");

    expect(textOf("a")).toBe("Hello there\n![[x.png]]");
    editor.undo();
    expect(textOf("a")).toBe("Hello there");
  });

  it("appends to the pasted-into node and leaves the input of another node alone", async () => {
    openMap(SAMPLE);
    editor.beginEditingNode("a");
    paste({ files: [image("x.png", "image/png")] }, 11);
    pressEscape();
    editor.beginEditingNode("b");

    await finishSave(0, "![[x.png]]");

    expect(textarea().value).toBe("B");
    expect(textOf("a")).toBe("Hello world\n![[x.png]]");
    expect(textOf("b")).toBe("B");
  });

  // Wiring check: ImageInsertion's own target check is proven in imageInsertion.test.ts;
  // here NodeEdits would also refuse a missing node, so this only shows nothing lands end to end.
  it("ends up with no link anywhere and one saved file when the node is deleted before the save finishes", async () => {
    openMap(SAMPLE);
    editor.beginEditingNode("b");
    paste({ files: [image("x.png", "image/png")] }, 1);
    pressEscape();
    canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    flushFrames();
    const mapAfterDelete = editor.getMap();

    await finishSave(0, "![[x.png]]");

    expect(mapAfterDelete.nodes.has("b")).toBe(false);
    expect(editor.getMap()).toBe(mapAfterDelete);
    expect(host.saveAttachment).toHaveBeenCalledTimes(1);
  });

  it("inserts the link nowhere when the map is reloaded before the save finishes", async () => {
    openMap(SAMPLE);
    editor.beginEditingNode("a");
    paste({ files: [image("x.png", "image/png")] }, 11);
    editor.reloadMap(SAMPLE);
    flushFrames();
    host.onMapChanged.mockClear();

    await finishSave(0, "![[x.png]]");

    expect(editor.getMap()).toBe(SAMPLE);
    expect(host.onMapChanged).not.toHaveBeenCalled();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("inserts the link nowhere when the view is closed before the save finishes", async () => {
    openMap(SAMPLE);
    editor.beginEditingNode("a");
    paste({ files: [image("x.png", "image/png")] }, 11);
    editor.destroy();
    host.onMapChanged.mockClear();

    await finishSave(0, "![[x.png]]");

    expect(textOf("a")).toBe("Hello world");
    expect(host.onMapChanged).not.toHaveBeenCalled();
  });

  it("drops the pasted link with the rest of the input when the input is undone, keeping the saved file", async () => {
    openMap(SAMPLE);
    editor.beginEditingNode("a");
    paste({ files: [image("x.png", "image/png")] }, 11);
    await finishSave(0, "![[x.png]]");
    expect(textarea().value).toBe("Hello world\n![[x.png]]");

    editor.undo();
    flushFrames();

    expect(textOf("a")).toBe("Hello world");
    expect(host.saveAttachment).toHaveBeenCalledTimes(1);
  });
});

function pressTab(): void {
  textarea().dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
  flushFrames();
}

function type(text: string): void {
  textarea().value = text;
  textarea().dispatchEvent(new Event("input", { bubbles: true }));
}

/** The id of the one node on screen that is not in the sample map. */
function newNodeId(): string {
  const ids = [...container.querySelectorAll<HTMLElement>(".pinchmap-node")].map((element) => element.dataset.nodeId ?? "");
  const created = ids.filter((id) => !SAMPLE.nodes.has(id));
  if (created.length !== 1) throw new Error(`expected one new node, found ${created.length}`);
  return created[0] ?? "";
}

describe("MapEditor image link landing while a new node is being typed", () => {
  /** Pastes into "a", ends its input with Tab and leaves the new child of "a" open for typing. */
  function pasteIntoAThenOpenNewChild(): string {
    openMap(SAMPLE);
    editor.beginEditingNode("a");
    paste({ files: [image("x.png", "image/png")] }, 11);
    pressTab();
    return newNodeId();
  }

  it("keeps the link of the other node when the new node is left empty and dropped", async () => {
    const newId = pasteIntoAThenOpenNewChild();

    await finishSave(0, "![[x.png]]");
    pressEscape();

    expect(editor.getMap().nodes.has(newId)).toBe(false);
    expect(textOf("a")).toBe("Hello world\n![[x.png]]");
  });

  it("saves the link of the other node while the new node is still open", async () => {
    pasteIntoAThenOpenNewChild();
    host.onMapChanged.mockClear();

    await finishSave(0, "![[x.png]]");

    expect(host.onMapChanged).toHaveBeenCalledTimes(1);
    expect(textOf("a")).toBe("Hello world\n![[x.png]]");
  });

  it("undoes the typed new node and the link of the other node as two separate steps", async () => {
    const newId = pasteIntoAThenOpenNewChild();

    await finishSave(0, "![[x.png]]");
    type("New");
    pressEscape();
    expect(textOf(newId)).toBe("New");

    editor.undo();
    expect(editor.getMap().nodes.has(newId)).toBe(false);
    expect(textOf("a")).toBe("Hello world\n![[x.png]]");

    editor.undo();
    expect(textOf("a")).toBe("Hello world");
  });

  it("keeps a new node whose only content is an image still being saved when its input ends", async () => {
    openMap(SAMPLE);
    editor.beginEditingNode("a");
    pressTab();
    const newId = newNodeId();
    paste({ files: [image("x.png", "image/png")] });
    pressEscape();

    await finishSave(0, "![[x.png]]");

    expect(textOf(newId)).toBe("![[x.png]]");
    editor.undo();
    expect(textOf(newId)).toBe("");
    editor.undo();
    expect(editor.getMap().nodes.has(newId)).toBe(false);
  });
});

describe("MapEditor image link landing in a later input of the same node", () => {
  it("adds the link at the end of the node and of the new draft, not at the old cursor", async () => {
    openMap(SAMPLE);
    editor.beginEditingNode("a");
    paste({ files: [image("x.png", "image/png")] }, 5);
    pressEscape();
    editor.beginEditingNode("a");
    type("Hello brave world");

    await finishSave(0, "![[x.png]]");

    expect(textarea().value).toBe("Hello brave world\n![[x.png]]");
    pressEscape();
    expect(textOf("a")).toBe("Hello brave world\n![[x.png]]");
  });

  it("makes the late link its own undo step", async () => {
    openMap(SAMPLE);
    editor.beginEditingNode("a");
    paste({ files: [image("x.png", "image/png")] }, 5);
    pressEscape();
    editor.beginEditingNode("a");

    await finishSave(0, "![[x.png]]");
    pressEscape();
    expect(textOf("a")).toBe("Hello world\n![[x.png]]");

    editor.undo();
    expect(textOf("a")).toBe("Hello world");
  });
});
