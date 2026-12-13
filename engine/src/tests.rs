use super::*;

/// Deterministic photo-like RGBA: smooth multi-frequency colour fields plus sensor-like noise.
pub(crate) fn photo(width: u32, height: u32, alpha: bool) -> Vec<u8> {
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
fn rejects_bad_input() {
    assert!(compress_png_native(&[], 0, 0, 80, true).is_err());
    assert!(compress_png_native(&[0; 12], 2, 2, 80, true).is_err());
    assert!(compress_png_native(&[0; 4], 10_000, 10_000, 80, true).is_err());
}

/// `cargo test --release -- --ignored --nocapture bench` prints native timings.
#[test]
#[ignore]
fn bench() {
    for (w, h) in [(320u32, 240u32), (1280, 720), (1920, 1080)] {
        let rgba = photo(w, h, false);
        let t = std::time::Instant::now();
        let lossless = optimise_png_lossless_native(&rgba, w, h).unwrap();
        let t1 = t.elapsed();
        let t = std::time::Instant::now();
        let lossy = compress_png_native(&rgba, w, h, 82, true).unwrap();
        let t2 = t.elapsed();
        println!(
            "{w}x{h}: lossless {} B in {:?}; lossy {} B ({} colours, {:.1} dB) in {:?}",
            lossless.bytes().len(),
            t1,
            lossy.bytes().len(),
            lossy.colours(),
            lossy.psnr(),
            t2
        );
    }
}

#[test]
fn lookup_tables_match_exoquant_colourspace() {
    use exoquant::{Color, ColorSpace, SimpleColorSpace};
    let colourspace = SimpleColorSpace::default();
    let lut = quantise::Lut::new(&colourspace);
    let mut seed = 7u32;
    for _ in 0..10_000 {
        seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
        let [r, g, b, a] = seed.to_le_bytes();
        let expected = colourspace.to_float(Color::new(r, g, b, a));
        let actual = lut.to_float(&[r, g, b, a]);
        for (x, y) in [
            (expected.r, actual.r),
            (expected.g, actual.g),
            (expected.b, actual.b),
            (expected.a, actual.a),
        ] {
            assert!((x - y).abs() < 1e-12, "{r},{g},{b},{a}: {x} vs {y}");
        }
    }
}
