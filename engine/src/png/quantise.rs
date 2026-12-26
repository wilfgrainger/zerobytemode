//! Palette quantisation and error measurement.
//!
//! 1. Colours are collected into a histogram (6 bits per channel).
//! 2. Each entry is mapped to OKLab, scaled by alpha coverage, where distances are close to
//!    perceived differences.
//! 3. The initial palette comes from repeatedly splitting the box with the largest squared
//!    error along its widest axis; k-means then refines it, giving extra weight to colours
//!    that are still badly served.
//! 4. If that leaves opaque pixels of a partly transparent image without a close opaque
//!    entry, opaque and translucent colours get separate palettes that share the entries.
//! 5. Every pixel is mapped to its nearest entry, with damped serpentine Floyd–Steinberg
//!    error diffusion on fully opaque images.
//!
//! Everything is deterministic: the same input always gives the same palette.

use std::ops::RangeInclusive;

/// PSNR reported for an exact result.
pub const EXACT_PSNR: f64 = 99.0;

/// Most pixels sampled into the histogram. Larger images are sampled evenly, which keeps
/// palette generation time bounded; every pixel is still remapped.
const HISTOGRAM_SAMPLES: usize = 1_000_000;

/// K-means refinement passes over the histogram.
const KMEANS_ROUNDS: usize = 16;

/// Share of the remapping error carried to neighbouring pixels.
const DITHER_STRENGTH: f32 = 0.5;

/// Opaque pixels get palette entries of their own once an opaque colour is further than this
/// (OKLab units) from every opaque entry: plainly a different colour, not quantisation error.
const OPAQUE_MISMATCH: f32 = 0.1;

/// How close (OKLab units) the reserved entries should come to every opaque colour.
const OPAQUE_TOLERANCE: f32 = 0.05;

pub struct Quantised {
    pub palette: Vec<[u8; 4]>,
    pub indices: Vec<u8>,
}

/// Exact palette when the image has 256 distinct RGBA colours or fewer.
pub fn exact_palette(rgba: &[u8]) -> Option<(Vec<[u8; 4]>, Vec<u8>)> {
    // Open-addressed table keyed by the packed RGBA value; 512 slots for ≤256 entries.
    const SLOTS: usize = 512;
    let mut keys = [0u32; SLOTS];
    let mut vals = [0u8; SLOTS];
    let mut filled = [false; SLOTS];
    let mut palette: Vec<[u8; 4]> = Vec::with_capacity(256);
    let mut indices = Vec::with_capacity(rgba.len() / 4);
    let mut last: Option<(u32, u8)> = None;
    for px in rgba.chunks_exact(4) {
        let key = u32::from_le_bytes([px[0], px[1], px[2], px[3]]);
        if let Some((k, v)) = last {
            if k == key {
                indices.push(v);
                continue;
            }
        }
        let mut slot = (key.wrapping_mul(0x9E37_79B1) >> 23) as usize;
        let index = loop {
            if !filled[slot] {
                if palette.len() == 256 {
                    return None;
                }
                filled[slot] = true;
                keys[slot] = key;
                vals[slot] = palette.len() as u8;
                palette.push([px[0], px[1], px[2], px[3]]);
                break vals[slot];
            }
            if keys[slot] == key {
                break vals[slot];
            }
            slot = (slot + 1) % SLOTS;
        };
        last = Some((key, index));
        indices.push(index);
    }
    Some((palette, indices))
}

/// A colour in the matching space: OKLab scaled by alpha, then alpha.
type Point = [f32; 4];

#[inline]
fn distance(a: &Point, b: &Point) -> f32 {
    let d = [a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3]];
    d[0] * d[0] + d[1] * d[1] + d[2] * d[2] + d[3] * d[3]
}

/// Converts RGBA to the matching space.
struct Space {
    linear: [f32; 256],
}

impl Space {
    fn new() -> Space {
        let mut linear = [0.0; 256];
        for (v, out) in linear.iter_mut().enumerate() {
            let x = v as f32 / 255.0;
            *out = if x <= 0.040_45 {
                x / 12.92
            } else {
                ((x + 0.055) / 1.055).powf(2.4)
            };
        }
        Space { linear }
    }

