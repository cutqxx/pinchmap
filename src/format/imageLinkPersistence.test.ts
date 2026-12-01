import { describe, expect, it } from "vitest";
import { getNode, withNodeText } from "../model";
import { parseMapFile } from "./parseMapFile";
import { serializeMapFile } from "./serializeMapFile";

const JSON_BLOCK = ["", "%%", "```json", "{", '"version": 1,', '"nodes": {},', '"style": {}', "}", "```", "%%"];

/** An image link on a continuation line, as a paste while typing or the "Add picture" menu leaves it. */
const CASES = [
  {
    source: "pasted while typing",
    file: [
      "---",
      "mindmap: true",
      "---",
      "Intro paragraph kept as is.",
      "",
      "- Project ^a1b2c3",
      "\t- Layout ^d4e5f6",
      "\t- Docs ^g7h8i9",
      ...JSON_BLOCK,
    ].join("\n"),
    link: "![[Pasted image 20261201120000.png]]",
    childIds: [],
  },
  {
    source: "appended from the menu",
    file: [
      "---",
      "mindmap: true",
      "---",
      "- Project ^a1b2c3",
      "\t- Layout ^d4e5f6",
      "\t\t- Deep ^z9y8x7",
      "\t- Docs ^g7h8i9",
      ...JSON_BLOCK,
    ].join("\n"),
    link: "![[Photos/cat.png]]",
    childIds: ["z9y8x7"],
  },
];

describe.each(CASES)("persisting a node with an image link $source", ({ file, link, childIds }) => {
  const text = `Layout\n${link}`;

  it("keeps the id on the first line, where the format reads it, and changes only the lines of that node", () => {
    const { map, source } = parseMapFile(file);
    const edited = withNodeText(map, "d4e5f6", text);

    const serialized = serializeMapFile(edited, source);

    expect(serialized).toBe(file.replace("\t- Layout ^d4e5f6", `\t- Layout ^d4e5f6\n\t  ${link}`));
  });

  it("reads the node back under the same id with the link, its children untouched", () => {
    const { map, source } = parseMapFile(file);
    const edited = withNodeText(map, "d4e5f6", text);

    const reread = parseMapFile(serializeMapFile(edited, source)).map;

    expect(getNode(reread, "d4e5f6")).toMatchObject({ text, childIds });
  });
});
