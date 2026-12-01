import { beforeEach, describe, expect, it, vi } from "vitest";
import type { App, Component } from "obsidian";

const mocks = vi.hoisted(() => ({
  render: vi.fn<(app: unknown, markdown: string, el: unknown, sourcePath: string, component: unknown) => Promise<void>>(),
}));

vi.mock("obsidian", () => {
  class Component {
    readonly children: Component[] = [];
    isLoaded = false;
    unload = vi.fn(() => {
      this.isLoaded = false;
    });
    addChild<T extends Component>(child: T): T {
      this.children.push(child);
      child.isLoaded = true;
      return child;
    }
    removeChild<T extends Component>(child: T): T {
      const index = this.children.indexOf(child);
      if (index >= 0) this.children.splice(index, 1);
      child.unload();
      return child;
    }
  }
  return { Component, MarkdownRenderer: { render: mocks.render } };
});

import { Component as ObsidianComponent } from "obsidian";
import { createNodeContentRenderer } from "./nodeContentRenderer";

interface FakeComponent {
  readonly children: FakeComponent[];
  readonly isLoaded: boolean;
}

const APP = { name: "app" } as unknown as App;

let owner: Component;
let sourcePath: string;

function children(): FakeComponent[] {
  return (owner as unknown as FakeComponent).children;
}

function componentOfCall(index: number): FakeComponent {
  return mocks.render.mock.calls[index]?.[4] as FakeComponent;
}

function element(): HTMLElement {
  return {} as HTMLElement;
}

beforeEach(() => {
  mocks.render.mockReset().mockResolvedValue(undefined);
  owner = new ObsidianComponent();
  sourcePath = "Maps/First.md";
});

function createRenderer(): ReturnType<typeof createNodeContentRenderer> {
  return createNodeContentRenderer({ app: APP, owner, sourcePath: () => sourcePath });
}

describe("createNodeContentRenderer", () => {
  it("renders the Markdown with Obsidian into the given element", async () => {
    const renderer = createRenderer();
    const target = element();

    await renderer.render(target, "**Bold**", "n1");

    expect(mocks.render).toHaveBeenCalledTimes(1);
    const [app, markdown, el, path] = mocks.render.mock.calls[0] ?? [];
    expect(app).toBe(APP);
    expect(markdown).toBe("**Bold**");
    expect(el).toBe(target);
    expect(path).toBe("Maps/First.md");
  });

  it("hands non-image embeds to Obsidian as links and keeps image embeds", async () => {
    const renderer = createRenderer();

    await renderer.render(element(), "![[Note]] ![[pic.png]]", "n1");

    expect(mocks.render.mock.calls[0]?.[1]).toBe("[[Note]] ![[pic.png]]");
  });

  it("keeps one loaded component per key as a child of the owner", async () => {
    const renderer = createRenderer();

    await renderer.render(element(), "A", "n1");
    await renderer.render(element(), "B", "n2");

    expect(children()).toEqual([componentOfCall(0), componentOfCall(1)]);
    expect(componentOfCall(0).isLoaded).toBe(true);
    expect(componentOfCall(1).isLoaded).toBe(true);
  });

  it("unloads the previous component of a key when the key is rendered again", async () => {
    const renderer = createRenderer();
    await renderer.render(element(), "Old", "n1");

    await renderer.render(element(), "New", "n1");

    expect(componentOfCall(0).isLoaded).toBe(false);
    expect(children()).toEqual([componentOfCall(1)]);
  });

  it("unloads every component on dispose", async () => {
    const renderer = createRenderer();
    await renderer.render(element(), "A", "n1");
    await renderer.render(element(), "B", "n2");

    renderer.dispose();

    expect(componentOfCall(0).isLoaded).toBe(false);
    expect(componentOfCall(1).isLoaded).toBe(false);
    expect(children()).toEqual([]);
  });

  it("reads the source path at the time of each render", async () => {
    const renderer = createRenderer();
    await renderer.render(element(), "A", "n1");

    sourcePath = "Maps/Renamed.md";
    await renderer.render(element(), "A", "n1");

    expect(mocks.render.mock.calls[1]?.[3]).toBe("Maps/Renamed.md");
  });

  it("passes a render failure on to the caller", async () => {
    mocks.render.mockRejectedValueOnce(new Error("render failed"));
    const renderer = createRenderer();

    await expect(renderer.render(element(), "A", "n1")).rejects.toThrow("render failed");
  });
});
