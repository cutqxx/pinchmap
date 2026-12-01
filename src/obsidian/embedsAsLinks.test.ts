import { describe, expect, it } from "vitest";
import { nonImageEmbedsAsLinks } from "./embedsAsLinks";

describe("nonImageEmbedsAsLinks", () => {
  it("turns a note embed into a link", () => {
    expect(nonImageEmbedsAsLinks("![[Note]]")).toBe("[[Note]]");
  });

  it("turns a pdf embed into a link and keeps the alias", () => {
    expect(nonImageEmbedsAsLinks("see ![[file.pdf|the file]] now")).toBe("see [[file.pdf|the file]] now");
  });

  it("keeps image embeds as they are", () => {
    const text = "![[pic.png]] and ![[pic.JPG|100]] and ![alt](dir/pic.webp)";
    expect(nonImageEmbedsAsLinks(text)).toBe(text);
  });

  it("turns a Markdown embed of a non-image into a link with its alt text", () => {
    expect(nonImageEmbedsAsLinks("![the doc](docs/file%20x.pdf)")).toBe("[the doc](docs/file%20x.pdf)");
  });

  it("uses the file name as the label when the alt text is empty", () => {
    expect(nonImageEmbedsAsLinks("![](folder/file.pdf)")).toBe("[file.pdf](folder/file.pdf)");
  });

  it("leaves embeds inside code untouched", () => {
    const text = "`![[Note]]`\n```\n![[Other]]\n```";
    expect(nonImageEmbedsAsLinks(text)).toBe(text);
  });

  it("converts several embeds on one line and keeps the text between them", () => {
    expect(nonImageEmbedsAsLinks("![[A]] x ![[p.png]] y ![[b.pdf]]")).toBe("[[A]] x ![[p.png]] y [[b.pdf]]");
  });

  it("converts embeds on later lines", () => {
    expect(nonImageEmbedsAsLinks("first\n![[A]]\nlast ![[B]]")).toBe("first\n[[A]]\nlast [[B]]");
  });

  it("returns text without embeds unchanged", () => {
    expect(nonImageEmbedsAsLinks("plain [[Link]] text")).toBe("plain [[Link]] text");
  });
});
