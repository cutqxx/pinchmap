import {
  GestureRecognizer,
  attachContextMenuSource,
  attachNativeGestureGuard,
  attachKeySource,
  attachPointerSource,
  attachSpaceKeySource,
  attachWheelSource,
} from "../input";
import { DEFAULT_GESTURE_CONFIG } from "../input";
import type { HitTarget, Intent, ScreenPoint } from "../input";
import { clearPositionsOfReparentedNodes } from "../commands";
import { computeLayout } from "../layout";
import type { LayoutResult, Size } from "../layout";
import type { MindMap, NodeId, NodeLink } from "../model";
import { MapRenderer } from "../render";
import type { AddButtonLabels, RenderNodeContent, RenderUi } from "../render";
import { CameraController, isCameraIntent } from "./cameraController";
import { EmptySpaceMenu } from "./emptySpaceMenu";
import type { MenuHandle, MenuItem } from "./emptySpaceMenu";
import { MarqueeSelection } from "./marqueeSelection";
import { DEFAULT_NODE_MENU_LABELS, NodeMenu } from "./nodeMenu";
import type { AddImageActions, NodeMenuLabels } from "./nodeMenu";
import { NodeDrag, isNodeDragIntent } from "./nodeDrag";
import { createLinkBubble } from "./linkBubble";
import type { LinkBubbleLabels } from "./linkBubble";
import { LinkBubbleController } from "./linkBubbleController";
import { KeyboardAssist } from "./keyboardAssist";
import { navigate } from "./navigation";
import type { NavigationDirection } from "./navigation";
import { BranchTransfer, UNAVAILABLE_BRANCH_CLIPBOARD } from "./branchTransfer";
import type { BranchClipboard } from "./branchTransfer";
import { NodeEdits } from "./nodeEdits";
import { Selection } from "./selection";
import { TextEditing } from "./textEditing";
import type { TextEditFollowUp } from "./textEditSession";
import { ImageInsertion } from "./imageInsertion";
import type { AttachmentFile } from "./imageInsertion";
import { ViewShortcuts } from "./viewShortcuts";
import type { VisibleAreaSource } from "./visibleArea";

export type { AttachmentFile, MenuHandle, MenuItem, BranchClipboard };

export interface MapHost {
  onMapChanged(): void;
  onHistoryChanged?(canUndo: boolean, canRedo: boolean): void;
  showMenu(items: readonly MenuItem[], at: ScreenPoint): MenuHandle | void;
  onTextEditEnded(): void;
  notify(message: string): void;
  openLink?(link: NodeLink): void;
  /** Stores an image in the vault and resolves to its link text; without it, pasted images are left to the browser. */
  saveAttachment?(file: AttachmentFile): Promise<string>;
  /** Lets the user choose an image in the vault; resolves to its link text, or null when nothing was chosen. */
  pickVaultImage?(): Promise<string | null>;
  /** Lets the user choose an image file on the device (saved through saveAttachment); null when nothing was chosen. */
  pickDeviceImage?(): Promise<AttachmentFile | null>;
}

export interface MapEditorOptions {
  readonly container: HTMLElement;
  readonly host: MapHost;
  readonly requestFrame?: (callback: () => void) => void;
  readonly labels?: AddButtonLabels;
  readonly visibleArea?: VisibleAreaSource;
  readonly doneLabel?: string;
  readonly addNodeLabel?: string;
  readonly resetMapLayoutLabel?: string;
  readonly nodeMenuLabels?: NodeMenuLabels;
  readonly longPressSeconds?: number;
  readonly clipboard?: BranchClipboard;
  readonly renderNodeContent?: RenderNodeContent;
  readonly linkBubbleLabels?: LinkBubbleLabels;
  readonly attachmentSaveFailedLabel?: string;
}

const MILLISECONDS_PER_SECOND = 1000;
const DEFAULT_LINK_BUBBLE_LABELS: LinkBubbleLabels = { open: "Open link" };

