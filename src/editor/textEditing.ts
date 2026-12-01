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
  readonly session: TextEditSession;
  draftText: string;
  readonly newNode: NewNodeOrigin | null;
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
  /** When given, images pasted into the input are handed here instead of being pasted. */
  readonly onPasteImages?: (nodeId: NodeId, images: PastedImage[], at: TextRange) => void;
}

/**
 * One edit session = one change: the map is only edited when the session ends,
 * either by committing the final text or by discarding a new node left empty
 * (unless it is the only node of the map: a map keeps at least one, even blank, root).
 */
export class TextEditing {
  private editing: EditingState | null = null;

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

  isEmptyNewNode(): boolean {
    return this.editing !== null && this.editing.newNode !== null && isEmptyNodeText(this.editing.draftText);
  }

  commit(end?: TextEditEnd): void {
    this.editing?.session.commit(end);
  }

  cancel(): void {
    this.editing?.session.cancel();
    this.editing = null;
  }

  /**
   * Puts the text on its own lines into the open input of the node, as if typed there.
   * False when that node's input is not open (any more), so the caller can fall back.
   */
  insertIntoDraft(nodeId: NodeId, text: string, at: TextRange): boolean {
    const editing = this.editing;
    if (editing === null || editing.nodeId !== nodeId) return false;
    editing.session.insertAt(asOwnLines(text, editing.draftText, at), at);
    return true;
  }

  beginEditing(nodeId: NodeId, newNode: NewNodeOrigin | null): void {
    const nodeElement = this.deps.getNodeElement(nodeId);
    if (nodeElement === undefined) return;
    const text = getNode(this.deps.getDisplayMap(), nodeId).text;
    const { onPasteImages } = this.deps;
    this.editing = {
      nodeId,
      draftText: text,
      newNode,
      session: beginTextEdit({
        nodeElement,
        initialText: text,
        onDraftChanged: (draft) => this.updateDraft(draft),
        onCommitted: (finalText, end) => this.finishEditing(nodeId, finalText, end),
        onPasteImages: onPasteImages && ((images, at) => onPasteImages(nodeId, images, at)),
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
    const isDiscarded = newNode !== null && isEmptyNodeText(finalText) && newNode.mapBeforeCreation.nodes.size > 0;
    if (isDiscarded) {
      this.discardNewNode(newNode);
    } else {
      this.commitText(nodeId, finalText, newNode?.mapBeforeCreation);
    }
    if (this.shouldRefocusCanvas(end)) this.deps.focusCanvas();
    this.deps.scheduleFrame();
    this.deps.onTextEditEnded();
    // An empty new node is dropped, not followed: Enter or Tab on it just ends the input.
    const followUp = end.kind === "keyboard" ? end.followUp : undefined;
    if (followUp !== undefined && !isDiscarded) this.deps.followUp(followUp, nodeId);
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
