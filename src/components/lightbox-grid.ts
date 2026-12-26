/**
 * The picture on the light table: a harbour at dusk rendered at a few hundred pixels, the way a
 * file looks before it develops. Drawn here from a formula as one small inline SVG, so the server
 * and the browser make the same picture and nothing is fetched. One image layer keeps the glass's
 * snapshot of the page cheap to repaint.
 */
type Rgb = readonly [number, number, number];

const mix = (from: Rgb, to: Rgb, amount: number): Rgb => [
  from[0] + (to[0] - from[0]) * amount,
  from[1] + (to[1] - from[1]) * amount,
  from[2] + (to[2] - from[2]) * amount,
];

const COLUMNS = 40;
const ROWS = 12;
const HORIZON = 7;
const SUN = 27;

function scene(x: number, y: number): Rgb {
  if (y >= HORIZON) {
    const depth = (y - HORIZON) / (ROWS - HORIZON);
    const water = mix([181, 207, 221], [139, 173, 195], depth);
    // The sun's path on the water: broken glints, spreading towards the foreground.
    if (Math.abs(x - SUN) <= 1 + depth * 3 && (x + 2 * y) % 4 < 2) return mix(water, [248, 217, 182], 0.7);
    return (x * 7 + y * 13) % 11 < 2 ? mix(water, [233, 242, 247], 0.35) : water;
  }
  const near = HORIZON - (0.6 + 1.7 * Math.max(0, Math.sin(x * 0.21 + 2.4)));
  if (y >= near) return [150, 176, 196];
  const far = HORIZON - (2.1 + 1.3 * Math.sin(x * 0.33) + 0.7 * Math.sin(x * 0.91 + 1));
  if (y >= far) return [183, 200, 215];
  if (Math.hypot(x - SUN, y - (HORIZON - 2.6)) < 1.8) return [252, 222, 160];
  return mix([206, 224, 236], [247, 217, 204], y / HORIZON);
}

function picture(fromRow: number, haze = 0) {
  let blocks = "";
  for (let y = fromRow; y < ROWS; y += 1) {
    for (let x = 0; x < COLUMNS; x += 1) {
      // A little grain, block by block, as a reduced photograph has.
      const grain = (((x * 37 + y * 91) % 11) - 5) * 1.4;
      const [r, g, b] = mix(scene(x, y), [255, 255, 255], haze).map((channel) => Math.round(Math.max(0, Math.min(255, channel + grain))));
      blocks += `<rect x="${x}" y="${y}" width="1" height="1" fill="rgb(${r},${g},${b})"/>`;
    }
  }
  const rows = ROWS - fromRow;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${fromRow} ${COLUMNS} ${rows}" width="${COLUMNS * 24}" height="${rows * 24}" preserveAspectRatio="xMidYMid slice" shape-rendering="crispEdges">${blocks}</svg>`;
  return { backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")` };
}

/** Behind the picker. */
export const LIGHTBOX_PICTURE = picture(0);
/** The near ridge and the water, behind the quality presets. */
export const WATER_PICTURE = picture(HORIZON - 1, 0.35);
