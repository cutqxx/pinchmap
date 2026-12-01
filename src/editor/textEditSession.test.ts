// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beginTextEdit } from "./textEditSession";
import type { TextEditEnd } from "./textEditSession";

let nodeElement: HTMLElement;
let onDraftChanged: ReturnType<typeof vi.fn<(text: string) => void>>;
let onCommitted: ReturnType<typeof vi.fn<(text: string, end: TextEditEnd) => void>>;

beforeEach(() => {
  nodeElement = document.createElement("div");
  document.body.appendChild(nodeElement);
  onDraftChanged = vi.fn();
  onCommitted = vi.fn();
});

afterEach(() => {
  nodeElement.remove();
});

function open(initialText = "Start") {
  return beginTextEdit({ nodeElement, initialText, onDraftChanged, onCommitted });
}

function input(): HTMLTextAreaElement {
  const element = nodeElement.querySelector("textarea");
  if (element === null) throw new Error("no text input is open");
  return element;
}

function pressKey(key: string, modifiers: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
  input().dispatchEvent(event);
  return event;
}

describe("beginTextEdit", () => {
  it("opens a focused text input holding the initial text", () => {
    open("Hello");

    expect(input().value).toBe("Hello");
    expect(document.activeElement).toBe(input());
  });

  it("reports the draft while the user types", () => {
    open();
    input().value = "Draft";

    input().dispatchEvent(new Event("input", { bubbles: true }));

    expect(onDraftChanged).toHaveBeenCalledWith("Draft");
    expect(onCommitted).not.toHaveBeenCalled();
  });

  it.each<[string, KeyboardEventInit, TextEditEnd]>([
    ["Escape", {}, { kind: "keyboard" }],
    ["Enter", { ctrlKey: true }, { kind: "keyboard", followUp: "addSibling" }],
    ["Enter", { metaKey: true }, { kind: "keyboard", followUp: "addSibling" }],
    ["Tab", {}, { kind: "keyboard", followUp: "addChild" }],
  ])("ends with the right keyboard end on %s %o and removes the input", (key, modifiers, end) => {
    open();
    input().value = "Typed";
    const textarea = input();

    const event = pressKey(key, modifiers);

    expect(onCommitted).toHaveBeenCalledExactlyOnceWith("Typed", end);
    expect(textarea.isConnected).toBe(false);
    expect(event.defaultPrevented).toBe(true);
  });

  it.each<[string, KeyboardEventInit]>([
    ["Enter", {}],
    ["Enter", { shiftKey: true }],
    ["Tab", { shiftKey: true }],
    ["Tab", { altKey: true }],
    ["Tab", { ctrlKey: true }],
    ["Tab", { metaKey: true }],
  ])("does not handle %s %o: no commit, no preventDefault, input stays", (key, modifiers) => {
    open();

    const event = pressKey(key, modifiers);

    expect(onCommitted).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(input().isConnected).toBe(true);
  });

  describe("while an IME composition is in progress", () => {
    const composing: [string, KeyboardEventInit][] = [
      ["isComposing", { isComposing: true }],
      ["keyCode 229", { keyCode: 229 }],
    ];
    const chords: [string, string, KeyboardEventInit][] = [
      ["Escape", "Escape", {}],
      ["Ctrl+Enter", "Enter", { ctrlKey: true }],
      ["Cmd+Enter", "Enter", { metaKey: true }],
      ["Tab", "Tab", {}],
    ];

    describe.each(composing)("signalled by %s", (_label, compositionState) => {
      it.each(chords)("ignores %s: no commit, input stays, default not prevented", (_chord, key, modifiers) => {
        open();
        const textarea = input();

        const event = pressKey(key, { ...modifiers, ...compositionState });

        expect(onCommitted).not.toHaveBeenCalled();
        expect(textarea.isConnected).toBe(true);
        expect(event.defaultPrevented).toBe(false);
      });
    });

    it.each(chords)("commits once on %s after the composition is over", (_chord, key, modifiers) => {
      open();
      input().value = "Composed";
      pressKey(key, { ...modifiers, isComposing: true });

      pressKey(key, modifiers);

      expect(onCommitted).toHaveBeenCalledOnce();
      expect(onCommitted.mock.calls[0]?.[0]).toBe("Composed");
      expect(nodeElement.querySelector("textarea")).toBeNull();
    });
  });

  it("passes the given end through when committed through the session", () => {
    const session = open();
    input().value = "Done tapped";

    session.commit({ kind: "keyboard" });

    expect(onCommitted).toHaveBeenCalledExactlyOnceWith("Done tapped", { kind: "keyboard" });
  });

  it("does not end on other keys", () => {
    open();

    pressKey("a");

    expect(onCommitted).not.toHaveBeenCalled();
    expect(input().isConnected).toBe(true);
  });

  it("ends with a blur end carrying the element that received focus", () => {
    open();
    const outside = document.createElement("input");
    document.body.appendChild(outside);

    input().dispatchEvent(new FocusEvent("blur", { relatedTarget: outside }));

    expect(onCommitted).toHaveBeenCalledExactlyOnceWith("Start", { kind: "blur", focusTarget: outside });
    outside.remove();
  });

  it("ends with a blur end without a target when focus goes nowhere", () => {
    open();

    input().dispatchEvent(new FocusEvent("blur"));

    expect(onCommitted).toHaveBeenCalledExactlyOnceWith("Start", { kind: "blur", focusTarget: null });
  });

  it("ends with a programmatic end when committed through the session", () => {
    const session = open();
    input().value = "Via session";

    session.commit();

    expect(onCommitted).toHaveBeenCalledExactlyOnceWith("Via session", { kind: "programmatic" });
    expect(nodeElement.querySelector("textarea")).toBeNull();
  });

  it("commits the canonical text, trimming surrounding whitespace", () => {
    const session = open();
    input().value = "  padded  ";

    session.commit();

    expect(onCommitted.mock.calls[0]?.[0]).toBe("padded");
  });

  it("reports the end only once when a blur follows an Escape", () => {
    open();
    const textarea = input();

    pressKey("Escape");
    textarea.dispatchEvent(new FocusEvent("blur"));

    expect(onCommitted).toHaveBeenCalledTimes(1);
  });

  it("reports nothing when cancelled, and removes the input", () => {
    const session = open();
    const textarea = input();

    session.cancel();
    textarea.dispatchEvent(new FocusEvent("blur"));

    expect(onCommitted).not.toHaveBeenCalled();
    expect(textarea.isConnected).toBe(false);
  });
});

