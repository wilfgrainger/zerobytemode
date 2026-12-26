//! WebP through `libwebp-rs`, a Rust port of libwebp whose output is bit-identical to the C
//! library with the same settings (libwebp's default preset: method 4). On wasm32 the port
//! is plain safe Rust; its hand-written SIMD paths exist only for native CPUs.

use crate::{check_input, MAX_PIXELS};
use libwebp::enc::picture::{webp_encode_lossless_rgba, webp_encode_rgba};
use wasm_bindgen::prelude::*;

/// The WebP format stores each dimension in 14 bits.
pub const MAX_WEBP_SIDE: u32 = 16_383;

/// Lossy WebP. `quality` is 1–100, with libwebp's meaning. Alpha is stored losslessly.
#[wasm_bindgen(js_name = encodeWebp)]
pub fn encode_webp(rgba: &[u8], width: u32, height: u32, quality: u8) -> Result<Vec<u8>, JsError> {
    encode_webp_native(rgba, width, height, quality).map_err(|e| JsError::new(&e))
}

/// Lossless WebP. Every visible pixel is exact; colour under fully transparent pixels may
/// change.
#[wasm_bindgen(js_name = encodeWebpLossless)]
pub fn encode_webp_lossless(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, JsError> {
    encode_webp_lossless_native(rgba, width, height).map_err(|e| JsError::new(&e))
}

/// Native entry point for [`encode_webp`].
pub fn encode_webp_native(
    rgba: &[u8],
    width: u32,
    height: u32,
    quality: u8,
) -> Result<Vec<u8>, String> {
    check_input(rgba, width, height, MAX_WEBP_SIDE, MAX_PIXELS)?;
    let quality = f32::from(quality.clamp(1, 100));
    webp_encode_rgba(rgba, width as i32, height as i32, width as i32 * 4, quality)
        .ok_or_else(|| "WebP encoding failed.".into())
}

/// Native entry point for [`encode_webp_lossless`].
pub fn encode_webp_lossless_native(
    rgba: &[u8],
    width: u32,
    height: u32,
) -> Result<Vec<u8>, String> {
    check_input(rgba, width, height, MAX_WEBP_SIDE, MAX_PIXELS)?;
    webp_encode_lossless_rgba(rgba, width as i32, height as i32, width as i32 * 4)
        .ok_or_else(|| "Lossless WebP encoding failed.".into())
}
