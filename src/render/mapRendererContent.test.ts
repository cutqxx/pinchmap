// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { computeLayout } from "../layout";
import type { LayoutResult, Size } from "../layout";
import { buildMindMap, withCollapsed, withColor, withManualPosition, withNodeText } from "../model";
import type { MindMap, NodeEntry } from "../model";
import { MapRenderer } from "./mapRenderer";
import type { RenderNodeContent, RenderUi } from "./index";

interface PendingRender {
  readonly el: HTMLElement;
  readonly text: string;
  readonly key: string;
  resolve(): void;
  reject(error: Error): void;
}

const PLAIN_SIZE: Size = { width: 80, height: 30 };
const RICH_SIZE: Size = { width: 200, height: 120 };

const ENTRIES: readonly NodeEntry[] = [
  { id: "r", text: "Root", parentId: null },
  { id: "a", text: "See [[Note]]", parentId: "r" },
  { id: "a1", text: "Child", parentId: "a" },
  { id: "b", text: "**B**", parentId: "r" },
];
const MAP = buildMindMap(ENTRIES);
const NO_UI: RenderUi = { editing: null, selectedIds: new Set<string>() };

let container: HTMLElement;
let pendingRenders: PendingRender[];
let render: Mock<RenderNodeContent>;
let onContentChanged: Mock<() => void>;
let renderer: MapRenderer;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  pendingRenders = [];
  render = vi.fn<RenderNodeContent>(
    (el, text, key) =>
      new Promise<void>((resolve, reject) => pendingRenders.push({ el, text, key, resolve, reject })),
  );
  onContentChanged = vi.fn();
  renderer = new MapRenderer(container, { renderNodeContent: render, onContentChanged });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  renderer.destroy();
  container.remove();
  vi.restoreAllMocks();
});

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Fills the render target like Obsidian would: a paragraph with a link to the text. */
async function finishRender(key: string): Promise<void> {
  const pending = [...pendingRenders].reverse().find((candidate) => candidate.key === key);
  if (pending === undefined) throw new Error(`no render for ${key}`);
  const doc = pending.el.ownerDocument;
  const paragraph = pending.el.appendChild(doc.createElement("p"));
  const link = paragraph.appendChild(doc.createElement("a"));
  link.className = "internal-link";
  link.setAttribute("href", "Note");
  link.textContent = pending.text;
  pending.resolve();
  await settle();
}

async function finishAllRenders(): Promise<void> {
  const keys = new Set(pendingRenders.map((pending) => pending.key));
  for (const key of keys) await finishRender(key);
}

function nodeElement(id: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`.pinchmap-node[data-node-id="${id}"]`);
  if (element === null) throw new Error(`node element ${id} not rendered`);
  return element;
}

function textElementOf(id: string): HTMLElement {
  const element = nodeElement(id).firstElementChild;
  if (!(element instanceof HTMLElement)) throw new Error(`no text element in ${id}`);
  return element;
}

function renderCountFor(key: string): number {
  return render.mock.calls.filter((call) => call[2] === key).length;
}

/** Rendered nodes become larger than plain ones, as a rendered paragraph would. */
function stubNodeSizes(map: MindMap): void {
  for (const id of map.nodes.keys()) {
    const element = nodeElement(id);
    const sizeOf = (): Size =>
      element.querySelector(".pinchmap-node-content") === null ? PLAIN_SIZE : RICH_SIZE;
    Object.defineProperty(element, "offsetWidth", { configurable: true, get: () => sizeOf().width });
    Object.defineProperty(element, "offsetHeight", { configurable: true, get: () => sizeOf().height });
  }
}

function frame(map: MindMap, ui: RenderUi = NO_UI): LayoutResult {
  renderer.syncContent(map, ui);
  const layout = computeLayout(map, renderer.measure());
  renderer.place(map, layout);
  return layout;
}

function withState(id: string, edit: (entry: NodeEntry) => NodeEntry): MindMap {
  return buildMindMap(ENTRIES.map((entry) => (entry.id === id ? edit(entry) : entry)));
}

