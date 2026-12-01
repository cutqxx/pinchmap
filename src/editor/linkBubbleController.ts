import { getNode, linksOf } from "../model";
import type { MindMap, NodeId, NodeLink } from "../model";
import type { LinkBubble } from "./linkBubble";

export interface LinkBubbleControllerDeps {
  readonly bubble: LinkBubble;
  readonly getMap: () => MindMap;
  readonly getNodeElement: (id: NodeId) => HTMLElement | null;
  readonly openLink: (link: NodeLink) => void;
  readonly focusCanvas: () => void;
}

/** Decides when the "open link" bubble is shown: after a plain tap on a node whose text holds links. */
export class LinkBubbleController {
  private openedForMap: MindMap | null = null;

  constructor(private readonly deps: LinkBubbleControllerDeps) {}

  /** `nodeId` is the tapped node, or null when the tap hit anything else. */
  onNodeTap(nodeId: NodeId | null, isAdditive: boolean): void {
    if (nodeId === null || isAdditive) return this.close();
    const map = this.deps.getMap();
    const links = linksOf(getNode(map, nodeId).text);
    const anchor = this.deps.getNodeElement(nodeId);
    if (links.length === 0 || anchor === null) return this.close();
    this.openedForMap = map;
    this.deps.bubble.show(anchor, links, (link) => this.open(link));
  }

  close(): void {
    this.openedForMap = null;
    this.deps.bubble.hide();
  }

  /** Any change of the map (edit, undo, reload) replaces the map instance and closes the bubble. */
  sync(map: MindMap): void {
    if (this.openedForMap !== null && this.openedForMap !== map) this.close();
  }

  destroy(): void {
    this.deps.bubble.destroy();
  }

  private open(link: NodeLink): void {
    this.close();
    this.deps.focusCanvas();
    this.deps.openLink(link);
  }
}
