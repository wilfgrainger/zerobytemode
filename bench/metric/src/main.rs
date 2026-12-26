//! Helper for `npm run bench` (bench/run.mjs). Four commands:
//!
//! * `decode <in.png> <out.rgba>`: write raw RGBA pixels, print `width height`.
//! * `score`: for every stdin line `reference<TAB>distorted<TAB>width<TAB>height` (raw RGBA
//!   files), print the SSIMULACRA2 score. Alpha is composited onto mid grey.
//! * `png <in.rgba> <width> <height> <quality> <new.png> <previous.png>`: encode a palette PNG
//!   with the engine's quantiser and with the one it replaced (same PNG writer), print
//!   `new_ms new_psnr previous_ms previous_psnr`.
//! * `time <in.rgba> <width> <height> <quality> <repeats> <encoder>...`: run the engine's
//!   encoders natively and print `encoder ms ms ...` for each, after one warm-up.

use ssimulacra2::{compute_frame_ssimulacra2, ColorPrimaries, Rgb, TransferCharacteristic, Xyb};
use std::io::BufRead;
use std::time::Instant;
use zbm_engine::png::{
    compress_png_native, encode_indexed, optimise_png_lossless_native, palette_size_for_quality,
};

mod previous_quantiser;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn decode_png(path: &str) -> Result<(u32, u32, Vec<u8>)> {
    let mut decoder = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(path)?));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::ALPHA);
    let mut reader = decoder.read_info()?;
    let mut buf = vec![0; reader.output_buffer_size().ok_or("image too large")?];
    let info = reader.next_frame(&mut buf)?;
    buf.truncate(info.buffer_size());
    if info.color_type != png::ColorType::Rgba {
        return Err(format!("{path}: unsupported colour type {:?}", info.color_type).into());
    }
    Ok((info.width, info.height, buf))
}

fn xyb(path: &str, width: usize, height: usize) -> Result<Xyb> {
    let data = std::fs::read(path)?
        .chunks_exact(4)
        .map(|p| {
            let a = f32::from(p[3]) / 255.0;
            let over_grey = |c: u8| f32::from(c) / 255.0 * a + 0.5 * (1.0 - a);
            [over_grey(p[0]), over_grey(p[1]), over_grey(p[2])]
        })
        .collect();
    let rgb = Rgb::new(
        data,
        width,
        height,
        TransferCharacteristic::SRGB,
        ColorPrimaries::BT709,
    )?;
    Ok(Xyb::try_from(rgb)?)
}

fn encode(name: &str, rgba: &[u8], width: u32, height: u32, quality: u8) -> Result<usize> {
    Ok(match name {
        "jpeg" => zbm_engine::jpeg::encode_jpeg_native(rgba, width, height, quality)?.len(),
        "webp" => zbm_engine::webp::encode_webp_native(rgba, width, height, quality)?.len(),
        "webp-lossless" => zbm_engine::webp::encode_webp_lossless_native(rgba, width, height)?.len(),
        "avif" => zbm_engine::avif::encode_avif_native(rgba, width, height, quality)?.len(),
        "png-lossless" => optimise_png_lossless_native(rgba, width, height)?.bytes().len(),
        "png-palette" => compress_png_native(rgba, width, height, quality, true)?.bytes().len(),
        _ => return Err(format!("unknown encoder {name}").into()),
    })
}

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["decode", input, output] => {
            let (width, height, rgba) = decode_png(input)?;
            std::fs::write(output, rgba)?;
            println!("{width} {height}");
        }
        ["score"] => {
            for line in std::io::stdin().lock().lines() {
                let line = line?;
                let [reference, distorted, width, height] = line.split('\t').collect::<Vec<_>>()[..]
                else {
                    return Err("score: expected four tab-separated fields".into());
                };
                let (width, height) = (width.parse()?, height.parse()?);
                let score = compute_frame_ssimulacra2(
                    xyb(reference, width, height)?,
                    xyb(distorted, width, height)?,
                )?;
                println!("{score:.4}");
            }
        }
        ["png", input, width, height, quality, new_path, previous_path] => {
            let rgba = std::fs::read(input)?;
            let (width, height, quality): (u32, u32, u8) =
                (width.parse()?, height.parse()?, quality.parse()?);

            let started = Instant::now();
            let new = compress_png_native(&rgba, width, height, quality, true)?;
            let new_ms = started.elapsed().as_secs_f64() * 1000.0;
            std::fs::write(new_path, new.bytes())?;

            let started = Instant::now();
            let colours = palette_size_for_quality(quality);
            let old = previous_quantiser::quantise(&rgba, width as usize, colours, true);
            let old_png = encode_indexed(width, height, &old.palette, &old.indices);
            let old_ms = started.elapsed().as_secs_f64() * 1000.0;
            std::fs::write(previous_path, old_png)?;
            let old_psnr = previous_quantiser::psnr(&rgba, &old.palette, &old.indices);

            println!("{new_ms:.1} {:.2} {old_ms:.1} {old_psnr:.2}", new.psnr());
        }
        ["time", input, width, height, quality, repeats, ref encoders @ ..] => {
            let rgba = std::fs::read(input)?;
            let (width, height, quality): (u32, u32, u8) =
                (width.parse()?, height.parse()?, quality.parse()?);
            let repeats: usize = repeats.parse()?;
            for name in encoders {
                encode(name, &rgba, width, height, quality)?;
                print!("{name}");
                for _ in 0..repeats {
                    let started = Instant::now();
                    std::hint::black_box(encode(name, &rgba, width, height, quality)?);
                    print!(" {:.2}", started.elapsed().as_secs_f64() * 1000.0);
                }
                println!();
            }
        }
        _ => return Err("usage: zbm-bench decode|score|png|time (see bench/metric/src/main.rs)".into()),
    }
    Ok(())
}
