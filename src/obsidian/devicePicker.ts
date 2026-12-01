/**
 * Opens the system file chooser through a hidden file input and resolves to the chosen file, or null when the
 * chooser is cancelled. The input never stays in the document. If the platform fires neither event, the
 * promise stays pending, which has no side effect.
 */
export function pickDeviceFile(doc: Document, accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.hidden = true;
    const finish = (file: File | null): void => {
      input.remove();
      resolve(file);
    };
    input.addEventListener("change", () => finish(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => finish(null));
    doc.body.appendChild(input);
    input.click();
  });
}
