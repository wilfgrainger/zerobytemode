//! The PNG encoder: exact round-trips, lossy quality, alpha and palette behaviour.

mod common;

use common::{max_alpha_error, photo, psnr_on_white, random_image, Rng, AWKWARD_SIZES};
use zbm_engine::png::*;

fn decode(bytes: &[u8]) -> (u32, u32, Vec<u8>) {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::ALPHA);
    let mut reader = decoder.read_info().expect("valid PNG header");
    let mut buf = vec![0; reader.output_buffer_size().expect("buffer size")];
    let info = reader.next_frame(&mut buf).expect("valid PNG data");
    buf.truncate(info.buffer_size());
    // EXPAND|ALPHA yields grey+alpha for grey images; widen to RGBA.
    let rgba = match info.color_type {
        png::ColorType::Rgba => buf,
        png::ColorType::GrayscaleAlpha => buf
            .chunks_exact(2)
            .flat_map(|p| [p[0], p[0], p[0], p[1]])
            .collect(),
        other => panic!("unexpected decoded colour type {other:?}"),
    };
    (info.width, info.height, rgba)
}

#[test]
fn lossless_round_trips_every_colour_type() {
    let cases: Vec<(&str, Vec<u8>)> = vec![
        ("rgba", photo(64, 48, true)),
        ("rgb", photo(64, 48, false)),
        (
            "grey",
            (0..64 * 48)
                .flat_map(|i| {
                    let v = (i % 251) as u8;
                    [v, v, v, 255]
                })
                .collect(),
        ),
        (
            "grey-alpha",
            (0..64 * 48)
                .flat_map(|i| {
                    let v = (i % 251) as u8;
                    [v, v, v, (i % 7) as u8 * 30]
                })
                .collect(),
        ),
        (
            "few colours",
            (0..64 * 48)
                .flat_map(|i| [(i % 3) as u8 * 100, 0, 50, if i % 5 == 0 { 0 } else { 255 }])
                .collect(),
        ),
    ];
    for (name, rgba) in cases {
        let out = optimise_png_lossless_native(&rgba, 64, 48).unwrap();
        assert!(out.lossless(), "{name}");
        let (w, h, decoded) = decode(out.bytes());
        assert_eq!((w, h), (64, 48), "{name}");
        assert_eq!(decoded, rgba, "{name} must round-trip exactly");
    }
}

#[test]
fn bit_depths_pack_correctly() {
    for colours in [2u32, 4, 16, 17, 256] {
        let rgba: Vec<u8> = (0..37 * 11u32)
            .flat_map(|i| {
                let c = (i % colours) as u8;
                [c, c.wrapping_mul(3), 255 - c, 255]
            })
            .collect();
        let out = compress_png_native(&rgba, 37, 11, 50, true).unwrap();
        assert!(out.lossless());
        assert_eq!(out.colours(), colours);
        assert_eq!(decode(out.bytes()).2, rgba, "{colours} colours");
    }
}

#[test]
fn lossy_is_valid_smaller_and_close() {
    let rgba = photo(320, 240, false);
    let lossless = optimise_png_lossless_native(&rgba, 320, 240).unwrap();
    let lossy = compress_png_native(&rgba, 320, 240, 82, true).unwrap();
    assert!(!lossy.lossless());
    assert!(lossy.colours() <= 256);
    let (w, h, decoded) = decode(lossy.bytes());
    assert_eq!((w, h), (320, 240));
    assert_eq!(decoded.len(), rgba.len());
    assert!(lossy.psnr() > 28.0, "psnr {}", lossy.psnr());
    assert!(
        lossy.bytes().len() * 2 < lossless.bytes().len(),
        "lossy {} vs lossless {}",
        lossy.bytes().len(),
        lossless.bytes().len()
    );
}

#[test]
fn lossy_keeps_alpha() {
    let rgba = photo(200, 100, true);
    let out = compress_png_native(&rgba, 200, 100, 70, true).unwrap();
    let (_, _, decoded) = decode(out.bytes());
    // Left edge transparent, right edge opaque, gradient preserved within a small error.
    for y in [0usize, 50, 99] {
        let left = decoded[(y * 200) * 4 + 3];
        let right = decoded[(y * 200 + 199) * 4 + 3];
        assert!(left < 16, "left alpha {left}");
        assert!(right > 239, "right alpha {right}");
    }
    let max_alpha_error = rgba
        .chunks_exact(4)
        .zip(decoded.chunks_exact(4))
        .map(|(a, b)| (i16::from(a[3]) - i16::from(b[3])).abs())
        .max()
        .unwrap();
    assert!(max_alpha_error <= 24, "alpha error {max_alpha_error}");
}

