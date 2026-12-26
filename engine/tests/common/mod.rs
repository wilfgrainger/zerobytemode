#![allow(dead_code)]
//! Deterministic fixtures and helpers shared by the encoder tests.

/// Small deterministic pseudo-random generator (xorshift64*), so failures reproduce.
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Rng {
        Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }

    pub fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    pub fn below(&mut self, n: u32) -> u32 {
        (self.next() % u64::from(n)) as u32
    }

    pub fn byte(&mut self) -> u8 {
        (self.next() >> 56) as u8
    }
}

/// Photo-like RGBA: smooth multi-frequency colour fields plus sensor-like noise. With
/// `alpha`, opacity ramps from transparent on the left to opaque on the right.
pub fn photo(width: u32, height: u32, alpha: bool) -> Vec<u8> {
    let mut seed = 0x1234_5678u32;
    let mut out = Vec::with_capacity((width * height * 4) as usize);
    for y in 0..height {
        for x in 0..width {
            seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            let noise = f64::from((seed >> 24) % 13) - 6.0;
            let (fx, fy) = (f64::from(x), f64::from(y));
            let r = 128.0 + 90.0 * (fx / 37.0).sin() * (fy / 53.0).cos() + noise;
            let g = 110.0 + 70.0 * ((fx + fy) / 61.0).sin() + 30.0 * (fy / 11.0).sin() + noise;
            let b = 140.0 + 80.0 * (fx / 23.0 - fy / 41.0).cos() + noise;
            let a = if alpha {
                (255.0 * (fx / f64::from(width))).round()
            } else {
                255.0
            };
            out.extend_from_slice(&[
                r.clamp(0.0, 255.0) as u8,
                g.clamp(0.0, 255.0) as u8,
                b.clamp(0.0, 255.0) as u8,
                a as u8,
            ]);
        }
    }
    out
}

/// Random content of one of several shapes: noise, flat, few colours, gradient; opaque,
/// with holes, or translucent.
pub fn random_image(rng: &mut Rng, width: u32, height: u32) -> Vec<u8> {
    let kind = rng.below(4);
    let alpha = rng.below(3);
    let base = [rng.byte(), rng.byte(), rng.byte()];
    let mut out = Vec::with_capacity((width * height * 4) as usize);
    for y in 0..height {
        for x in 0..width {
            let [r, g, b] = match kind {
                0 => [rng.byte(), rng.byte(), rng.byte()],
                1 => base,
                2 => {
                    let c = rng.below(5) as u8 * 50;
                    [c, 255 - c, base[2]]
                }
                _ => [(x * 7) as u8, (y * 5) as u8, ((x + y) * 3) as u8],
            };
            let a = match alpha {
                0 => 255,
                1 if rng.below(4) == 0 => 0,
                1 => 255,
                _ => rng.byte(),
            };
            out.extend_from_slice(&[r, g, b, a]);
        }
    }
    out
}

/// Sizes that have caught bugs in image codecs: single pixels, single rows and columns,
/// odd sizes and sizes around block boundaries (8 for JPEG, 16 for WebP, 64 for AV1).
pub const AWKWARD_SIZES: [(u32, u32); 14] = [
    (1, 1),
    (1, 2),
    (2, 1),
    (1, 17),
    (17, 1),
    (3, 3),
    (7, 9),
    (8, 8),
    (9, 7),
    (15, 17),
    (16, 16),
    (33, 1),
    (65, 63),
    (1, 300),
];

/// PSNR in dB over the colour channels, both composited onto white, so colour hidden under
/// transparent pixels does not count.
pub fn psnr_on_white(a: &[u8], b: &[u8]) -> f64 {
    assert_eq!(a.len(), b.len());
    let flat = |p: &[u8], c: usize| {
        let alpha = f64::from(p[3]) / 255.0;
        f64::from(p[c]) * alpha + 255.0 * (1.0 - alpha)
    };
    let mut sum = 0.0;
    for (x, y) in a.chunks_exact(4).zip(b.chunks_exact(4)) {
        for c in 0..3 {
            sum += (flat(x, c) - flat(y, c)).powi(2);
        }
    }
    let mse = sum / (a.len() / 4 * 3) as f64;
    if mse == 0.0 {
        99.0
    } else {
        10.0 * (255.0f64 * 255.0 / mse).log10()
    }
}

pub fn max_alpha_error(a: &[u8], b: &[u8]) -> u8 {
    a.chunks_exact(4)
        .zip(b.chunks_exact(4))
        .map(|(x, y)| x[3].abs_diff(y[3]))
        .max()
        .unwrap_or(0)
}
