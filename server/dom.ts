import { selectAll } from "css-select";
import type { ChildNode, Document, Element, ParentNode } from "domhandler";
import { removeElement } from "domutils";
import { parse as parse5, serialize as serialize5 } from "parse5";
import { adapter } from "parse5-htmlparser2-tree-adapter";
import { FetchError } from "./fetcher.js";

export type { ChildNode, Element };
export const isElement = (n: { type: string }): n is Element => n.type === "tag" || n.type === "script" || n.type === "style";
/** Real pages stay far below this. Without a limit, a hostile page could exhaust the stack. */
const MAX_DEPTH = 1500;

export function parseHtml(html: string): Document {
  const doc = parse5(html, { treeAdapter: adapter }) as unknown as Document, stack: [ParentNode, number][] = [[doc, 0]];
  while (stack.length) { const [n, d] = stack.pop()!; if (d > MAX_DEPTH) throw new FetchError("The page is built too deeply to be read safely"); for (const c of n.children) if ("children" in c) stack.push([c as ParentNode, d + 1]); }
  return doc;
}
export function select(selector: string, root: Document | Element): Element[] {
  try { return selectAll<ChildNode | Document, Element>(selector, root) as Element[]; } catch { throw new FetchError(`"${selector}" isn't a valid CSS selector`); }
}
export const remove = (n: Element) => removeElement(n);
export const serialize = (d: Document) => serialize5(d as never, { treeAdapter: adapter as never });
export function textOf(n: ChildNode): string { return n.type === "text" ? n.data : "children" in n ? (n as Element).children.map(textOf).join("") : ""; }
