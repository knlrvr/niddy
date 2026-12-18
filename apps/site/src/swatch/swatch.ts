// The hero swatch: each knit stitch is a test. Pick a changed file and the stitches for the tests
// niddy would run turn rust orange, like one colored row worked into a sweater.
import { CHANGES, COLUMNS, SPECS, TOTAL, selectionFor, type Change } from './data';

const SVG = 'http://www.w3.org/2000/svg';
const CELL_W = 26;
const ROW_H = 19;
const LABEL_W = 132;
const TOP = 6;

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

// One stitch is two mirrored leaves meeting at the bottom, the "V" of stockinette.
function stitch(x: number, y: number): SVGGElement {
  const g = el('g', { class: 'stitch' });
  const left = `M${x + 3} ${y} C${x + 2} ${y + 10} ${x + 8} ${y + 18} ${x + 13} ${y + 23} C${x + 13.5} ${y + 14} ${x + 9} ${y + 5} ${x + 3} ${y} Z`;
  const right = `M${x + 23} ${y} C${x + 24} ${y + 10} ${x + 18} ${y + 18} ${x + 13} ${y + 23} C${x + 12.5} ${y + 14} ${x + 17} ${y + 5} ${x + 23} ${y} Z`;
  g.append(el('path', { d: left }), el('path', { d: right }));
  return g;
}

export function mountSwatch(root: HTMLElement): void {
  const width = LABEL_W + COLUMNS * CELL_W;
  const height = TOP + SPECS.length * ROW_H + 10;

  const svg = el('svg', { viewBox: `0 0 ${width} ${height}`, class: 'swatch', role: 'img', 'aria-labelledby': 'swatch-summary' });
  const stitches: SVGGElement[] = [];
  SPECS.forEach((spec, r) => {
    const label = el('text', { x: LABEL_W - 14, y: TOP + r * ROW_H + 14, class: 'swatch-label', 'text-anchor': 'end' });
    label.textContent = spec;
    svg.append(label);
    for (let c = 0; c < COLUMNS; c++) {
      const s = stitch(LABEL_W + c * CELL_W, TOP + r * ROW_H);
      const title = el('title', {});
      title.textContent = `${spec}, test ${c + 1}`;
      s.prepend(title);
      s.dataset.test = String(r * COLUMNS + c);
      stitches.push(s);
      svg.append(s);
    }
  });

  const picker = document.createElement('fieldset');
  picker.className = 'swatch-picker';
  picker.innerHTML = '<legend>Pick a changed file</legend>';
  CHANGES.forEach((change, i) => {
    const id = `change-${i}`;
    const option = document.createElement('label');
    option.className = 'swatch-option';
    option.htmlFor = id;
    option.innerHTML = `<input type="radio" name="changed-file" id="${id}" value="${i}" ${i === 0 ? 'checked' : ''}/><span>${change.file}</span>`;
    picker.append(option);
  });

  const summary = document.createElement('div');
  summary.className = 'swatch-summary';
  summary.id = 'swatch-summary';

  const render = (change: Change) => {
    const selected = selectionFor(change);
    for (const s of stitches) s.classList.toggle('is-selected', selected.has(Number(s.dataset.test)));
    summary.innerHTML = `<p class="swatch-count"><strong data-testid="selected-count">${selected.size}</strong> of ${TOTAL} tests run</p><p class="swatch-why">${change.explanation}</p>`;
  };

  picker.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    render(CHANGES[Number(input.value)]);
  });

  root.replaceChildren(svg, summary, picker);
  render(CHANGES[0]);
}