export class MapEditor {
  private readonly renderer: MapRenderer;
  private readonly recognizer: GestureRecognizer;
  private readonly selection: Selection;
  private readonly nodeEdits: NodeEdits;
  private readonly branchTransfer: BranchTransfer;
  private readonly textEditing: TextEditing;
  private readonly imageInsertion: ImageInsertion;
  private readonly emptySpaceMenu: EmptySpaceMenu;
  private readonly nodeMenu: NodeMenu;
  private readonly nodeDrag: NodeDrag;
  private readonly linkBubble: LinkBubbleController;
  private readonly marqueeSelection: MarqueeSelection;
  private readonly host: MapHost;
  private readonly requestFrame: (callback: () => void) => void;
  private readonly camera: CameraController;
  private readonly detachInput: readonly (() => void)[];
  private readonly resizeObserver: ResizeObserver;
  private readonly keyboardAssist: KeyboardAssist;
  private readonly viewShortcuts: ViewShortcuts;
  private layout: LayoutResult | null = null;
  private sizes: ReadonlyMap<NodeId, Size> = new Map();
  private isFramePending = false;
  private isDestroyed = false;
  private mapSession = 0;
  /** Bumped on load, reload and close: async image insertions started before must not land afterwards. */
  private mapEpoch = 0;

  constructor({
    container,
    host,
    requestFrame,
    labels,
    visibleArea,
    doneLabel,
    addNodeLabel,
    resetMapLayoutLabel,
    nodeMenuLabels,
    longPressSeconds,
    clipboard,
    renderNodeContent,
    linkBubbleLabels,
    attachmentSaveFailedLabel,
  }: MapEditorOptions) {
    const view = container.ownerDocument.defaultView;
    this.host = host;
    this.recognizer = new GestureRecognizer(DEFAULT_GESTURE_CONFIG, (intent) => this.handleIntent(intent));
    if (longPressSeconds !== undefined) this.setLongPressSeconds(longPressSeconds);
    this.requestFrame = requestFrame ?? ((callback) => void view?.requestAnimationFrame(callback));
    this.renderer = new MapRenderer(container, {
      labels,
      renderNodeContent,
      onContentChanged: () => this.scheduleFrame(),
    });
    this.camera = new CameraController(this.renderer, this.requestFrame);
    this.viewShortcuts = new ViewShortcuts({
      camera: this.camera,
      canvasElement: this.renderer.canvasElement,
      getLayout: () => this.layout,
      getSizes: () => this.sizes,
    });
    this.selection = new Selection({
      focusCanvas: () => this.renderer.focusCanvas(),
      scheduleFrame: () => this.scheduleFrame(),
    });
    this.nodeEdits = this.createNodeEdits();
    this.imageInsertion = this.createImageInsertion(attachmentSaveFailedLabel ?? "Could not save the image");
    this.textEditing = this.createTextEditing();
    this.branchTransfer = this.createBranchTransfer(clipboard ?? UNAVAILABLE_BRANCH_CLIPBOARD);
    this.emptySpaceMenu = this.createEmptySpaceMenu(
      addNodeLabel ?? "Add node",
      resetMapLayoutLabel ?? "Reset map to auto-layout",
    );
    this.nodeMenu = this.createNodeMenu(nodeMenuLabels ?? DEFAULT_NODE_MENU_LABELS);
    this.nodeDrag = this.createNodeDrag();
    this.marqueeSelection = this.createMarqueeSelection();
    this.linkBubble = this.createLinkBubble(container, linkBubbleLabels ?? DEFAULT_LINK_BUBBLE_LABELS);
    this.detachInput = this.attachInput(this.renderer.canvasElement);
    this.resizeObserver = new ResizeObserver(() => this.scheduleFrame());
    this.resizeObserver.observe(container);
    this.keyboardAssist = new KeyboardAssist({
      visibleArea: visibleArea ?? null,
      doc: container.ownerDocument,
      doneLabel: doneLabel ?? "Done",
      camera: this.camera,
      canvasElement: this.renderer.canvasElement,
      onDone: () => this.textEditing.commit({ kind: "keyboard" }),
      onVisibleAreaChanged: () => this.onVisibleAreaChanged(),
    });
  }

  getMap(): MindMap {
    return this.nodeDrag.committedMap() ?? this.textEditing.persistedMap();
  }

  loadMap(map: MindMap): void {
    this.mapSession++;
    this.mapEpoch++;
    this.showLoadedMap(map);
  }

  reloadMap(map: MindMap): void {
    this.mapEpoch++;
    this.showLoadedMap(clearPositionsOfReparentedNodes(this.nodeEdits.getDisplayMap(), map));
  }