    #[inline]
    fn point(&self, [r, g, b, a]: [u8; 4]) -> Point {
        let (r, g, b) = (
            self.linear[r as usize],
            self.linear[g as usize],
            self.linear[b as usize],
        );
        let l = (0.412_221_46 * r + 0.536_332_55 * g + 0.051_445_995 * b).cbrt();
        let m = (0.211_903_5 * r + 0.680_699_5 * g + 0.107_396_96 * b).cbrt();
        let s = (0.088_302_46 * r + 0.281_718_85 * g + 0.629_978_7 * b).cbrt();
        let a = f32::from(a) / 255.0;
        [
            (0.210_454_26 * l + 0.793_617_8 * m - 0.004_072_047 * s) * a,
            (1.977_998_5 * l - 2.428_592_2 * m + 0.450_593_7 * s) * a,
            (0.025_904_037 * l + 0.782_771_77 * m - 0.808_675_77 * s) * a,
            a,
        ]
    }
}

/// One histogram bucket.
struct Entry {
    point: Point,
    /// Mean colour of the bucket's pixels.
    colour: [f32; 4],
    weight: f32,
}

/// Histogram of the pixels whose alpha is in `alpha`.
fn histogram(rgba: &[u8], space: &Space, alpha: RangeInclusive<u8>) -> Vec<Entry> {
    use std::collections::HashMap;
    let pixels = || rgba.chunks_exact(4).filter(|p| alpha.contains(&p[3]));
    let visible = pixels().count();
    // An odd step does not line up with even image widths.
    let step = if visible <= HISTOGRAM_SAMPLES {
        1
    } else {
        visible.div_ceil(HISTOGRAM_SAMPLES) | 1
    };
    let mut buckets: HashMap<u32, (u32, [u32; 4])> = HashMap::new();
    for px in pixels().step_by(step) {
        let key = u32::from(px[0] >> 2)
            | u32::from(px[1] >> 2) << 6
            | u32::from(px[2] >> 2) << 12
            | u32::from(px[3] >> 2) << 18;
        let bucket = buckets.entry(key).or_default();
        bucket.0 += 1;
        for (sum, &v) in bucket.1.iter_mut().zip(px) {
            *sum += u32::from(v);
        }
    }
    let mut buckets: Vec<_> = buckets.into_iter().collect();
    // Hash order is not part of the input; sort so the result is deterministic.
    buckets.sort_unstable_by_key(|b| b.0);
    buckets
        .into_iter()
        .map(|(_, (count, sums))| {
            let colour = sums.map(|s| s as f32 / count as f32);
            Entry {
                point: space.point(colour.map(|c| c.round() as u8)),
                colour,
                // Square root: large flat areas must not starve small details of entries.
                weight: (count as f32).sqrt(),
            }
        })
        .collect()
}

/// A contiguous run of histogram entries while the initial palette is being split.
struct ColourBox {
    start: usize,
    end: usize,
    error: f64,
    axis: usize,
    mean: f32,
}

fn measure(entries: &[Entry], start: usize, end: usize) -> ColourBox {
    let mut total = 0f64;
    let mut sum = [0f64; 4];
    let mut squares = [0f64; 4];
    for e in &entries[start..end] {
        let w = f64::from(e.weight);
        total += w;
        for i in 0..4 {
            let v = f64::from(e.point[i]);
            sum[i] += w * v;
            squares[i] += w * v * v;
        }
    }
    let variance: [f64; 4] = std::array::from_fn(|i| (squares[i] - sum[i] * sum[i] / total).max(0.0));
    let axis = (1..4).fold(0, |best, i| if variance[i] > variance[best] { i } else { best });
    ColourBox {
        start,
        end,
        error: variance.iter().sum(),
        axis,
        mean: (sum[axis] / total) as f32,
    }
}

/// Split the entries into at most `colours` boxes and return each box's range.
fn split(entries: &mut [Entry], colours: usize) -> Vec<(usize, usize)> {
    let mut boxes = vec![measure(entries, 0, entries.len())];
    while boxes.len() < colours {
        let Some(widest) = boxes
            .iter()
            .enumerate()
            .filter(|(_, b)| b.end - b.start > 1 && b.error > 0.0)
            .max_by(|a, b| a.1.error.total_cmp(&b.1.error))
            .map(|(i, _)| i)
        else {
            break;
        };
        let ColourBox {
            start,
            end,
            axis,
            mean,
            ..
        } = boxes[widest];
        let range = &mut entries[start..end];
        range.sort_unstable_by(|a, b| a.point[axis].total_cmp(&b.point[axis]));
        let middle = (start + range.partition_point(|e| e.point[axis] < mean)).clamp(start + 1, end - 1);
        boxes[widest] = measure(entries, start, middle);
        boxes.push(measure(entries, middle, end));
    }
    boxes.iter().map(|b| (b.start, b.end)).collect()
}

