// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { computeLayout } from "../layout";
import type { Size } from "../layout";
import { buildMindMap } from "../model";
import type { MindMap, NodeEntry } from "../model";
import { MapRenderer } from "./mapRenderer";
import type { RenderNodeContent, RenderUi } from "./index";

const ENTRIES: readonly NodeEntry[] = [
  { id: "r", text: "Root", parentId: null },
  { id: "a", text: "![[pic.png]]", parentId: "r" },
  { id: "b", text: "Sibling", parentId: "r" },
];
const MAP = buildMindMap(ENTRIES);
const NO_UI: RenderUi = { editing: null, selectedIds: new Set<string>() };
const TEXT_ONLY: Size = { width: 80, height: 30 };
const WITH_IMAGE: Size = { width: 200, height: 230 };

let container: HTMLElement;
let onContentChanged: Mock<() => void>;
let renderer: MapRenderer;
let imageLoaded: boolean;

/** Renders every node at once; node "a" gets an image like Obsidian's embed markup. */
const render: RenderNodeContent = async (el, text) => {
  const doc = el.ownerDocument;
  if (!text.startsWith("![[")) {
    el.textContent = text;
    return;
  }
  const embed = el.appendChild(doc.createElement("span"));
  embed.className = "internal-embed image-embed";
  embed.setAttribute("src", "pic.png");
  const image = embed.appendChild(doc.createElement("img"));
  image.setAttribute("alt", "pic.png");
};

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  imageLoaded = false;
  onContentChanged = vi.fn();
  renderer = new MapRenderer(container, { renderNodeContent: render, onContentChanged });
});

afterEach(() => {
  renderer.destroy();
  container.remove();
});

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function nodeElement(id: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`.pinchmap-node[data-node-id="${id}"]`);
  if (element === null) throw new Error(`node element ${id} not rendered`);
  return element;
}

function imageOf(id: string): HTMLImageElement {
  const image = nodeElement(id).querySelector("img");
  if (image === null) throw new Error(`no image in ${id}`);
  return image;
}

/** The node grows once its image has loaded, as a real thumbnail would make it. */
function stubNodeSizes(map: MindMap): void {
  for (const id of map.nodes.keys()) {
    const element = nodeElement(id);
    const sizeOf = (): Size => (id === "a" && imageLoaded ? WITH_IMAGE : TEXT_ONLY);
    Object.defineProperty(element, "offsetWidth", { configurable: true, get: () => sizeOf().width });
    Object.defineProperty(element, "offsetHeight", { configurable: true, get: () => sizeOf().height });
  }
}

function frame(map: MindMap): void {
  renderer.syncContent(map, NO_UI);
  renderer.place(map, computeLayout(map, renderer.measure()));
}

async function renderedFrame(): Promise<void> {
  frame(MAP);
  stubNodeSizes(MAP);
  frame(MAP);
  await settle();
  renderer.measure();
  onContentChanged.mockClear();
}

describe("MapRenderer images inside nodes", () => {
  it("measures the node again and lays out without overlaps once its image has loaded", async () => {
    await renderedFrame();

    imageLoaded = true;
    imageOf("a").dispatchEvent(new Event("load"));
    const sizes = renderer.measure();
    const layout = computeLayout(MAP, sizes);

    expect(onContentChanged).toHaveBeenCalledTimes(1);
    expect(sizes.get("a")).toEqual(WITH_IMAGE);
    expect(sizes.get("b")).toEqual(TEXT_ONLY);
    const aTop = layout.positions.get("a")?.y ?? Number.NaN;
    const bTop = layout.positions.get("b")?.y ?? Number.NaN;
    expect(aTop + WITH_IMAGE.height <= bTop || bTop + TEXT_ONLY.height <= aTop).toBe(true);
  });

  it("replaces an image that fails to load with its file name", async () => {
    await renderedFrame();

    imageOf("a").dispatchEvent(new Event("error"));

    const missing = nodeElement("a").querySelector(".pinchmap-image-missing");
    expect(missing?.textContent).toBe("pic.png");
    expect(nodeElement("a").querySelector("img")).toBeNull();
  });

  it("falls back to the alt text for the missing name when the image has no embed wrapper", async () => {
    await renderedFrame();
    const stray = nodeElement("b").querySelector(".pinchmap-node-text")?.appendChild(document.createElement("img"));
    if (stray === undefined) throw new Error("no text element");
    stray.setAttribute("alt", "stray.png");

    stray.dispatchEvent(new Event("error"));

    expect(nodeElement("b").querySelector(".pinchmap-image-missing")?.textContent).toBe("stray.png");
  });

  it("measures the node again after an image failed, and leaves other nodes alone", async () => {
    await renderedFrame();

    imageOf("a").dispatchEvent(new Event("error"));

    expect(onContentChanged).toHaveBeenCalledTimes(1);
    expect(nodeElement("b").querySelector(".pinchmap-image-missing")).toBeNull();
    expect(nodeElement("b").textContent).toContain("Sibling");
  });

  it("ignores an error event from an element that is not an image", async () => {
    await renderedFrame();
    const embed = nodeElement("a").querySelector(".internal-embed");

    embed?.dispatchEvent(new Event("error"));

    expect(onContentChanged).not.toHaveBeenCalled();
    expect(nodeElement("a").querySelector("img")).not.toBeNull();
  });

  it("cancels the browser drag of an image so the node is dragged instead", async () => {
    await renderedFrame();

    const event = new Event("dragstart", { bubbles: true, cancelable: true });
    imageOf("a").dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });
});
