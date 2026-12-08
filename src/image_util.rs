use crate::models::NormRect;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageReader, RgbImage};
use rayon::prelude::*;
use std::io::Cursor;
use std::path::Path;

fn orientation_swaps_axes(orientation: Orientation) -> bool {
    matches!(
        orientation,
        Orientation::Rotate90
            | Orientation::Rotate270
            | Orientation::Rotate90FlipH
            | Orientation::Rotate270FlipH
    )
}

/// Loads an image from disk and applies its EXIF orientation so the result is upright.
pub fn load_image_oriented(path: &Path) -> Result<DynamicImage, String> {
    let reader = ImageReader::open(path)
        .map_err(|e| format!("Failed to open {}: {}", path.display(), e))?
        .with_guessed_format()
        .map_err(|e| format!("Failed to detect format {}: {}", path.display(), e))?;

    let mut decoder = reader
        .into_decoder()
        .map_err(|e| format!("Failed to create decoder {}: {}", path.display(), e))?;

    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut img = DynamicImage::from_decoder(decoder)
        .map_err(|e| format!("Failed to decode {}: {}", path.display(), e))?;
    img.apply_orientation(orientation);
    Ok(img)
}

/// Reads image dimensions from header, accounting for EXIF 90/270 degree rotations.
pub fn read_dimensions_oriented(path: &Path) -> Result<(u32, u32), String> {
    let reader = ImageReader::open(path)
        .map_err(|e| format!("Failed to open {}: {}", path.display(), e))?
        .with_guessed_format()
        .map_err(|e| format!("Failed to detect format {}: {}", path.display(), e))?;

    let mut decoder = reader
        .into_decoder()
        .map_err(|e| format!("Failed to create decoder {}: {}", path.display(), e))?;

    let (w, h) = decoder.dimensions();
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    if orientation_swaps_axes(orientation) {
        Ok((h, w))
    } else {
        Ok((w, h))
    }
}

fn resize_with_filter(
    img: &DynamicImage,
    max_long_edge: u32,
    filter: FilterType,
) -> DynamicImage {
    let w = img.width();
    let h = img.height();
    let long_edge = w.max(h);
    if max_long_edge == 0 || long_edge <= max_long_edge {
        return img.clone();
    }

    let scale = max_long_edge as f64 / long_edge as f64;
    let new_w = ((w as f64 * scale).round() as u32).max(1);
    let new_h = ((h as f64 * scale).round() as u32).max(1);
    img.resize_exact(new_w, new_h, filter)
}

/// Resizes an image proportionally using CatmullRom if its longest edge exceeds `max_long_edge`.
pub fn resize_if_needed(img: &DynamicImage, max_long_edge: u32) -> DynamicImage {
    resize_with_filter(img, max_long_edge, FilterType::CatmullRom)
}

/// Fast proportional resize using bilinear (`Triangle`) filtering for UI thumbnails.
pub fn resize_fast(img: &DynamicImage, max_long_edge: u32) -> DynamicImage {
    resize_with_filter(img, max_long_edge, FilterType::Triangle)
}

/// Encodes an image as an RGB8 JPEG with the given quality (`1..=100`).
pub fn encode_jpeg_rgb(img: &DynamicImage, quality: u8) -> Result<Vec<u8>, String> {
    let rgb = img.to_rgb8();
    let mut out = Vec::new();
    let mut cursor = Cursor::new(&mut out);
    let encoder = JpegEncoder::new_with_quality(&mut cursor, quality.clamp(1, 100));
    rgb.write_with_encoder(encoder)
        .map_err(|e| format!("JPEG encode failed: {}", e))?;
    Ok(out)
}

/// Rotates an image clockwise by `rotation_deg` (normalized to 0, 90, 180, or 270).
pub fn apply_rotation(img: DynamicImage, rotation_deg: u16) -> DynamicImage {
    match rotation_deg % 360 {
        90 => img.rotate90(),
        180 => img.rotate180(),
        270 => img.rotate270(),
        _ => img,
    }
}