/// Nearest-colour search. Entries are sorted by lightness, so the search can stop as soon as
/// the lightness difference alone exceeds the best distance found.
struct Nearest {
    points: Vec<Point>,
    order: Vec<usize>,
    keys: Vec<f32>,
}

impl Nearest {
    /// `entries` lists which of `palette`'s colours may be returned.
    fn new(palette: &[Point], entries: impl Iterator<Item = usize>) -> Nearest {
        let mut order: Vec<usize> = entries.collect();
        order.sort_by(|&a, &b| palette[a][0].total_cmp(&palette[b][0]));
        Nearest {
            keys: order.iter().map(|&i| palette[i][0]).collect(),
            points: order.iter().map(|&i| palette[i]).collect(),
            order,
        }
    }

    #[inline]
    fn find(&self, target: &Point) -> usize {
        let mut above = self.keys.partition_point(|&k| k < target[0]);
        let mut below = above;
        let mut best = (f32::INFINITY, 0);
        loop {
            let mut searched = false;
            if let Some(&key) = self.keys.get(above) {
                if (key - target[0]) * (key - target[0]) < best.0 {
                    let d = distance(&self.points[above], target);
                    if d < best.0 {
                        best = (d, above);
                    }
                    above += 1;
                    searched = true;
                }
            }
            if below > 0 {
                let key = self.keys[below - 1];
                if (key - target[0]) * (key - target[0]) < best.0 {
                    below -= 1;
                    let d = distance(&self.points[below], target);
                    if d < best.0 {
                        best = (d, below);
                    }
                    searched = true;
                }
            }
            if !searched {
                return self.order[best.1];
            }
        }
    }
}

/// Weighted sums for one palette entry during k-means.
#[derive(Clone, Copy, Default)]
struct Sum {
    weight: f64,
    point: [f64; 4],
    /// RGB weighted by alpha as well, so invisible colour does not leak into the mean.
    rgb: [f64; 3],
    coverage: f64,
}

impl Sum {
    fn add(&mut self, entry: &Entry, weight: f32) {
        let w = f64::from(weight);
        let coverage = w * f64::from(entry.colour[3]);
        self.weight += w;
        self.coverage += coverage;
        for i in 0..4 {
            self.point[i] += w * f64::from(entry.point[i]);
        }
        for i in 0..3 {
            self.rgb[i] += coverage * f64::from(entry.colour[i]);
        }
    }

    fn point(&self) -> Point {
        self.point.map(|v| (v / self.weight) as f32)
    }

    fn colour(&self) -> [f32; 4] {
        let [r, g, b] = self.rgb.map(|v| (v / self.coverage) as f32);
        [r, g, b, (self.coverage / self.weight) as f32]
    }
}

/// Build a palette of at most `colours` RGBA colours from the histogram.
fn palette_for(entries: &mut [Entry], colours: usize) -> Vec<[u8; 4]> {
    if entries.is_empty() {
        return Vec::new();
    }
    let mut points = Vec::with_capacity(colours);
    let mut means = Vec::with_capacity(colours);
    for (start, end) in split(entries, colours) {
        let mut sum = Sum::default();
        entries[start..end].iter().for_each(|e| sum.add(e, e.weight));
        points.push(sum.point());
        means.push(sum.colour());
    }

    let mut boost = vec![1f32; entries.len()];
    let mut assigned = vec![(0usize, 0f32); entries.len()];
    let mut previous_error = f64::INFINITY;
    for _ in 0..KMEANS_ROUNDS {
        let nearest = Nearest::new(&points, 0..points.len());
        let (mut error, mut total) = (0f64, 0f64);
        for (slot, entry) in assigned.iter_mut().zip(entries.iter()) {
            let index = nearest.find(&entry.point);
            let d = distance(&entry.point, &points[index]);
            *slot = (index, d);
            error += f64::from(d * entry.weight);
            total += f64::from(entry.weight);
        }
        let mean_error = ((error / total) as f32).max(1e-9);

        let mut sums = vec![Sum::default(); points.len()];
        let mut worst = (0f32, 0usize);
        for (i, entry) in entries.iter().enumerate() {
            let (index, d) = assigned[i];
            // Pull the palette towards colours it still represents badly.
            boost[i] = 0.5 * boost[i] + 0.5 * (1.0 + (d / mean_error).min(8.0));
            sums[index].add(entry, entry.weight * boost[i]);
            if d * entry.weight > worst.0 {
                worst = (d * entry.weight, i);
            }
        }
        for (index, sum) in sums.iter().enumerate() {
            if sum.weight > 0.0 {
                points[index] = sum.point();
                means[index] = sum.colour();
            } else {
                // Re-seed an unused entry on the worst-served colour.
                points[index] = entries[worst.1].point;
                means[index] = entries[worst.1].colour;
            }
        }
        // Stop once a round no longer helps noticeably.
        if error >= previous_error * 0.999 {
            break;
        }
        previous_error = error;
    }

    means
        .iter()
        .map(|c| {
            let mut q = c.map(|v| v.round().clamp(0.0, 255.0) as u8);
            // Keep opaque regions opaque and near-invisible entries from becoming faint haze.
            if q[3] >= 248 {
                q[3] = 255;
            }
            q
        })
        .collect()
}

