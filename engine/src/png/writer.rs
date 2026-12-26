//! Minimal PNG writer: colour-type reduction, scanline filter search and zlib compression
//! (zlib-rs, a Rust port of zlib-ng).

use zlib_rs::{compress_bound, compress_slice, crc32, DeflateConfig, ReturnCode};

/// PNG colour types (PNG spec, table 11.1).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColourType {
    Grey = 0,
    Rgb = 2,
    Indexed = 3,
    GreyAlpha = 4,
    Rgba = 6,
}

impl ColourType {
    fn channels(self) -> usize {
        match self {
            ColourType::Grey | ColourType::Indexed => 1,
            ColourType::GreyAlpha => 2,
            ColourType::Rgb => 3,
            ColourType::Rgba => 4,
        }
    }
}

/// Unfiltered, packed image rows ready to be filtered and compressed.
#[derive(Debug, Clone)]
pub struct RawImage {
    pub width: u32,
    pub height: u32,
    pub colour_type: ColourType,
    pub bit_depth: u8,
    /// RGBA palette entries (indexed images only).
    pub palette: Vec<[u8; 4]>,
    /// Packed rows without filter bytes.
    pub rows: Vec<u8>,
    pub stride: usize,
}

impl RawImage {
    /// Store RGBA pixels in the narrowest lossless non-palette colour type.
    pub fn reduced_truecolour(width: u32, height: u32, rgba: &[u8]) -> RawImage {
        let mut opaque = true;
        let mut grey = true;
        for px in rgba.chunks_exact(4) {
            opaque &= px[3] == 255;
            grey &= px[0] == px[1] && px[1] == px[2];
            if !opaque && !grey {
                break;
            }
        }
        let colour_type = match (grey, opaque) {
            (true, true) => ColourType::Grey,
            (true, false) => ColourType::GreyAlpha,
            (false, true) => ColourType::Rgb,
            (false, false) => ColourType::Rgba,
        };
        let channels = colour_type.channels();
        let mut rows = Vec::with_capacity(rgba.len() / 4 * channels);
        for px in rgba.chunks_exact(4) {
            match colour_type {
                ColourType::Grey => rows.push(px[0]),
                ColourType::GreyAlpha => rows.extend_from_slice(&[px[0], px[3]]),
                ColourType::Rgb => rows.extend_from_slice(&px[..3]),
                _ => rows.extend_from_slice(px),
            }
        }
        RawImage {
            width,
            height,
            colour_type,
            bit_depth: 8,
            palette: Vec::new(),
            rows,
            stride: width as usize * channels,
        }
    }

    /// Indexed image. Unused palette entries are dropped, translucent entries are moved to
    /// the front (so the tRNS chunk stays short) and the smallest bit depth is chosen.
    pub fn indexed(width: u32, height: u32, palette: &[[u8; 4]], indices: &[u8]) -> RawImage {
        let mut used = [false; 256];
        for &i in indices {
            used[i as usize] = true;
        }
        let mut order: Vec<usize> = (0..palette.len()).filter(|&i| used[i]).collect();
        // Translucent first, then by luminance so neighbouring indices are similar colours.
        order.sort_by_key(|&i| {
            let [r, g, b, a] = palette[i];
            (
                a == 255,
                u32::from(r) * 299 + u32::from(g) * 587 + u32::from(b) * 114,
            )
        });
        let mut remap = [0u8; 256];
        for (new, &old) in order.iter().enumerate() {
            remap[old] = new as u8;
        }
        let palette: Vec<[u8; 4]> = order.iter().map(|&i| palette[i]).collect();
        let bit_depth = match palette.len() {
            0..=2 => 1,
            3..=4 => 2,
            5..=16 => 4,
            _ => 8,
        };
        let per_byte = 8 / bit_depth as usize;
        let stride = (width as usize).div_ceil(per_byte);
        let mut rows = vec![0u8; stride * height as usize];
        for (y, src) in indices.chunks_exact(width as usize).enumerate() {
            let dst = &mut rows[y * stride..(y + 1) * stride];
            for (x, &i) in src.iter().enumerate() {
                let v = remap[i as usize];
                let shift = 8 - bit_depth as usize * (x % per_byte + 1);
                dst[x / per_byte] |= v << shift;
            }
        }
        RawImage {
            width,
            height,
            colour_type: ColourType::Indexed,
            bit_depth,
            palette,
            rows,
            stride,
        }
    }

