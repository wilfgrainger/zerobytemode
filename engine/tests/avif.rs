//! AVIF: container structure, dimensions and alpha. Decoded pixels are checked in the browser
//! tests (tests/codecs.spec.ts), where the browser's own AV1 decoder reads them.

mod common;

use common::{photo, random_image, Rng, AWKWARD_SIZES};
use zbm_engine::avif::{encode_avif_native, ravif_quality};

fn parse(bytes: &[u8]) -> avif_parse::AvifData {
    assert_eq!(&bytes[4..12], b"ftypavif");
    avif_parse::read_avif(&mut std::io::Cursor::new(bytes)).expect("valid AVIF container")
}

fn size(data: &avif_parse::AvifData) -> (u32, u32, u8) {
    let meta = data.primary_item_metadata().expect("AV1 sequence header");
    (
        meta.max_frame_width.get(),
        meta.max_frame_height.get(),
        meta.bit_depth,
    )
}

#[test]
fn opaque_images_have_one_plane_and_transparent_ones_add_alpha() {
    let opaque = encode_avif_native(&photo(96, 64, false), 96, 64, 80).unwrap();
    let data = parse(&opaque);
    assert_eq!(size(&data), (96, 64, 10));
    assert!(data.alpha_item.is_none());

    let translucent = encode_avif_native(&photo(96, 64, true), 96, 64, 80).unwrap();
    assert!(parse(&translucent).alpha_item.is_some());
}

#[test]
fn quality_is_mapped_monotonically_and_changes_the_size() {
    let mapped: Vec<f32> = (1..=100).map(ravif_quality).collect();
    assert!(mapped.windows(2).all(|w| w[0] < w[1]));
    assert_eq!((mapped[0], mapped[99]), (1.0, 96.0));

    let rgba = photo(160, 120, false);
    let low = encode_avif_native(&rgba, 160, 120, 30).unwrap();
    let high = encode_avif_native(&rgba, 160, 120, 90).unwrap();
    assert!(high.len() > low.len());
}

#[test]
fn awkward_sizes_and_random_content_encode() {
    let mut rng = Rng::new(5);
    for (width, height) in AWKWARD_SIZES {
        let rgba = random_image(&mut rng, width, height);
        let quality = 1 + rng.below(100) as u8;
        let bytes = encode_avif_native(&rgba, width, height, quality).unwrap();
        let (w, h, _) = size(&parse(&bytes));
        assert_eq!((w, h), (width, height), "q{quality}");
    }
}