/// Crops an image using normalized `[0, 1]` coordinates relative to its current dimensions.
pub fn apply_crop(img: DynamicImage, rect: NormRect) -> DynamicImage {
    let w = img.width();
    let h = img.height();
    if w == 0 || h == 0 {
        return img;
    }
    let nx = rect.x.clamp(0.0, 0.99);
    let ny = rect.y.clamp(0.0, 0.99);
    let nw = rect.w.clamp(0.01, 1.0 - nx);
    let nh = rect.h.clamp(0.01, 1.0 - ny);

    let px = ((nx * w as f32).round() as u32).min(w.saturating_sub(1));
    let py = ((ny * h as f32).round() as u32).min(h.saturating_sub(1));
    let pw = ((nw * w as f32).round() as u32).max(1).min(w - px);
    let ph = ((nh * h as f32).round() as u32).max(1).min(h - py);
    img.crop_imm(px, py, pw, ph)
}

/// Rotates an image clockwise by a fine angle in degrees around its center,
/// filling exposed corners with white and using bilinear interpolation.
pub fn apply_fine_rotation(img: DynamicImage, angle_deg: f32) -> DynamicImage {
    if angle_deg.abs() < 0.001 || !angle_deg.is_finite() {
        return img;
    }
    let src = img.to_rgb8();
    let (w, h) = src.dimensions();
    if w == 0 || h == 0 {
        return DynamicImage::ImageRgb8(src);
    }

    let rad = angle_deg.to_radians();
    let cos_a = rad.cos();
    let sin_a = rad.sin();
    let cx = (w - 1) as f32 * 0.5;
    let cy = (h - 1) as f32 * 0.5;
    let max_x = (w - 1) as f32;
    let max_y = (h - 1) as f32;

    let src_raw = src.as_raw();
    let row_stride = (w as usize) * 3;
    let mut dst_raw = vec![255u8; (h as usize) * row_stride];

    dst_raw
        .par_chunks_exact_mut(row_stride)
        .enumerate()
        .for_each(|(y, row)| {
            let dy = y as f32 - cy;
            for x in 0..w {
                let dx = x as f32 - cx;
                let sx = dx * cos_a + dy * sin_a + cx;
                let sy = -dx * sin_a + dy * cos_a + cy;
                if sx < 0.0 || sx > max_x || sy < 0.0 || sy > max_y {
                    continue;
                }

                let x0 = sx.floor() as usize;
                let y0 = sy.floor() as usize;
                let x1 = (x0 + 1).min(w as usize - 1);
                let y1 = (y0 + 1).min(h as usize - 1);
                let fx = sx - x0 as f32;
                let fy = sy - y0 as f32;

                let w00 = (1.0 - fx) * (1.0 - fy);
                let w10 = fx * (1.0 - fy);
                let w01 = (1.0 - fx) * fy;
                let w11 = fx * fy;

                let i00 = y0 * row_stride + x0 * 3;
                let i10 = y0 * row_stride + x1 * 3;
                let i01 = y1 * row_stride + x0 * 3;
                let i11 = y1 * row_stride + x1 * 3;

                let dst_off = x as usize * 3;
                for c in 0..3 {
                    let val = src_raw[i00 + c] as f32 * w00
                        + src_raw[i10 + c] as f32 * w10
                        + src_raw[i01 + c] as f32 * w01
                        + src_raw[i11 + c] as f32 * w11;
                    row[dst_off + c] = val.round().clamp(0.0, 255.0) as u8;
                }
            }
        });

    let out = RgbImage::from_raw(w, h, dst_raw).expect("dst buffer matches dimensions");
    DynamicImage::ImageRgb8(out)
}

