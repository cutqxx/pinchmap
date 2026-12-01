// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { buildMindMap } from "../model";
import type { MindMap, NodeLink } from "../model";
import { MapEditor } from "./mapEditor";

class FakeResizeObserver {
  observe(): void {}
  disconnect(): void {}
}

const SAMPLE = buildMindMap([
  { id: "r1", text: "Root", parentId: null },
  { id: "one", text: "See [[Note|the note]]", parentId: "r1" },
  { id: "many", text: "[docs](https://e.com/docs) and [[Other#Part]] and https://a.com", parentId: "r1" },
  { id: "plain", text: "No links here", parentId: "r1" },
  { id: "unsafe", text: "[x](javascript:alert(1))", parentId: "r1" },
]);

interface FakeHost {
  onMapChanged: Mock<() => void>;
  onTextEditEnded: Mock<() => void>;
  showMenu: Mock<() => void>;
  notify: Mock<(message: string) => void>;
  openLink: Mock<(link: NodeLink) => void>;
}

type PointerKind = "touch" | "mouse";

let container: HTMLElement;
let editor: MapEditor;
let host: FakeHost;
let pendingFrames: (() => void)[];
let clock = 0;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  container = document.createElement("div");
  document.body.appendChild(container);
  host = { onMapChanged: vi.fn(), onTextEditEnded: vi.fn(), showMenu: vi.fn(), notify: vi.fn(), openLink: vi.fn() };
  pendingFrames = [];
  editor = new MapEditor({
    container,
    host,
    requestFrame: (callback) => pendingFrames.push(callback),
    linkBubbleLabels: { open: "Open link" },
  });
  canvas().setPointerCapture = vi.fn();
  canvas().getBoundingClientRect = () => ({ left: 0, top: 0 }) as DOMRect;
});

afterEach(() => {
  editor.destroy();
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function canvas(): HTMLElement {
  const element = container.querySelector<HTMLElement>(".pinchmap-canvas");
  if (element === null) throw new Error("canvas not rendered");
  return element;
}

function flushFrames(): void {
  while (pendingFrames.length > 0) pendingFrames.shift()?.();
}

function openMap(map: MindMap = SAMPLE): void {
  editor.loadMap(map);
  flushFrames();
}

function nodeElement(id: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`.pinchmap-node[data-node-id="${id}"]`);
  if (element === null) throw new Error(`node element ${id} not rendered`);
  return element;
}

function bubbleElement(): HTMLElement {
  const element = container.querySelector<HTMLElement>(".pinchmap-link-bubble");
  if (element === null) throw new Error("no link bubble in the container");
  return element;
}

function isBubbleOpen(): boolean {
  return !bubbleElement().hidden;
}

function bubbleButtons(): HTMLButtonElement[] {
  return [...bubbleElement().querySelectorAll<HTMLButtonElement>("button")];
}

function selectedIds(): string[] {
  return [...container.querySelectorAll<HTMLElement>(".pinchmap-node.is-selected")].map(
    (element) => element.getAttribute("data-node-id") ?? "",
  );
}

interface PointerOptions {
  kind?: PointerKind;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  button?: number;
}

function fire(target: Element, type: string, at: { x: number; y: number }, time: number, options: PointerOptions = {}): void {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: options.kind ?? "touch",
    isPrimary: true,
    button: options.button ?? 0,
    shiftKey: options.shiftKey ?? false,
    ctrlKey: options.ctrlKey ?? false,
    metaKey: options.metaKey ?? false,
    clientX: at.x,
    clientY: at.y,
  });
  Object.defineProperty(event, "timeStamp", { value: time });
  target.dispatchEvent(event);
}

function tapOn(target: Element, options: PointerOptions = {}): void {
  clock += 1000;
  fire(target, "pointerdown", { x: 100, y: 100 }, clock, options);
  fire(target, "pointerup", { x: 100, y: 100 }, clock + 50, options);
  flushFrames();
}

function doubleTapOn(target: Element): void {
  clock += 1000;
  for (const offset of [0, 120]) {
    fire(target, "pointerdown", { x: 100, y: 100 }, clock + offset);
    fire(target, "pointerup", { x: 100, y: 100 }, clock + offset + 50);
  }
  flushFrames();
}

