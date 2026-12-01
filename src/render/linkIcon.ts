const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

// Lucide "link" glyph.
const LINK_ICON_PATHS = [
  "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
  "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
];

export function createLinkIcon(doc: Document): SVGElement {
  const svg = doc.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "24");
  svg.setAttribute("height", "24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const definition of LINK_ICON_PATHS) {
    const path = doc.createElementNS(SVG_NAMESPACE, "path");
    path.setAttribute("d", definition);
    svg.appendChild(path);
  }
  return svg;
}