/// Rebuild `palette` with entries reserved for opaque pixels if any opaque colour has no close
/// opaque entry. A small opaque region carries too little weight to win an entry in the shared
/// palette; its pixels would turn translucent or take an unrelated opaque colour.
fn reserve_opaque(rgba: &[u8], space: &Space, target: usize, palette: &mut Vec<[u8; 4]>) {
    let mut opaque = histogram(rgba, space, 255..=255);
    let points: Vec<Point> = palette.iter().map(|&c| space.point(c)).collect();
    let current = Nearest::new(&points, (0..palette.len()).filter(|&i| palette[i][3] == 255));
    let served = !current.order.is_empty()
        && opaque
            .iter()
            .map(|e| distance(&e.point, &points[current.find(&e.point)]))
            .all(|d| d <= OPAQUE_MISMATCH * OPAQUE_MISMATCH);
    if served {
        return;
    }

    // Entries that bring every opaque colour within the tolerance, up to a quarter of the
    // palette; or the opaque pixels' share of the image's weight if that is more.
    let mut needed = 0;
    let mut distances = vec![f32::INFINITY; opaque.len()];
    while needed < target / 4 {
        let worst = (0..opaque.len()).fold(0, |w, i| if distances[i] > distances[w] { i } else { w });
        if distances[worst] <= OPAQUE_TOLERANCE * OPAQUE_TOLERANCE {
            break;
        }
        let centre = opaque[worst].point;
        for (d, entry) in distances.iter_mut().zip(&opaque) {
            *d = d.min(distance(&entry.point, &centre));
        }
        needed += 1;
    }
    let mut translucent = histogram(rgba, space, 1..=254);
    let weight = |entries: &[Entry]| entries.iter().map(|e| f64::from(e.weight)).sum::<f64>();
    let share = weight(&opaque) / (weight(&opaque) + weight(&translucent));
    // The share never takes entries the translucent colours already had: opaque pixels can
    // outweigh a soft shadow many times over and would leave it one or two levels.
    let held = palette.iter().filter(|c| (1..=254).contains(&c[3])).count();
    let ceiling = target.saturating_sub(held.max(1)).max(needed).max(1);
    let reserved = needed
        .max((share * target as f64) as usize)
        .clamp(1, ceiling.min(target.saturating_sub(1).max(1)));

    *palette = palette_for(&mut opaque, reserved);
    let rest = target - palette.len();
    if rest > 0 {
        palette.extend(palette_for(&mut translucent, rest));
    }
}

/// Reduce to at most `colours` RGBA colours.
///
/// Fully transparent pixels get one reserved, exactly transparent palette entry. Error
/// diffusion is only used on fully opaque images: diffusing alpha error makes soft edges and
/// transparent backgrounds speckled.
pub fn quantise(rgba: &[u8], width: usize, colours: usize, dither: bool) -> Quantised {
    let alpha = || rgba.chunks_exact(4).map(|p| p[3]);
    let has_transparent = alpha().any(|a| a == 0);
    let opaque = alpha().all(|a| a == 255);
    let space = Space::new();
    let mut entries = histogram(rgba, &space, 1..=255);
    let target = colours
        .saturating_sub(usize::from(has_transparent))
        .clamp(1, 255);
    let mut palette = palette_for(&mut entries, target);
    drop(entries);
    if alpha().any(|a| a == 255) && alpha().any(|a| (1..=254).contains(&a)) {
        reserve_opaque(rgba, &space, target, &mut palette);
    }

    // An image can be entirely transparent; then the reserved entry below is all there is.
    let mut indices = if palette.is_empty() {
        vec![0; rgba.len() / 4]
    } else if dither && opaque {
        remap_dithered(rgba, width, &palette, &space)
    } else {
        remap_nearest(rgba, &palette, &space)
    };

    if has_transparent {
        let clear = palette.len() as u8;
        palette.push([0, 0, 0, 0]);
        for (index, px) in indices.iter_mut().zip(rgba.chunks_exact(4)) {
            if px[3] == 0 {
                *index = clear;
            }
        }
    }
    Quantised { palette, indices }
}

