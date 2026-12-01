import { describe, expect, it } from "vitest";
import { getNode, withNodeText } from "../model";
import { parseMapFile } from "./parseMapFile";
import { serializeMapFile } from "./serializeMapFile";

const FILE = [
  "---",
  "mindmap: true",
  "---",
  "- Project ^a1b2c3",
  "\t- Layout ^d4e5f6",
  "\t\t- Deep ^z9y8x7",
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

describe("persisting an image link appended to a node from the menu", () => {
  it("changes only the lines of that node and keeps its id where the format reads it", () => {
    const { map, source } = parseMapFile(FILE);
    const edited = withNodeText(map, "d4e5f6", "Layout\n![[Photos/cat.png]]");

    const text = serializeMapFile(edited, source);

    expect(text).toBe(FILE.replace("\t- Layout ^d4e5f6", "\t- Layout ^d4e5f6\n\t  ![[Photos/cat.png]]"));
  });

  it("reads the node back under the same id, with its children untouched", () => {
    const { map, source } = parseMapFile(FILE);
    const edited = withNodeText(map, "d4e5f6", "Layout\n![[Photos/cat.png]]");

    const reread = parseMapFile(serializeMapFile(edited, source)).map;

    expect(getNode(reread, "d4e5f6")).toMatchObject({ text: "Layout\n![[Photos/cat.png]]", childIds: ["z9y8x7"] });
  });
});
