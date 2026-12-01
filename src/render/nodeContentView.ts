import type { NodeId } from "../model";

/** Renders the Markdown `text` into `el`; `key` is the node id so the caller can release per-node resources. */
export type RenderNodeContent = (el: HTMLElement, text: string, key: string) => Promise<void>;

export interface NodeContentViewOptions {
  readonly render?: RenderNodeContent;
  readonly onSettled: (id: NodeId) => void;
}

/**
 * pending: plain text shown, render running · rich: rendered content shown ·
 * plain: render failed, plain text stays until the text changes · editing: raw draft shown.
 */
type ContentMode = "pending" | "rich" | "plain" | "editing";

interface ContentState {
  readonly text: string;
  readonly mode: ContentMode;
  readonly token: number;
}

const CONTENT_CLASSES = ["pinchmap-node-content", "markdown-rendered"];

function showPlainText(textElement: HTMLElement, text: string, mustReplace: boolean): boolean {
  if (!mustReplace && textElement.textContent === text) return false;
  textElement.textContent = text;
  return true;
}

/**
 * Rendered links and tags only look interactive: the node is the control, so Tab must not stop in
 * the content. `inert` covers anchors that appear later (embeds); tabindex is the fallback for
 * the ones already there where `inert` is not supported.
 */
function makeContentInert(content: HTMLElement): void {
  content.setAttribute("inert", "");
  content.querySelectorAll("a").forEach((anchor) => anchor.setAttribute("tabindex", "-1"));
}

/** Owns what each node text element shows and drops render results that arrive too late. */
export class NodeContentView {
  private readonly render: RenderNodeContent | undefined;
  private readonly onSettled: (id: NodeId) => void;
  private readonly states = new Map<NodeId, ContentState>();
  private lastToken = 0;

  constructor({ render, onSettled }: NodeContentViewOptions) {
    this.render = render;
    this.onSettled = onSettled;
  }

  /** Returns true when the element changed synchronously and the node needs measuring. */
  show(textElement: HTMLElement, id: NodeId, text: string): boolean {
    if (this.render === undefined) return showPlainText(textElement, text, false);
    const previous = this.states.get(id);
    if (previous !== undefined && previous.text === text && previous.mode !== "editing") return false;
    const token = this.nextToken();
    this.states.set(id, { text, mode: "pending", token });
    const isChanged = showPlainText(textElement, text, previous?.mode === "rich");
    void this.renderDetached(this.render, textElement, id, text, token);
    return isChanged;
  }

  /** Shows the raw draft while the node is edited; a render still running for it is dropped. */
  showPlain(textElement: HTMLElement, id: NodeId, displayed: string): boolean {
    const previous = this.states.get(id);
    this.states.set(id, { text: displayed, mode: "editing", token: this.nextToken() });
    return showPlainText(textElement, displayed, previous?.mode === "rich");
  }

  /** An image inside the rendered content finished loading, so the node size may have changed. */
  imageSettled(id: NodeId): void {
    if (this.states.get(id)?.mode === "rich") this.onSettled(id);
  }

  forget(id: NodeId): void {
    this.states.delete(id);
  }

  private nextToken(): number {
    this.lastToken += 1;
    return this.lastToken;
  }

  private async renderDetached(
    render: RenderNodeContent,
    textElement: HTMLElement,
    id: NodeId,
    text: string,
    token: number,
  ): Promise<void> {
    const content = textElement.ownerDocument.createElement("div");
    content.classList.add(...CONTENT_CLASSES);
    try {
      await render(content, text, id);
    } catch (error) {
      this.settleFailure(id, token, error);
      return;
    }
    this.settleSuccess(textElement, id, token, content);
  }

  private settleSuccess(textElement: HTMLElement, id: NodeId, token: number, content: HTMLElement): void {
    const state = this.currentPending(id, token);
    if (state === null) return;
    makeContentInert(content);
    textElement.replaceChildren(content);
    this.states.set(id, { ...state, mode: "rich" });
    this.onSettled(id);
  }

  private settleFailure(id: NodeId, token: number, error: unknown): void {
    const state = this.currentPending(id, token);
    if (state === null) return;
    console.error("Pinchmap: node content could not be rendered", error);
    this.states.set(id, { ...state, mode: "plain" });
  }

  private currentPending(id: NodeId, token: number): ContentState | null {
    const state = this.states.get(id);
    return state !== undefined && state.token === token && state.mode === "pending" ? state : null;
  }
}
