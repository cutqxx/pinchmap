import { setNodeText } from "../commands";
import { getNode, isEmptyNodeText } from "../model";
import type { MindMap, NodeId } from "../model";
import { asOwnLines } from "./imagePaste";
import type { PastedImage, TextRange } from "./imagePaste";
import type { Selection } from "./selection";
import { beginTextEdit } from "./textEditSession";
import type { TextEditEnd, TextEditFollowUp, TextEditSession } from "./textEditSession";

export interface EditingState {
  readonly nodeId: NodeId;
  /** Tells this input apart from a later one on the same node. */
  readonly sessionId: number;
  readonly session: TextEditSession;
  draftText: string;
  /** Kept in step with edits that land while the new node is still being typed (see rebaseNewNodeOrigin). */
  newNode: NewNodeOrigin | null;
}

export interface NewNodeOrigin {
  readonly mapBeforeCreation: MindMap;
  readonly selectionBeforeCreation: NodeId | null;
}

export interface EditingDraft {
  readonly nodeId: NodeId;
  readonly draftText: string;
}

export interface TextEditingDeps {
  readonly selection: Selection;
  readonly canvasElement: HTMLElement;
  getNodeElement(nodeId: NodeId): HTMLElement | undefined;
  getDisplayMap(): MindMap;
  replaceDisplayMap(map: MindMap): void;
  applyEdit(command: (map: MindMap) => MindMap, undoBase?: MindMap): void;
  focusCanvas(): void;
  scheduleFrame(): void;
  onTextEditEnded(): void;
  /** Creates the node asked for by Enter or Tab, next to or under the edited node. */
  followUp(followUp: TextEditFollowUp, nodeId: NodeId): void;
  /** When given, images pasted into the input are handed here, with the id of the input, instead of being pasted. */
  readonly onPasteImages?: (nodeId: NodeId, images: PastedImage[], at: TextRange, sessionId: number) => void;
  /** True while an image pasted into the node is still being saved; such a node is not empty, only not filled yet. */
  isAwaitingImage?(nodeId: NodeId): boolean;
}

/**
 * One edit session = one change: the map is only edited when the session ends,
 * either by committing the final text or by discarding a new node left empty
 * (unless it is the only node of the map: a map keeps at least one, even blank, root;
 * or an image pasted into it is still being saved).
 */
export class TextEditing {
  private editing: EditingState | null = null;
  private lastSessionId = 0;

  constructor(private readonly deps: TextEditingDeps) {}

  /**
   * The map as it should be persisted. While a newly created node is still being
   * typed into, the display map already contains it but the persisted map does not.
   */
  persistedMap(): MindMap {
    return this.editing?.newNode?.mapBeforeCreation ?? this.deps.getDisplayMap();
  }

  isEditing(): boolean {
    return this.editing !== null;
  }

  currentDraft(): EditingDraft | null {
    const editing = this.editing;
    return editing && { nodeId: editing.nodeId, draftText: editing.draftText };
  }

  /** An open new node with nothing in it yet; one awaiting a pasted image is not empty. */
  isEmptyNewNode(): boolean {
    const editing = this.editing;
    return editing?.newNode != null && this.isLeftEmpty(editing.nodeId, editing.draftText);
  }

  commit(end?: TextEditEnd): void {
    this.editing?.session.commit(end);
  }

  cancel(): void {
    this.editing?.session.cancel();
    this.editing = null;
  }

  /**
   * Puts the text on its own lines into the given input, as if typed there. False when that
   * input has ended, even if another input of the same node is open now: its cursor
   * position means nothing there, so the caller falls back to appending.
   */
  insertIntoDraft(sessionId: number, text: string, at: TextRange): boolean {
    const editing = this.editing;
    if (editing === null || editing.sessionId !== sessionId) return false;
    editing.session.insertAt(asOwnLines(text, editing.draftText, at), at);
    return true;
  }

  /**
   * An edit that lands while a new node is being typed (an image link saved for another node)
   * must also reach the map from before the creation: a discard restores that map and the
   * commit uses it as the undo base, so otherwise the edit would be lost or undone with the node.
   * Returns the undo base for the edit itself (the map before creation as it was), or
   * undefined when no new node is open and the edit simply builds on the current map.
   */
  rebaseNewNodeOrigin(edit: (map: MindMap) => MindMap): MindMap | undefined {
    const newNode = this.editing?.newNode;
    if (this.editing === null || newNode === null || newNode === undefined) return undefined;
    this.editing.newNode = { ...newNode, mapBeforeCreation: edit(newNode.mapBeforeCreation) };
    return newNode.mapBeforeCreation;
  }

