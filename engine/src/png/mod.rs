//! ZeroByteMode's PNG encoder.
//!
//! * [`compress_png`]: lossy palette PNG. Colours are reduced to at most 256 with the
//!   quantiser in [`quantise`] (variance-split initial palette, k-means in OKLab,
//!   Floyd–Steinberg dithering), then written as an indexed PNG at the smallest bit depth
//!   that fits. Images that already use 256 colours or fewer are stored exactly.
//! * [`optimise_png_lossless`]: lossless PNG. Drops an unused alpha channel, stores grey
//!   images as greyscale and few-colour images as a palette, then tries several scanline
//!   filter strategies and keeps the smallest.

use crate::{check_input, MAX_PIXELS};
use wasm_bindgen::prelude::*;

mod quantise;
mod writer;

pub use writer::{ColourType, RawImage};

/// Quality at or above which [`compress_png`] stays lossless.
pub const LOSSLESS_QUALITY: u8 = 95;

/// Largest image the lossy palette encoder accepts. Quantisation keeps several per-pixel
/// buffers, so the limit is lower than the lossless one ([`MAX_PIXELS`]).
pub const MAX_PALETTE_PIXELS: u64 = 40_000_000;

/// PNG stores dimensions in 31 bits; the pixel limits bind long before this.
const MAX_PNG_SIDE: u32 = (1 << 31) - 1;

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

/// Write palette indices as an indexed PNG (used by the benchmark to give every quantiser
/// the same writer).
pub fn encode_indexed(width: u32, height: u32, palette: &[[u8; 4]], indices: &[u8]) -> Vec<u8> {
    writer::encode_best(&RawImage::indexed(width, height, palette, indices))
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

/// Native entry point for [`compress_png`].
pub fn compress_png_native(
    rgba: &[u8],
    width: u32,
    height: u32,
    quality: u8,
    dither: bool,
) -> Result<PngOutput, String> {
    let quality = quality.clamp(1, 100);
    if quality >= LOSSLESS_QUALITY {
        return optimise_png_lossless_native(rgba, width, height);
    }
    check_input(rgba, width, height, MAX_PNG_SIDE, MAX_PALETTE_PIXELS)?;

    // Already 256 colours or fewer: an exact palette is both smaller and lossless.
    if let Some(output) = exact_palette(rgba, width, height) {
        return Ok(output);
    }

    let colours = palette_size_for_quality(quality);
    let quantised = quantise::quantise(rgba, width as usize, colours, dither);
    let psnr = quantise::psnr(rgba, &quantised.palette, &quantised.indices);
    let raw = RawImage::indexed(width, height, &quantised.palette, &quantised.indices);
    let bytes = writer::encode_best(&raw);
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
    check_input(rgba, width, height, MAX_PNG_SIDE, MAX_PIXELS)?;
    let direct = RawImage::reduced_truecolour(width, height, rgba);
    if let Some(output) = exact_palette(rgba, width, height) {
        // A palette is not always smaller than greyscale (e.g. smooth grey ramps); try both.
        if direct.colour_type != ColourType::Rgb && direct.colour_type != ColourType::Rgba {
            let alt = writer::encode_best(&direct);
            if alt.len() < output.bytes.len() {
                return Ok(lossless_output(alt, 0));
            }
        }
        return Ok(output);
    }
    Ok(lossless_output(writer::encode_best(&direct), 0))
}

fn lossless_output(bytes: Vec<u8>, colours: u32) -> PngOutput {
    PngOutput {
        bytes,
        colours,
        psnr: quantise::EXACT_PSNR,
        lossless: true,
    }
}

fn exact_palette(rgba: &[u8], width: u32, height: u32) -> Option<PngOutput> {
    let (palette, indices) = quantise::exact_palette(rgba)?;
    let raw = RawImage::indexed(width, height, &palette, &indices);
    Some(lossless_output(
        writer::encode_best(&raw),
        palette.len() as u32,
    ))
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