    /// Bytes per complete pixel for filtering (at least 1).
    fn filter_bpp(&self) -> usize {
        (self.colour_type.channels() * self.bit_depth as usize / 8).max(1)
    }
}

/// Scanline filter strategies tried by [`encode_best`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FilterStrategy {
    /// One PNG filter type for every row.
    Fixed(u8),
    /// Per row, the filter whose output has the smallest sum of absolute signed bytes.
    MinSum,
    /// Per row, the filter whose output has the lowest byte entropy.
    Entropy,
    /// Per row, the filter whose output has the fewest distinct byte pairs (a cheap guess at
    /// how well deflate will find repeats).
    Bigrams,
}

fn paeth(a: u8, b: u8, c: u8) -> u8 {
    let p = i16::from(a) + i16::from(b) - i16::from(c);
    let pa = (p - i16::from(a)).abs();
    let pb = (p - i16::from(b)).abs();
    let pc = (p - i16::from(c)).abs();
    if pa <= pb && pa <= pc {
        a
    } else if pb <= pc {
        b
    } else {
        c
    }
}

fn filter_row(kind: u8, row: &[u8], prev: &[u8], bpp: usize, out: &mut Vec<u8>) {
    out.push(kind);
    for i in 0..row.len() {
        let a = if i >= bpp { row[i - bpp] } else { 0 };
        let b = prev[i];
        let c = if i >= bpp { prev[i - bpp] } else { 0 };
        let predicted = match kind {
            0 => 0,
            1 => a,
            2 => b,
            3 => ((u16::from(a) + u16::from(b)) / 2) as u8,
            _ => paeth(a, b, c),
        };
        out.push(row[i].wrapping_sub(predicted));
    }
}

/// Scores one filtered row; lower is better.
struct RowCost {
    /// Which byte pairs the current candidate has used (one bit per pair).
    seen: Vec<u64>,
}

impl RowCost {
    fn new() -> RowCost {
        RowCost {
            seen: vec![0; 1024],
        }
    }

    fn of(&mut self, strategy: FilterStrategy, filtered: &[u8]) -> f64 {
        match strategy {
            FilterStrategy::Entropy => {
                let mut histogram = [0u32; 256];
                for &v in filtered {
                    histogram[v as usize] += 1;
                }
                let total = (filtered.len() as f64).log2();
                histogram
                    .iter()
                    .filter(|&&n| n > 0)
                    .map(|&n| f64::from(n) * (total - f64::from(n).log2()))
                    .sum()
            }
            FilterStrategy::Bigrams => {
                let key = |w: &[u8]| usize::from(w[0]) << 8 | usize::from(w[1]);
                let mut distinct = 0u32;
                for w in filtered.windows(2) {
                    let (word, bit) = (key(w) / 64, 1u64 << (key(w) % 64));
                    distinct += u32::from(self.seen[word] & bit == 0);
                    self.seen[word] |= bit;
                }
                for w in filtered.windows(2) {
                    self.seen[key(w) / 64] = 0;
                }
                f64::from(distinct)
            }
            _ => filtered[1..]
                .iter()
                .map(|&v| f64::from((v as i8).unsigned_abs()))
                .sum(),
        }
    }
}

/// Filter the given rows (each output row gets a leading filter-type byte).
fn filter(
    image: &RawImage,
    strategy: FilterStrategy,
    rows: impl Iterator<Item = usize>,
) -> Vec<u8> {
    let bpp = image.filter_bpp();
    let zero = vec![0u8; image.stride];
    let mut out = Vec::new();
    let mut scratch = Vec::with_capacity(image.stride + 1);
    let mut best = Vec::with_capacity(image.stride + 1);
    let mut cost = RowCost::new();
    for y in rows {
        let row = &image.rows[y * image.stride..(y + 1) * image.stride];
        let prev = if y == 0 {
            &zero[..]
        } else {
            &image.rows[(y - 1) * image.stride..y * image.stride]
        };
        if let FilterStrategy::Fixed(kind) = strategy {
            filter_row(kind, row, prev, bpp, &mut out);
            continue;
        }
        let mut lowest = f64::INFINITY;
        for kind in 0..5u8 {
            scratch.clear();
            filter_row(kind, row, prev, bpp, &mut scratch);
            let score = cost.of(strategy, &scratch);
            if score < lowest {
                lowest = score;
                std::mem::swap(&mut best, &mut scratch);
            }
        }
        out.extend_from_slice(&best);
    }
    out
}

