import type { HitTarget, ScreenPoint } from "../input";
import { NODE_COLORS, getNode, isNodeCollapsed, readColor, readManualPosition } from "../model";
import type { MindMap, NodeColor, NodeId } from "../model";
import type { MenuItem } from "./emptySpaceMenu";

export interface NodeMenuLabels {
  readonly addChild: string;
  readonly addSibling: string;
  readonly addImage: string;
  readonly addImageFromVault: string;
  readonly addImageFromDevice: string;
  readonly color: string;
  readonly noColor: string;
  readonly colorNames: Readonly<Record<NodeColor, string>>;
  readonly copy: string;
  readonly paste: string;
  readonly duplicate: string;
  readonly collapse: string;
  readonly expand: string;
  readonly resetLayout: string;
  readonly delete: string;
}

export const DEFAULT_NODE_MENU_LABELS: NodeMenuLabels = {
  addChild: "Add child",
  addSibling: "Add sibling",
  addImage: "Add picture",
  addImageFromVault: "From vault",
  addImageFromDevice: "From device",
  color: "Color",
  noColor: "No color",
  colorNames: { red: "Red", orange: "Orange", yellow: "Yellow", green: "Green", cyan: "Cyan", purple: "Purple" },
  copy: "Copy",
  paste: "Paste",
  duplicate: "Duplicate",
  collapse: "Collapse",
  expand: "Expand",
  resetLayout: "Reset to auto-layout",
  delete: "Delete",
};

/** The image sources the host can offer; a missing source is left out of the menu. */
export interface AddImageActions {
  fromVault?(nodeId: NodeId): void;
  fromDevice?(nodeId: NodeId): void;
}

export interface NodeMenuActions {
  addChildTo(nodeId: NodeId): void;
  addSiblingTo(nodeId: NodeId): void;
  setColor(nodeId: NodeId, color: NodeColor | undefined): void;
  copyBranch(nodeId: NodeId): void;
  pasteInto(nodeId: NodeId): void;
  duplicateBranch(nodeId: NodeId): void;
  toggleCollapse(nodeId: NodeId): void;
  resetNodeLayout(nodeId: NodeId): void;
  deleteNode(nodeId: NodeId): void;
  addImage?: AddImageActions;
}

function colorItems(map: MindMap, nodeId: NodeId, labels: NodeMenuLabels, actions: NodeMenuActions): readonly MenuItem[] {
  const ownColor = readColor(getNode(map, nodeId).state);
  const choose = (color: NodeColor | undefined) => () => actions.setColor(nodeId, color);
  return [
    ...NODE_COLORS.map((color) => ({ label: labels.colorNames[color], isChecked: ownColor === color, onSelect: choose(color) })),
    { label: labels.noColor, isChecked: ownColor === undefined, onSelect: choose(undefined) },
  ];
}

function addImageItems(nodeId: NodeId, labels: NodeMenuLabels, actions: NodeMenuActions): readonly MenuItem[] {
  const { fromVault, fromDevice } = actions.addImage ?? {};
  const submenu: MenuItem[] = [];
  if (fromVault !== undefined) submenu.push({ label: labels.addImageFromVault, onSelect: () => fromVault(nodeId) });
  if (fromDevice !== undefined) submenu.push({ label: labels.addImageFromDevice, onSelect: () => fromDevice(nodeId) });
  return submenu.length === 0 ? [] : [{ label: labels.addImage, onSelect: () => undefined, submenu }];
}

export function nodeMenuItems(
  map: MindMap,
  nodeId: NodeId,
  labels: NodeMenuLabels,
  actions: NodeMenuActions,
): readonly MenuItem[] {
  const node = getNode(map, nodeId);
  const hasManualPosition = readManualPosition(node.state) !== undefined;
  const collapseLabel = isNodeCollapsed(node) ? labels.expand : labels.collapse;
  return [
    { label: labels.addChild, onSelect: () => actions.addChildTo(nodeId) },
    { label: labels.addSibling, onSelect: () => actions.addSiblingTo(nodeId) },
    ...addImageItems(nodeId, labels, actions),
    { label: labels.color, onSelect: () => undefined, submenu: colorItems(map, nodeId, labels, actions) },
    { label: labels.copy, onSelect: () => actions.copyBranch(nodeId) },
    { label: labels.paste, onSelect: () => actions.pasteInto(nodeId) },
    { label: labels.duplicate, onSelect: () => actions.duplicateBranch(nodeId) },
    ...(node.childIds.length > 0 ? [{ label: collapseLabel, onSelect: () => actions.toggleCollapse(nodeId) }] : []),
    ...(hasManualPosition ? [{ label: labels.resetLayout, onSelect: () => actions.resetNodeLayout(nodeId) }] : []),
    { label: labels.delete, onSelect: () => actions.deleteNode(nodeId) },
  ];
}

export interface NodeMenuDeps {
  readonly canvasElement: HTMLElement;
  readonly labels: NodeMenuLabels;
  readonly actions: NodeMenuActions;
  getMap(): MindMap;
  showMenu(items: readonly MenuItem[], at: ScreenPoint): void;
  commitPendingEdit(): void;
  selectNode(nodeId: NodeId): void;
}

export class NodeMenu {
  constructor(private readonly deps: NodeMenuDeps) {}

  requestMenu(target: HitTarget, point: ScreenPoint): void {
    if (target.kind !== "node") return;
    this.deps.commitPendingEdit();
    if (!this.deps.getMap().nodes.has(target.nodeId)) return;
    this.deps.selectNode(target.nodeId);
    const items = nodeMenuItems(this.deps.getMap(), target.nodeId, this.deps.labels, this.deps.actions);
    this.deps.showMenu(items, this.clientPointOf(point));
  }

  private clientPointOf(point: ScreenPoint): ScreenPoint {
    const bounds = this.deps.canvasElement.getBoundingClientRect();
    return { x: point.x + bounds.left, y: point.y + bounds.top };
  }
}