describe("beginTextEdit inserting text at a range", () => {
  it("replaces the range, puts the cursor after the inserted text and reports the draft", () => {
    const session = open("Hello world");

    session.insertAt("\n![[x.png]]\n", { start: 5, end: 6 });

    expect(input().value).toBe("Hello\n![[x.png]]\nworld");
    expect(input().selectionStart).toBe("Hello\n![[x.png]]\n".length);
    expect(input().selectionEnd).toBe("Hello\n![[x.png]]\n".length);
    expect(onDraftChanged).toHaveBeenCalledExactlyOnceWith("Hello\n![[x.png]]\nworld");
  });

  it("clamps a range beyond the current text to its end", () => {
    const session = open("Hi");

    session.insertAt("!", { start: 10, end: 12 });

    expect(input().value).toBe("Hi!");
  });
});

describe("beginTextEdit appending a line", () => {
  it("adds the line below the text, keeps the cursor and reports the draft", () => {
    const session = open("Hello world");
    input().setSelectionRange(2, 4);

    session.appendLine("![[x.png]]");

    expect(input().value).toBe("Hello world\n![[x.png]]");
    expect([input().selectionStart, input().selectionEnd]).toEqual([2, 4]);
    expect(onDraftChanged).toHaveBeenCalledExactlyOnceWith("Hello world\n![[x.png]]");
  });

  it("adds no blank line when the draft already ends with a newline", () => {
    const session = open("Hello\n");

    session.appendLine("![[x.png]]");

    expect(input().value).toBe("Hello\n![[x.png]]");
  });

  it("makes the line the whole text of a draft that is only whitespace", () => {
    const session = open("\n \n");

    session.appendLine("![[x.png]]");

    expect(input().value).toBe("![[x.png]]");
  });

  it("makes the line the whole text of an empty draft", () => {
    const session = open("");

    session.appendLine("![[x.png]]");

    expect(input().value).toBe("![[x.png]]");
  });
});

describe("beginTextEdit paste of images", () => {
  function pasteEvent(files: { name: string; type: string }[], text = ""): Event {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    const clipboard = {
      files: files.map((file) => ({ ...file, arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) })),
      getData: () => text,
    };
    Object.defineProperty(event, "clipboardData", { value: clipboard });
    return event;
  }

  it("hands pasted images and the selected range to the option instead of pasting", () => {
    const onPasteImages = vi.fn();
    beginTextEdit({ nodeElement, initialText: "Hello", onDraftChanged, onCommitted, onPasteImages });
    input().setSelectionRange(1, 3);
    const event = pasteEvent([{ name: "x.png", type: "image/png" }]);

    input().dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(onPasteImages).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ name: "x.png" })], { start: 1, end: 3 });
  });

  it("leaves the paste to the browser without the option", () => {
    open("Hello");
    const event = pasteEvent([{ name: "x.png", type: "image/png" }]);

    input().dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });
});