/// zlib stream of `data`. `level` is 0–9.
fn deflate(data: &[u8], level: i32) -> Vec<u8> {
    let mut out = vec![0u8; compress_bound(data.len())];
    let (written, code) = compress_slice(&mut out, data, DeflateConfig::new(level));
    // The buffer is compress_bound() long, so zlib cannot run out of space.
    assert_eq!(code, ReturnCode::Ok, "deflate failed");
    let len = written.len();
    out.truncate(len);
    out
}

/// Above this much filtered data, strategies are compared on a sample of the rows.
const FULL_SEARCH_LIMIT: usize = 2 * 1024 * 1024;

/// Rows per sampled band, and roughly how much filtered data a sample holds.
const BAND_ROWS: usize = 8;
const SAMPLE_BYTES: usize = 512 * 1024;

/// Try several filter strategies, keep the smallest, write the PNG.
pub fn encode_best(image: &RawImage) -> Vec<u8> {
    use FilterStrategy::{Bigrams, Entropy, Fixed, MinSum};
    let height = image.height as usize;
    let filtered_len = (image.stride + 1) * height;
    let strategies: &[FilterStrategy] = if image.colour_type == ColourType::Indexed {
        // Palette indices are not numerically smooth; subtractive filters rarely help.
        &[Fixed(0), Entropy, Bigrams]
    } else {
        &[Fixed(0), Fixed(1), Fixed(2), Fixed(4), MinSum, Entropy, Bigrams]
    };

    let idat = if filtered_len <= FULL_SEARCH_LIMIT {
        strategies
            .iter()
            .map(|&s| deflate(&filter(image, s, 0..height), 9))
            .min_by_key(Vec::len)
            .unwrap_or_default()
    } else {
        let bands = (SAMPLE_BYTES / ((image.stride + 1) * BAND_ROWS)).max(1);
        let step = (height / bands).max(BAND_ROWS);
        let sample = || (0..height).filter(move |y| y % step < BAND_ROWS);
        let best = strategies
            .iter()
            .copied()
            .min_by_key(|&s| deflate(&filter(image, s, sample()), 6).len())
            .unwrap_or(MinSum);
        deflate(&filter(image, best, 0..height), 9)
    };
    write_png(image, &idat)
}

fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let crc = crc32::crc32(0, &out[start..]);
    out.extend_from_slice(&crc.to_be_bytes());
}

/// Assemble signature, IHDR, PLTE/tRNS (indexed only), IDAT and IEND.
fn write_png(image: &RawImage, idat: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(idat.len() + 1024);
    out.extend_from_slice(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]);
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&image.width.to_be_bytes());
    ihdr.extend_from_slice(&image.height.to_be_bytes());
    ihdr.extend_from_slice(&[image.bit_depth, image.colour_type as u8, 0, 0, 0]);
    chunk(&mut out, b"IHDR", &ihdr);
    if image.colour_type == ColourType::Indexed {
        let plte: Vec<u8> = image
            .palette
            .iter()
            .flat_map(|c| [c[0], c[1], c[2]])
            .collect();
        chunk(&mut out, b"PLTE", &plte);
        let translucent = image.palette.iter().take_while(|c| c[3] != 255).count();
        if translucent > 0 {
            let trns: Vec<u8> = image.palette[..translucent].iter().map(|c| c[3]).collect();
            chunk(&mut out, b"tRNS", &trns);
        }
    }
    chunk(&mut out, b"IDAT", idat);
    chunk(&mut out, b"IEND", &[]);
    out
}
