import type { LayoutResult, Point, Rect, Size } from "../layout";
import { effectiveColor, linksOf, listHiddenNodeIds } from "../model";
import type { MapNode, MindMap, NodeColor, NodeId } from "../model";
import type { Camera } from "../viewport";
import { DEFAULT_COLLAPSE_TOGGLE_LABELS, syncCollapseToggle } from "./collapseToggle";
import type { CollapseToggleLabels } from "./collapseToggle";
import { edgePath } from "./edgePath";
import { createLinkIcon } from "./linkIcon";
import { NodeContentView } from "./nodeContentView";
import type { RenderNodeContent } from "./nodeContentView";

export interface RenderUi {
  readonly editing: { readonly nodeId: NodeId; readonly draftText: string } | null;
  readonly selectedIds: ReadonlySet<NodeId>;
  readonly dropTargetId?: NodeId | null;
}

export interface AddButtonLabels {
  readonly addChild: string;
  readonly addSibling: string;
  readonly collapse?: string;
  readonly expand?: string;
}

export interface MapRendererOptions {
  readonly labels?: AddButtonLabels;
  readonly renderNodeContent?: RenderNodeContent;
  readonly onContentChanged?: () => void;
}

const DEFAULT_LABELS: AddButtonLabels = { addChild: "Add child", addSibling: "Add sibling" };

const ADD_BUTTON_CLASS = "pinchmap-add-button";
const ADD_BUTTON_KINDS = ["add-child", "add-sibling"] as const;

const NODE_TEXT_CLASS = "pinchmap-node-text";
const LINK_ICON_CLASS = "pinchmap-link-icon";
const MISSING_IMAGE_CLASS = "pinchmap-image-missing";

const COLOR_ATTRIBUTE = "data-pinchmap-color";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

function withTrailingLineVisible(text: string): string {
  return text.endsWith("\n") ? `${text}\n` : text;
}

