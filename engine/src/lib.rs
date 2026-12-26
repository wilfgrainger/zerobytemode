//! ZeroByteMode's Rust compression engine.
//!
//! The browser decodes the image (createImageBitmap / OffscreenCanvas) and hands this crate
//! straight (not premultiplied) RGBA bytes. The crate returns a complete image file:
//!
//! | feature | module   | encoder                                                        |
//! |---------|----------|----------------------------------------------------------------|
//! | `png`   | [`png`]  | ZeroByteMode's own palette quantiser and lossless PNG writer   |
//! | `jpeg`  | [`jpeg`] | `mozjpeg-rs`, a Rust port of MozJPEG                           |
//! | `webp`  | [`webp`] | `libwebp-rs`, a Rust port of libwebp (lossy and lossless)      |
//! | `avif`  | [`avif`] | `ravif` over the `rav1e` AV1 encoder                           |
//!
//! Each feature is built to its own WebAssembly module (see `scripts/build-engine.mjs`).
//! Everything is single-threaded Rust: no threads, no shared memory, no C code, no file or
//! network access.

use wasm_bindgen::prelude::*;

#[cfg(feature = "avif")]
pub mod avif;
#[cfg(feature = "jpeg")]
pub mod jpeg;
#[cfg(feature = "png")]
pub mod png;
#[cfg(feature = "webp")]
pub mod webp;

/// Largest image (width × height) any encoder accepts. Mirrors `MAX_PIXELS` in the web app.
pub const MAX_PIXELS: u64 = 100_000_000;

/// Crate version, so the UI and logs can name the exact engine build.
#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Check dimensions and buffer length before any encoder sees them. Every encoder calls this
/// first, so hostile input returns an error instead of panicking or over-allocating.
pub(crate) fn check_input(
    rgba: &[u8],
    width: u32,
    height: u32,
    max_side: u32,
    max_pixels: u64,
) -> Result<(), String> {
    if width == 0 || height == 0 {
        return Err("Image has no pixels.".into());
    }
    if width > max_side || height > max_side {
        return Err(format!(
            "Image is too large for this format ({width}×{height}, limit {max_side} pixels per side)."
        ));
    }
    let pixels = u64::from(width) * u64::from(height);
    if pixels > max_pixels {
        return Err(format!(
            "Image is too large for the Rust engine ({width}×{height}, limit {} megapixels).",
            max_pixels / 1_000_000
        ));
    }
    if rgba.len() as u64 != pixels * 4 {
        return Err(format!(
            "Expected {} RGBA bytes for {width}×{height}, got {}.",
            pixels * 4,
            rgba.len()
        ));
    }
    Ok(())
}