  private showLoadedMap(map: MindMap): void {
    this.textEditing.cancel();
    this.nodeDrag.cancel();
    this.marqueeSelection.cancel();
    this.nodeEdits.replaceDisplayMap(map);
    this.nodeEdits.clearHistory();
    this.selection.set(null);
    this.layout = null;
    this.sizes = new Map();
    this.scheduleFrame();
  }

  beginEditingNode(nodeId: NodeId): void {
    this.nodeDrag.cancel();
    if (!this.nodeEdits.getDisplayMap().nodes.has(nodeId)) return;
    this.selection.set(nodeId);
    this.renderFrame();
    this.textEditing.beginEditing(nodeId, null);
  }

  /**
   * Undo while an empty new node is open only discards that node. Typed-in new
   * nodes and edits of existing nodes are committed first, then undone.
   */
  undo(): void {
    this.nodeDrag.cancel();
    const isDiscardingEmptyNewNode = this.textEditing.isEmptyNewNode();
    this.commitPendingEdit();
    if (!isDiscardingEmptyNewNode) this.nodeEdits.undo();
  }

  /**
   * Redo with an empty new node open discards the node (no history step),
   * then redoes.
   */
  redo(): void {
    this.nodeDrag.cancel();
    this.commitPendingEdit();
    this.nodeEdits.redo();
  }

  fitToScreen(): void {
    if (!this.isEditingText()) this.viewShortcuts.fitToScreen();
  }

  zoomStep(direction: "in" | "out"): void {
    if (!this.isEditingText()) this.viewShortcuts.zoomStep(direction);
  }

  duplicateSelectedBranch(): void {
    if (this.isEditingText()) return;
    this.nodeDrag.cancel();
    this.branchTransfer.duplicate(this.selection.sole);
  }

  hasSelection(): boolean {
    return this.selection.sole !== null;
  }

  resetSelectedNodeLayout(): void {
    const selectedId = this.selection.sole;
    this.nodeDrag.cancel();
    if (selectedId !== null) this.nodeEdits.resetNodeLayoutOf(selectedId);
  }

  resetMapLayout(): void {
    this.nodeDrag.cancel();
    this.nodeEdits.resetMapLayout();
  }

  setLongPressSeconds(seconds: number): void {
    this.recognizer.setLongPressMs(seconds * MILLISECONDS_PER_SECOND);
  }

  isEditingText(): boolean {
    return this.textEditing.isEditing();
  }

  commitPendingEdit(): void {
    this.textEditing.commit();
  }

  destroy(): void {
    this.commitPendingEdit();
    this.isDestroyed = true;
    this.mapEpoch++;
    this.recognizer.dispose();
    this.camera.destroy();
    this.resizeObserver.disconnect();
    this.keyboardAssist.destroy();
    this.linkBubble.destroy();
    this.detachInput.forEach((detach) => detach());
    this.renderer.destroy();
  }

  private createNodeEdits(): NodeEdits {
    return new NodeEdits({
      selection: this.selection,
      getLayout: () => this.layout,
      getSizes: () => this.sizes,
      onMapChanged: () => this.host.onMapChanged(),
      onHistoryChanged: (canUndo, canRedo) => this.host.onHistoryChanged?.(canUndo, canRedo),
      renderFrame: () => this.renderFrame(),
      scheduleFrame: () => this.scheduleFrame(),
      beginEditingNewNode: (nodeId, origin) => this.textEditing.beginEditing(nodeId, origin),
      rebaseNewNodeOrigin: (edit) => this.textEditing.rebaseNewNodeOrigin(edit),
    });
  }

  private createTextEditing(): TextEditing {
    return new TextEditing({
      selection: this.selection,
      canvasElement: this.renderer.canvasElement,
      getNodeElement: (nodeId) => this.renderer.getNodeElement(nodeId),
      getDisplayMap: () => this.nodeEdits.getDisplayMap(),
      replaceDisplayMap: (map) => this.nodeEdits.replaceDisplayMap(map),
      applyEdit: (edit, undoBase) => this.nodeEdits.applyEdit(edit, undoBase),
      focusCanvas: () => this.renderer.focusCanvas(),
      scheduleFrame: () => this.scheduleFrame(),
      onTextEditEnded: () => this.host.onTextEditEnded(),
      followUp: (followUp, nodeId) => this.followUpTextEdit(followUp, nodeId),
      onPasteImages:
        this.host.saveAttachment === undefined
          ? undefined
          : (nodeId, images, at, sessionId) => void this.imageInsertion.insertPasted(nodeId, images, at, sessionId),
      isAwaitingImage: (nodeId) => this.imageInsertion.isSavingPasteFor(nodeId),
    });
  }

