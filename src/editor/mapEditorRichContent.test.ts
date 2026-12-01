// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { buildMindMap } from "../model";
import type { MindMap } from "../model";
import { MapEditor } from "./mapEditor";

class FakeResizeObserver {
  observe(): void {}
  disconnect(): void {}
}

const SAMPLE = buildMindMap([
  { id: "r1", text: "Root", parentId: null },
  { id: "a", text: "See [[Note|the note]] and **more**", parentId: "r1" },
  { id: "b", text: "B", parentId: "r1" },
]);

let container: HTMLElement;
let editor: MapEditor;
let host: { onMapChanged: Mock<() => void>; onTextEditEnded: Mock<() => void>; showMenu: Mock<() => void>; notify: Mock<(message: string) => void> };
let pendingFrames: (() => void)[];
let clock = 0;

/** Renders like Obsidian would for a wiki link: an anchor with the alias as text. */
async function renderAsLink(el: HTMLElement, text: string): Promise<void> {
  const link = el.appendChild(el.ownerDocument.createElement("p")).appendChild(el.ownerDocument.createElement("a"));
  link.className = "internal-link";
  link.setAttribute("href", "Note");
  link.textContent = text.includes("|") ? "the note" : text;
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  container = document.createElement("div");
  document.body.appendChild(container);
  host = { onMapChanged: vi.fn(), onTextEditEnded: vi.fn(), showMenu: vi.fn(), notify: vi.fn() };
  pendingFrames = [];
  editor = new MapEditor({
    container,
    host,
    requestFrame: (callback) => pendingFrames.push(callback),
    renderNodeContent: renderAsLink,
  });
  canvas().setPointerCapture = vi.fn();
});

afterEach(() => {
  editor.destroy();
  container.remove();
  vi.unstubAllGlobals();
});

function canvas(): HTMLElement {
  const element = container.querySelector<HTMLElement>(".pinchmap-canvas");
  if (element === null) throw new Error("canvas not rendered");
  return element;
}

function flushFrames(): void {
  while (pendingFrames.length > 0) pendingFrames.shift()?.();
}

async function openMap(map: MindMap): Promise<void> {
  editor.loadMap(map);
  flushFrames();
  await new Promise((resolve) => setTimeout(resolve, 0));
  flushFrames();
}

function nodeElement(id: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`.pinchmap-node[data-node-id="${id}"]`);
  if (element === null) throw new Error(`node element ${id} not rendered`);
  return element;
}

function linkIn(id: string): HTMLElement {
  const link = nodeElement(id).querySelector<HTMLElement>(".pinchmap-node-content a");
  if (link === null) throw new Error(`no rendered link in ${id}`);
  return link;
}

function pointer(target: Element, type: string, timeStamp: number): void {
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "touch" });
  Object.defineProperty(event, "timeStamp", { value: timeStamp });
  target.dispatchEvent(event);
}

