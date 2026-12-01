import { describe, expect, it } from "vitest";
import { embedsOf, isOpenableUrl, linksOf } from "./nodeLinks";

const wiki = (target: string, label = target) => ({ kind: "wiki", target, label });
const external = (url: string, label = url) => ({ kind: "external", url, label });

describe("linksOf wiki links", () => {
  it.each([
    ["plain note", "see [[Note]] here", [wiki("Note")]],
    ["alias becomes the label and leaves the target", "[[Note|the note]]", [wiki("Note", "the note")]],
    ["heading stays in the target", "[[Note#Heading]]", [wiki("Note#Heading")]],
    ["block stays in the target", "[[Note#^abc123]]", [wiki("Note#^abc123")]],
    ["heading with alias", "[[Note#Heading|shown]]", [wiki("Note#Heading", "shown")]],
    ["escaped pipe of a table cell", "[[Note\\|shown]]", [wiki("Note", "shown")]],
    ["empty target is no link", "[[]] and [[|alias]]", []],
    ["unclosed brackets are no link", "[[Note", []],
  ])("%s", (_name, text, expected) => {
    expect(linksOf(text)).toEqual(expected);
  });
});

describe("linksOf Markdown links", () => {
  it.each([
    ["external address", "[site](https://example.com/a)", [external("https://example.com/a", "site")]],
    ["mailto address", "[mail](mailto:a@b.co)", [external("mailto:a@b.co", "mail")]],
    ["angle brackets around the address", "[site](<https://example.com/a b>)", [external("https://example.com/a b", "site")]],
    ["address without scheme is a note", "[the note](Folder/My%20Note.md)", [wiki("Folder/My Note.md", "the note")]],
    ["undecodable address stays as written", "[x](100%.md)", [wiki("100%.md", "x")]],
    ["title after the address is ignored", '[site](https://e.com "title")', [external("https://e.com", "site")]],
    ["empty label falls back to the address", "[](https://e.com)", [external("https://e.com")]],
    ["parentheses inside the address", "[w](https://e.com/a_(b))", [external("https://e.com/a_(b)", "w")]],
    ["empty address is no link", "[x]()", []],
    ["brackets without address are no link", "[x] (https://e.com)", [external("https://e.com")]],
  ])("%s", (_name, text, expected) => {
    expect(linksOf(text)).toEqual(expected);
  });
});

describe("linksOf Markdown link destinations", () => {
  it.each([
    ["space inside a plain address", "[a](my file.md)", []],
    ["several words as an address", "[a](foo bar baz)", []],
    ["junk after an angled address", "[a](<x>junk)", []],
    ["junk after a title", '[a](x.md "t" junk)', []],
    ["unclosed title", '[a](x.md "t)', []],
    ["double-quoted title", '[a](x.md "the title")', [wiki("x.md", "a")]],
    ["single-quoted title", "[a](x.md 'the title')", [wiki("x.md", "a")]],
    ["parenthesised title", "[a](x.md (the title))", [wiki("x.md", "a")]],
    ["title containing a closing parenthesis", '[a](https://e.com "see (1) and )")', [external("https://e.com", "a")]],
    ["spaces around address and title", '[a](  https://e.com   "t"   )', [external("https://e.com", "a")]],
    ["angled address with spaces and a title", "[a](<my file.md> 'title')", [wiki("my file.md", "a")]],
    ["tab before the closing parenthesis", "[a](x.md\t)", [wiki("x.md", "a")]],
  ])("%s", (_name, text, expected) => {
    expect(linksOf(text)).toEqual(expected);
  });

  it("does not take the address of a rejected link as an embed either", () => {
    expect(embedsOf("![a](my picture.png)")).toEqual([]);
  });
});

