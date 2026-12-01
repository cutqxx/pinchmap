export type NodeLink =
  | { readonly kind: "wiki"; readonly target: string; readonly label: string }
  | { readonly kind: "external"; readonly url: string; readonly label: string };

export interface NodeEmbed {
  readonly start: number;
  readonly end: number;
  readonly syntax: "wiki" | "markdown";
  readonly target: string;
  readonly alias?: string;
}

const ALLOWED_SCHEMES = ["http:", "https:", "mailto:", "obsidian:", "tel:"];
const SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const WIKI_SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:(\/\/|\S)/;
const FENCE_PATTERN = /^\s*(`{3,}(?!.*`)|~{3,})/;
const BARE_URL_PATTERN = /^https?:\/\/[^\s<>]+/i;
const TRAILING_PUNCTUATION = ".,;:!?";
const BRACKET_PAIRS: readonly (readonly [string, string])[] = [
  ["(", ")"],
  ["[", "]"],
];

interface Scanned {
  readonly links: NodeLink[];
  readonly embeds: NodeEmbed[];
}

/** What a token at one position yields; `end` is where scanning continues. */
interface Token {
  readonly end: number;
  readonly link?: NodeLink;
  readonly embed?: Omit<NodeEmbed, "start" | "end">;
}

/** Links of a node text in text order; embeds, inline code and fenced code do not count. */
export function linksOf(text: string): NodeLink[] {
  return scan(text).links;
}

/** Embeds (`![[…]]`, `![](…)`) of a node text with their ranges in `text`. */
export function embedsOf(text: string): NodeEmbed[] {
  return scan(text).embeds;
}

/**
 * Only http, https, mailto, obsidian and tel addresses open (case-insensitive); anything else
 * (javascript:, data:, file:, blob:, app:, custom schemes, no scheme) does not.
 * Whitespace and control characters browsers ignore are dropped first.
 */
export function isOpenableUrl(url: string): boolean {
  // eslint-disable-next-line no-control-regex
  const normalized = url.replace(/[\u0000- ]/g, "").toLowerCase();
  return ALLOWED_SCHEMES.some((scheme) => normalized.startsWith(scheme));
}

function scan(text: string): Scanned {
  const scanned: Scanned = { links: [], embeds: [] };
  let fence: string | null = null;
  let lineStart = 0;
  for (const line of text.split("\n")) {
    fence = nextFenceState(fence, line);
    if (fence === null && !FENCE_PATTERN.test(line)) scanLine(line, lineStart, scanned);
    lineStart += line.length + 1;
  }
  return scanned;
}

/** Returns the fence marker the line leaves open (null when outside a fenced block). */
function nextFenceState(open: string | null, line: string): string | null {
  const marker = FENCE_PATTERN.exec(line)?.[1];
  if (marker === undefined) return open;
  if (open === null) return marker;
  return marker[0] === open[0] && marker.length >= open.length ? null : open;
}

function scanLine(line: string, lineStart: number, scanned: Scanned): void {
  let index = 0;
  while (index < line.length) {
    const token = tokenAt(line, index);
    if (token === null) {
      index += 1;
      continue;
    }
    if (token.link !== undefined) scanned.links.push(token.link);
    if (token.embed !== undefined) {
      scanned.embeds.push({ ...token.embed, start: lineStart + index, end: lineStart + token.end });
    }
    index = token.end;
  }
}

function tokenAt(line: string, index: number): Token | null {
  if (line[index] === "\\") return { end: index + 2 };
  if (line[index] === "`") return codeSpanAt(line, index);
  if (line.startsWith("![[", index)) return wikiAt(line, index + 1, true);
  if (line.startsWith("![", index)) return markdownAt(line, index + 1, true);
  if (line.startsWith("[[", index)) return wikiAt(line, index, false);
  if (line[index] === "[") return markdownAt(line, index, false);
  return bareUrlAt(line, index);
}

function codeSpanAt(line: string, index: number): Token {
  let runEnd = index;
  while (line[runEnd] === "`") runEnd += 1;
  const fence = line.slice(index, runEnd);
  let search = runEnd;
  while (search < line.length) {
    const closing = line.indexOf(fence, search);
    if (closing === -1) break;
    const closingEnd = closing + fence.length;
    if (line[closingEnd] !== "`" && line[closing - 1] !== "`") return { end: closingEnd };
    search = closing + 1;
  }
  return { end: runEnd };
}

/**
 * A wiki target that starts like an address (`javascript:x`, `file:///x`) is refused like a Markdown
 * destination with such a scheme. A colon followed by a space (`Meeting: notes`) stays a note name.
 */
function looksLikeForeignScheme(target: string): boolean {
  return WIKI_SCHEME_PATTERN.test(target) && !isOpenableUrl(target);
}

/** `open` points at the first `[` of `[[`. */
function wikiAt(line: string, open: number, isEmbed: boolean): Token | null {
  const close = line.indexOf("]]", open + 2);
  if (close === -1) return null;
  const inner = line.slice(open + 2, close);
  const pipe = inner.indexOf("|");
  const target = (pipe === -1 ? inner : inner.slice(0, pipe)).trim().replace(/\\$/, "").trim();
  const alias = pipe === -1 ? "" : inner.slice(pipe + 1).trim();
  const end = close + 2;
  if (isEmbed) return { end, embed: withAlias({ syntax: "wiki", target }, alias) };
  if (target === "" || looksLikeForeignScheme(target)) return { end };
  return { end, link: { kind: "wiki", target, label: alias === "" ? target : alias } };
}

