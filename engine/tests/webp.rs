//! WebP, lossy and lossless: decodes with an independent decoder (`image-webp`).

mod common;

use common::{max_alpha_error, photo, psnr_on_white, random_image, Rng, AWKWARD_SIZES};
use zbm_engine::webp::{encode_webp_lossless_native, encode_webp_native};

/// Decode to RGBA.
fn decode(bytes: &[u8]) -> (u32, u32, Vec<u8>) {
    assert_eq!(&bytes[..4], b"RIFF");
    assert_eq!(&bytes[8..12], b"WEBP");
    let mut decoder = image_webp::WebPDecoder::new(std::io::Cursor::new(bytes)).expect("header");
    let (w, h) = decoder.dimensions();
    let has_alpha = decoder.has_alpha();
    let mut buf = vec![0; decoder.output_buffer_size().expect("size")];
    decoder.read_image(&mut buf).expect("valid WebP");
    let rgba = if has_alpha {
        buf
    } else {
        buf.chunks_exact(3)
            .flat_map(|p| [p[0], p[1], p[2], 255])
            .collect()
    };
    (w, h, rgba)
}

#[test]
fn lossy_round_trip_quality_and_size_follow_the_quality_setting() {
    let rgba = photo(321, 243, false);
    let mut previous = 0;
    for (quality, floor) in [(30u8, 28.0), (60, 30.0), (82, 31.0), (100, 33.0)] {
        let bytes = encode_webp_native(&rgba, 321, 243, quality).unwrap();
        let (w, h, decoded) = decode(&bytes);
        assert_eq!((w, h), (321, 243));
        let psnr = psnr_on_white(&rgba, &decoded);
        assert!(psnr > floor, "q{quality}: {psnr:.1} dB");
        assert!(bytes.len() > previous, "q{quality} should be larger");
        previous = bytes.len();
    }
}

#[test]
fn lossy_keeps_alpha_exactly() {
    let rgba = photo(120, 90, true);
    let (_, _, decoded) = decode(&encode_webp_native(&rgba, 120, 90, 75).unwrap());
    assert_eq!(max_alpha_error(&rgba, &decoded), 0);
}

/// Every visible pixel exact, every transparent pixel still transparent.
fn assert_visibly_identical(source: &[u8], decoded: &[u8], label: &str) {
    assert_eq!(source.len(), decoded.len(), "{label}");
    for (a, b) in source.chunks_exact(4).zip(decoded.chunks_exact(4)) {
        assert_eq!(a[3], b[3], "{label}: alpha");
        if a[3] != 0 {
            assert_eq!(a, b, "{label}: colour");
        }
    }
}

#[test]
fn awkward_sizes_and_random_content_round_trip() {
    let mut rng = Rng::new(4);
    for (width, height) in AWKWARD_SIZES {
        for _ in 0..4 {
            let rgba = random_image(&mut rng, width, height);
            let label = format!("{width}x{height}");
            let lossless = encode_webp_lossless_native(&rgba, width, height).unwrap();
            let (w, h, decoded) = decode(&lossless);
            assert_eq!((w, h), (width, height), "{label}");
            assert_visibly_identical(&rgba, &decoded, &label);

            let quality = 1 + rng.below(100) as u8;
            let lossy = encode_webp_native(&rgba, width, height, quality).unwrap();
            let (w, h, decoded) = decode(&lossy);
            assert_eq!((w, h), (width, height), "{label} q{quality}");
            assert_eq!(max_alpha_error(&rgba, &decoded), 0, "{label} q{quality}");
        }
    }
}

#[test]
fn the_format_limit_is_reported_not_panicked() {
    let rgba = vec![0u8; 16_384 * 4];
    assert!(encode_webp_native(&rgba, 16_384, 1, 80).is_err());
    assert!(encode_webp_lossless_native(&rgba, 1, 16_384).is_err());
    let edge = vec![128u8; 16_383 * 4];
    let (w, h, _) = decode(&encode_webp_native(&edge, 16_383, 1, 80).unwrap());
    assert_eq!((w, h), (16_383, 1));
}