  private createImageInsertion(saveFailedLabel: string): ImageInsertion {
    return new ImageInsertion({
      host: this.host,
      mapEpoch: () => this.getMapEpoch(),
      getMap: () => this.nodeEdits.getDisplayMap(),
      insertIntoDraft: (sessionId, text, at) => this.textEditing.insertIntoDraft(sessionId, text, at),
      appendToNodeText: (nodeId, line) => {
        this.nodeEdits.appendToNodeText(nodeId, line);
        this.textEditing.appendToOpenDraft(nodeId, line);
      },
      labels: { saveFailed: saveFailedLabel },
    });
  }

  private getMapEpoch(): number {
    return this.mapEpoch;
  }

  private followUpTextEdit(followUp: TextEditFollowUp, nodeId: NodeId): void {
    // The layout must include the committed text, so the new node gets the right side and position.
    this.renderFrame();
    if (followUp === "addChild") this.nodeEdits.addChildTo(nodeId);
    else this.nodeEdits.addSiblingTo(nodeId);
  }

  private createBranchTransfer(clipboard: BranchClipboard): BranchTransfer {
    return new BranchTransfer({
      clipboard,
      getMap: () => this.nodeEdits.getDisplayMap(),
      pasteDrafts: (drafts, targetId) => {
        // A drag started while the clipboard was read would otherwise overwrite the paste with its preview map.
        this.nodeDrag.cancel();
        this.nodeEdits.pasteDrafts(drafts, targetId);
      },
      duplicateBranch: (nodeId) => this.nodeEdits.duplicateBranchOf(nodeId),
      commitPendingEdit: () => this.commitPendingEdit(),
      isActive: () => !this.isDestroyed,
      mapSession: () => this.mapSession,
    });
  }

  private createEmptySpaceMenu(addNodeLabel: string, resetMapLayoutLabel: string): EmptySpaceMenu {
    return new EmptySpaceMenu({
      canvasElement: this.renderer.canvasElement,
      addNodeLabel,
      resetMapLayoutLabel,
      getCamera: () => this.camera.getCamera(),
      showMenu: (items, at) => this.host.showMenu(items, at),
      commitPendingEdit: () => this.commitPendingEdit(),
      createNode: (creation) => this.nodeEdits.createNode(creation),
      resetMapLayout: () => this.resetMapLayout(),
    });
  }

  private createNodeMenu(labels: NodeMenuLabels): NodeMenu {
    return new NodeMenu({
      canvasElement: this.renderer.canvasElement,
      labels,
      actions: {
        addChildTo: (nodeId) => this.nodeEdits.addChildTo(nodeId),
        addSiblingTo: (nodeId) => this.nodeEdits.addSiblingTo(nodeId),
        setColor: (nodeId, color) => this.nodeEdits.setColorOf(nodeId, color),
        copyBranch: (nodeId) => this.branchTransfer.copy(nodeId),
        pasteInto: (nodeId) => this.branchTransfer.paste(nodeId),
        duplicateBranch: (nodeId) => this.branchTransfer.duplicate(nodeId),
        toggleCollapse: (nodeId) => this.nodeEdits.toggleCollapseOf(nodeId),
        resetNodeLayout: (nodeId) => this.nodeEdits.resetNodeLayoutOf(nodeId),
        deleteNode: (nodeId) => this.deleteNodeAndFocusCanvas(nodeId),
        addImage: this.addImageActions(),
      },
      getMap: () => this.nodeEdits.getDisplayMap(),
      showMenu: (items, at) => this.host.showMenu(items, at),
      commitPendingEdit: () => this.commitPendingEdit(),
      selectNode: (nodeId) => this.selection.select(nodeId),
    });
  }

  /** Only the image sources the host can serve; the menu item is left out when there are none. */
  private addImageActions(): AddImageActions {
    const canPickFromVault = this.host.pickVaultImage !== undefined;
    const canPickFromDevice = this.host.pickDeviceImage !== undefined && this.host.saveAttachment !== undefined;
    return {
      fromVault: canPickFromVault ? (nodeId) => void this.imageInsertion.insertFromMenu(nodeId, "vault") : undefined,
      fromDevice: canPickFromDevice ? (nodeId) => void this.imageInsertion.insertFromMenu(nodeId, "device") : undefined,
    };
  }

