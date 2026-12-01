// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NodeLink } from "../model";
import { createLinkBubble } from "./linkBubble";
import type { LinkBubble } from "./linkBubble";

const LABELS = { open: "Open link" };
const WIKI: NodeLink = { kind: "wiki", target: "Note", label: "the note" };
const EXTERNAL: NodeLink = { kind: "external", url: "https://a.com", label: "https://a.com" };

let container: HTMLElement;
let anchor: HTMLElement;
let bubble: LinkBubble;
let onEscape: () => void;

beforeEach(() => {
  container = document.createElement("div");
  container.appendChild(document.createElement("div")).className = "pinchmap-canvas";
  anchor = document.createElement("div");
  anchor.getBoundingClientRect = () => ({ left: 100, right: 200, top: 100, bottom: 130, width: 100, height: 30 }) as DOMRect;
  container.appendChild(anchor);
  document.body.appendChild(container);
  onEscape = vi.fn();
  bubble = createLinkBubble(document, container, LABELS, onEscape);
});

afterEach(() => {
  bubble.destroy();
  container.remove();
});

function bubbleElement(): HTMLElement | null {
  return container.querySelector<HTMLElement>(".pinchmap-link-bubble");
}

function buttons(): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>(".pinchmap-link-bubble-button")];
}

function firstLineOf(button: HTMLElement): string | null {
  return button.querySelector(".pinchmap-link-bubble-label")?.textContent ?? null;
}

function destinationOf(button: HTMLElement): string | null {
  return button.querySelector(".pinchmap-link-bubble-destination")?.textContent ?? null;
}

describe("LinkBubble", () => {
  it("is the last child of the container and starts closed", () => {
    expect(container.lastElementChild).toBe(bubbleElement());
    expect(bubble.isOpen()).toBe(false);
    expect(bubbleElement()?.hidden).toBe(true);
  });

  it("is outside the hit-test surface of the canvas", () => {
    expect(bubbleElement()?.hasAttribute("data-pinchmap-hit")).toBe(false);
    expect(bubbleElement()?.closest("[data-pinchmap-hit]")).toBeNull();
  });

  it("shows one button with the open label for a single link", () => {
    bubble.show(anchor, [WIKI], () => {});

    expect(bubble.isOpen()).toBe(true);
    expect(buttons().map(firstLineOf)).toEqual(["Open link"]);
  });

  it("shows one button per link with the link text in text order", () => {
    bubble.show(anchor, [WIKI, EXTERNAL], () => {});

    expect(buttons().map(firstLineOf)).toEqual(["the note", "https://a.com"]);
    expect(buttons().map((button) => button.getAttribute("aria-label"))).toEqual([
      "Open link: the note (Note)",
      "Open link: https://a.com",
    ]);
  });

  it("names the destination of a single link in the title and the accessible name", () => {
    bubble.show(anchor, [WIKI], () => {});

    expect(buttons()[0]?.title).toBe("Note");
    expect(buttons()[0]?.getAttribute("aria-label")).toBe("Open link: Note");
  });

  it("puts the wiki target or the address of each link into its button title", () => {
    bubble.show(anchor, [WIKI, EXTERNAL], () => {});

    expect(buttons().map((button) => button.title)).toEqual(["Note", "https://a.com"]);
  });

  it("replaces the previous buttons when shown again", () => {
    bubble.show(anchor, [WIKI, EXTERNAL], () => {});
    bubble.show(anchor, [EXTERNAL], () => {});

    expect(buttons()).toHaveLength(1);
  });

  it("opens the link of the activated button", () => {
    const onOpen = vi.fn();
    bubble.show(anchor, [WIKI, EXTERNAL], onOpen);

    buttons()[1]?.click();

    expect(onOpen).toHaveBeenCalledExactlyOnceWith(EXTERNAL);
  });

  it("activates a button from the keyboard because buttons answer Enter with a click", () => {
    const onOpen = vi.fn();
    bubble.show(anchor, [WIKI], onOpen);

    expect(buttons()[0]?.tagName).toBe("BUTTON");
    expect(buttons()[0]?.type).toBe("button");
    buttons()[0]?.click();

    expect(onOpen).toHaveBeenCalledWith(WIKI);
  });

  it("closes on Escape and hands the focus back", () => {
    bubble.show(anchor, [WIKI], () => {});

    buttons()[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));

    expect(bubble.isOpen()).toBe(false);
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it("ignores other keys", () => {
    bubble.show(anchor, [WIKI], () => {});

    buttons()[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));

    expect(bubble.isOpen()).toBe(true);
    expect(onEscape).not.toHaveBeenCalled();
  });

  it("hides and empties itself on hide", () => {
    bubble.show(anchor, [WIKI], () => {});

    bubble.hide();

    expect(bubble.isOpen()).toBe(false);
    expect(buttons()).toHaveLength(0);
  });

  it("is centred under the anchor", () => {
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { value: 60, configurable: true });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { value: 44, configurable: true });
    try {
      bubble.show(anchor, [WIKI], () => {});
      const style = bubbleElement()?.style;
      expect([style?.left, style?.top]).toEqual(["120px", "138px"]);
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
      Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
    }
  });

  it("removes its element on destroy", () => {
    bubble.destroy();

    expect(bubbleElement()).toBeNull();
  });
});

