//! JPEG through `mozjpeg-rs`, a Rust port of MozJPEG (progressive, trellis quantisation,
//! optimised Huffman tables).
//!
//! Compared with the `@jsquash/jpeg` (MozJPEG) defaults this replaced:
//! * the same: the 1–100 quality scale, the base quantisation tables it scales, and the
//!   chroma sampling chosen from it (see [`subsampling_for_quality`]);
//! * different: MozJPEG tries several progressive scan scripts and keeps the smallest; this
//!   encoder writes one fixed script, which is faster and about 1% larger at the same score
//!   (docs/BENCHMARKS.md). The files are therefore not byte-identical at the same quality.

use crate::{check_input, MAX_PIXELS};
use mozjpeg_rs::{Encoder, Preset, Subsampling};
use wasm_bindgen::prelude::*;

/// JPEG stores each dimension in 16 bits.
pub const MAX_JPEG_SIDE: u32 = 65_535;

/// Encode RGBA pixels as a JPEG. `quality` is 1–100. JPEG has no alpha channel, so any
/// transparency is composited onto white.
#[wasm_bindgen(js_name = encodeJpeg)]
pub fn encode_jpeg(rgba: &[u8], width: u32, height: u32, quality: u8) -> Result<Vec<u8>, JsError> {
    encode_jpeg_native(rgba, width, height, quality).map_err(|e| JsError::new(&e))
}

/// Native entry point for [`encode_jpeg`].
pub fn encode_jpeg_native(
    rgba: &[u8],
    width: u32,
    height: u32,
    quality: u8,
) -> Result<Vec<u8>, String> {
    check_input(rgba, width, height, MAX_JPEG_SIDE, MAX_PIXELS)?;
    let quality = quality.clamp(1, 100);
    let rgb = flatten_onto_white(rgba);
    Encoder::new(Preset::ProgressiveBalanced)
        .quality(quality)
        .subsampling(subsampling_for_quality(quality))
        .encode_rgb(&rgb, width, height)
        .map_err(|error| format!("JPEG encoding failed: {error}"))
}

/// MozJPEG's own rule: full chroma from quality 90, half horizontally from 80, otherwise half
/// in both directions.
fn subsampling_for_quality(quality: u8) -> Subsampling {
    match quality {
        90.. => Subsampling::S444,
        80.. => Subsampling::S422,
        _ => Subsampling::S420,
    }
}

fn flatten_onto_white(rgba: &[u8]) -> Vec<u8> {
    let mut rgb = Vec::with_capacity(rgba.len() / 4 * 3);
    for px in rgba.chunks_exact(4) {
        match px[3] {
            255 => rgb.extend_from_slice(&px[..3]),
            alpha => {
                let a = u32::from(alpha);
                rgb.extend(
                    px[..3]
                        .iter()
                        .map(|&c| ((u32::from(c) * a + 255 * (255 - a) + 127) / 255) as u8),
                );
            }
        }
    }
    rgb
}
