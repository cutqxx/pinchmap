/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { getNode } from "../model";
import { parseMapFile } from "./parseMapFile";
import { serializeMapFile } from "./serializeMapFile";
import richTextFile from "./__fixtures__/phase2-rich-text.md?raw";

describe("round trip of a map with rich node text", () => {
  it("returns the file byte for byte after parse and serialize", () => {
    const { map, source } = parseMapFile(richTextFile);

    expect(serializeMapFile(map, source)).toBe(richTextFile);
  });

  it("keeps links, embeds and code in the node text as written", () => {
    const { map } = parseMapFile(richTextFile);

    expect(getNode(map, "w1k1h1").text).toBe("Вики-ссылка на заголовок [[Заметка#Итоги]]");
    expect(getNode(map, "img001").text).toBe(
      "Картинки ![[схема.png|100]] и ![подпись](attachments/фото%20экрана.png)",
    );
    expect(getNode(map, "code01").text).toBe("Код `[[не ссылка]]` и `https://not.a.link` в тексте");
  });

  it("reads the id of a multi-line node from its first line", () => {
    const { map } = parseMapFile(richTextFile);

    expect(getNode(map, "mlid01").text).toBe("Многострочная нода с id [[Заметка]]\nвторая строка с #тегом");
  });

  it("keeps a caret word on the last line of a multi-line node as text", () => {
    const { map } = parseMapFile(richTextFile);
    const lastLineNode = [...map.nodes.values()].find((node) => node.text.startsWith("Многострочная нода\n"));

    expect(lastLineNode?.text).toBe("Многострочная нода\nсо ссылкой [[Вторая заметка]]\nи строкой ```код``` в конце ^multi1");
  });
});
