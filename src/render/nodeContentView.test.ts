// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { NodeContentView } from "./nodeContentView";
import type { RenderNodeContent } from "./nodeContentView";

interface PendingRender {
  readonly el: HTMLElement;
  readonly text: string;
  readonly key: string;
  resolve(): void;
  reject(error: Error): void;
}

let pendingRenders: PendingRender[];
let render: Mock<RenderNodeContent>;
let onSettled: Mock<(id: string) => void>;
let textElement: HTMLElement;

/** Fills the target like a Markdown renderer would: one paragraph with the text in bold. */
function finishRender(index: number): Promise<void> {
  const pending = pendingRenders[index];
  if (pending === undefined) throw new Error(`no render #${index}`);
  const paragraph = pending.el.ownerDocument.createElement("p");
  paragraph.appendChild(pending.el.ownerDocument.createElement("strong")).textContent = pending.text;
  pending.el.appendChild(paragraph);
  pending.resolve();
  return settle();
}

function failRender(index: number): Promise<void> {
  pendingRenders[index]?.reject(new Error("render failed"));
  return settle();
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function richText(): string | null {
  return textElement.querySelector("strong")?.textContent ?? null;
}

beforeEach(() => {
  pendingRenders = [];
  render = vi.fn<RenderNodeContent>(
    (el, text, key) =>
      new Promise<void>((resolve, reject) => pendingRenders.push({ el, text, key, resolve, reject })),
  );
  onSettled = vi.fn();
  textElement = document.createElement("div");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("NodeContentView with a render function", () => {
  it("renders the node text once and passes the node id as the key", () => {
    const view = new NodeContentView({ render, onSettled });

    view.show(textElement, "n1", "**Hello**");

    expect(render).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0]?.[1]).toBe("**Hello**");
    expect(render.mock.calls[0]?.[2]).toBe("n1");
  });

  it("shows the plain text at once so the node is never measured empty", () => {
    const view = new NodeContentView({ render, onSettled });

    const isChanged = view.show(textElement, "n1", "**Hello**");

    expect(isChanged).toBe(true);
    expect(textElement.textContent).toBe("**Hello**");
  });

  it("renders into a detached content container, not into the node", () => {
    const view = new NodeContentView({ render, onSettled });

    view.show(textElement, "n1", "Hello");

    const target = pendingRenders[0]?.el;
    expect(target?.isConnected).toBe(false);
    expect(target?.classList.contains("pinchmap-node-content")).toBe(true);
    expect(target?.classList.contains("markdown-rendered")).toBe(true);
  });

  it("puts the rendered content into the node when the render finishes", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "Hello");

    await finishRender(0);

    expect(richText()).toBe("Hello");
    expect(textElement.querySelector(".pinchmap-node-content")).not.toBeNull();
  });

  it("does not render again when the same text is shown again", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "Hello");
    const isChangedWhilePending = view.show(textElement, "n1", "Hello");
    await finishRender(0);

    const isChangedWhenRich = view.show(textElement, "n1", "Hello");

    expect(render).toHaveBeenCalledTimes(1);
    expect(isChangedWhilePending).toBe(false);
    expect(isChangedWhenRich).toBe(false);
    expect(richText()).toBe("Hello");
  });

  it("renders again when the text changes", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "Old");
    await finishRender(0);

    const isChanged = view.show(textElement, "n1", "New");
    await finishRender(1);

    expect(render).toHaveBeenCalledTimes(2);
    expect(isChanged).toBe(true);
    expect(richText()).toBe("New");
  });

  it("keeps the result for the new text when the old render finishes later", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "Old");
    view.show(textElement, "n1", "New");

    await finishRender(1);
    await finishRender(0);

    expect(richText()).toBe("New");
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("calls onSettled once for each successful render", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "Hello");

    await finishRender(0);
    view.show(textElement, "n1", "Hello");
    await settle();

    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith("n1");
  });

  it("keeps the plain text and does not settle when the render fails", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "**Broken**");

    await failRender(0);

    expect(textElement.textContent).toBe("**Broken**");
    expect(richText()).toBeNull();
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("does not retry a failed render while the text stays the same", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "**Broken**");
    await failRender(0);

    const isChanged = view.show(textElement, "n1", "**Broken**");

    expect(isChanged).toBe(false);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("treats a render function that throws at once like a failed render", async () => {
    render.mockImplementationOnce(() => {
      throw new Error("sync failure");
    });
    const view = new NodeContentView({ render, onSettled });

    view.show(textElement, "n1", "Text");
    await settle();

    expect(textElement.textContent).toBe("Text");
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("ignores a stale render failure after the text changed", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "Old");
    view.show(textElement, "n1", "New");

    await failRender(0);
    await finishRender(1);

    expect(richText()).toBe("New");
  });
});

