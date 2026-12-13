//! Minimal PNG writer: colour-type reduction, scanline filter search and zlib compression.

use miniz_oxide::deflate::compress_to_vec_zlib;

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
pub enum FilterStrategy {
    /// One PNG filter type for every row.
    Fixed(u8),
    /// Per row, the filter whose output has the smallest sum of absolute signed bytes.
    MinSum,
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

/// Filter every row (each row gets a leading filter-type byte).
pub fn filter(image: &RawImage, strategy: FilterStrategy) -> Vec<u8> {
    let bpp = image.filter_bpp();
    let zero = vec![0u8; image.stride];
    let mut out = Vec::with_capacity((image.stride + 1) * image.height as usize);
    let mut scratch = Vec::with_capacity(image.stride + 1);
    for y in 0..image.height as usize {
        let row = &image.rows[y * image.stride..(y + 1) * image.stride];
        let prev = if y == 0 {
            &zero[..]
        } else {
            &image.rows[(y - 1) * image.stride..y * image.stride]
        };
        match strategy {
            FilterStrategy::Fixed(kind) => filter_row(kind, row, prev, bpp, &mut out),
            FilterStrategy::MinSum => {
                let mut best: Option<(u64, u8)> = None;
                for kind in 0..5u8 {
                    scratch.clear();
                    filter_row(kind, row, prev, bpp, &mut scratch);
                    let cost: u64 = scratch[1..]
                        .iter()
                        .map(|&v| u64::from((v as i8).unsigned_abs()))
                        .sum();
                    if best.is_none_or(|(c, _)| cost < c) {
                        best = Some((cost, kind));
                    }
                }
                let kind = best.map_or(0, |(_, k)| k);
                filter_row(kind, row, prev, bpp, &mut out);
            }
        }
    }
    out
}

/// Above this much filtered data, only two filter strategies are tried.
const FULL_SEARCH_LIMIT: usize = 4 * 1024 * 1024;

/// Try several filter strategies, compress the best one at maximum effort, write the PNG.
pub fn encode_best(image: &RawImage) -> Vec<u8> {
    let filtered_len = (image.stride + 1) * image.height as usize;
    let strategies: Vec<FilterStrategy> = if image.colour_type == ColourType::Indexed {
        // Palette indices are not numerically smooth; prediction filters rarely help.
        vec![FilterStrategy::Fixed(0), FilterStrategy::MinSum]
    } else if filtered_len <= FULL_SEARCH_LIMIT {
        vec![
            FilterStrategy::Fixed(0),
            FilterStrategy::Fixed(1),
            FilterStrategy::Fixed(2),
            FilterStrategy::Fixed(4),
            FilterStrategy::MinSum,
        ]
    } else {
        vec![FilterStrategy::Fixed(4), FilterStrategy::MinSum]
    };
    let trial_level = if filtered_len <= FULL_SEARCH_LIMIT {
        6
    } else {
        3
    };

    let mut best: Option<(usize, Vec<u8>)> = None;
    for strategy in strategies {
        let data = filter(image, strategy);
        let size = compress_to_vec_zlib(&data, trial_level).len();
        if best.as_ref().is_none_or(|(s, _)| size < *s) {
            best = Some((size, data));
        }
    }
    let (_, data) = best.unwrap_or_else(|| (0, filter(image, FilterStrategy::Fixed(0))));
    let idat = compress_to_vec_zlib(&data, 10);
    write_png(image, &idat)
}

fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let crc = crc32fast::hash(&out[start..]);
    out.extend_from_slice(&crc.to_be_bytes());
}

/// Assemble signature, IHDR, PLTE/tRNS (indexed only), IDAT and IEND.
pub fn write_png(image: &RawImage, idat: &[u8]) -> Vec<u8> {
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
