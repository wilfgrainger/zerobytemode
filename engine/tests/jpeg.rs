//! JPEG: decodes with an independent decoder, at the right size and quality.

mod common;

use common::{photo, psnr_on_white, random_image, Rng, AWKWARD_SIZES};
use zbm_engine::jpeg::encode_jpeg_native;
use zune_jpeg::zune_core::{colorspace::ColorSpace, options::DecoderOptions};

/// Decode to RGBA.
fn decode(bytes: &[u8]) -> (u32, u32, Vec<u8>) {
    assert_eq!(&bytes[..3], &[0xff, 0xd8, 0xff], "JPEG signature");
    let options = DecoderOptions::default().jpeg_set_out_colorspace(ColorSpace::RGBA);
    let mut decoder = zune_jpeg::JpegDecoder::new_with_options(bytes, options);
    let pixels = decoder.decode().expect("valid JPEG");
    let info = decoder.info().expect("header");
    (u32::from(info.width), u32::from(info.height), pixels)
}

#[test]
fn round_trip_quality_and_size_follow_the_quality_setting() {
    let rgba = photo(321, 243, false);
    let mut previous = 0;
    for (quality, floor) in [(30u8, 29.0), (60, 31.0), (82, 33.0), (95, 36.0)] {
        let bytes = encode_jpeg_native(&rgba, 321, 243, quality).unwrap();
        let (w, h, decoded) = decode(&bytes);
        assert_eq!((w, h), (321, 243));
        let psnr = psnr_on_white(&rgba, &decoded);
        assert!(psnr > floor, "q{quality}: {psnr:.1} dB");
        assert!(bytes.len() > previous, "q{quality} should be larger");
        previous = bytes.len();
    }
}

#[test]
fn transparency_is_flattened_onto_white() {
    // Fully transparent black, then half-transparent red.
    let mut rgba = vec![0u8; 32 * 32 * 4];
    for px in rgba.chunks_exact_mut(4).skip(32 * 16) {
        px.copy_from_slice(&[255, 0, 0, 128]);
    }
    let (_, _, decoded) = decode(&encode_jpeg_native(&rgba, 32, 32, 90).unwrap());
    let top = &decoded[(4 * 32 + 4) * 4..][..3];
    assert!(top.iter().all(|&c| c > 245), "clear area must be white: {top:?}");
    let bottom = &decoded[(28 * 32 + 4) * 4..][..3];
    assert!(bottom[0] > 240 && (115..=140).contains(&bottom[1]), "{bottom:?}");
}

#[test]
fn awkward_sizes_and_random_content_encode_and_decode() {
    let mut rng = Rng::new(3);
    for (width, height) in AWKWARD_SIZES {
        for _ in 0..4 {
            let rgba = random_image(&mut rng, width, height);
            let quality = 1 + rng.below(100) as u8;
            let bytes = encode_jpeg_native(&rgba, width, height, quality).unwrap();
            let (w, h, _) = decode(&bytes);
            assert_eq!((w, h), (width, height), "q{quality}");
        }
    }
}

/// Luma and chroma sampling factors from the frame header (0x21 means 2 across, 1 down).
fn sampling(bytes: &[u8]) -> [u8; 3] {
    let mut at = 2;
    while !(0xc0..=0xc2).contains(&bytes[at + 1]) {
        at += 2 + usize::from(u16::from_be_bytes([bytes[at + 2], bytes[at + 3]]));
    }
    [bytes[at + 11], bytes[at + 14], bytes[at + 17]]
}

#[test]
fn chroma_sampling_follows_quality_as_in_the_replaced_encoder() {
    // Read from the frame headers written by @jsquash/jpeg 1.6.0 at every quality.
    let rgba = photo(64, 64, false);
    for quality in 1..=100u8 {
        let luma = match quality {
            90.. => 0x11,
            80.. => 0x21,
            _ => 0x22,
        };
        let bytes = encode_jpeg_native(&rgba, 64, 64, quality).unwrap();
        assert_eq!(sampling(&bytes), [luma, 0x11, 0x11], "q{quality}");
    }
}

#[test]
fn high_quality_keeps_single_pixel_colour_detail() {
    let rgba: Vec<u8> = (0..64 * 64)
        .flat_map(|i| if i % 2 == 0 { [255, 0, 0, 255] } else { [0, 0, 255, 255] })
        .collect();
    let (_, _, decoded) = decode(&encode_jpeg_native(&rgba, 64, 64, 92).unwrap());
    let psnr = psnr_on_white(&rgba, &decoded);
    assert!(psnr > 30.0, "{psnr:.1} dB");
}
