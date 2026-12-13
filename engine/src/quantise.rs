//! Palette quantisation (exoquant, MIT) and error measurement.

use exoquant::{
    generate_palette, optimizer, optimizer::Optimizer, Color, ColorMap, ColorSpace, Colorf,
    Histogram, SimpleColorSpace,
};

/// PSNR reported for an exact result.
pub const EXACT_PSNR: f64 = 99.0;

/// Pixels sampled into the colour histogram. Larger images are sampled evenly, which keeps
/// palette generation time bounded; every pixel is still remapped.
const HISTOGRAM_SAMPLES: usize = 200_000;

/// K-means refinement passes over the histogram after palette generation.
const KMEANS_ROUNDS: usize = 6;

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

/// Reduce to at most `colours` RGBA colours.
///
/// Fully transparent pixels get one reserved, exactly transparent palette entry. Error
/// diffusion (Floyd–Steinberg) is only used on fully opaque images: diffusing alpha error
/// makes soft edges and transparent backgrounds speckled.
pub fn quantise(rgba: &[u8], width: usize, colours: usize, dither: bool) -> Quantised {
    let alpha = || rgba.chunks_exact(4).map(|p| p[3]);
    let has_transparent = alpha().any(|a| a == 0);
    let opaque = alpha().all(|a| a == 255);
    let visible = alpha().filter(|&a| a != 0).count();
    let step = visible.div_ceil(HISTOGRAM_SAMPLES).max(1);
    let histogram: Histogram = rgba
        .chunks_exact(4)
        .filter(|p| p[3] != 0)
        .step_by(step)
        .map(|p| Color::new(p[0], p[1], p[2], p[3]))
        .collect();
    let colourspace = SimpleColorSpace::default();
    let target = colours.saturating_sub(usize::from(has_transparent)).max(1);
    let palette = generate_palette(&histogram, &colourspace, &optimizer::KMeans, target);
    let mut palette =
        optimizer::KMeans.optimize_palette(&colourspace, &palette, &histogram, KMEANS_ROUNDS);
    for c in &mut palette {
        // Keep opaque regions opaque and near-invisible entries from becoming faint haze.
        if c.a >= 248 {
            c.a = 255;
        }
    }
    let lut = Lut::new(&colourspace);
    let mut indices = if dither && opaque {
        remap_dithered(rgba, width, &ColorMap::new(&palette, &colourspace), &lut)
    } else {
        remap_nearest(rgba, &palette, &colourspace, &lut)
    };
    let mut palette: Vec<[u8; 4]> = palette.iter().map(|c| [c.r, c.g, c.b, c.a]).collect();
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

/// Per-channel lookup tables reproducing `SimpleColorSpace::to_float` without a `powf` per
/// pixel: channels are gamma-encoded and weighted, colour is scaled by alpha coverage.
pub(crate) struct Lut {
    r: [f64; 256],
    g: [f64; 256],
    b: [f64; 256],
    a: [f64; 256],
    transparency_scale: f64,
}

impl Lut {
    pub(crate) fn new(colourspace: &SimpleColorSpace) -> Lut {
        let mut lut = Lut {
            r: [0.0; 256],
            g: [0.0; 256],
            b: [0.0; 256],
            a: [0.0; 256],
            transparency_scale: colourspace.transparency_scale,
        };
        for v in 0..=255u8 {
            lut.a[v as usize] = colourspace.to_float(Color::new(0, 0, 0, v)).a;
        }
        // Opaque input is scaled by the opaque coverage factor; divide it back out.
        let opaque = lut.coverage(lut.a[255]);
        for v in 0..=255u8 {
            let c = colourspace.to_float(Color::new(v, v, v, 255));
            lut.r[v as usize] = c.r / opaque;
            lut.g[v as usize] = c.g / opaque;
            lut.b[v as usize] = c.b / opaque;
        }
        lut
    }

    #[inline]
    fn coverage(&self, a: f64) -> f64 {
        a * (1.0 - self.transparency_scale) + self.transparency_scale
    }

    #[inline]
    pub(crate) fn to_float(&self, px: &[u8]) -> Colorf {
        let a = self.a[px[3] as usize];
        let f = self.coverage(a);
        Colorf {
            r: self.r[px[0] as usize] * f,
            g: self.g[px[1] as usize] * f,
            b: self.b[px[2] as usize] * f,
            a,
        }
    }
}

/// Map every pixel to its nearest palette entry. Fully opaque pixels only ever map to fully
/// opaque entries, so opaque regions never turn slightly see-through.
fn remap_nearest(
    rgba: &[u8],
    palette: &[Color],
    colourspace: &SimpleColorSpace,
    lut: &Lut,
) -> Vec<u8> {
    let all = ColorMap::new(palette, colourspace);
    let opaque_entries: Vec<usize> = (0..palette.len())
        .filter(|&i| palette[i].a == 255)
        .collect();
    let opaque_palette: Vec<Color> = opaque_entries.iter().map(|&i| palette[i]).collect();
    let opaque = (!opaque_palette.is_empty()).then(|| ColorMap::new(&opaque_palette, colourspace));

    let mut indices = Vec::with_capacity(rgba.len() / 4);
    let mut last: Option<(u32, u8)> = None;
    for px in rgba.chunks_exact(4) {
        let key = u32::from_le_bytes([px[0], px[1], px[2], px[3]]);
        let index = match last {
            Some((k, i)) if k == key => i,
            _ => match (&opaque, px[3]) {
                (Some(map), 255) => opaque_entries[map.find_nearest(lut.to_float(px))] as u8,
                _ => all.find_nearest(lut.to_float(px)) as u8,
            },
        };
        last = Some((key, index));
        indices.push(index);
    }
    indices
}

/// Floyd–Steinberg error diffusion for fully opaque images (exoquant's damped variant: 80% of
/// the carried error is passed on, which limits colour bleeding).
fn remap_dithered(rgba: &[u8], width: usize, map: &ColorMap, lut: &Lut) -> Vec<u8> {
    let mut indices = Vec::with_capacity(rgba.len() / 4);
    // Error rows carry one guard cell at each end.
    let mut current = vec![Colorf::zero(); width + 2];
    let mut next = vec![Colorf::zero(); width + 2];
    for row in rgba.chunks_exact(width * 4) {
        for (x, px) in row.chunks_exact(4).enumerate() {
            let colour = lut.to_float(px);
            let carried = current[x + 1];
            let index = map.find_nearest(colour + carried);
            let error = colour + carried * 0.8 - map.float_color(index);
            current[x + 2] += error * (7.0 / 16.0);
            next[x] += error * (3.0 / 16.0);
            next[x + 1] += error * (5.0 / 16.0);
            next[x + 2] += error * (1.0 / 16.0);
            indices.push(index as u8);
        }
        std::mem::swap(&mut current, &mut next);
        next.iter_mut().for_each(|e| *e = Colorf::zero());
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
