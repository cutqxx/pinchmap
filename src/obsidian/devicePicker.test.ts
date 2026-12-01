// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { pickDeviceFile } from "./devicePicker";

afterEach(() => {
  document.body.innerHTML = "";
});

function fileInput(): HTMLInputElement {
  const input = document.body.querySelector("input");
  if (input === null) throw new Error("no file input in the document");
  return input;
}

function chooseFile(input: HTMLInputElement, file: File): void {
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new Event("change"));
}

describe("pickDeviceFile", () => {
  it("opens a hidden file input that accepts the given types", () => {
    void pickDeviceFile(document, "image/*");

    const input = fileInput();
    expect(input.type).toBe("file");
    expect(input.accept).toBe("image/*");
    expect(input.hidden).toBe(true);
  });

  it("opens the system chooser by clicking the input", () => {
    let clicks = 0;
    const original = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = () => void clicks++;

    void pickDeviceFile(document, "image/*");

    HTMLInputElement.prototype.click = original;
    expect(clicks).toBe(1);
  });

  it("resolves to the chosen file and removes the input", async () => {
    const result = pickDeviceFile(document, "image/*");
    const file = new File(["x"], "photo.png", { type: "image/png" });

    chooseFile(fileInput(), file);

    await expect(result).resolves.toBe(file);
    expect(document.body.querySelector("input")).toBeNull();
  });

  it("resolves to null on cancel and removes the input", async () => {
    const result = pickDeviceFile(document, "image/*");

    fileInput().dispatchEvent(new Event("cancel"));

    await expect(result).resolves.toBeNull();
    expect(document.body.querySelector("input")).toBeNull();
  });

  it("resolves to null when the change event carries no file", async () => {
    const result = pickDeviceFile(document, "image/*");
    const input = fileInput();
    Object.defineProperty(input, "files", { value: [], configurable: true });

    input.dispatchEvent(new Event("change"));

    await expect(result).resolves.toBeNull();
    expect(document.body.querySelector("input")).toBeNull();
  });
});