function dragFrom(target: Element, dx: number, dy: number, options: PointerOptions = {}): void {
  clock += 1000;
  fire(target, "pointerdown", { x: 100, y: 100 }, clock, options);
  fire(target, "pointermove", { x: 100 + dx, y: 100 + dy }, clock + 10, options);
  flushFrames();
  fire(target, "pointerup", { x: 100 + dx, y: 100 + dy }, clock + 100, options);
  flushFrames();
}

function longPressOn(target: Element): void {
  clock += 1000;
  fire(target, "pointerdown", { x: 100, y: 100 }, clock);
  vi.advanceTimersByTime(500);
  fire(target, "pointerup", { x: 100, y: 100 }, clock + 600);
  flushFrames();
}

function rightClickOn(target: Element): void {
  target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
  flushFrames();
}

function pressKey(key: string, init: KeyboardEventInit = {}): void {
  canvas().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  flushFrames();
}

function firstLineOf(button: HTMLElement): string | null {
  return button.querySelector(".pinchmap-link-bubble-label")?.textContent ?? null;
}

function textarea(): HTMLTextAreaElement | null {
  return container.querySelector("textarea");
}

describe("link bubble opening", () => {
  it("selects a node with one link and shows a single open button next to it", () => {
    openMap();

    tapOn(nodeElement("one"));

    expect(selectedIds()).toEqual(["one"]);
    expect(isBubbleOpen()).toBe(true);
    expect(bubbleButtons().map(firstLineOf)).toEqual(["Open link"]);
  });

  it("opens on a mouse click as well", () => {
    openMap();

    tapOn(nodeElement("one"), { kind: "mouse" });

    expect(isBubbleOpen()).toBe(true);
  });

  it("shows a button per link in text order with the link text", () => {
    openMap();

    tapOn(nodeElement("many"));

    expect(bubbleButtons().map(firstLineOf)).toEqual(["docs", "Other#Part", "https://a.com"]);
  });

  it("shows no bubble for a node without links or with an unsafe address only", () => {
    openMap();

    tapOn(nodeElement("plain"));
    expect(isBubbleOpen()).toBe(false);

    tapOn(nodeElement("unsafe"));
    expect(isBubbleOpen()).toBe(false);
  });

  it("keeps the bubble outside the canvas and out of hit-testing", () => {
    openMap();

    tapOn(nodeElement("one"));

    expect(bubbleElement().parentElement).toBe(container);
    expect(container.lastElementChild).toBe(bubbleElement());
    expect(canvas().contains(bubbleElement())).toBe(false);
    expect(bubbleElement().closest("[data-pinchmap-hit]")).toBeNull();
  });

  it("moves the bubble to another node with links when that node is tapped", () => {
    openMap();
    tapOn(nodeElement("one"));

    tapOn(nodeElement("many"));

    expect(bubbleButtons()).toHaveLength(3);
  });
});

describe("link bubble actions", () => {
  it("hands the link of the pressed button to the host and closes", () => {
    openMap();
    tapOn(nodeElement("many"));

    bubbleButtons()[1]?.click();

    expect(host.openLink).toHaveBeenCalledExactlyOnceWith({ kind: "wiki", target: "Other#Part", label: "Other#Part" });
    expect(isBubbleOpen()).toBe(false);
  });

  it("opens the only link of a node with the alias target", () => {
    openMap();
    tapOn(nodeElement("one"));

    bubbleButtons()[0]?.click();

    expect(host.openLink).toHaveBeenCalledWith({ kind: "wiki", target: "Note", label: "the note" });
  });

  it("keeps the selection when the bubble is pressed", () => {
    openMap();
    tapOn(nodeElement("one"));

    const button = bubbleButtons()[0];
    if (button === undefined) throw new Error("no button");
    fire(button, "pointerdown", { x: 5, y: 5 }, 9000);
    fire(button, "pointerup", { x: 5, y: 5 }, 9050);
    flushFrames();

    expect(selectedIds()).toEqual(["one"]);
    expect(isBubbleOpen()).toBe(true);
  });

  it("does nothing when the host cannot open links", () => {
    editor.destroy();
    const bareHost = { onMapChanged: vi.fn(), onTextEditEnded: vi.fn(), showMenu: vi.fn(), notify: vi.fn() };
    editor = new MapEditor({ container, host: bareHost, requestFrame: (callback) => pendingFrames.push(callback) });
    openMap();
    tapOn(nodeElement("one"));

    expect(() => bubbleButtons()[0]?.click()).not.toThrow();
  });
});

