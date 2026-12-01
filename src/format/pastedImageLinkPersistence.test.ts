import { describe, expect, it } from "vitest";
import { getNode, withNodeText } from "../model";
import { parseMapFile } from "./parseMapFile";
import { serializeMapFile } from "./serializeMapFile";

const FILE = [
  "---",
  "mindmap: true",
  "---",
  "Intro paragraph kept as is.",
  "",
  "- Project ^a1b2c3",
  "\t- Layout ^d4e5f6",
  "\t- Docs ^g7h8i9",
  "",
  "%%",
  "```json",
  "{",
  '"version": 1,',
  '"nodes": {},',
  '"style": {}',
  "}",
  "```",
  "%%",
].join("\n");

describe("persisting a node with a pasted image link on a continuation line", () => {
  it("keeps the id where the format reads it and changes only the lines of that node", () => {
    const { map, source } = parseMapFile(FILE);
    const edited = withNodeText(map, "d4e5f6", "Layout\n![[Pasted image 20261201120000.png]]");

    const text = serializeMapFile(edited, source);

    const expected = FILE.replace(
      "\t- Layout ^d4e5f6",
      "\t- Layout ^d4e5f6\n\t  ![[Pasted image 20261201120000.png]]",
    );
    expect(text).toBe(expected);
  });

  it("reads the node back under the same id with the link", () => {
    const { map, source } = parseMapFile(FILE);
    const edited = withNodeText(map, "d4e5f6", "Layout\n![[Pasted image 20261201120000.png]]");

    const reread = parseMapFile(serializeMapFile(edited, source)).map;

    expect(getNode(reread, "d4e5f6").text).toBe("Layout\n![[Pasted image 20261201120000.png]]");
  });
});