describe("linksOf bare addresses", () => {
  it.each([
    ["http", "go http://a.com now", [external("http://a.com")]],
    ["https", "go https://a.com/x?y=1#z now", [external("https://a.com/x?y=1#z")]],
    ["trailing punctuation is dropped", "see https://a.com/x.", [external("https://a.com/x")]],
    ["several trailing marks are dropped", "really https://a.com/x?!;", [external("https://a.com/x")]],
    ["unpaired closing parenthesis is dropped", "(see https://a.com/x)", [external("https://a.com/x")]],
    ["paired parentheses are kept", "https://a.com/a_(b)", [external("https://a.com/a_(b)")]],
    ["scheme alone is no link", "https:// nothing", []],
    ["address glued to a word is no link", "xhttps://a.com", []],
    ["autolink in angle brackets", "<https://a.com>", [external("https://a.com")]],
    ["Markdown link text is not found twice", "[https://a.com](https://a.com)", [external("https://a.com", "https://a.com")]],
  ])("%s", (_name, text, expected) => {
    expect(linksOf(text)).toEqual(expected);
  });
});

describe("linksOf skipped content", () => {
  it.each([
    ["wiki embed", "![[picture.png]]"],
    ["wiki embed with size", "![[picture.png|100]]"],
    ["Markdown embed", "![alt](folder/picture.png)"],
    ["Markdown embed with an address", "![alt](https://e.com/p.png)"],
    ["inline code", "`[[Note]]` and `https://a.com`"],
    ["double-backtick inline code", "``[[Note]] ` x``"],
    ["fenced block", "```\n[[Note]]\nhttps://a.com\n```"],
    ["tilde fenced block with a language", "~~~md\n[[Note]]\n~~~"],
    ["unclosed fenced block", "```\n[[Note]]"],
    ["escaped bracket", "\\[[Note]]"],
  ])("%s holds no links", (_name, text) => {
    expect(linksOf(text)).toEqual([]);
  });

  it("finds links again after a closed fenced block", () => {
    expect(linksOf("```\n[[In]]\n```\n[[Out]]")).toEqual([wiki("Out")]);
  });

  it("finds a link next to an unmatched backtick", () => {
    expect(linksOf("a ` [[Note]]")).toEqual([wiki("Note")]);
  });

  it("treats triple backticks on one line as inline code", () => {
    expect(linksOf("```[[A]]``` [[B]]")).toEqual([wiki("B")]);
  });
});

describe("linksOf unsafe schemes", () => {
  it.each([
    "[x](javascript:alert(1))",
    "[x](JavaScript:alert(1))",
    "[x](  data:text/html;base64,AAAA)",
    "[x](VBScript:msgbox)",
    "[x](<javascript:alert(1)>)",
    "[x](file:///etc/passwd)",
    "[x](blob:https://a.com/1234)",
    "[x](app://local/index.html)",
    "[x](custom-scheme:payload)",
    "[x](%6Aavascript:alert(1))",
    "[x](<%6Aavascript:alert(1)>)",
    "[x](%66ile:///etc/passwd)",
  ])("drops %j", (text) => {
    expect(linksOf(text)).toEqual([]);
  });

  it("keeps safe links around an unsafe one", () => {
    expect(linksOf("[[A]] [x](javascript:1) https://b.com")).toEqual([wiki("A"), external("https://b.com")]);
  });
});

describe("linksOf order", () => {
  it("returns links in text order across lines and kinds", () => {
    const text = "https://a.com and [[B]]\n[c](https://c.com) [[D|d]]";
    expect(linksOf(text)).toEqual([external("https://a.com"), wiki("B"), external("https://c.com", "c"), wiki("D", "d")]);
  });

  it("returns nothing for text without links", () => {
    expect(linksOf("just text\n#tag **bold**")).toEqual([]);
  });
});