describe("link bubble closing", () => {
  beforeEach(() => {
    openMap();
    tapOn(nodeElement("one"));
  });

  it("closes when empty space is tapped", () => {
    tapOn(canvas());

    expect(isBubbleOpen()).toBe(false);
  });

  it("closes when another node without links is tapped", () => {
    tapOn(nodeElement("plain"));

    expect(isBubbleOpen()).toBe(false);
    expect(selectedIds()).toEqual(["plain"]);
  });

  it("closes on Escape", () => {
    pressKey("Escape");

    expect(isBubbleOpen()).toBe(false);
  });

  it("closes when the canvas is panned", () => {
    dragFrom(canvas(), 60, 0);

    expect(isBubbleOpen()).toBe(false);
  });

  it("closes when the canvas is zoomed", () => {
    canvas().dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -50 }));
    flushFrames();

    expect(isBubbleOpen()).toBe(false);
  });

  it("closes when text input starts from the keyboard", () => {
    pressKey("Enter");

    expect(textarea()).not.toBeNull();
    expect(isBubbleOpen()).toBe(false);
  });

  it("closes when the map is changed by an undo", () => {
    tapOn(nodeElement("plain"));
    doubleTapOn(nodeElement("plain"));
    const input = textarea();
    if (input === null) throw new Error("no text input");
    input.value = "Changed";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    flushFrames();
    tapOn(nodeElement("one"));
    expect(isBubbleOpen()).toBe(true);

    editor.undo();
    flushFrames();

    expect(isBubbleOpen()).toBe(false);
  });

  it("closes when the map is reloaded from outside", () => {
    editor.reloadMap(buildMindMap([{ id: "r1", text: "Root", parentId: null }, { id: "one", text: "[[Note]]", parentId: "r1" }]));
    flushFrames();

    expect(isBubbleOpen()).toBe(false);
  });
});

describe("link bubble with other gestures", () => {
  beforeEach(() => {
    openMap();
  });

  it("opens the text input on a double tap and leaves no bubble", () => {
    doubleTapOn(nodeElement("one"));

    expect(textarea()?.value).toBe("See [[Note|the note]]");
    expect(isBubbleOpen()).toBe(false);
  });

  it("shows no bubble after a long press", () => {
    longPressOn(nodeElement("one"));

    expect(isBubbleOpen()).toBe(false);
  });

  it("shows no bubble after a right click", () => {
    rightClickOn(nodeElement("one"));

    expect(isBubbleOpen()).toBe(false);
  });

  it("shows no bubble after dragging the node", () => {
    dragFrom(nodeElement("one"), 80, 0);

    expect(isBubbleOpen()).toBe(false);
  });

  const ADDITIVE_CLICKS: readonly (readonly [string, PointerOptions])[] = [
    ["Shift", { shiftKey: true }],
    ["Ctrl", { ctrlKey: true }],
    ["Cmd", { metaKey: true }],
  ];

  it.each(ADDITIVE_CLICKS)("shows no bubble for %s-click", (_key, modifier) => {
    tapOn(nodeElement("one"), { kind: "mouse", ...modifier });

    expect(isBubbleOpen()).toBe(false);
  });

  it.each(ADDITIVE_CLICKS)("closes an open bubble on %s-click", (_key, modifier) => {
    tapOn(nodeElement("one"));
    expect(isBubbleOpen()).toBe(true);

    tapOn(nodeElement("many"), { kind: "mouse", ...modifier });

    expect(isBubbleOpen()).toBe(false);
  });

  it("shows no bubble after a marquee selection", () => {
    tapOn(nodeElement("one"));

    dragFrom(canvas(), 400, 300, { kind: "mouse" });

    expect(isBubbleOpen()).toBe(false);
  });
});
