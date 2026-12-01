import { describe, expect, it, vi } from "vitest";
import type { NodeLink } from "../model";
import { openNodeLink } from "./openNodeLink";

function setup(sourcePath = "Maps/Plan.pinchmap.md") {
  const deps = { openLinkText: vi.fn(), openExternal: vi.fn(), sourcePath };
  return { deps, open: (link: NodeLink) => openNodeLink(link, deps) };
}

describe("openNodeLink", () => {
  it("opens a wiki link in a new tab relative to the map file", () => {
    const { deps, open } = setup();

    open({ kind: "wiki", target: "Note#Heading", label: "the note" });

    expect(deps.openLinkText).toHaveBeenCalledExactlyOnceWith("Note#Heading", "Maps/Plan.pinchmap.md", "tab");
    expect(deps.openExternal).not.toHaveBeenCalled();
  });

  it("opens an external link with the system browser", () => {
    const { deps, open } = setup();

    open({ kind: "external", url: "https://example.com/a", label: "site" });

    expect(deps.openExternal).toHaveBeenCalledExactlyOnceWith("https://example.com/a");
    expect(deps.openLinkText).not.toHaveBeenCalled();
  });

  it.each(["javascript:alert(1)", "JavaScript:alert(1)", " data:text/html,x", "vbscript:x"])(
    "refuses to open the unsafe address %s",
    (url) => {
      const { deps, open } = setup();

      open({ kind: "external", url, label: url });

      expect(deps.openExternal).not.toHaveBeenCalled();
      expect(deps.openLinkText).not.toHaveBeenCalled();
    },
  );
});