  private createNodeDrag(): NodeDrag {
    return new NodeDrag({
      getMap: () => this.nodeEdits.getDisplayMap(),
      getLayout: () => this.layout,
      getSizes: () => this.sizes,
      getCamera: () => this.camera.getCamera(),
      replaceDisplayMap: (map) => this.nodeEdits.replaceDisplayMap(map),
      applyEdit: (edit) => this.nodeEdits.applyEdit(edit),
      getSelectedIds: () => this.selection.ids,
      selectNode: (nodeId) => this.selection.select(nodeId),
      scheduleFrame: () => this.scheduleFrame(),
    });
  }

  private createMarqueeSelection(): MarqueeSelection {
    return new MarqueeSelection({
      getMap: () => this.nodeEdits.getDisplayMap(),
      getLayout: () => this.layout,
      getSizes: () => this.sizes,
      getCamera: () => this.camera.getCamera(),
      showMarquee: (rect) => this.renderer.setMarquee(rect),
      selectNodes: (nodeIds) => this.selection.selectMany(nodeIds),
      closeMenu: () => this.emptySpaceMenu.close(),
    });
  }

  private createLinkBubble(container: HTMLElement, labels: LinkBubbleLabels): LinkBubbleController {
    const bubble = createLinkBubble(container.ownerDocument, container, labels, () => this.renderer.focusCanvas());
    return new LinkBubbleController({
      bubble,
      getMap: () => this.nodeEdits.getDisplayMap(),
      getNodeElement: (nodeId) => this.renderer.getNodeElement(nodeId) ?? null,
      openLink: (link) => this.host.openLink?.(link),
      focusCanvas: () => this.renderer.focusCanvas(),
    });
  }

  private deleteNodeAndFocusCanvas(nodeId: NodeId): void {
    this.nodeEdits.deleteNode(nodeId);
    this.renderer.focusCanvas();
  }

  private attachInput(canvas: HTMLElement): readonly (() => void)[] {
    const dispatch = (intents: readonly Intent[]): void =>
      intents.forEach((intent) => this.handleIntent(intent));
    return [
      attachPointerSource(canvas, (sample) => dispatch(this.recognizer.handle(sample))),
      attachContextMenuSource(canvas, (sample) => dispatch(this.recognizer.handleContextMenu(sample))),
      attachWheelSource(canvas, (sample) => dispatch(this.recognizer.handleWheel(sample))),
      attachSpaceKeySource(canvas, (isHeld) => this.recognizer.setSpaceHeld(isHeld)),
      attachKeySource(canvas, () => (this.textEditing.isEditing() ? "editing" : "navigate"), (intent) =>
        this.handleIntent(intent),
      ),
      attachNativeGestureGuard(canvas),
    ];
  }

  private handleIntent(intent: Intent): void {
    if (this.isDestroyed) return;
    if (intent.type !== "tap") this.linkBubble.close();
    if (isCameraIntent(intent)) {
      this.camera.handle(intent);
      return;
    }
    // Any other intent arriving mid-drag (a key, a right click) must not build on the preview map.
    if (!isNodeDragIntent(intent)) this.nodeDrag.cancel();
    this.commitPendingEdit();
    switch (intent.type) {
      case "tap":
        return this.handleUserTap(intent.target, intent.isAdditive === true);
      case "doubleTap":
        return this.handleDoubleTap(intent.target, intent.point);
      case "longPress":
      case "contextMenu":
        return this.openContextMenu(intent.target, intent.point);
      case "nodeDragStart":
        return this.nodeDrag.start(intent.nodeId);
      case "nodeDrag":
        return this.nodeDrag.move(intent.dx, intent.dy, intent.point);
      case "nodeDragEnd":
        return this.nodeDrag.end();
      case "nodeDragCancel":
        return this.nodeDrag.cancel();
      case "marqueeStart":
        return this.marqueeSelection.start(intent.origin);
      case "marqueeMove":
        return this.marqueeSelection.move(intent.point);
      case "marqueeEnd":
        return this.marqueeSelection.end();
      case "marqueeCancel":
        return this.marqueeSelection.cancel();
      case "toggleCollapse":
        return this.nodeEdits.toggleCollapseOfSelection();
      case "addChild":
        return this.nodeEdits.addChildToSelection();
      case "addSibling":
        return this.nodeEdits.addSiblingToSelection();
      case "deleteSelection":
        return this.nodeEdits.deleteSelection();
      case "editSelection":
        return this.editSelection();
      case "clearSelection":
        return this.selection.select(null);
      case "navigate":
        return this.navigateSelection(intent.direction);
      case "fitToScreen":
        return this.fitToScreen();
      case "zoomStep":
        return this.zoomStep(intent.direction);
      case "copyBranch":
        return this.ifSingleSelection(() => this.branchTransfer.copy(this.selection.current));
      case "pasteBranch":
        return this.ifSingleSelection(() => this.branchTransfer.paste(this.selection.current));
      case "duplicateBranch":
        return this.ifSingleSelection(() => this.branchTransfer.duplicate(this.selection.current));
      case "undo":
        return this.undo();
      case "redo":
        return this.redo();
    }
  }

