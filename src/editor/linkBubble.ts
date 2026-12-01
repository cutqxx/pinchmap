import type { NodeLink } from "../model";

export interface LinkBubbleLabels {
  readonly open: string;
}

export interface LinkBubble {
  show(anchor: HTMLElement, links: readonly NodeLink[], onOpen: (link: NodeLink) => void): void;
  hide(): void;
  isOpen(): boolean;
  destroy(): void;
}

const BUBBLE_CLASS = "pinchmap-link-bubble";
const BUTTON_CLASS = "pinchmap-link-bubble-button";
const LABEL_CLASS = "pinchmap-link-bubble-label";
const DESTINATION_CLASS = "pinchmap-link-bubble-destination";
const MAX_DESTINATION_LENGTH = 60;
const GAP_PX = 8;
const EDGE_MARGIN_PX = 8;

/**
 * Builds the bubble as the last child of `container`, after the canvas, so it
 * takes no part in canvas hit-testing and Tab reaches it from the canvas.
 * `onEscape` runs after Escape closed the bubble (the caller returns the focus).
 */
export function createLinkBubble(
  doc: Document,
  container: HTMLElement,
  labels: LinkBubbleLabels,
  onEscape: () => void,
): LinkBubble {
  const element = doc.createElement("div");
  element.className = BUBBLE_CLASS;
  element.hidden = true;
  element.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    hide();
    onEscape();
  });
  container.appendChild(element);

  function hide(): void {
    element.hidden = true;
    element.replaceChildren();
  }

  return {
    show(anchor, links, onOpen) {
      element.replaceChildren(...links.map((link) => createButton(doc, labels, links.length > 1, link, onOpen)));
      element.hidden = false;
      placeBelow(element, anchor);
    },
    hide,
    isOpen: () => !element.hidden,
    destroy: () => element.remove(),
  };
}

function createButton(
  doc: Document,
  labels: LinkBubbleLabels,
  isOneOfMany: boolean,
  link: NodeLink,
  onOpen: (link: NodeLink) => void,
): HTMLButtonElement {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = BUTTON_CLASS;
  const destination = destinationOf(link);
  button.append(
    createLine(doc, LABEL_CLASS, isOneOfMany ? link.label : labels.open),
    createLine(doc, DESTINATION_CLASS, visibleDestinationOf(link)),
  );
  button.title = destination;
  button.setAttribute("aria-label", `${labels.open}: ${accessibleTarget(isOneOfMany, link.label, destination)}`);
  button.addEventListener("click", () => onOpen(link));
  return button;
}

function createLine(doc: Document, className: string, text: string): HTMLSpanElement {
  const line = doc.createElement("span");
  line.className = className;
  line.textContent = text;
  return line;
}

/**
 * Where the link really goes, short enough for one line: the note for a wiki link, host plus
 * the start of the path for a web address (a link text can claim another site), the address otherwise.
 */
function visibleDestinationOf(link: NodeLink): string {
  return truncated(link.kind === "wiki" ? link.target : shortAddress(link.url));
}

function shortAddress(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return url;
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${parsed.host}${path}${parsed.search}`;
  } catch {
    return url;
  }
}

function truncated(text: string): string {
  return text.length <= MAX_DESTINATION_LENGTH ? text : `${text.slice(0, MAX_DESTINATION_LENGTH)}\u2026`;
}

function destinationOf(link: NodeLink): string {
  return link.kind === "wiki" ? link.target : link.url;
}

/** The accessible name keeps the visible link text and adds where the link goes when that differs. */
function accessibleTarget(isOneOfMany: boolean, label: string, destination: string): string {
  if (!isOneOfMany || label === destination) return destination;
  return `${label} (${destination})`;
}

/** Centred under the anchor; above it when there is no room below; always inside the window. */
function placeBelow(element: HTMLElement, anchor: HTMLElement): void {
  const view = element.ownerDocument.defaultView;
  const viewport = { width: view?.innerWidth ?? 0, height: view?.innerHeight ?? 0 };
  const anchorRect = anchor.getBoundingClientRect();
  const width = element.offsetWidth;
  const height = element.offsetHeight;
  const belowTop = anchorRect.bottom + GAP_PX;
  const hasRoomBelow = belowTop + height + EDGE_MARGIN_PX <= viewport.height;
  const top = hasRoomBelow ? belowTop : anchorRect.top - GAP_PX - height;
  const centredLeft = anchorRect.left + anchorRect.width / 2 - width / 2;
  element.style.left = `${clamp(centredLeft, EDGE_MARGIN_PX, viewport.width - width - EDGE_MARGIN_PX)}px`;
  element.style.top = `${Math.max(top, EDGE_MARGIN_PX)}px`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}
