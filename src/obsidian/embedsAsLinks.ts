import { embedsOf, isImageFileName } from "../model";
import type { NodeEmbed } from "../model";

/** Obsidian would inline a note or file embed; a node shows it as a plain link instead. Only the string handed to the renderer changes. */
export function nonImageEmbedsAsLinks(text: string): string {
  const replacements = embedsOf(text).filter((embed) => !isImageFileName(embed.target));
  let result = text;
  for (const embed of [...replacements].reverse()) {
    result = result.slice(0, embed.start) + linkSyntaxOf(result.slice(embed.start, embed.end), embed) + result.slice(embed.end);
  }
  return result;
}

/** `source` is the embed text as written (starting with `!`). */
function linkSyntaxOf(source: string, embed: NodeEmbed): string {
  const link = source.slice(1);
  if (embed.syntax === "wiki" || embed.alias !== undefined) return link;
  return `[${fileNameOf(embed.target)}]${link.slice(link.indexOf("]") + 1)}`;
}

function fileNameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}
