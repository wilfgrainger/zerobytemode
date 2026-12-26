/**
 * The pixel blocks on the light table: a 24px grid with some cells inked, tiled as one small
 * inline SVG and filled from a fixed seed, so the server and the browser draw the same picture.
 * The glass controls sit over it, so they have edges and tones to bend. One image layer keeps
 * the glass's picture of the page cheap to repaint.
 */
const CELL = 24;
const COLUMNS = 17;
const ROWS = 13;

const TONES = [
  ["#006895", 0.1],
  ["#006895", 0.16],
  ["#006895", 0.24],
  ["#13212e", 0.06],
  ["#13212e", 0.1],
  ["#ffffff", 0.8],
  ["#c8102e", 0.08],
] as const;

function tile(start: number) {
  let seed = start;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let blocks = "";
  for (let row = 0; row < ROWS; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) {
      if (random() > 0.34) continue;
      const [fill, opacity] = TONES[Math.floor(random() * TONES.length)];
      blocks += `<rect x="${column * CELL}" y="${row * CELL}" width="${CELL - 1}" height="${CELL - 1}" fill="${fill}" fill-opacity="${opacity}"/>`;
    }
  }
  const width = COLUMNS * CELL;
  const height = ROWS * CELL;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${blocks}</svg>`;
  return { backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")` };
}

/** Under the picker, and under the whole table on a phone. */
export const LIGHTBOX_GRID = tile(7);
/** Under the settings column on a wide screen: the same grid, different cells. */
export const SIDE_GRID = tile(1931);