/// Loads an EXIF-oriented image and applies rotation, fine angle deskew, and optional crop.
pub fn load_page_image(
    path: &Path,
    rotation_deg: u16,
    fine_angle_deg: f32,
    crop_rect: Option<NormRect>,
) -> Result<DynamicImage, String> {
    let img = load_image_oriented(path)?;
    let rotated = apply_rotation(img, rotation_deg);
    let deskewed = apply_fine_rotation(rotated, fine_angle_deg);
    Ok(match crop_rect {
        Some(rect) => apply_crop(deskewed, rect),
        None => deskewed,
    })
}

/// Fast thumbnail loader that pre-downscales before fine deskew rotation.
pub fn load_page_image_thumb(
    path: &Path,
    rotation_deg: u16,
    fine_angle_deg: f32,
    crop_rect: Option<NormRect>,
    max_edge: u32,
) -> Result<DynamicImage, String> {
    let img = load_image_oriented(path)?;
    let rotated = apply_rotation(img, rotation_deg);
    if fine_angle_deg.abs() >= 0.001 {
        let pre = resize_fast(&rotated, (max_edge.saturating_mul(2)).max(640));
        let deskewed = apply_fine_rotation(pre, fine_angle_deg);
        let cropped = match crop_rect {
            Some(rect) => apply_crop(deskewed, rect),
            None => deskewed,
        };
        Ok(resize_fast(&cropped, max_edge))
    } else {
        let cropped = match crop_rect {
            Some(rect) => apply_crop(rotated, rect),
            None => rotated,
        };
        Ok(resize_fast(&cropped, max_edge))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rotation_swaps_and_preserves_dimensions() {
        let img = DynamicImage::ImageRgb8(RgbImage::from_pixel(100, 200, image::Rgb([10, 20, 30])));
        assert_eq!(apply_rotation(img.clone(), 0).width(), 100);
        assert_eq!(apply_rotation(img.clone(), 0).height(), 200);
        let r90 = apply_rotation(img.clone(), 90);
        assert_eq!((r90.width(), r90.height()), (200, 100));
        let r180 = apply_rotation(img.clone(), 180);
        assert_eq!((r180.width(), r180.height()), (100, 200));
        let r270 = apply_rotation(img, 270);
        assert_eq!((r270.width(), r270.height()), (200, 100));
    }

    #[test]
    fn crop_clamps_and_slices_pixels() {
        let img = DynamicImage::ImageRgb8(RgbImage::from_pixel(200, 100, image::Rgb([255, 0, 0])));
        let cropped = apply_crop(
            img.clone(),
            NormRect {
                x: 0.1,
                y: 0.2,
                w: 0.5,
                h: 0.5,
            },
        );
        assert_eq!((cropped.width(), cropped.height()), (100, 50));

        // Out-of-bounds clamp still yields valid image
        let clamped = apply_crop(
            img,
            NormRect {
                x: 0.95,
                y: 0.95,
                w: 0.5,
                h: 0.5,
            },
        );
        assert!(clamped.width() >= 1 && clamped.width() <= 10);
        assert!(clamped.height() >= 1 && clamped.height() <= 5);
    }

    #[test]
    fn fine_rotation_preserves_dimensions_and_fills_white_corners() {
        let img = DynamicImage::ImageRgb8(RgbImage::from_pixel(120, 80, image::Rgb([20, 40, 60])));
        let zero = apply_fine_rotation(img.clone(), 0.0);
        assert_eq!((zero.width(), zero.height()), (120, 80));
        assert_eq!(zero.to_rgb8().get_pixel(0, 0).0, [20, 40, 60]);

        let tilted = apply_fine_rotation(img, 5.0);
        assert_eq!((tilted.width(), tilted.height()), (120, 80));
        let rgb = tilted.to_rgb8();
        assert_eq!(rgb.get_pixel(0, 0).0, [255, 255, 255]);
        assert_eq!(rgb.get_pixel(60, 40).0, [20, 40, 60]);
    }
}