/** Obsidian navigates on clicks on rendered links; inside a node a click must only act as a tap. */
function keepClickInsideNode(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

export class MapRenderer {
  readonly canvasElement: HTMLElement;
  private readonly worldElement: HTMLElement;
  private readonly edgesElement: SVGSVGElement;
  private marqueeElement: HTMLElement | null = null;
  private readonly nodeElements = new Map<NodeId, HTMLElement>();
  private readonly edgeElements = new Map<NodeId, SVGPathElement>();
  private readonly sizes = new Map<NodeId, Size>();
  private readonly dirtyIds = new Set<NodeId>();
  private readonly linkPresence = new Map<NodeId, { text: string; hasLinks: boolean }>();

  private readonly labels: AddButtonLabels;
  private readonly toggleLabels: CollapseToggleLabels;
  private readonly contentView: NodeContentView;

  constructor(
    container: HTMLElement,
    { labels = DEFAULT_LABELS, renderNodeContent, onContentChanged }: MapRendererOptions = {},
  ) {
    this.labels = labels;
    this.contentView = new NodeContentView({
      render: renderNodeContent,
      onSettled: (id) => {
        this.dirtyIds.add(id);
        onContentChanged?.();
      },
    });
    this.toggleLabels = {
      collapse: labels.collapse ?? DEFAULT_COLLAPSE_TOGGLE_LABELS.collapse,
      expand: labels.expand ?? DEFAULT_COLLAPSE_TOGGLE_LABELS.expand,
    };
    const doc = container.ownerDocument;
    this.canvasElement = doc.createElement("div");
    this.canvasElement.className = "pinchmap-canvas";
    this.canvasElement.setAttribute("data-pinchmap-hit", "canvas");
    this.worldElement = doc.createElement("div");
    this.worldElement.className = "pinchmap-world";
    this.canvasElement.tabIndex = 0;
    this.edgesElement = doc.createElementNS(SVG_NAMESPACE, "svg");
    this.edgesElement.setAttribute("class", "pinchmap-edges");
    this.worldElement.appendChild(this.edgesElement);
    this.canvasElement.appendChild(this.worldElement);
    container.appendChild(this.canvasElement);
  }

  getNodeElement(id: NodeId): HTMLElement | undefined {
    return this.nodeElements.get(id);
  }

  focusCanvas(): void {
    this.canvasElement.focus({ preventScroll: true });
  }

  setCamera(camera: Camera): void {
    this.worldElement.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`;
    this.worldElement.style.setProperty("--pinchmap-zoom", String(camera.zoom));
  }

  /** Draws the selection rectangle in canvas pixels (not map units); null removes it. */
  setMarquee(rect: Rect | null): void {
    if (rect === null) {
      this.marqueeElement?.remove();
      this.marqueeElement = null;
      return;
    }
    const element = this.marqueeElement ?? this.createMarqueeElement();
    element.style.left = `${rect.x}px`;
    element.style.top = `${rect.y}px`;
    element.style.width = `${rect.width}px`;
    element.style.height = `${rect.height}px`;
  }

  setGestureActive(isActive: boolean): void {
    this.worldElement.style.willChange = isActive ? "transform" : "";
  }

  syncContent(map: MindMap, ui: RenderUi): void {
    this.removeStaleElements(map);
    const hiddenIds = listHiddenNodeIds(map);
    for (const node of map.nodes.values()) {
      this.syncNodeElement(node, map, ui);
      this.ensureEdgeElement(node);
      this.syncColor(node.id, effectiveColor(map, node.id));
      this.syncVisibility(node.id, !hiddenIds.has(node.id));
    }
  }

  measure(): ReadonlyMap<NodeId, Size> {
    for (const id of [...this.dirtyIds]) {
      this.measureNode(id);
    }
    return this.sizes;
  }

  place(map: MindMap, layout: LayoutResult): void {
    for (const [id, position] of layout.positions) {
      const element = this.nodeElements.get(id);
      if (element === undefined) continue;
      element.style.left = `${position.x}px`;
      element.style.top = `${position.y}px`;
      element.classList.toggle("is-left", this.isOnLeftSide(map, id, layout));
    }
    for (const node of map.nodes.values()) {
      this.placeEdge(node, layout);
    }
  }

  destroy(): void {
    this.canvasElement.remove();
    this.nodeElements.clear();
    this.edgeElements.clear();
  }

  private removeStaleElements(map: MindMap): void {
    for (const [id, element] of this.nodeElements) {
      if (map.nodes.has(id)) continue;
      element.remove();
      this.edgeElements.get(id)?.remove();
      this.nodeElements.delete(id);
      this.edgeElements.delete(id);
      this.sizes.delete(id);
      this.dirtyIds.delete(id);
      this.contentView.forget(id);
      this.linkPresence.delete(id);
    }
  }

  private syncNodeElement(node: MapNode, map: MindMap, ui: RenderUi): void {
    const element = this.nodeElements.get(node.id) ?? this.createNodeElement(node.id);
    const isEditing = ui.editing?.nodeId === node.id;
    if (this.syncNodeText(element, node, ui)) this.dirtyIds.add(node.id);
    element.classList.toggle("is-editing", isEditing);
    this.syncLinkIcon(element, node, !isEditing);
    element.classList.toggle("is-root", node.parentId === null);
    const isSelected = ui.selectedIds.has(node.id);
    element.classList.toggle("is-selected", isSelected);
    element.classList.toggle("pinchmap-node--drop-target", ui.dropTargetId === node.id);
    this.syncAddButtons(element, node.id, isSelected && !isEditing && ui.selectedIds.size === 1);
    syncCollapseToggle(element, node, map, this.toggleLabels);
  }

  private syncNodeText(element: HTMLElement, node: MapNode, ui: RenderUi): boolean {
    const textElement = element.querySelector<HTMLElement>(`.${NODE_TEXT_CLASS}`);
    if (textElement === null) return false;
    if (ui.editing?.nodeId !== node.id) return this.contentView.show(textElement, node.id, node.text);
    return this.contentView.showPlain(textElement, node.id, withTrailingLineVisible(ui.editing.draftText));
  }

  /** The icon sits outside the text flow, so showing or hiding it never changes the node size. */
  private syncLinkIcon(element: HTMLElement, node: MapNode, isAllowed: boolean): void {
    const shouldShow = isAllowed && this.hasLinks(node);
    element.classList.toggle("has-link", shouldShow);
    const existing = element.querySelector(`.${LINK_ICON_CLASS}`);
    if (shouldShow === (existing !== null)) return;
    if (!shouldShow) return existing?.remove();
    element.querySelector(`.${NODE_TEXT_CLASS}`)?.after(this.createLinkIconElement());
  }

  private hasLinks(node: MapNode): boolean {
    const cached = this.linkPresence.get(node.id);
    if (cached !== undefined && cached.text === node.text) return cached.hasLinks;
    const hasLinks = linksOf(node.text).length > 0;
    this.linkPresence.set(node.id, { text: node.text, hasLinks });
    return hasLinks;
  }

  private createLinkIconElement(): HTMLElement {
    const doc = this.canvasElement.ownerDocument;
    const icon = doc.createElement("span");
    icon.className = LINK_ICON_CLASS;
    icon.setAttribute("aria-hidden", "true");
    icon.appendChild(createLinkIcon(doc));
    return icon;
  }

  private syncColor(id: NodeId, color: NodeColor | undefined): void {
    for (const element of [this.nodeElements.get(id), this.edgeElements.get(id)]) {
      if (color === undefined) element?.removeAttribute(COLOR_ATTRIBUTE);
      else element?.setAttribute(COLOR_ATTRIBUTE, color);
    }
  }

  private syncVisibility(id: NodeId, isVisible: boolean): void {
    this.nodeElements.get(id)?.classList.toggle("is-hidden", !isVisible);
    this.edgeElements.get(id)?.classList.toggle("is-hidden", !isVisible);
  }

  /** A node sits on the left when it lies left of its parent; a root when all its branches grow leftwards. */
  private isOnLeftSide(map: MindMap, id: NodeId, layout: LayoutResult): boolean {
    const node = map.nodes.get(id);
    if (node === undefined) return false;
    if (node.parentId !== null) return this.isLeftOfParent(id, node.parentId, layout);
    return node.childIds.length > 0 && node.childIds.every((childId) => layout.sides.get(childId) === "left");
  }

  private syncAddButtons(element: HTMLElement, id: NodeId, shouldShow: boolean): void {
    const existing = element.querySelectorAll(`.${ADD_BUTTON_CLASS}`);
    if (shouldShow === (existing.length > 0)) return;
    existing.forEach((button) => button.remove());
    if (!shouldShow) return;
    ADD_BUTTON_KINDS.forEach((kind) => element.appendChild(this.createAddButton(kind, id)));
  }

  private createAddButton(kind: (typeof ADD_BUTTON_KINDS)[number], id: NodeId): HTMLElement {
    const button = this.canvasElement.ownerDocument.createElement("div");
    button.className = `${ADD_BUTTON_CLASS} is-${kind === "add-child" ? "child" : "sibling"}`;
    button.setAttribute("data-pinchmap-hit", kind);
    button.setAttribute("data-node-id", id);
    button.setAttribute("role", "button");
    button.setAttribute("aria-label", kind === "add-child" ? this.labels.addChild : this.labels.addSibling);
    return button;
  }

  private createMarqueeElement(): HTMLElement {
    const element = this.canvasElement.ownerDocument.createElement("div");
    element.className = "pinchmap-marquee";
    this.canvasElement.appendChild(element);
    this.marqueeElement = element;
    return element;
  }

  private createNodeElement(id: NodeId): HTMLElement {
    const doc = this.canvasElement.ownerDocument;
    const element = doc.createElement("div");
    element.className = "pinchmap-node";
    element.setAttribute("data-pinchmap-hit", "node");
    element.setAttribute("data-node-id", id);
    element.appendChild(this.createTextElement(id));
    this.worldElement.appendChild(element);
    this.nodeElements.set(id, element);
    this.dirtyIds.add(id);
    return element;
  }

  private createTextElement(id: NodeId): HTMLElement {
    const textElement = this.canvasElement.ownerDocument.createElement("div");
    textElement.className = NODE_TEXT_CLASS;
    textElement.addEventListener("click", keepClickInsideNode);
    textElement.addEventListener("auxclick", keepClickInsideNode);
    textElement.addEventListener("load", () => this.contentView.imageSettled(id), true);
    textElement.addEventListener("error", (event) => this.replaceBrokenImage(event, id), true);
    textElement.addEventListener("dragstart", (event) => event.preventDefault());
    return textElement;
  }

  /** `error` does not bubble, so it is caught in the capture phase; a broken image becomes its file name. */
  private replaceBrokenImage(event: Event, id: NodeId): void {
    const image = event.target;
    if (!(image instanceof HTMLImageElement)) return;
    const name = image.closest(".internal-embed")?.getAttribute("src") ?? image.getAttribute("alt") ?? "";
    const missing = image.ownerDocument.createElement("span");
    missing.className = MISSING_IMAGE_CLASS;
    missing.textContent = name;
    image.replaceWith(missing);
    this.contentView.imageSettled(id);
  }

  private ensureEdgeElement(node: MapNode): void {
    if (node.parentId === null || this.edgeElements.has(node.id)) return;
    const path = this.canvasElement.ownerDocument.createElementNS(SVG_NAMESPACE, "path");
    path.setAttribute("class", "pinchmap-edge");
    this.edgesElement.appendChild(path);
    this.edgeElements.set(node.id, path);
  }

  private measureNode(id: NodeId): void {
    const element = this.nodeElements.get(id);
    if (element === undefined) return;
    const size = { width: element.offsetWidth, height: element.offsetHeight };
    if (size.width === 0 && size.height === 0) return;
    this.sizes.set(id, size);
    this.dirtyIds.delete(id);
  }

  private placeEdge(node: MapNode, layout: LayoutResult): void {
    const path = this.edgeElements.get(node.id);
    if (path === undefined || node.parentId === null) return;
    const isLeftOfParent = this.isLeftOfParent(node.id, node.parentId, layout);
    const start = this.edgeAnchor(node.parentId, layout, isLeftOfParent ? 0 : 1);
    const end = this.edgeAnchor(node.id, layout, isLeftOfParent ? 1 : 0);
    if (start === null || end === null) return;
    path.setAttribute("d", edgePath(start, end));
  }

  private isLeftOfParent(id: NodeId, parentId: NodeId, layout: LayoutResult): boolean {
    const position = layout.positions.get(id);
    const parentPosition = layout.positions.get(parentId);
    if (position === undefined || parentPosition === undefined) return false;
    return position.x < parentPosition.x;
  }

  private edgeAnchor(id: NodeId, layout: LayoutResult, widthFraction: 0 | 1): Point | null {
    const position = layout.positions.get(id);
    const size = this.sizes.get(id);
    if (position === undefined || size === undefined) return null;
    return { x: position.x + size.width * widthFraction, y: position.y + size.height / 2 };
  }
}