function pressAndRelease(target: Element, at: number): void {
  pointer(target, "pointerdown", at);
  pointer(target, "pointerup", at + 50);
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

function tapOn(target: Element): void {
  clock += 1000;
  pressAndRelease(target, clock);
  flushFrames();
}

function doubleTapOn(target: Element): void {
  clock += 1000;
  pressAndRelease(target, clock);
  pressAndRelease(target, clock + 120);
  flushFrames();
}

function selectedIds(): string[] {
  return [...container.querySelectorAll<HTMLElement>(".pinchmap-node.is-selected")].map(
    (element) => element.getAttribute("data-node-id") ?? "",
  );
}

describe("MapEditor with rendered node content", () => {
  it("selects the node when a link inside it is tapped", async () => {
    await openMap(SAMPLE);

    tapOn(linkIn("a"));

    expect(selectedIds()).toEqual(["a"]);
    expect(editor.isEditingText()).toBe(false);
  });

  it("opens the text input with the raw Markdown on a double tap on a link", async () => {
    await openMap(SAMPLE);

    doubleTapOn(linkIn("a"));

    const input = container.querySelector("textarea");
    expect(input?.value).toBe("See [[Note|the note]] and **more**");
  });

  it("shows the raw Markdown in the hidden text of the node while editing", async () => {
    await openMap(SAMPLE);

    doubleTapOn(linkIn("a"));

    const textElement = nodeElement("a").firstElementChild;
    expect(textElement?.querySelector(".pinchmap-node-content")).toBeNull();
    expect(textElement?.textContent).toBe("See [[Note|the note]] and **more**");
  });
});

describe("MapEditor re-laying out when rendered content changes size", () => {
  interface PendingRender {
    readonly el: HTMLElement;
    readonly key: string;
    resolve(): void;
  }

  const PLAIN_SIZE = { width: 80, height: 30 };
  const GROWN_SIZE = { width: 200, height: 160 };
  const SIBLINGS = buildMindMap([
    { id: "r1", text: "Root", parentId: null },
    { id: "a", text: "![[photo.png]]", parentId: "r1" },
    { id: "b", text: "B", parentId: "r1" },
  ]);

  let pendingRenders: PendingRender[];
  let lateEditor: MapEditor;

  /** A node is plain-sized until the test marks its content as grown (a finished render or a loaded image). */
  function stubNodeSizes(): void {
    const sizeOf = (element: HTMLElement) =>
      element.classList.contains("pinchmap-node") && element.querySelector("[data-grown]") !== null ? GROWN_SIZE : PLAIN_SIZE;
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return sizeOf(this).width;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return sizeOf(this).height;
      },
    });
  }

  beforeEach(() => {
    editor.destroy();
    stubNodeSizes();
    pendingRenders = [];
    lateEditor = new MapEditor({
      container,
      host,
      requestFrame: (callback) => pendingFrames.push(callback),
      renderNodeContent: (el, _text, key) => new Promise<void>((resolve) => pendingRenders.push({ el, key, resolve })),
    });
    editor = lateEditor;
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
    Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
  });

  async function finishRender(key: string, fill: (el: HTMLElement) => void): Promise<void> {
    const pending = pendingRenders.find((candidate) => candidate.key === key);
    if (pending === undefined) throw new Error(`no render for ${key}`);
    fill(pending.el);
    pending.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  function topOf(id: string): number {
    return Number.parseFloat(nodeElement(id).style.top);
  }

  /** Compares the placed boxes with the sizes the nodes have now. */
  function siblingsOverlap(): boolean {
    const aTop = topOf("a");
    const bTop = topOf("b");
    return !(bTop >= aTop + nodeElement("a").offsetHeight || aTop >= bTop + nodeElement("b").offsetHeight);
  }

  function loadSiblings(): void {
    lateEditor.loadMap(SIBLINGS);
    flushFrames();
  }

  it("asks for a frame when a render finishes late and moves the sibling clear of the grown node", async () => {
    loadSiblings();
    pendingFrames.length = 0;

    await finishRender("a", (el) => {
      el.appendChild(document.createElement("p")).dataset.grown = "true";
    });

    expect(pendingFrames.length).toBeGreaterThan(0);
    expect(siblingsOverlap()).toBe(true);
    flushFrames();
    expect(siblingsOverlap()).toBe(false);
  });

  it("asks for a frame when an image inside the content loads late and moves the sibling clear", async () => {
    loadSiblings();
    await finishRender("a", (el) => {
      el.appendChild(document.createElement("img"));
    });
    flushFrames();
    expect(siblingsOverlap()).toBe(false);
    const image = nodeElement("a").querySelector("img");
    if (image === null) throw new Error("no rendered image");

    image.dataset.grown = "true";
    image.dispatchEvent(new Event("load"));

    expect(pendingFrames.length).toBeGreaterThan(0);
    expect(siblingsOverlap()).toBe(true);
    flushFrames();
    expect(siblingsOverlap()).toBe(false);
  });
});
