// One knit stitch: two mirrored leaves meeting at the bottom, the "V" of stockinette. The swatch
// and the footer wordmark are both drawn from it. A stitch is 26 wide and 23 tall.

const SVG = 'http://www.w3.org/2000/svg';

export function svgEl<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

export function stitch(x: number, y: number, className = 'stitch'): SVGGElement {
  const g = svgEl('g', { class: className });
  const left = `M${x + 3} ${y} C${x + 2} ${y + 10} ${x + 8} ${y + 18} ${x + 13} ${y + 23} C${x + 13.5} ${y + 14} ${x + 9} ${y + 5} ${x + 3} ${y} Z`;
  const right = `M${x + 23} ${y} C${x + 24} ${y + 10} ${x + 18} ${y + 18} ${x + 13} ${y + 23} C${x + 12.5} ${y + 14} ${x + 17} ${y + 5} ${x + 23} ${y} Z`;
  g.append(svgEl('path', { d: left }), svgEl('path', { d: right }));
  return g;
}