describe("LinkBubble visible destination", () => {
  it("shows the note a wiki link opens as the second line of a single-link button", () => {
    bubble.show(anchor, [WIKI], () => {});

    expect(firstLineOf(buttons()[0] as HTMLElement)).toBe("Open link");
    expect(destinationOf(buttons()[0] as HTMLElement)).toBe("Note");
  });

  it("shows the host of an external link without scheme", () => {
    bubble.show(anchor, [EXTERNAL], () => {});

    expect(destinationOf(buttons()[0] as HTMLElement)).toBe("a.com");
  });

  it("shows the host and the start of the path of a deep external link", () => {
    const deep: NodeLink = { kind: "external", url: "https://docs.example.org/guide/intro?x=1", label: "docs" };
    bubble.show(anchor, [deep], () => {});

    expect(buttons()[0]?.textContent).toContain("docs.example.org/guide/intro");
  });

  it("truncates a very long address so the line stays short", () => {
    const long: NodeLink = { kind: "external", url: `https://example.org/${"a".repeat(200)}`, label: "x" };
    bubble.show(anchor, [long], () => {});

    const shown = destinationOf(buttons()[0] as HTMLElement) ?? "";
    expect(shown.length).toBeLessThanOrEqual(61);
    expect(shown.startsWith("example.org/aaa")).toBe(true);
    expect(shown.endsWith("\u2026")).toBe(true);
  });

  it("shows the real address under a label that pretends to be another one", () => {
    const spoofed: NodeLink = { kind: "external", url: "https://evil.com", label: "https://bank.com" };
    bubble.show(anchor, [spoofed, WIKI], () => {});

    expect(buttons()[0]?.textContent).toContain("https://bank.com");
    expect(buttons()[0]?.textContent).toContain("evil.com");
    expect(destinationOf(buttons()[0] as HTMLElement)).toBe("evil.com");
  });

  it("shows the destination under every button when there are several links", () => {
    bubble.show(anchor, [WIKI, EXTERNAL], () => {});

    expect(buttons().map(destinationOf)).toEqual(["Note", "a.com"]);
  });

  it("shows mail and phone addresses as they are, without the scheme being cut off", () => {
    const mail: NodeLink = { kind: "external", url: "mailto:me@x.org", label: "me" };
    bubble.show(anchor, [mail], () => {});

    expect(destinationOf(buttons()[0] as HTMLElement)).toBe("mailto:me@x.org");
  });
});
