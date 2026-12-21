// The footer's "niddy", knitted: each letter is a small bitmap, worked in contrast stitches on a
// plain ground, the way a name is knitted into a sweater.
import { stitch, svgEl } from './stitch';

const LETTERS: Record<string, string[]> = {
  n: ['.....', '.....', '####.', '#...#', '#...#', '#...#', '#...#', '.....', '.....'],
  i: ['.#.', '...', '##.', '.#.', '.#.', '.#.', '###', '...', '...'],
  d: ['....#', '....#', '.####', '#...#', '#...#', '#...#', '.####', '.....', '.....'],
  y: ['.....', '.....', '#...#', '#...#', '#...#', '#...#', '.####', '....#', '####.'],
};

const CELL_W = 26;
const ROW_H = 19;

export function mountKnitWordmark(root: HTMLElement, word = 'niddy'): void {
  // One plain column between letters, and one around the edge.
  const columns: string[][] = [];
  const blank = Array(9).fill('.');
  columns.push(blank);
  for (const [i, ch] of [...word].entries()) {
    const rows = LETTERS[ch];
    for (let c = 0; c < rows[0].length; c++) columns.push(rows.map((r) => r[c]));
    if (i < word.length - 1) columns.push(blank);
  }
  columns.push(blank);

  const rows = 11;
  const svg = svgEl('svg', { viewBox: `0 0 ${columns.length * CELL_W} ${rows * ROW_H + 6}`, class: 'knit', focusable: 'false' });
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns.length; c++) {
      const on = r > 0 && r < rows - 1 && columns[c][r - 1] === '#';
      const s = stitch(c * CELL_W, r * ROW_H, on ? 'knit-on' : 'knit-off');
      // Knitted row by row from the bottom, each row left to right, as a sweater is worked.
      if (on) s.style.setProperty('--i', String((rows - r) * 2 + c * 0.6));
      svg.append(s);
    }
  }
  root.replaceChildren(svg);

  // The letters knit in once the footer comes into view, and stay.
  if (!('IntersectionObserver' in window)) {
    svg.classList.add('is-knitted');
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        svg.classList.add('is-knitted');
        observer.disconnect();
      }
    },
    { threshold: 0.35 },
  );
  observer.observe(svg);
}
