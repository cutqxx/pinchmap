import { imageExtensionOf } from "../model";
import type { MindMap, NodeId } from "../model";
import type { PastedImage, TextRange } from "./imagePaste";

/** An image for the host to store in the vault; a null name asks the host for "Pasted image <timestamp>.<extension>". */
export interface AttachmentFile {
  readonly name: string | null;
  readonly extension: string;
  readonly data: ArrayBuffer;
}

export interface ImageInsertionHost {
  /** Stores the file without overwriting anything and resolves to the link text for it (an embed, starting with "!"). */
  saveAttachment?(file: AttachmentFile): Promise<string>;
  notify(message: string): void;
}

export interface ImageInsertionDeps {
  readonly host: ImageInsertionHost;
  /** Changes whenever the map is loaded, reloaded or closed; an insertion started before must not land afterwards. */
  mapEpoch(): number;
  getMap(): MindMap;
  isEditing(nodeId: NodeId): boolean;
  /** Puts the text into the open input of the node; false when that input is no longer open. */
  insertIntoDraft(nodeId: NodeId, text: string, at: TextRange): boolean;
  /** Adds the line at the end of the node text as one undo step. */
  appendToNodeText(nodeId: NodeId, line: string): void;
  readonly labels: { readonly saveFailed: string };
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Saves images first and only then touches the map, after checking that the target still exists.
 * A saved file always stays in the vault, whatever happens to the map meanwhile.
 */
export class ImageInsertion {
  constructor(private readonly deps: ImageInsertionDeps) {}

  async insertPasted(nodeId: NodeId, images: readonly PastedImage[], at: TextRange): Promise<void> {
    const epoch = this.deps.mapEpoch();
    const links = await this.saveAll(images);
    if (links === null || links.length === 0 || !this.isStillTarget(nodeId, epoch)) return;
    const text = links.join("\n");
    if (this.deps.isEditing(nodeId) && this.deps.insertIntoDraft(nodeId, text, at)) return;
    this.deps.appendToNodeText(nodeId, text);
  }

  /** Links of the saved images in the given order, or null after the first failure (already reported). */
  private async saveAll(images: readonly PastedImage[]): Promise<string[] | null> {
    const saveAttachment = this.deps.host.saveAttachment?.bind(this.deps.host);
    if (saveAttachment === undefined) return null;
    const links: string[] = [];
    try {
      for (const image of images) {
        const extension = imageExtensionOf(image);
        if (extension === null) continue;
        links.push(await saveAttachment({ name: null, extension, data: await image.arrayBuffer() }));
      }
    } catch (error) {
      this.deps.host.notify(`${this.deps.labels.saveFailed}: ${reasonOf(error)}`);
      return null;
    }
    return links;
  }

  private isStillTarget(nodeId: NodeId, epoch: number): boolean {
    return this.deps.mapEpoch() === epoch && this.deps.getMap().nodes.has(nodeId);
  }
}