describe("MapRenderer node content rendering", () => {
  it("renders the text of every node through the injected function", () => {
    frame(MAP);

    expect(render.mock.calls.map((call) => [call[2], call[1]])).toEqual([
      ["r", "Root"],
      ["a", "See [[Note]]"],
      ["a1", "Child"],
      ["b", "**B**"],
    ]);
  });

  it("puts the text into a div that stays the first child of the node", () => {
    frame(MAP);

    const textElement = nodeElement("a").firstElementChild;
    expect(textElement?.tagName).toBe("DIV");
    expect(textElement?.classList.contains("pinchmap-node-text")).toBe(true);
  });

  it("shows the rendered content once the render finishes", async () => {
    frame(MAP);

    await finishRender("a");

    expect(textElementOf("a").querySelector(".pinchmap-node-content a")?.textContent).toBe("See [[Note]]");
  });

  it("does not render again when only the selection changes", async () => {
    frame(MAP);
    await finishAllRenders();

    frame(MAP, { editing: null, selectedIds: new Set(["a"]) });
    frame(MAP, { editing: null, selectedIds: new Set(["a", "b"]) });

    expect(render).toHaveBeenCalledTimes(4);
  });

  it("does not render again when a node is moved", async () => {
    frame(MAP);
    await finishAllRenders();

    frame(withState("a", (entry) => ({ ...entry, state: withManualPosition(entry.state, { x: 40, y: 90 }) })));

    expect(render).toHaveBeenCalledTimes(4);
  });

  it("does not render again when a node is collapsed or its color changes", async () => {
    frame(MAP);
    await finishAllRenders();

    frame(withState("a", (entry) => ({ ...entry, state: withCollapsed(entry.state, true) })));
    frame(withState("a", (entry) => ({ ...entry, state: withColor(entry.state, "red") })));

    expect(render).toHaveBeenCalledTimes(4);
  });

  it("renders only the node whose text changed", async () => {
    frame(MAP);
    await finishAllRenders();

    frame(withNodeText(MAP, "b", "**Bold B**"));

    expect(render).toHaveBeenCalledTimes(5);
    expect(renderCountFor("b")).toBe(2);
    expect(renderCountFor("a")).toBe(1);
  });

  it("measures the node again when its render finishes and lays out without overlaps", async () => {
    frame(MAP);
    stubNodeSizes(MAP);
    frame(MAP);

    await finishRender("a");
    const sizes = renderer.measure();
    const layout = computeLayout(MAP, sizes);

    expect(onContentChanged).toHaveBeenCalledTimes(1);
    expect(sizes.get("a")).toEqual(RICH_SIZE);
    expect(sizes.get("b")).toEqual(PLAIN_SIZE);
    const aTop = layout.positions.get("a")?.y ?? Number.NaN;
    const bTop = layout.positions.get("b")?.y ?? Number.NaN;
    expect(bTop >= aTop + RICH_SIZE.height || aTop >= bTop + PLAIN_SIZE.height).toBe(true);
  });

  it("signals a content change for every finished render", async () => {
    frame(MAP);

    await finishAllRenders();

    expect(onContentChanged).toHaveBeenCalledTimes(4);
  });

  it("shows the result for the new text when the text changes before the old render finishes", async () => {
    frame(MAP);
    const oldRender = pendingRenders.find((pending) => pending.key === "b");
    frame(withNodeText(MAP, "b", "Newer"));

    await finishRender("b");
    oldRender?.resolve();
    await settle();

    expect(textElementOf("b").textContent).toBe("Newer");
  });

  it("shows plain text for a node whose render fails and renders the others", async () => {
    frame(MAP);

    pendingRenders.find((pending) => pending.key === "b")?.reject(new Error("broken"));
    await finishRender("a");

    expect(textElementOf("b").textContent).toBe("**B**");
    expect(textElementOf("b").querySelector(".pinchmap-node-content")).toBeNull();
    expect(textElementOf("a").querySelector(".pinchmap-node-content")).not.toBeNull();
  });

  it("shows the raw Markdown while editing and the rendered content after editing", async () => {
    frame(MAP);
    await finishRender("a");

    frame(MAP, { editing: { nodeId: "a", draftText: "See [[Other]]" }, selectedIds: new Set(["a"]) });
    const whileEditing = textElementOf("a").innerHTML;
    const edited = withNodeText(MAP, "a", "See [[Other]]");
    frame(edited);
    await finishRender("a");

    expect(whileEditing).toBe("See [[Other]]");
    expect(textElementOf("a").querySelector(".pinchmap-node-content a")?.textContent).toBe("See [[Other]]");
  });

  it("does not render while the node is being edited", async () => {
    frame(MAP);
    await finishAllRenders();

    frame(MAP, { editing: { nodeId: "a", draftText: "draft" }, selectedIds: new Set(["a"]) });
    frame(MAP, { editing: { nodeId: "a", draftText: "draft more" }, selectedIds: new Set(["a"]) });

    expect(render).toHaveBeenCalledTimes(4);
  });

  it("re-measures the node when an image inside it finishes loading", async () => {
    frame(MAP);
    await finishRender("a");
    onContentChanged.mockClear();

    const image = textElementOf("a").appendChild(document.createElement("img"));
    image.dispatchEvent(new Event("load"));

    expect(onContentChanged).toHaveBeenCalledTimes(1);
  });

  it("drops the render of a node that was removed", async () => {
    frame(MAP);
    const withoutB = buildMindMap(ENTRIES.filter((entry) => entry.id !== "b"));
    frame(withoutB);

    await finishRender("b");

    expect(onContentChanged).not.toHaveBeenCalled();
  });
});

describe("MapRenderer clicks on rendered links", () => {
  for (const type of ["click", "auxclick"]) {
    it(`keeps a ${type} on a link inside a node from navigating or reaching the container`, async () => {
      frame(MAP);
      await finishRender("a");
      const reachedContainer = vi.fn();
      container.addEventListener(type, reachedContainer);
      const link = textElementOf("a").querySelector("a");
      if (link === null) throw new Error("no rendered link");

      const event = new MouseEvent(type, { bubbles: true, cancelable: true });
      link.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(reachedContainer).not.toHaveBeenCalled();
    });
  }
});

describe("stylesheet for rendered links and tags", () => {
  it("makes them inert to pointers and to the iOS link menu", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("styles.css", "utf8");
    const rule = /\.pinchmap-node-content a,\s*\.pinchmap-node-content \.tag\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";

    expect(rule).toMatch(/pointer-events:\s*none/);
    expect(rule).toMatch(/-webkit-touch-callout:\s*none/);
  });
});

describe("MapRenderer without a render function", () => {
  it("shows the node text as plain text and never renders", () => {
    const plainContainer = document.createElement("div");
    const plainRenderer = new MapRenderer(plainContainer);

    plainRenderer.syncContent(MAP, NO_UI);

    const textElement = plainContainer.querySelector('.pinchmap-node[data-node-id="b"]')?.firstElementChild;
    expect(textElement?.textContent).toBe("**B**");
    expect(textElement?.children).toHaveLength(0);
    plainRenderer.destroy();
  });
});
