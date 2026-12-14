//! ZeroByteMode's first-party Rust PNG compression engine.
//!
//! The browser decodes the image (createImageBitmap / OffscreenCanvas) and hands this crate
//! straight RGBA bytes. The crate returns a complete PNG file:
//!
//! * [`compress_png`]: lossy palette PNG. Colours are reduced to at most 256 with the
//!   `exoquant` quantiser (k-means refined, Floyd–Steinberg dithered), then written as an
//!   indexed PNG at the smallest bit depth that fits. Images that already use 256 colours
//!   or fewer are stored exactly, without loss.
//! * [`optimise_png_lossless`]: lossless PNG. Drops an unused alpha channel, stores grey
//!   images as greyscale and few-colour images as a palette, then tries several scanline
//!   filter strategies and keeps the smallest.
//!
//! Everything is single-threaded, allocation-only Rust: no threads, no shared memory,
//! no C code, no file or network access.

use wasm_bindgen::prelude::*;

mod png_writer;
mod quantise;

pub use png_writer::{ColourType, RawImage};

/// Quality at or above which [`compress_png`] stays lossless.
pub const LOSSLESS_QUALITY: u8 = 95;

/// Largest image (width × height) this engine accepts. Quantisation keeps several
/// per-pixel buffers, so the limit is lower than the worker's general decode limit.
pub const MAX_ENGINE_PIXELS: u64 = 40_000_000;

/// Result of an encode: the PNG file plus facts about how it was made.
#[wasm_bindgen]
#[derive(Debug, Clone)]
pub struct PngOutput {
    bytes: Vec<u8>,
    colours: u32,
    psnr: f64,
    lossless: bool,
}

#[wasm_bindgen]
impl PngOutput {
    /// The encoded PNG file. Moves the bytes out; a second call returns an empty array.
    #[wasm_bindgen(js_name = takeBytes)]
    pub fn take_bytes(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.bytes)
    }

    /// Palette size for indexed output, or 0 for greyscale/truecolour output.
    #[wasm_bindgen(getter)]
    pub fn colours(&self) -> u32 {
        self.colours
    }

    /// Peak signal-to-noise ratio of the output against the input over all four RGBA
    /// channels, in dB. Capped at 99 for an exact (lossless) result.
    #[wasm_bindgen(getter)]
    pub fn psnr(&self) -> f64 {
        self.psnr
    }

    /// True when every output pixel equals its input pixel.
    #[wasm_bindgen(getter)]
    pub fn lossless(&self) -> bool {
        self.lossless
    }
}

impl PngOutput {
    /// Borrow the encoded bytes (native callers and tests).
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }
}

/// Crate version, so the UI and logs can name the exact engine build.
#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Lossy palette PNG (quality 1–94) or lossless PNG (quality 95–100).
///
/// `quality` sets the palette size: 256 colours from quality 60 upwards, falling smoothly to
/// 16 colours at quality 1. `dither` enables Floyd–Steinberg error diffusion.
#[wasm_bindgen(js_name = compressPng)]
pub fn compress_png(
    rgba: &[u8],
    width: u32,
    height: u32,
    quality: u8,
    dither: bool,
) -> Result<PngOutput, JsError> {
    compress_png_native(rgba, width, height, quality, dither).map_err(|e| JsError::new(&e))
}

/// Lossless PNG with colour-type reduction and filter search.
#[wasm_bindgen(js_name = optimisePngLossless)]
pub fn optimise_png_lossless(rgba: &[u8], width: u32, height: u32) -> Result<PngOutput, JsError> {
    optimise_png_lossless_native(rgba, width, height).map_err(|e| JsError::new(&e))
}

fn validate(rgba: &[u8], width: u32, height: u32) -> Result<(), String> {
    if width == 0 || height == 0 {
        return Err("Image has no pixels.".into());
    }
    let pixels = u64::from(width) * u64::from(height);
    if pixels > MAX_ENGINE_PIXELS {
        return Err(format!(
            "Image is too large for the Rust engine ({width}×{height}, limit {} megapixels).",
            MAX_ENGINE_PIXELS / 1_000_000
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

/// Native entry point for [`compress_png`].
pub fn compress_png_native(
    rgba: &[u8],
    width: u32,
    height: u32,
    quality: u8,
    dither: bool,
) -> Result<PngOutput, String> {
    validate(rgba, width, height)?;
    let quality = quality.clamp(1, 100);
    if quality >= LOSSLESS_QUALITY {
        return optimise_png_lossless_native(rgba, width, height);
    }

    // Already 256 colours or fewer: an exact palette is both smaller and lossless.
    if let Some(output) = exact_palette(rgba, width, height)? {
        return Ok(output);
    }

    let colours = palette_size_for_quality(quality);
    let quantised = quantise::quantise(rgba, width as usize, colours, dither);
    let psnr = quantise::psnr(rgba, &quantised.palette, &quantised.indices);
    let raw = RawImage::indexed(width, height, &quantised.palette, &quantised.indices);
    let bytes = png_writer::encode_best(&raw);
    Ok(PngOutput {
        bytes,
        colours: quantised.palette.len() as u32,
        psnr,
        lossless: false,
    })
}

/// Native entry point for [`optimise_png_lossless`].
pub fn optimise_png_lossless_native(
    rgba: &[u8],
    width: u32,
    height: u32,
) -> Result<PngOutput, String> {
    validate(rgba, width, height)?;
    if let Some(output) = exact_palette(rgba, width, height)? {
        // A palette is not always smaller than greyscale (e.g. smooth grey ramps); try both.
        let direct = RawImage::reduced_truecolour(width, height, rgba);
        if direct.colour_type != ColourType::Rgb && direct.colour_type != ColourType::Rgba {
            let alt = png_writer::encode_best(&direct);
            if alt.len() < output.bytes.len() {
                return Ok(PngOutput {
                    bytes: alt,
                    colours: 0,
                    psnr: quantise::EXACT_PSNR,
                    lossless: true,
                });
            }
        }
        return Ok(output);
    }
    let raw = RawImage::reduced_truecolour(width, height, rgba);
    Ok(PngOutput {
        bytes: png_writer::encode_best(&raw),
        colours: 0,
        psnr: quantise::EXACT_PSNR,
        lossless: true,
    })
}

fn exact_palette(rgba: &[u8], width: u32, height: u32) -> Result<Option<PngOutput>, String> {
    let Some((palette, indices)) = quantise::exact_palette(rgba) else {
        return Ok(None);
    };
    let raw = RawImage::indexed(width, height, &palette, &indices);
    Ok(Some(PngOutput {
        bytes: png_writer::encode_best(&raw),
        colours: palette.len() as u32,
        psnr: quantise::EXACT_PSNR,
        lossless: true,
    }))
}

/// 256 colours from quality 60 upwards, then 16·16^((q−1)/59): q=30 → 63, q=1 → 16.
pub fn palette_size_for_quality(quality: u8) -> usize {
    let q = f64::from(quality.clamp(1, 100));
    if q >= 60.0 {
        return 256;
    }
    (16.0 * 16f64.powf((q - 1.0) / 59.0))
        .round()
        .clamp(16.0, 256.0) as usize
}

#[cfg(test)]
mod tests;
