import { describe, expect, it } from "vitest";
import { pastedImageName } from "./pastedImageName";

describe("pastedImageName", () => {
  it("names the image like Obsidian does, from the local date and time", () => {
    expect(pastedImageName(new Date(2026, 11, 1, 14, 35, 59), "png")).toBe("Pasted image 20261201143559.png");
  });

  it("pads month, day, hours, minutes and seconds with zeros", () => {
    expect(pastedImageName(new Date(2027, 0, 2, 3, 4, 5), "jpg")).toBe("Pasted image 20270102030405.jpg");
  });
});
