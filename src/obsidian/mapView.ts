import { Notice, TextFileView } from "obsidian";
import type { TAbstractFile, TFile, WorkspaceLeaf } from "obsidian";
import { MapEditor } from "../editor";
import type { AttachmentFile } from "../editor";
import { IMAGE_EXTENSIONS, imageExtensionOf } from "../model";
import type { MindMap, NodeLink } from "../model";
import { parseMapFile, serializeMapFile } from "../format";
import type { ParsedMapFile } from "../format";
import { createDebouncedSave } from "./autosave";
import { createVisibleAreaSource } from "./visibleArea";
import { showObsidianMenu } from "./showMenu";
import { ExternalChangeGate } from "./externalChangeGate";
import { registerViewZoomHotkeys } from "./viewZoomHotkeys";
import { registerViewBranchHotkeys } from "./viewBranchHotkeys";
import { createBranchClipboard, textClipboardOf } from "./branchClipboard";
import { createNodeContentRenderer } from "./nodeContentRenderer";
import { openNodeLink } from "./openNodeLink";
import { createAttachmentSaver } from "./attachmentSaver";
import { pickVaultImage } from "./vaultImageModal";
import { pickDeviceFile } from "./devicePicker";
import { t } from "./i18n";

export const MAP_VIEW_TYPE = "pinchmap-view";

const AUTOSAVE_DELAY_MS = 1000;
const VIEW_ICON = "network";
const HISTORY_ACTION_CLASS = "pinchmap-history-action";

function setActionEnabled(action: HTMLElement, isEnabled: boolean): void {
  action.setAttribute("aria-disabled", String(!isEnabled));
}

export class MapView extends TextFileView {
  private readonly editor: MapEditor;
  private readonly nodeContent = createNodeContentRenderer({
    app: this.app,
    owner: this,
    sourcePath: () => this.file?.path ?? "",
  });
  private readonly autosave = createDebouncedSave(
    () => this.saveUnlessReloadDeferred(),
    AUTOSAVE_DELAY_MS,
    (error) => this.reportSaveFailure(error),
  );
  private parsedFile: ParsedMapFile = parseMapFile("");
  private readonly externalChanges = new ExternalChangeGate({
    isEditingText: () => this.editor.isEditingText(),
    reload: (text) => this.reloadFromExternalChange(text),
    onReloadDeferred: () => this.holdUnsavedEditsForDeferredReload(),
  });
  private hasUnsavedEditsHeldBack = false;
  private readonly undoAction: HTMLElement;
  private readonly redoAction: HTMLElement;

  private readonly notify = (message: string): void => {
    new Notice(message);
  };

  private readonly saveAttachment = createAttachmentSaver({
    getAvailablePath: (filename, sourcePath) => this.app.fileManager.getAvailablePathForAttachment(filename, sourcePath),
    createBinary: (path, data) => this.app.vault.createBinary(path, data),
    linkTextFor: (file, sourcePath) => this.app.fileManager.generateMarkdownLink(file, sourcePath),
    sourcePath: () => this.file?.path ?? "",
    now: () => new Date(),
  });

  constructor(leaf: WorkspaceLeaf, longPressSeconds: number) {
    super(leaf);
    this.contentEl.classList.add("pinchmap-view");
    this.editor = new MapEditor({
      container: this.contentEl,
      visibleArea: createVisibleAreaSource(this.contentEl.ownerDocument.defaultView ?? window),
      doneLabel: t("done"),
      addNodeLabel: t("addNode"),
      resetMapLayoutLabel: t("resetMapLayoutCommand"),
      nodeMenuLabels: {
        addChild: t("addChild"), addSibling: t("addSibling"),
        addImage: t("addImage"), addImageFromVault: t("addImageFromVault"), addImageFromDevice: t("addImageFromDevice"),
        color: t("color"), noColor: t("noColor"),
        colorNames: {
          red: t("colorRed"), orange: t("colorOrange"), yellow: t("colorYellow"),
          green: t("colorGreen"), cyan: t("colorCyan"), purple: t("colorPurple"),
        },
        copy: t("copy"), paste: t("paste"), duplicate: t("duplicate"),
        collapse: t("collapse"), expand: t("expand"),
        resetLayout: t("resetNodeLayout"),
        delete: t("delete"),
      },
      longPressSeconds,
      clipboard: createBranchClipboard(textClipboardOf(this.contentEl.ownerDocument.defaultView ?? window)),
      renderNodeContent: this.nodeContent.render,
      linkBubbleLabels: { open: t("linkBubbleOpen") },
      attachmentSaveFailedLabel: t("attachmentSaveFailed"),
      labels: { addChild: t("addChild"), addSibling: t("addSibling"), collapse: t("collapse"), expand: t("expand") },
      host: {
        onMapChanged: () => this.autosave.schedule(),
        onHistoryChanged: (canUndo, canRedo) => this.showHistoryAvailability(canUndo, canRedo),
        onTextEditEnded: () => this.externalChanges.resumeAfterTextEdit(),
        showMenu: showObsidianMenu,
        notify: this.notify,
        openLink: (link) => this.openLink(link),
        saveAttachment: this.saveAttachment,
        pickVaultImage: () => pickVaultImage(this.app, this.file?.path ?? ""),
        pickDeviceImage: () => this.pickDeviceImage(),
      },
    });
    this.redoAction = this.addHistoryAction("redo-2", t("redo"), () => this.editor.redo());
    this.undoAction = this.addHistoryAction("undo-2", t("undo"), () => this.editor.undo());
    this.showHistoryAvailability(false, false);
    if (this.scope) {
      registerViewZoomHotkeys(this.scope, this.editor);
      registerViewBranchHotkeys(this.scope, this.editor);
    }
    this.registerAppBackgroundListeners();
    this.registerEvent(this.app.vault.on("modify", (file) => void this.handleVaultModify(file)));
  }

