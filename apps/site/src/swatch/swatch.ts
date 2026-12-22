// The hero swatch: each knit stitch is a test of the storefront's real suite, one row per spec
// file. Pick a changed file and the stitches for the tests niddy selected turn rust orange, like
// one colored row worked into a sweater. The data comes from niddy's map (see data.ts).
import { CHANGES, SPECS, SUITE, TOTAL, type Change } from './data';
import { stitch, svgEl as el } from '../shared/stitch';

const CELL_W = 26;
const ROW_H = 19;
const TOP = 6;
/** Below this width the labels drop ".spec.ts" and the label column narrows, so they stay legible. */
const COMPACT_BELOW = 560;
const COLUMNS = Math.max(...SPECS.map((s) => s.tests.length));
/** Where each spec file's first stitch falls in the suite. */
const FIRST = SPECS.map((_, r) => SPECS.slice(0, r).reduce((n, s) => n + s.tests.length, 0));

function selectionFor(change: Change): Set<number> {
  return new Set(change.selected === 'all' ? Array.from({ length: TOTAL }, (_, i) => i) : change.selected);
}

/** The gap between the two halves of the wide layout. */
const GAP = 24;

/**
 * Wide, the spec files are laid out in two halves side by side, so the swatch keeps a knitted
 * panel's proportions; compact, in one column.
 */
function drawSwatch(compact: boolean) {
  const labelW = compact ? 106 : 150;
  const halves = compact ? 1 : 2;
  const rows = Math.ceil(SPECS.length / halves);
  const halfW = labelW + COLUMNS * CELL_W;
  const width = halves * halfW + (halves - 1) * GAP;
  const height = TOP + rows * ROW_H + 10;
  const svg = el('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: compact ? 'swatch is-compact' : 'swatch',
    role: 'img',
    'aria-labelledby': 'swatch-summary',
  });
  const stitches: SVGGElement[] = [];
  SPECS.forEach((spec, i) => {
    const r = i % rows;
    const x = Math.floor(i / rows) * (halfW + GAP);
    const label = el('text', { x: x + labelW - 12, y: TOP + r * ROW_H + 14, class: 'swatch-label', 'text-anchor': 'end' });
    label.textContent = compact ? spec.file.replace(/\.(spec|setup)\.ts$/, '') : spec.file;
    svg.append(label);
    spec.tests.forEach((test, c) => {
      const s = stitch(x + labelW + c * CELL_W, TOP + r * ROW_H);
      const title = el('title', {});
      title.textContent = `${spec.file} › ${test}`;
      s.prepend(title);
      s.dataset.test = String(FIRST[i] + c);
      // Distance from the top-left stitch, so a change ripples across the swatch.
      s.style.setProperty('--i', String(r + c));
      stitches.push(s);
      svg.append(s);
    });
  });
  return { svg, stitches };
}

export function mountSwatch(root: HTMLElement): void {
  let compact = root.clientWidth < COMPACT_BELOW;
  let { svg, stitches } = drawSwatch(compact);
  let current = CHANGES[0];

  // The legend names the group for screen readers; the visible label is a cell in the tab row, so
  // it wraps with the files and shares their borders.
  const picker = document.createElement('fieldset');
  picker.className = 'swatch-picker';
  picker.innerHTML = '<legend class="visually-hidden">Pick a changed file</legend>';
  const options = document.createElement('div');
  options.className = 'swatch-options';
  options.innerHTML = '<span class="swatch-picker-label" aria-hidden="true">Pick a changed file</span>';
  picker.append(options);
  CHANGES.forEach((change, i) => {
    const id = `change-${i}`;
    const option = document.createElement('label');
    option.className = 'swatch-option';
    option.htmlFor = id;
    option.innerHTML = `<input type="radio" name="changed-file" id="${id}" value="${i}" ${i === 0 ? 'checked' : ''}/><span>${change.file}</span>`;
    options.append(option);
  });

  const summary = document.createElement('div');
  summary.className = 'swatch-summary';
  summary.id = 'swatch-summary';

  summary.innerHTML = `<p class="swatch-count"><strong data-testid="selected-count">0</strong><span>of ${TOTAL} tests in ${SUITE} run</span></p><p class="swatch-why"></p>`;
  const count = summary.querySelector<HTMLElement>('[data-testid="selected-count"]')!;
  const why = summary.querySelector<HTMLElement>('.swatch-why')!;
  let frame = 0;

  // The count rolls to its new value over the same time the ripple takes.
  const rollTo = (target: number) => {
    cancelAnimationFrame(frame);
    const from = Number(count.textContent) || 0;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || from === target) {
      count.textContent = String(target);
      return;
    }
    const start = performance.now();
    const duration = 360;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      count.textContent = String(Math.round(from + (target - from) * eased));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  const paint = (change: Change) => {
    const selected = selectionFor(change);
    for (const s of stitches) s.classList.toggle('is-selected', selected.has(Number(s.dataset.test)));
    return selected;
  };

  const render = (change: Change, first = false) => {
    current = change;
    const selected = paint(change);
    if (first) count.textContent = String(selected.size);
    else rollTo(selected.size);
    why.textContent = change.explanation;
  };

  picker.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    render(CHANGES[Number(input.value)]);
  });

  root.replaceChildren(svg, summary, picker);
  const size = document.getElementById('swatch-size');
  if (size) size.textContent = `${SPECS.length} spec files, ${TOTAL} tests`;
  render(CHANGES[0], true);

  // Redraw in the other layout when the swatch crosses the compact width, keeping the selection.
  new ResizeObserver(() => {
    const next = root.clientWidth < COMPACT_BELOW;
    if (next === compact) return;
    compact = next;
    const drawn = drawSwatch(compact);
    stitches = drawn.stitches;
    paint(current);
    svg.replaceWith(drawn.svg);
    svg = drawn.svg;
  }).observe(root);
}