  /** A line appended to the node underneath its open input also goes into the draft, so the commit keeps it. */
  appendToOpenDraft(nodeId: NodeId, line: string): void {
    if (this.editing?.nodeId === nodeId) this.editing.session.appendLine(line);
  }

  beginEditing(nodeId: NodeId, newNode: NewNodeOrigin | null): void {
    const nodeElement = this.deps.getNodeElement(nodeId);
    if (nodeElement === undefined) return;
    const text = getNode(this.deps.getDisplayMap(), nodeId).text;
    const { onPasteImages } = this.deps;
    const sessionId = ++this.lastSessionId;
    this.editing = {
      nodeId,
      sessionId,
      draftText: text,
      newNode,
      session: beginTextEdit({
        nodeElement,
        initialText: text,
        onDraftChanged: (draft) => this.updateDraft(draft),
        onCommitted: (finalText, end) => this.finishEditing(nodeId, finalText, end),
        onPasteImages: onPasteImages && ((images, at) => onPasteImages(nodeId, images, at, sessionId)),
      }),
    };
    this.deps.scheduleFrame();
  }

  private updateDraft(draftText: string): void {
    if (this.editing === null) return;
    this.editing.draftText = draftText;
    this.deps.scheduleFrame();
  }

  private finishEditing(nodeId: NodeId, finalText: string, end: TextEditEnd): void {
    const newNode = this.editing?.newNode ?? null;
    this.editing = null;
    const isDiscarded = newNode !== null && this.isEmptyNewNodeToDrop(nodeId, finalText, newNode);
    if (isDiscarded) {
      this.discardNewNode(newNode);
    } else {
      this.commitText(nodeId, finalText, this.undoBaseOf(newNode, finalText));
    }
    if (this.shouldRefocusCanvas(end)) this.deps.focusCanvas();
    this.deps.scheduleFrame();
    this.deps.onTextEditEnded();
    // An empty new node is dropped, not followed: Enter or Tab on it just ends the input.
    const followUp = end.kind === "keyboard" ? end.followUp : undefined;
    if (followUp !== undefined && !isDiscarded) this.deps.followUp(followUp, nodeId);
  }

  /**
   * An empty new node is dropped, unless it is the only node of the map, or an image pasted
   * into it is still being saved: dropping it then would leave the link nowhere to land.
   * Such a node is committed empty and receives the link as its own undo step.
   */
  private isEmptyNewNodeToDrop(nodeId: NodeId, finalText: string, newNode: NewNodeOrigin): boolean {
    return this.isLeftEmpty(nodeId, finalText) && newNode.mapBeforeCreation.nodes.size > 0;
  }

  private isLeftEmpty(nodeId: NodeId, text: string): boolean {
    return isEmptyNodeText(text) && !(this.deps.isAwaitingImage?.(nodeId) ?? false);
  }

  /** A committed new node undoes to the map before it; the blank root of an empty map is no step of its own. */
  private undoBaseOf(newNode: NewNodeOrigin | null, finalText: string): MindMap | undefined {
    if (newNode === null) return undefined;
    const isBlankOnlyRoot = isEmptyNodeText(finalText) && newNode.mapBeforeCreation.nodes.size === 0;
    return isBlankOnlyRoot ? undefined : newNode.mapBeforeCreation;
  }

  private shouldRefocusCanvas(end: TextEditEnd): boolean {
    if (end.kind === "keyboard") return true;
    if (end.kind === "programmatic") return false;
    const target = end.focusTarget;
    return target instanceof Node && this.deps.canvasElement.contains(target);
  }

  private discardNewNode({ mapBeforeCreation, selectionBeforeCreation }: NewNodeOrigin): void {
    this.deps.replaceDisplayMap(mapBeforeCreation);
    this.deps.selection.set(selectionBeforeCreation);
  }

  private commitText(nodeId: NodeId, finalText: string, undoBase?: MindMap): void {
    this.deps.applyEdit((map) => setNodeText(map, { nodeId, text: finalText }), undoBase);
  }
}