  getViewType(): string {
    return MAP_VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.file?.basename ?? t("viewName");
  }

  getIcon(): string {
    return VIEW_ICON;
  }

  getViewData(): string {
    const text = serializeMapFile(this.editor.getMap(), this.parsedFile.source);
    this.externalChanges.noteKnownText(text);
    return text;
  }

  setViewData(data: string, clear: boolean): void {
    if (clear) {
      this.externalChanges.startFrom(data);
      this.loadText(data);
    } else {
      this.externalChanges.receive(data);
    }
  }

  setLongPressSeconds(seconds: number): void {
    this.editor.setLongPressSeconds(seconds);
  }

  hasSelectedNode(): boolean {
    return this.editor.hasSelection();
  }

  resetSelectedNodeLayout(): void {
    this.editor.resetSelectedNodeLayout();
  }

  resetMapLayout(): void {
    this.editor.resetMapLayout();
  }

  beginEditingFirstRoot(): void {
    const [firstRootId] = this.editor.getMap().rootIds;
    if (firstRootId !== undefined) this.editor.beginEditingNode(firstRootId);
  }

  clear(): void {
    this.setViewData("", true);
  }

  async onUnloadFile(file: TFile): Promise<void> {
    this.editor.commitPendingEdit();
    await this.autosave.flush();
    await super.onUnloadFile(file);
  }

  /** The image file chosen on the device, ready to be saved; null when nothing was chosen or it is not an image. */
  private async pickDeviceImage(): Promise<AttachmentFile | null> {
    const file = await pickDeviceFile(this.contentEl.ownerDocument, IMAGE_EXTENSIONS.map((extension) => `.${extension}`).join(",") + ",image/*");
    const extension = file === null ? null : imageExtensionOf(file);
    if (file === null || extension === null) return null;
    return { name: file.name, extension, data: await file.arrayBuffer() };
  }

  private openLink(link: NodeLink): void {
    openNodeLink(link, {
      openLinkText: (target, sourcePath, newLeaf) => void this.app.workspace.openLinkText(target, sourcePath, newLeaf),
      openExternal: (url) => void window.open(url, "_blank"),
      sourcePath: this.file?.path ?? "",
    });
  }

  private registerAppBackgroundListeners(): void {
    const doc = this.contentEl.ownerDocument;
    this.registerDomEvent(doc, "visibilitychange", () => {
      if (doc.visibilityState === "hidden") this.commitEditAndSaveNow();
    });
    this.registerDomEvent(doc.defaultView ?? window, "pagehide", () => this.commitEditAndSaveNow());
  }

  /** The app may be unloaded once it is in the background, so nothing may wait for a blur or a timer. */
  private commitEditAndSaveNow(): void {
    this.editor.commitPendingEdit();
    this.autosave.flush().catch(() => this.autosave.schedule());
  }

  private reportSaveFailure(error: unknown): void {
    console.error("Pinchmap: autosave failed", error);
    const reason = error instanceof Error ? error.message : String(error);
    this.notify(`${t("saveFailed")} (${reason})`);
  }

  private addHistoryAction(icon: string, label: string, run: () => void): HTMLElement {
    const action = this.addAction(icon, label, () => {
      if (action.getAttribute("aria-disabled") !== "true") run();
    });
    action.classList.add(HISTORY_ACTION_CLASS);
    return action;
  }

  private showHistoryAvailability(canUndo: boolean, canRedo: boolean): void {
    setActionEnabled(this.undoAction, canUndo);
    setActionEnabled(this.redoAction, canRedo);
  }

  private async handleVaultModify(file: TAbstractFile): Promise<void> {
    if (this.file === null || file.path !== this.file.path) return;
    const text = await this.app.vault.read(this.file);
    this.externalChanges.receive(text);
  }

  private async saveUnlessReloadDeferred(): Promise<void> {
    if (this.externalChanges.hasDeferredReload()) {
      this.hasUnsavedEditsHeldBack = true;
      return;
    }
    await this.save();
  }

  private holdUnsavedEditsForDeferredReload(): void {
    if (this.autosave.hasPending()) this.hasUnsavedEditsHeldBack = true;
    this.autosave.cancel();
  }

  private reloadFromExternalChange(text: string): void {
    const hadUnsavedChanges = this.autosave.hasPending() || this.hasUnsavedEditsHeldBack;
    this.autosave.cancel();
    this.loadText(text, (map) => this.editor.reloadMap(map));
    if (hadUnsavedChanges) this.notify(t("mapUpdatedExternally"));
  }

  private loadText(data: string, load = (map: MindMap) => this.editor.loadMap(map)): void {
    this.hasUnsavedEditsHeldBack = false;
    this.parsedFile = parseMapFile(data);
    load(this.parsedFile.map);
    if (this.parsedFile.isLayoutUnreadable) this.notify(t("layoutUnreadable"));
  }

  async onClose(): Promise<void> {
    this.editor.destroy();
    this.nodeContent.dispose();
    await this.autosave.flush();
  }
}
