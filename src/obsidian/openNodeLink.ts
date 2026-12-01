import { isOpenableUrl } from "../model";
import type { NodeLink } from "../model";

export interface OpenNodeLinkDeps {
  readonly openLinkText: (target: string, sourcePath: string, newLeaf: "tab") => void;
  readonly openExternal: (url: string) => void;
  readonly sourcePath: string;
}

/** Opens a link of a node; an unsafe external address is refused here again, whatever produced the link. */
export function openNodeLink(link: NodeLink, deps: OpenNodeLinkDeps): void {
  if (link.kind === "wiki") {
    deps.openLinkText(link.target, deps.sourcePath, "tab");
    return;
  }
  if (isOpenableUrl(link.url)) deps.openExternal(link.url);
}