  private openContextMenu(target: HitTarget, point: ScreenPoint): void {
    switch (target.kind) {
      case "canvas":
        return this.emptySpaceMenu.requestMenu(target, point);
      case "node":
        return this.nodeMenu.requestMenu(target, point);
      case "add-child":
      case "add-sibling":
      case "collapse-toggle":
        return;
    }
  }

  private ifSingleSelection(action: () => void): void {
    if (!this.selection.isMultiple) action();
  }

  private handleUserTap(target: HitTarget, isAdditive: boolean): void {
    this.handleTap(target, isAdditive);
    this.linkBubble.onNodeTap(target.kind === "node" ? target.nodeId : null, isAdditive);
  }

  private handleTap(target: HitTarget, isAdditive = false): void {
    switch (target.kind) {
      case "node":
        return isAdditive ? this.selection.toggle(target.nodeId) : this.selection.select(target.nodeId);
      case "canvas":
        return this.selection.select(null);
      case "add-child":
        return this.nodeEdits.addChildTo(target.nodeId);
      case "add-sibling":
        return this.nodeEdits.addSiblingTo(target.nodeId);
      case "collapse-toggle":
        return this.toggleCollapseFromIndicator(target.nodeId);
    }
  }

  private toggleCollapseFromIndicator(nodeId: NodeId): void {
    this.selection.select(nodeId);
    this.nodeEdits.toggleCollapseOf(nodeId);
  }

  private handleDoubleTap(target: HitTarget, point: ScreenPoint): void {
    this.handleTap(target);
    if (target.kind === "node") this.textEditing.beginEditing(target.nodeId, null);
    if (target.kind === "canvas") this.emptySpaceMenu.addRootAt(point);
  }

  private navigateSelection(direction: NavigationDirection): void {
    if (this.layout === null) return;
    const targetId = navigate(this.nodeEdits.getDisplayMap(), this.layout, this.selection.current, direction);
    if (targetId === null) return;
    this.selection.select(targetId);
    this.viewShortcuts.revealNode(targetId);
  }

  private editSelection(): void {
    const selectedId = this.selection.sole;
    if (selectedId !== null) this.textEditing.beginEditing(selectedId, null);
  }

  private scheduleFrame(): void {
    if (this.isFramePending || this.isDestroyed) return;
    this.isFramePending = true;
    this.requestFrame(() => {
      this.isFramePending = false;
      if (!this.isDestroyed) this.renderFrame();
    });
  }

  private onVisibleAreaChanged(): void {
    if (this.textEditing.isEditing()) this.scheduleFrame();
  }

  private renderFrame(): void {
    const displayMap = this.nodeEdits.getDisplayMap();
    this.linkBubble.sync(displayMap);
    this.renderer.syncContent(displayMap, this.currentRenderUi());
    this.sizes = this.renderer.measure();
    this.layout = computeLayout(displayMap, this.sizes);
    this.renderer.place(displayMap, this.layout);
    this.keyboardAssist.sync(this.textEditing.currentDraft()?.nodeId ?? null, this.layout, this.sizes);
  }

  private currentRenderUi(): RenderUi {
    return {
      editing: this.textEditing.currentDraft(),
      selectedIds: new Set(this.selection.ids),
      dropTargetId: this.nodeDrag.dropTargetId(),
    };
  }
}