#[test]
fn lossy_keeps_clear_pixels_clear_and_opaque_pixels_opaque() {
    // Opaque photo with a fully transparent frame and a soft translucent band.
    let (w, h) = (160u32, 120u32);
    let mut rgba = photo(w, h, false);
    for y in 0..h as usize {
        for x in 0..w as usize {
            let i = (y * w as usize + x) * 4;
            if x < 8 || y < 8 || x >= w as usize - 8 || y >= h as usize - 8 {
                rgba[i..i + 4].copy_from_slice(&[0, 0, 0, 0]);
            } else if x < 40 {
                rgba[i + 3] = (x * 6) as u8;
            }
        }
    }
    let out = compress_png_native(&rgba, w, h, 82, true).unwrap();
    assert!(!out.lossless());
    let (_, _, decoded) = decode(out.bytes());
    for (src, dst) in rgba.chunks_exact(4).zip(decoded.chunks_exact(4)) {
        if src[3] == 0 {
            assert_eq!(dst[3], 0);
        }
        if src[3] == 255 {
            assert_eq!(dst[3], 255);
        }
    }
}

#[test]
fn high_quality_is_lossless() {
    let rgba = photo(40, 30, false);
    let out = compress_png_native(&rgba, 40, 30, LOSSLESS_QUALITY, true).unwrap();
    assert!(out.lossless());
    assert_eq!(decode(out.bytes()).2, rgba);
}

#[test]
fn lower_quality_means_fewer_colours() {
    assert_eq!(palette_size_for_quality(100), 256);
    assert_eq!(palette_size_for_quality(60), 256);
    assert_eq!(palette_size_for_quality(30), 63);
    assert_eq!(palette_size_for_quality(1), 16);
    let rgba = photo(160, 120, false);
    let high = compress_png_native(&rgba, 160, 120, 80, false).unwrap();
    let low = compress_png_native(&rgba, 160, 120, 10, false).unwrap();
    assert!(low.colours() < high.colours());
    assert!(low.bytes().len() < high.bytes().len());
}

#[test]
fn awkward_sizes_and_random_content_round_trip() {
    let mut rng = Rng::new(1);
    for (width, height) in AWKWARD_SIZES {
        for round in 0..6 {
            let rgba = random_image(&mut rng, width, height);
            let label = format!("{width}x{height} round {round}");
            let exact = optimise_png_lossless_native(&rgba, width, height).unwrap();
            let (w, h, decoded) = decode(exact.bytes());
            assert_eq!((w, h), (width, height), "{label}");
            assert_eq!(decoded, rgba, "{label}: lossless must be exact");

            let quality = 1 + rng.below(94) as u8;
            let lossy = compress_png_native(&rgba, width, height, quality, true).unwrap();
            let (w, h, decoded) = decode(lossy.bytes());
            assert_eq!((w, h), (width, height), "{label}");
            for (src, dst) in rgba.chunks_exact(4).zip(decoded.chunks_exact(4)) {
                if src[3] == 0 {
                    assert_eq!(dst[3], 0, "{label}: clear stays clear");
                }
                if src[3] == 255 {
                    assert_eq!(dst[3], 255, "{label}: opaque stays opaque");
                }
            }
        }
    }
}

#[test]
fn many_colour_images_stay_within_256_entries() {
    let mut rng = Rng::new(2);
    for alpha in [false, true] {
        let mut rgba = photo(96, 80, alpha);
        // Sprinkle fully transparent pixels so the reserved entry is needed.
        for i in 0..200 {
            let at = rng.below(96 * 80) as usize * 4;
            rgba[at..at + 4].copy_from_slice(&[i as u8, 0, 0, 0]);
        }
        let out = compress_png_native(&rgba, 96, 80, 80, true).unwrap();
        assert!(!out.lossless());
        assert!(out.colours() <= 256, "{}", out.colours());
        let (_, _, decoded) = decode(out.bytes());
        assert!(psnr_on_white(&rgba, &decoded) > 30.0);
        assert!(max_alpha_error(&rgba, &decoded) <= 24);
    }
}

#[test]
fn a_fully_transparent_image_with_many_hidden_colours_works() {
    let rgba: Vec<u8> = (0..64 * 64u32)
        .flat_map(|i| [(i % 256) as u8, (i / 256) as u8, (i % 7) as u8, 0])
        .collect();
    let out = compress_png_native(&rgba, 64, 64, 60, true).unwrap();
    let (_, _, decoded) = decode(out.bytes());
    assert!(decoded.chunks_exact(4).all(|p| p[3] == 0));
}

