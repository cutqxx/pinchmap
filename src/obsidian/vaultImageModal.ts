import { FuzzySuggestModal } from "obsidian";
import type { App, TFile } from "obsidian";
import { asEmbedLink } from "./attachmentSaver";
import { imageFilesOf } from "./vaultImages";

class VaultImageModal extends FuzzySuggestModal<TFile> {
  private isResolved = false;

  constructor(
    app: App,
    private readonly sourcePath: string,
    private readonly resolve: (link: string | null) => void,
  ) {
    super(app);
  }

  getItems(): TFile[] {
    return imageFilesOf(this.app.vault.getFiles());
  }

  getItemText(file: TFile): string {
    return file.path;
  }

  onChooseItem(file: TFile): void {
    this.settle(asEmbedLink(this.app.fileManager.generateMarkdownLink(file, this.sourcePath)));
  }

  onClose(): void {
    super.onClose();
    // onClose runs before onChooseItem, so "closed without a choice" is decided one tick later.
    window.setTimeout(() => this.settle(null), 0);
  }

  private settle(link: string | null): void {
    if (this.isResolved) return;
    this.isResolved = true;
    this.resolve(link);
  }
}

/** Opens a fuzzy search over the image files of the vault; resolves to an embed link, or null when closed without a choice. */
export function pickVaultImage(app: App, sourcePath: string): Promise<string | null> {
  return new Promise((resolve) => new VaultImageModal(app, sourcePath, resolve).open());
}
