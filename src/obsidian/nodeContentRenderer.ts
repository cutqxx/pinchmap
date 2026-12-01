import { Component, MarkdownRenderer } from "obsidian";
import type { App } from "obsidian";
import type { RenderNodeContent } from "../render";
import { nonImageEmbedsAsLinks } from "./embedsAsLinks";

export interface NodeContentRendererDeps {
  readonly app: App;
  readonly owner: Component;
  readonly sourcePath: () => string;
}

export interface NodeContentRenderer {
  readonly render: RenderNodeContent;
  dispose(): void;
}

/** Renders node Markdown with Obsidian, keeping one child component per node so it can be unloaded. */
export function createNodeContentRenderer({ app, owner, sourcePath }: NodeContentRendererDeps): NodeContentRenderer {
  const components = new Map<string, Component>();

  const release = (key: string): void => {
    const component = components.get(key);
    if (component === undefined) return;
    components.delete(key);
    owner.removeChild(component);
  };

  const render: RenderNodeContent = async (el, text, key) => {
    release(key);
    const component = owner.addChild(new Component());
    components.set(key, component);
    await MarkdownRenderer.render(app, nonImageEmbedsAsLinks(text), el, sourcePath(), component);
  };

  const dispose = (): void => {
    for (const key of [...components.keys()]) release(key);
  };

  return { render, dispose };
}