#[test]
fn large_images_use_the_sampled_filter_search_and_round_trip() {
    let rgba = photo(1100, 700, false);
    let out = optimise_png_lossless_native(&rgba, 1100, 700).unwrap();
    assert_eq!(decode(out.bytes()).2, rgba);
}

#[test]
fn encoding_is_deterministic() {
    let rgba = photo(200, 150, true);
    let a = compress_png_native(&rgba, 200, 150, 75, true).unwrap();
    let b = compress_png_native(&rgba, 200, 150, 75, true).unwrap();
    assert_eq!(a.bytes(), b.bytes());
}

/// A busy translucent field (alpha 190 to 249 by row) with small opaque square blocks.
fn translucent_field_with_blocks(size: usize, blocks: &[[u8; 3]]) -> Vec<u8> {
    let (w, h) = (600usize, 400usize);
    let mut rgba = photo(w as u32, h as u32, false);
    for (y, row) in rgba.chunks_exact_mut(w * 4).enumerate() {
        for px in row.chunks_exact_mut(4) {
            px[3] = (190 + y * 60 / h) as u8;
        }
    }
    for (n, &[r, g, b]) in blocks.iter().enumerate() {
        for y in 200..200 + size {
            for x in 0..size {
                let at = (y * w + 60 + n * 70 + x) * 4;
                rgba[at..at + 4].copy_from_slice(&[r, g, b, 255]);
            }
        }
    }
    rgba
}

#[test]
fn small_opaque_regions_in_a_translucent_image_keep_opacity_and_colour() {
    const RED: [u8; 3] = [255, 0, 0];
    let several = [RED, [0, 255, 0], [255, 255, 255], [0, 0, 0], [0, 0, 255]];
    for blocks in [&[RED][..], &several[..]] {
        for size in [4, 12] {
            for quality in [10, 60, 82] {
                let rgba = translucent_field_with_blocks(size, blocks);
                let out = compress_png_native(&rgba, 600, 400, quality, true).unwrap();
                assert!(!out.lossless());
                assert!(out.colours() as usize <= palette_size_for_quality(quality));
                let (_, _, decoded) = decode(out.bytes());
                for (src, dst) in rgba.chunks_exact(4).zip(decoded.chunks_exact(4)) {
                    if src[3] == 255 {
                        let label = format!("{size}px, {} blocks, q{quality}", blocks.len());
                        assert_eq!(dst, src, "{label}");
                    }
                }
            }
        }
    }
}

#[test]
fn an_opaque_region_is_not_recoloured_to_the_only_opaque_entry() {
    // A large opaque blue area claims an opaque entry; the small red block needs its own.
    let mut rgba = translucent_field_with_blocks(12, &[[255, 0, 0]]);
    for px in rgba.chunks_exact_mut(4).take(600 * 100) {
        px.copy_from_slice(&[0, 0, 255, 255]);
    }
    let out = compress_png_native(&rgba, 600, 400, 82, true).unwrap();
    let (_, _, decoded) = decode(out.bytes());
    for (src, dst) in rgba.chunks_exact(4).zip(decoded.chunks_exact(4)) {
        if src[3] == 255 {
            assert_eq!(dst, src);
        }
    }
}

#[test]
fn reserving_opaque_entries_does_not_starve_a_soft_shadow() {
    // A mostly opaque picture over a shadow that fades out: opaque pixels carry nearly all
    // the weight, and the shadow still needs the levels the shared palette gave it.
    let (w, h) = (600usize, 400usize);
    let mut rgba = photo(w as u32, h as u32, false);
    for y in 360..h {
        for x in 0..w {
            let at = (y * w + x) * 4;
            rgba[at..at + 4].copy_from_slice(&[0, 0, 0, (200 - (y - 360) * 190 / 40) as u8]);
        }
    }
    // A colour of its own, so that opaque entries get reserved at all.
    for y in 100..104 {
        for x in 100..104 {
            let at = (y * w + x) * 4;
            rgba[at..at + 4].copy_from_slice(&[255, 0, 0, 255]);
        }
    }
    let out = compress_png_native(&rgba, 600, 400, 35, true).unwrap();
    let (_, _, decoded) = decode(out.bytes());
    let mut errors = 0u32;
    let mut levels = Vec::new();
    for (src, dst) in rgba.chunks_exact(4).zip(decoded.chunks_exact(4)) {
        if src[3] < 255 {
            errors += u32::from(src[3].abs_diff(dst[3]));
            levels.push(dst[3]);
        }
    }
    let mean = f64::from(errors) / levels.len() as f64;
    levels.sort_unstable();
    levels.dedup();
    assert!(levels.len() >= 3, "{levels:?}");
    assert!(mean <= 15.0, "mean alpha error {mean:.1}");
}