describe("embedsOf", () => {
  it("reports wiki embeds with their range, target and alias", () => {
    const text = "a ![[p.png|100]] b";
    expect(embedsOf(text)).toEqual([{ start: 2, end: 16, syntax: "wiki", target: "p.png", alias: "100" }]);
    expect(text.slice(2, 16)).toBe("![[p.png|100]]");
  });

  it("reports Markdown embeds with decoded target and alt text as alias", () => {
    const text = "![my alt](folder/a%20b.png)";
    expect(embedsOf(text)).toEqual([{ start: 0, end: text.length, syntax: "markdown", target: "folder/a b.png", alias: "my alt" }]);
  });

  it("keeps ranges correct on later lines", () => {
    const text = "first\n![[x.png]]";
    const [embed] = embedsOf(text);
    expect(text.slice(embed?.start, embed?.end)).toBe("![[x.png]]");
  });

  it("leaves out embeds inside code and links", () => {
    expect(embedsOf("`![[x.png]]`\n```\n![[y.png]]\n```\n[[Note]]")).toEqual([]);
  });

  it("omits the alias when there is none", () => {
    expect(embedsOf("![[x.png]]")).toEqual([{ start: 0, end: 10, syntax: "wiki", target: "x.png" }]);
  });
});

describe("linksOf allowed schemes", () => {
  it.each([
    ["tel", "[call](tel:+123456)", [external("tel:+123456", "call")]],
    ["obsidian", "[open](obsidian://open?vault=x)", [external("obsidian://open?vault=x", "open")]],
    ["upper-case scheme", "[site](HTTPS://a.com)", [external("HTTPS://a.com", "site")]],
  ])("%s", (_name, text, expected) => {
    expect(linksOf(text)).toEqual(expected);
  });
});

describe("isOpenableUrl", () => {
  it.each(["https://a.com", "http://a.com", "HTTP://A.COM", "mailto:a@b.co", "obsidian://open?vault=x", "tel:+123", " https://a.com"])(
    "allows %j",
    (url) => {
      expect(isOpenableUrl(url)).toBe(true);
    },
  );

  it.each([
    "javascript:alert(1)",
    " JAVASCRIPT:alert(1)",
    "data:text/html,x",
    "vbscript:x",
    "jav\nascript:x",
    "file:///etc/passwd",
    "blob:https://a.com/1234",
    "app://local/index.html",
    "custom-scheme:payload",
    "relative/path",
    "",
  ])("refuses %j", (url) => {
    expect(isOpenableUrl(url)).toBe(false);
  });
});

describe("linksOf wiki targets that look like a scheme", () => {
  it.each([
    "[[javascript:x]]",
    "[[JavaScript:alert(1)]]",
    "[[file:///etc/passwd]]",
    "[[data:text/html,x]]",
    "[[custom-scheme:payload|shown]]",
    "[[x:y]]",
  ])("drops %j", (text) => {
    expect(linksOf(text)).toEqual([]);
  });

  it.each([
    ["colon followed by a space", "[[Meeting: notes]]", [wiki("Meeting: notes")]],
    ["colon with a heading", "[[Meeting: notes#Part 1]]", [wiki("Meeting: notes#Part 1")]],
    ["no colon at all", "[[Meeting notes]]", [wiki("Meeting notes")]],
    ["colon after a space-separated word", "[[Plan B: later]]", [wiki("Plan B: later")]],
    ["colon in the alias only", "[[Note|a:b]]", [wiki("Note", "a:b")]],
    ["colon after a path", "[[Folder/Note: part]]", [wiki("Folder/Note: part")]],
  ])("keeps a note name with %s", (_name, text, expected) => {
    expect(linksOf(text)).toEqual(expected);
  });

  it("keeps safe links around a refused one", () => {
    expect(linksOf("[[A]] [[javascript:1]] [[B]]")).toEqual([wiki("A"), wiki("B")]);
  });
});

describe("linksOf Markdown destinations with a space", () => {
  it("does not count an unencoded space in the address as a link", () => {
    expect(linksOf("[a](my file.md)")).toEqual([]);
  });
});