describe("NodeContentView while the node is being edited", () => {
  it("shows the raw draft instead of the rendered content", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "Hello");
    await finishRender(0);

    const isChanged = view.showPlain(textElement, "n1", "Hello");

    expect(isChanged).toBe(true);
    expect(richText()).toBeNull();
    expect(textElement.textContent).toBe("Hello");
  });

  it("drops a render that finishes after editing began", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "**Hello**");
    view.showPlain(textElement, "n1", "**Hello** draft");

    await finishRender(0);

    expect(richText()).toBeNull();
    expect(textElement.textContent).toBe("**Hello** draft");
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("does not render while editing", () => {
    const view = new NodeContentView({ render, onSettled });

    view.showPlain(textElement, "n1", "draft");
    view.showPlain(textElement, "n1", "draft 2");

    expect(render).not.toHaveBeenCalled();
  });

  it("renders the same text again after editing ends", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "Hello");
    await finishRender(0);
    view.showPlain(textElement, "n1", "Hello");

    view.show(textElement, "n1", "Hello");
    await finishRender(1);

    expect(render).toHaveBeenCalledTimes(2);
    expect(richText()).toBe("Hello");
  });
});

describe("NodeContentView image loads and forgotten nodes", () => {
  it("settles the node again when an image inside the rendered content loads", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "Hello");
    await finishRender(0);

    view.imageSettled("n1");

    expect(onSettled).toHaveBeenCalledTimes(2);
  });

  it("drops the render of a node that was forgotten", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "Hello");

    view.forget("n1");
    await finishRender(0);

    expect(richText()).toBeNull();
    expect(onSettled).not.toHaveBeenCalled();
  });
});

describe("NodeContentView without a render function", () => {
  it("shows the text as plain text like phase 1", async () => {
    const view = new NodeContentView({ onSettled });

    const isChanged = view.show(textElement, "n1", "**Hello**");
    await settle();

    expect(isChanged).toBe(true);
    expect(textElement.textContent).toBe("**Hello**");
    expect(textElement.children).toHaveLength(0);
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("reports no change when the shown text is the same", () => {
    const view = new NodeContentView({ onSettled });
    view.show(textElement, "n1", "Hello");

    expect(view.show(textElement, "n1", "Hello")).toBe(false);
  });

  it("shows the draft while editing and the saved text afterwards", () => {
    const view = new NodeContentView({ onSettled });
    view.show(textElement, "n1", "Saved");

    view.showPlain(textElement, "n1", "draft\n\n");
    const draft = textElement.textContent;
    view.show(textElement, "n1", "Saved");

    expect(draft).toBe("draft\n\n");
    expect(textElement.textContent).toBe("Saved");
  });
});

describe("NodeContentView rendered links", () => {
  it("takes every rendered link out of the Tab order", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "[[A]] and [b](https://b.com)");
    const pending = pendingRenders[0];
    if (pending === undefined) throw new Error("no render");
    const paragraph = pending.el.appendChild(document.createElement("p"));
    paragraph.appendChild(document.createElement("a")).setAttribute("href", "A");
    paragraph.appendChild(document.createElement("a")).setAttribute("href", "https://b.com");

    pending.resolve();
    await settle();

    const anchors = [...textElement.querySelectorAll("a")];
    expect(anchors).toHaveLength(2);
    expect(anchors.map((anchor) => anchor.tabIndex)).toEqual([-1, -1]);
  });
});

describe("NodeContentView inert content", () => {
  it("makes the rendered content inert so no anchor in it can take focus", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "text");

    await finishRender(0);

    const content = textElement.querySelector(".pinchmap-node-content");
    expect(content?.hasAttribute("inert")).toBe(true);
  });

  it("keeps an anchor that appears in the content later inside the inert container", async () => {
    const view = new NodeContentView({ render, onSettled });
    view.show(textElement, "n1", "![[Note]]");
    await finishRender(0);

    const lateAnchor = textElement.querySelector(".pinchmap-node-content")?.appendChild(document.createElement("a"));

    expect(lateAnchor?.closest("[inert]")).not.toBeNull();
  });
});
