// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildMindMap } from "../model";
import type { MindMap } from "../model";
import { MapRenderer } from "./mapRenderer";

const MAP = buildMindMap([
  { id: "root", text: "Root", parentId: null },
  { id: "linked", text: "See [[Note]]", parentId: "root" },
  { id: "embedded", text: "![[picture.png]]", parentId: "root" },
  { id: "coded", text: "`[[Note]]`", parentId: "root" },
]);

let container: HTMLElement;
let renderer: MapRenderer;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  renderer = new MapRenderer(container);
});

afterEach(() => {
  renderer.destroy();
  container.remove();
});

function sync(map: MindMap, editingId: string | null = null, draftText = ""): void {
  const editing = editingId === null ? null : { nodeId: editingId, draftText };
  renderer.syncContent(map, { editing, selectedIds: new Set<string>() });
}

function nodeElement(id: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`.pinchmap-node[data-node-id="${id}"]`);
  if (element === null) throw new Error(`node ${id} not rendered`);
  return element;
}

function iconsIn(id: string): HTMLElement[] {
  return [...nodeElement(id).querySelectorAll<HTMLElement>(".pinchmap-link-icon")];
}

function stubSize(id: string, width: number, height: number): void {
  Object.defineProperty(nodeElement(id), "offsetWidth", { value: width, configurable: true });
  Object.defineProperty(nodeElement(id), "offsetHeight", { value: height, configurable: true });
}

describe("MapRenderer link icon", () => {
  it("shows a link icon on a node whose text holds a link", () => {
    sync(MAP);

    expect(iconsIn("linked")).toHaveLength(1);
    expect(nodeElement("linked").classList.contains("has-link")).toBe(true);
  });

  it("shows no icon on nodes without links, embeds only or links inside code", () => {
    sync(MAP);

    expect([iconsIn("root"), iconsIn("embedded"), iconsIn("coded")].map((icons) => icons.length)).toEqual([0, 0, 0]);
    expect(nodeElement("root").classList.contains("has-link")).toBe(false);
  });

  it("places the icon right after the text element and hides it from assistive technology", () => {
    sync(MAP);

    const [icon] = iconsIn("linked");
    expect(icon?.previousElementSibling).toBe(nodeElement("linked").firstElementChild);
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    expect(icon?.querySelector("svg")).not.toBeNull();
  });

  it("hides the icon while the node is being edited and brings it back afterwards", () => {
    sync(MAP);

    sync(MAP, "linked", "See [[Note]]");
    expect(iconsIn("linked")).toHaveLength(0);

    sync(MAP);
    expect(iconsIn("linked")).toHaveLength(1);
  });

  it("follows the text when the link is removed or added", () => {
    sync(MAP);

    sync(buildMindMap([{ id: "linked", text: "no more", parentId: null }]));
    expect(iconsIn("linked")).toHaveLength(0);

    sync(buildMindMap([{ id: "linked", text: "https://a.com", parentId: null }]));
    expect(iconsIn("linked")).toHaveLength(1);
  });

  it("does not add a second icon on repeated syncs", () => {
    sync(MAP);
    sync(MAP);
    sync(MAP);

    expect(iconsIn("linked")).toHaveLength(1);
  });

  it("does not make the node measure again when the icon appears", () => {
    sync(MAP, "linked", "See [[Note]]");
    stubSize("linked", 100, 30);
    renderer.measure();

    sync(MAP);
    stubSize("linked", 999, 999);

    expect(renderer.measure().get("linked")).toEqual({ width: 100, height: 30 });
  });

  it("keeps the first child of the node as the text element", () => {
    sync(MAP);

    expect(nodeElement("linked").firstElementChild?.classList.contains("pinchmap-node-text")).toBe(true);
  });
});
