import { parseHtml, remove, select, serialize } from "./dom.js";
/** The page to click on when choosing a part. Its own scripts are removed and it is served in a sandbox. */
export function pickerPage(html: string, base: string, nonce: string): string {
  const doc = parseHtml(html);
  select("script, noscript, iframe, object, embed, meta[http-equiv], base, link[rel=preload], link[rel=manifest]", doc).forEach(remove);
  for (const el of select("*", doc)) for (const a of Object.keys(el.attribs)) if (/^on/i.test(a) || /^srcdoc$/i.test(a) || (/^(href|src|action|formaction|xlink:href)$/i.test(a) && /^[\s\u0000-\u001f]*(javascript|vbscript|data:text)/i.test(el.attribs[a]))) delete el.attribs[a];
  const style = `<style>*{cursor:crosshair!important}.wcm-hover{outline:3px solid #0b7a53!important;outline-offset:1px!important;background-color:rgba(11,122,83,.12)!important}.wcm-on{outline:4px solid #6b2c91!important;outline-offset:1px!important;background-color:rgba(107,44,145,.12)!important}</style>`;
  const page = serialize(doc), head = `<head><base href="${base.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}">${style}`, end = `<script nonce="${nonce}">var __name=f=>f;(${script.toString()})()</script></body></html>`;
  // The parser always writes these tags, so they are there exactly as expected.
  return page.replace("<head>", () => head).replace(/<\/body><\/html>\s*$/, () => end);
}
function script() {
  /* Runs in the visitor's browser. */
  const q = (s: string) => document.querySelectorAll(s);
  const steady = (s: string) => !!s && s.length < 40 && !/\d{3,}|^(active|open|show|hover|wcm-|js-|css-|sc-)|[a-f0-9]{6,}/i.test(s);
  const path = (el: Element): string => {
    const parts: string[] = [];
    for (let e: Element | null = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      if (e.id && steady(e.id) && q("#" + CSS.escape(e.id)).length === 1) { parts.unshift("#" + CSS.escape(e.id)); return parts.join(" > "); }
      let s = e.tagName.toLowerCase();
      const cls = [...e.classList].filter(steady).slice(0, 2);
      if (cls.length) s += cls.map((c) => "." + CSS.escape(c)).join("");
      const same = [...(e.parentElement?.children ?? [])].filter((x) => x.matches(s));
      if (same.length > 1) s += `:nth-of-type(${[...e.parentElement!.children].filter((x) => x.tagName === e!.tagName).indexOf(e) + 1})`;
      parts.unshift(s);
      if (q(parts.join(" > ")).length === 1) return parts.join(" > ");
    }
    return parts.join(" > ") || "body";
  };
  let on: Element | null = null;
  const choose = (el: Element) => { on?.classList.remove("wcm-on"); on = el; el.classList.remove("wcm-hover"); const s = path(el); el.classList.add("wcm-on"); parent.postMessage({ wcm: "picked", selector: s, text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 200) }, "*"); };
  document.addEventListener("mouseover", (e) => (e.target as Element).classList.add("wcm-hover"), true);
  document.addEventListener("mouseout", (e) => (e.target as Element).classList.remove("wcm-hover"), true);
  document.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); choose(e.target as Element); }, true);
  document.addEventListener("submit", (e) => e.preventDefault(), true);
  addEventListener("message", (e) => { if (e.data === "wcm-wider" && on?.parentElement && on !== document.body) choose(on.parentElement); });
}