/** `open` points at the `[` of `[text](address)`. */
function markdownAt(line: string, open: number, isEmbed: boolean): Token | null {
  const labelEnd = matchingBracketEnd(line, open);
  if (labelEnd === -1 || line[labelEnd + 1] !== "(") return null;
  const destination = readDestination(line, labelEnd + 2);
  if (destination === null) return null;
  const label = line.slice(open + 1, labelEnd).trim();
  if (isEmbed) {
    const target = safeDecode(destination.address);
    return { end: destination.end, embed: withAlias({ syntax: "markdown", target }, label) };
  }
  return { end: destination.end, link: linkOfAddress(destination.address, label) };
}

function withAlias(embed: Omit<NodeEmbed, "start" | "end" | "alias">, alias: string): Omit<NodeEmbed, "start" | "end"> {
  return alias === "" ? embed : { ...embed, alias };
}

function matchingBracketEnd(line: string, open: number): number {
  let depth = 0;
  for (let index = open; index < line.length; index += 1) {
    if (line[index] === "\\") index += 1;
    else if (line[index] === "[") depth += 1;
    else if (line[index] === "]" && --depth === 0) return index;
  }
  return -1;
}

/**
 * Reads `address` or `<address>`, then only whitespace, an optional title ("…", '…' or (…))
 * and whitespace before the closing `)`; anything else there means it is no link.
 */
function readDestination(line: string, from: number): { address: string; end: number } | null {
  const start = skipWhitespace(line, from);
  const isAngled = line[start] === "<";
  const address = isAngled ? readAngled(line, start) : readPlain(line, start);
  if (address === null) return null;
  const afterAddress = skipWhitespace(line, address.end);
  const afterTitle = afterAddress > address.end ? skipWhitespace(line, titleEnd(line, afterAddress)) : afterAddress;
  return line[afterTitle] === ")" ? { address: address.text, end: afterTitle + 1 } : null;
}

const TITLE_CLOSERS: Readonly<Record<string, string>> = { '"': '"', "'": "'", "(": ")" };

/** Where an optional link title starting at `start` ends; `start` itself when there is none or it is unclosed. */
function titleEnd(line: string, start: number): number {
  const closer = TITLE_CLOSERS[line[start] ?? ""];
  if (closer === undefined) return start;
  const close = line.indexOf(closer, start + 1);
  return close === -1 ? start : close + 1;
}

function skipWhitespace(line: string, from: number): number {
  let index = from;
  while (index < line.length && /\s/.test(line[index] ?? "")) index += 1;
  return index;
}

function readAngled(line: string, start: number): { text: string; end: number } | null {
  const close = line.indexOf(">", start + 1);
  return close === -1 ? null : { text: line.slice(start + 1, close), end: close + 1 };
}

function readPlain(line: string, start: number): { text: string; end: number } {
  let depth = 0;
  let end = start;
  while (end < line.length && !/\s/.test(line[end] ?? "")) {
    if (line[end] === "(") depth += 1;
    if (line[end] === ")" && depth-- === 0) break;
    end += 1;
  }
  return { text: line.slice(start, end), end };
}

function linkOfAddress(address: string, label: string): NodeLink | undefined {
  if (address === "") return undefined;
  if (SCHEME_PATTERN.test(address)) {
    return isOpenableUrl(address) ? { kind: "external", url: address, label: label === "" ? address : label } : undefined;
  }
  const target = safeDecode(address);
  // A percent-encoded scheme (`%6Aavascript:`) must not sneak through as a note name.
  if (SCHEME_PATTERN.test(target)) return undefined;
  return { kind: "wiki", target, label: label === "" ? target : label };
}

function safeDecode(address: string): string {
  try {
    return decodeURI(address);
  } catch {
    return address;
  }
}

function bareUrlAt(line: string, index: number): Token | null {
  const previous = line[index - 1];
  if (previous !== undefined && /[A-Za-z0-9]/.test(previous)) return null;
  const match = BARE_URL_PATTERN.exec(line.slice(index));
  if (match === null) return null;
  const url = withoutTrailingNoise(match[0]);
  if (/^https?:\/\/$/i.test(url)) return null;
  return { end: index + url.length, link: { kind: "external", url, label: url } };
}

function withoutTrailingNoise(candidate: string): string {
  let url = candidate;
  for (;;) {
    const trimmed = trimOnce(url);
    if (trimmed === url) return url;
    url = trimmed;
  }
}

function trimOnce(url: string): string {
  const last = url[url.length - 1] ?? "";
  if (TRAILING_PUNCTUATION.includes(last)) return url.slice(0, -1);
  const isUnpaired = BRACKET_PAIRS.some(([open, close]) => last === close && count(url, close) > count(url, open));
  return isUnpaired ? url.slice(0, -1) : url;
}

function count(text: string, character: string): number {
  return text.split(character).length - 1;
}