/// Map every pixel to its nearest palette entry. Fully opaque pixels only ever map to fully
/// opaque entries, so opaque regions never turn slightly see-through.
fn remap_nearest(rgba: &[u8], palette: &[[u8; 4]], space: &Space) -> Vec<u8> {
    let points: Vec<Point> = palette.iter().map(|&c| space.point(c)).collect();
    let all = Nearest::new(&points, 0..points.len());
    let opaque = palette.iter().any(|c| c[3] == 255).then(|| {
        Nearest::new(
            &points,
            (0..palette.len()).filter(|&i| palette[i][3] == 255),
        )
    });

    let mut indices = Vec::with_capacity(rgba.len() / 4);
    let mut last: Option<([u8; 4], u8)> = None;
    for px in rgba.chunks_exact(4) {
        let px = [px[0], px[1], px[2], px[3]];
        let index = match last {
            Some((colour, index)) if colour == px => index,
            _ => {
                let map = match &opaque {
                    Some(map) if px[3] == 255 => map,
                    _ => &all,
                };
                map.find(&space.point(px)) as u8
            }
        };
        last = Some((px, index));
        indices.push(index);
    }
    indices
}

/// Damped serpentine Floyd–Steinberg error diffusion for fully opaque images.
fn remap_dithered(rgba: &[u8], width: usize, palette: &[[u8; 4]], space: &Space) -> Vec<u8> {
    let points: Vec<Point> = palette.iter().map(|&c| space.point(c)).collect();
    let nearest = Nearest::new(&points, 0..points.len());
    let mut indices = vec![0u8; rgba.len() / 4];
    // Error rows carry one guard cell at each end.
    let mut current = vec![[0f32; 4]; width + 2];
    let mut next = vec![[0f32; 4]; width + 2];
    for (y, (row, out)) in rgba
        .chunks_exact(width * 4)
        .zip(indices.chunks_exact_mut(width))
        .enumerate()
    {
        let reverse = y % 2 == 1;
        for step in 0..width {
            let x = if reverse { width - 1 - step } else { step };
            let px = &row[x * 4..x * 4 + 4];
            let colour = space.point([px[0], px[1], px[2], px[3]]);
            let carried = current[x + 1];
            let wanted: Point =
                std::array::from_fn(|i| colour[i] + carried[i] * DITHER_STRENGTH);
            let index = nearest.find(&wanted);
            out[x] = index as u8;
            let (ahead, behind) = if reverse { (x, x + 2) } else { (x + 2, x) };
            for i in 0..4 {
                let error = wanted[i] - points[index][i];
                current[ahead][i] += error * (7.0 / 16.0);
                next[behind][i] += error * (3.0 / 16.0);
                next[x + 1][i] += error * (5.0 / 16.0);
                next[ahead][i] += error * (1.0 / 16.0);
            }
        }
        std::mem::swap(&mut current, &mut next);
        next.iter_mut().for_each(|e| *e = [0.0; 4]);
    }
    indices
}

/// PSNR over all four RGBA channels of the indexed result against the original.
pub fn psnr(rgba: &[u8], palette: &[[u8; 4]], indices: &[u8]) -> f64 {
    let mut sum = 0u64;
    for (px, &i) in rgba.chunks_exact(4).zip(indices) {
        let q = palette[i as usize];
        for c in 0..4 {
            let d = i64::from(px[c]) - i64::from(q[c]);
            sum += (d * d) as u64;
        }
    }
    if sum == 0 {
        return EXACT_PSNR;
    }
    let mse = sum as f64 / rgba.len() as f64;
    (10.0 * (255.0f64 * 255.0 / mse).log10()).min(EXACT_PSNR)
}
