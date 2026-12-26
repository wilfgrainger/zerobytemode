//! Every encoder must reject impossible dimensions and buffer lengths with an error: no
//! panic, no overflow and no large allocation.

mod common;

use common::Rng;
use zbm_engine::{avif, jpeg, png, webp};

type Encoder = (&'static str, fn(&[u8], u32, u32) -> Result<(), String>);

const ENCODERS: [Encoder; 6] = [
    ("png lossy", |b, w, h| png::compress_png_native(b, w, h, 80, true).map(drop)),
    ("png lossless", |b, w, h| png::optimise_png_lossless_native(b, w, h).map(drop)),
    ("jpeg", |b, w, h| jpeg::encode_jpeg_native(b, w, h, 80).map(drop)),
    ("webp", |b, w, h| webp::encode_webp_native(b, w, h, 80).map(drop)),
    ("webp lossless", |b, w, h| webp::encode_webp_lossless_native(b, w, h).map(drop)),
    ("avif", |b, w, h| avif::encode_avif_native(b, w, h, 80).map(drop)),
];

#[test]
fn impossible_inputs_are_errors() {
    let max = u32::MAX;
    let cases: [(usize, u32, u32); 13] = [
        (0, 0, 0),
        (0, 0, 1),
        (0, 1, 0),
        (4, 0, 4),
        (0, 1, 1),
        (3, 1, 1),
        (5, 1, 1),
        (12, 2, 2),
        (16, max, max),
        (16, max, 1),
        (16, 1, max),
        // width × height × 4 wraps to 16 in 32-bit arithmetic.
        (16, 1 << 16, (1 << 14) + 1),
        // Far more pixels than any encoder accepts.
        (16, 100_000, 100_000),
    ];
    for (name, encode) in ENCODERS {
        for (len, width, height) in cases {
            let result = encode(&vec![0; len], width, height);
            assert!(result.is_err(), "{name} accepted {len} bytes as {width}x{height}");
        }
    }
}

#[test]
fn random_lengths_and_dimensions_never_panic() {
    let mut rng = Rng::new(6);
    for _ in 0..300 {
        let (width, height) = (rng.below(12), rng.below(12));
        let exact = (width * height * 4) as usize;
        let len = if rng.below(3) == 0 {
            exact
        } else {
            rng.below(600) as usize
        };
        let data: Vec<u8> = (0..len).map(|_| rng.byte()).collect();
        let valid = width > 0 && height > 0 && len == exact;
        // AVIF is by far the slowest; it has its own size tests.
        for (name, encode) in &ENCODERS[..5] {
            assert_eq!(encode(&data, width, height).is_ok(), valid, "{name} {width}x{height} {len}");
        }
    }
}
