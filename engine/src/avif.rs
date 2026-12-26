//! AVIF through `ravif` and the `rav1e` AV1 encoder: speed 9, 10-bit, one thread.
//!
//! ravif's quality scale is not libavif's, so the app's quality is mapped onto it. The map
//! was calibrated on eight Kodak photographs so that each app quality gives about the same
//! SSIMULACRA2 score as libavif did at that quality (`npm run bench` checks this).

use crate::check_input;
use ravif::{BitDepth, Encoder, Img};
use rgb::RGBA8;
use wasm_bindgen::prelude::*;

/// rav1e speed preset (1 slowest, 10 fastest).
pub const AVIF_SPEED: u8 = 9;

/// Largest image the AVIF encoder accepts. rav1e keeps many per-pixel buffers, and a
/// WebAssembly module cannot use more than 4 GiB.
pub const MAX_AVIF_PIXELS: u64 = 40_000_000;

const MAX_AVIF_SIDE: u32 = 65_535;

/// (app quality, ravif quality)
const QUALITY_MAP: [(f32, f32); 14] = [
    (1.0, 1.0),
    (10.0, 11.0),
    (20.0, 20.0),
    (30.0, 32.0),
    (40.0, 48.0),
    (50.0, 64.0),
    (60.0, 81.0),
    (70.0, 85.0),
    (75.0, 86.0),
    (80.0, 88.0),
    (85.0, 90.0),
    (90.0, 92.0),
    (95.0, 94.0),
    (100.0, 96.0),
];

/// Translate the app's 1–100 quality into ravif's scale (piecewise linear).
pub fn ravif_quality(quality: u8) -> f32 {
    let q = f32::from(quality.clamp(1, 100));
    for pair in QUALITY_MAP.windows(2) {
        let [(x0, y0), (x1, y1)] = [pair[0], pair[1]];
        if q <= x1 {
            return y0 + (q - x0) * (y1 - y0) / (x1 - x0);
        }
    }
    QUALITY_MAP[QUALITY_MAP.len() - 1].1
}

/// Encode RGBA pixels as an AVIF. `quality` is the app's 1–100 scale. An alpha plane is
/// written only when the image is not fully opaque.
#[wasm_bindgen(js_name = encodeAvif)]
pub fn encode_avif(rgba: &[u8], width: u32, height: u32, quality: u8) -> Result<Vec<u8>, JsError> {
    encode_avif_native(rgba, width, height, quality).map_err(|e| JsError::new(&e))
}

/// Native entry point for [`encode_avif`].
pub fn encode_avif_native(
    rgba: &[u8],
    width: u32,
    height: u32,
    quality: u8,
) -> Result<Vec<u8>, String> {
    check_input(rgba, width, height, MAX_AVIF_SIDE, MAX_AVIF_PIXELS)?;
    let pixels: Vec<RGBA8> = rgba
        .chunks_exact(4)
        .map(|p| RGBA8::new(p[0], p[1], p[2], p[3]))
        .collect();
    let quality = ravif_quality(quality);
    let encoded = Encoder::new()
        .with_quality(quality)
        .with_alpha_quality(quality)
        .with_speed(AVIF_SPEED)
        .with_bit_depth(BitDepth::Ten)
        .with_num_threads(Some(1))
        .encode_rgba(Img::new(pixels.as_slice(), width as usize, height as usize))
        .map_err(|error| format!("AVIF encoding failed: {error}"))?;
    Ok(encoded.avif_file)
}
