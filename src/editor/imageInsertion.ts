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
  /** Lets the user choose an image already in the vault; resolves to its link text (an embed), or null when nothing was chosen. */
  pickVaultImage?(): Promise<string | null>;
  /** Lets the user choose an image file on the device; resolves to null when nothing was chosen. */
  pickDeviceImage?(): Promise<AttachmentFile | null>;
  notify(message: string): void;
}

export interface ImageInsertionDeps {
  readonly host: ImageInsertionHost;
  /** Changes whenever the map is loaded, reloaded or closed; an insertion started before must not land afterwards. */
  mapEpoch(): number;
  getMap(): MindMap;
  /** Puts the text into the input the paste came from; false when that input is no longer open. */
  insertIntoDraft(sessionId: number, text: string, at: TextRange): boolean;
  /** Adds the line at the end of the node text as one undo step. */
  appendToNodeText(nodeId: NodeId, line: string): void;
  readonly labels: { readonly saveFailed: string };
}

/** Files saved for a node that disappeared meanwhile stay in the vault; say which, so they can be found. */
function warnUnlinked(links: readonly string[]): void {
  console.warn(`Pinchmap: saved image left unlinked because its node or map is gone: ${links.join(", ")}`);
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Saves images first and only then touches the map, after checking that the target still exists.
 * A saved file always stays in the vault, whatever happens to the map meanwhile.
 */
export class ImageInsertion {
  /** How many pastes per node are still saving. */
  private readonly savingPastes = new Map<NodeId, number>();

  constructor(private readonly deps: ImageInsertionDeps) {}

  /** True while images pasted into the node are still being saved. */
  isSavingPasteFor(nodeId: NodeId): boolean {
    return this.savingPastes.has(nodeId);
  }

  /**
   * The links land at the paste position only while the very input the paste came from
   * (`sessionId`) is still open; otherwise they go to the end of the node text as one undo step.
   */
  async insertPasted(nodeId: NodeId, images: readonly PastedImage[], at: TextRange, sessionId: number): Promise<void> {
    const epoch = this.deps.mapEpoch();
    this.countPaste(nodeId, +1);
    try {
      const links = await this.saveAll(images);
      if (links === null || links.length === 0) return;
      if (this.isStillTarget(nodeId, epoch)) this.insertLinks(nodeId, links.join("\n"), at, sessionId);
      else warnUnlinked(links);
    } finally {
      this.countPaste(nodeId, -1);
    }
  }

  private insertLinks(nodeId: NodeId, text: string, at: TextRange, sessionId: number): void {
    if (!this.deps.insertIntoDraft(sessionId, text, at)) this.deps.appendToNodeText(nodeId, text);
  }

  /** Appends the link of an image chosen from the vault, or saved from a file chosen on the device, to the node text. */
  async insertFromMenu(nodeId: NodeId, source: "vault" | "device"): Promise<void> {
    const epoch = this.deps.mapEpoch();
    const link = await this.reportingFailure(() =>
      source === "vault" ? this.pickVaultLink() : this.saveDeviceImage(nodeId, epoch),
    );
    if (link === null) return;
    if (this.isStillTarget(nodeId, epoch)) this.deps.appendToNodeText(nodeId, link);
    else if (source === "device") warnUnlinked([link]);
  }

  private async pickVaultLink(): Promise<string | null> {
    return (await this.deps.host.pickVaultImage?.()) ?? null;
  }

  /** Saves the chosen file only while the target is still there; null when nothing was chosen or the target is gone. */
  private async saveDeviceImage(nodeId: NodeId, epoch: number): Promise<string | null> {
    const saveAttachment = this.deps.host.saveAttachment?.bind(this.deps.host);
    const file = (await this.deps.host.pickDeviceImage?.()) ?? null;
    if (saveAttachment === undefined || file === null || !this.isStillTarget(nodeId, epoch)) return null;
    return saveAttachment(file);
  }

  /** Links of the saved images in the given order, or null after the first failure (already reported). */
  private async saveAll(images: readonly PastedImage[]): Promise<string[] | null> {
    const saveAttachment = this.deps.host.saveAttachment?.bind(this.deps.host);
    if (saveAttachment === undefined) return null;
    const links: string[] = [];
    const saved = await this.reportingFailure(async () => {
      for (const image of images) {
        const extension = imageExtensionOf(image);
        if (extension === null) continue;
        links.push(await saveAttachment({ name: null, extension, data: await image.arrayBuffer() }));
      }
      return links;
    });
    if (saved === null && links.length > 0) warnUnlinked(links);
    return saved;
  }

  /** Runs the work; a failure is shown to the user with its reason and yields null. */
  private async reportingFailure<T>(work: () => Promise<T>): Promise<T | null> {
    try {
      return await work();
    } catch (error) {
      console.error("Pinchmap: image insertion failed", error);
      this.deps.host.notify(`${this.deps.labels.saveFailed}: ${reasonOf(error)}`);
      return null;
    }
  }

  private isStillTarget(nodeId: NodeId, epoch: number): boolean {
    return this.deps.mapEpoch() === epoch && this.deps.getMap().nodes.has(nodeId);
  }

  private countPaste(nodeId: NodeId, change: 1 | -1): void {
    const count = (this.savingPastes.get(nodeId) ?? 0) + change;
    if (count > 0) this.savingPastes.set(nodeId, count);
    else this.savingPastes.delete(nodeId);
  }
}
