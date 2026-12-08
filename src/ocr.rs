use crate::image_util;
use crate::models::{NormRect, OcrEngineKind, OcrLine, OcrWord, PageOcrData};
use crate::paddle_ocr;
use crate::page_number;
use ab_glyph::{Font, FontVec, PxScale, ScaleFont};
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, Rgb, RgbImage};
use std::sync::OnceLock;
use windows::Globalization::Language;
use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Security::Cryptography::CryptographicBuffer;
use windows::Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize};
use windows::core::HSTRING;

/// Initializes WinRT on the current worker thread (safe to call repeatedly).
pub fn init_thread_winrt() {
    let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
}

/// Lists available Windows OCR recognizer languages as `(language_tag, display_name)`.
pub fn available_languages() -> Vec<(String, String)> {
    init_thread_winrt();
    let Ok(langs) = OcrEngine::AvailableRecognizerLanguages() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    if let Ok(count) = langs.Size() {
        for i in 0..count {
            if let Ok(lang) = langs.GetAt(i) {
                let tag = lang.LanguageTag().map(|s| s.to_string()).unwrap_or_default();
                let name = lang.DisplayName().map(|s| s.to_string()).unwrap_or_default();
                if !tag.is_empty() {
                    out.push((tag, name));
                }
            }
        }
    }
    out
}

fn create_engine(lang_tag: Option<&str>) -> Result<OcrEngine, String> {
    init_thread_winrt();
    if let Some(tag) = lang_tag {
        let lang = Language::CreateLanguage(&HSTRING::from(tag))
            .map_err(|e| format!("Failed to create language '{}': {}", tag, e))?;
        return OcrEngine::TryCreateFromLanguage(&lang)
            .map_err(|e| format!("OCR language '{}' is not available: {}", tag, e));
    }

    if let Ok(engine) = OcrEngine::TryCreateFromUserProfileLanguages() {
        return Ok(engine);
    }

    let langs = available_languages();
    if let Some((tag, _)) = langs
        .iter()
        .find(|(t, _)| t.starts_with("ko"))
        .or_else(|| langs.first())
    {
        let lang = Language::CreateLanguage(&HSTRING::from(tag))
            .map_err(|e| format!("Failed to create fallback language '{}': {}", tag, e))?;
        return OcrEngine::TryCreateFromLanguage(&lang)
            .map_err(|e| format!("Failed to create fallback OCR engine '{}': {}", tag, e));
    }

    Err("No Windows OCR recognizer languages are installed.".to_string())
}

fn to_norm_rect(rect: windows::Foundation::Rect, img_w: f32, img_h: f32) -> NormRect {
    NormRect {
        x: (rect.X / img_w).clamp(0.0, 1.0),
        y: (rect.Y / img_h).clamp(0.0, 1.0),
        w: (rect.Width / img_w).clamp(0.0, 1.0),
        h: (rect.Height / img_h).clamp(0.0, 1.0),
    }
}

/// Runs Windows.Media.Ocr on an upright `DynamicImage` and returns normalized OCR lines/words.
pub fn run_ocr_on_image(img: &DynamicImage, lang_tag: Option<&str>) -> Result<PageOcrData, String> {
    let engine = create_engine(lang_tag)?;
    let max_dim = OcrEngine::MaxImageDimension().unwrap_or(4096).min(3600);
    let working = image_util::resize_if_needed(img, max_dim);

    let (w, h) = working.dimensions();
    if w == 0 || h == 0 {
        return Err("Cannot run OCR on empty image".to_string());
    }

    let mut pixels = working.to_rgba8().into_raw();
    for px in pixels.chunks_exact_mut(4) {
        px.swap(0, 2); // RGBA -> BGRA
    }

    let buf = CryptographicBuffer::CreateFromByteArray(&pixels)
        .map_err(|e| format!("CryptographicBuffer failed: {}", e))?;

    let bitmap = SoftwareBitmap::CreateCopyWithAlphaFromBuffer(
        &buf,
        BitmapPixelFormat::Bgra8,
        w as i32,
        h as i32,
        BitmapAlphaMode::Ignore,
    )
    .map_err(|e| format!("SoftwareBitmap creation failed: {}", e))?;

    let async_op = engine
        .RecognizeAsync(&bitmap)
        .map_err(|e| format!("RecognizeAsync failed: {}", e))?;
    let result = async_op
        .get()
        .map_err(|e| format!("RecognizeAsync wait failed: {}", e))?;

    let ocr_lines = result
        .Lines()
        .map_err(|e| format!("Failed to read OCR lines: {}", e))?;
    let line_count = ocr_lines.Size().unwrap_or(0);

    let wf = w as f32;
    let hf = h as f32;
    let mut lines = Vec::with_capacity(line_count as usize);
    let mut text_lines = Vec::with_capacity(line_count as usize);

    for i in 0..line_count {
        let Ok(line) = ocr_lines.GetAt(i) else {
            continue;
        };
        let line_text = line.Text().map(|s| s.to_string()).unwrap_or_default();
        let Ok(words_vec) = line.Words() else {
            continue;
        };
        let word_count = words_vec.Size().unwrap_or(0);
        let mut words = Vec::with_capacity(word_count as usize);

        let mut min_x = f32::MAX;
        let mut min_y = f32::MAX;
        let mut max_x = f32::MIN;
        let mut max_y = f32::MIN;

        for j in 0..word_count {
            let Ok(word) = words_vec.GetAt(j) else {
                continue;
            };
            let w_text = word.Text().map(|s| s.to_string()).unwrap_or_default();
            let Ok(rect) = word.BoundingRect() else {
                continue;
            };
            let nrect = to_norm_rect(rect, wf, hf);
            min_x = min_x.min(nrect.x);
            min_y = min_y.min(nrect.y);
            max_x = max_x.max(nrect.x + nrect.w);
            max_y = max_y.max(nrect.y + nrect.h);
            words.push(OcrWord {
                text: w_text,
                bbox: nrect,
            });
        }

        if words.is_empty() {
            continue;
        }

        let line_bbox = NormRect {
            x: min_x,
            y: min_y,
            w: (max_x - min_x).max(0.0),
            h: (max_y - min_y).max(0.0),
        };
        text_lines.push(line_text.clone());
        lines.push(OcrLine {
            text: line_text,
            words,
            bbox: line_bbox,
        });
    }

    Ok(PageOcrData {
        full_text: text_lines.join("\n"),
        lines,
    })
}

fn anchor_font() -> Option<&'static FontVec> {
    static FONT: OnceLock<Option<FontVec>> = OnceLock::new();
    FONT.get_or_init(|| {
        let candidates = [r"C:\Windows\Fonts\malgun.ttf", r"C:\Windows\Fonts\arial.ttf"];
        for path in candidates {
            if let Ok(bytes) = std::fs::read(path)
                && let Ok(font) = FontVec::try_from_vec(bytes)
            {
                return Some(font);
            }
        }
        None
    })
    .as_ref()
}

fn contrast_stretch_rgb(rgb: &mut RgbImage) {
    for p in rgb.pixels_mut() {
        for c in &mut p.0 {
            let v = *c as i32;
            let stretched = if v >= 235 {
                255
            } else if v <= 160 {
                (v * 110) / 160
            } else {
                110 + ((v - 160) * 145) / 75
            };
            *c = stretched.clamp(0, 255) as u8;
        }
    }
}

struct InkBand {
    x0: u32,
    y0: u32,
    w: u32,
    h: u32,
}

fn find_footer_ink_bands(img: &DynamicImage, strip_y: u32, strip_h: u32) -> Vec<InkBand> {
    let w = img.width();
    let strip = img.crop_imm(0, strip_y, w, strip_h).to_rgb8();

    let margin_x = ((w as f32) * 0.02).round() as u32;
    let x_start = margin_x;
    let x_end = w.saturating_sub(margin_x);
    let bottom_cut = strip_h.saturating_sub(((img.height() as f32) * 0.015).round() as u32);

    if x_start >= x_end || bottom_cut == 0 {
        return Vec::new();
    }

    let mut row_has_ink = vec![false; bottom_cut as usize];
    for y in 0..bottom_cut {
        for x in x_start..x_end {
            let p = strip.get_pixel(x, y);
            let lum = (p.0[0] as u32 * 299 + p.0[1] as u32 * 587 + p.0[2] as u32 * 114) / 1000;
            if lum < 210 {
                row_has_ink[y as usize] = true;
                break;
            }
        }
    }

    // Group consecutive inked rows, merging vertical gaps <= 3px
    let mut raw_spans: Vec<(u32, u32)> = Vec::new();
    let mut y = 0usize;
    while y < row_has_ink.len() {
        if !row_has_ink[y] {
            y += 1;
            continue;
        }
        let start = y;
        let mut end = y;
        let mut gap = 0usize;
        y += 1;
        while y < row_has_ink.len() {
            if row_has_ink[y] {
                end = y;
                gap = 0;
            } else {
                gap += 1;
                if gap > 3 {
                    break;
                }
            }
            y += 1;
        }
        raw_spans.push((start as u32, end as u32));
    }

    let mut bands = Vec::new();
    for (y0, y1) in raw_spans {
        let bh = y1 - y0 + 1;
        if bh < 5 {
            continue;
        }
        let mut min_x = x_end;
        let mut max_x = x_start;
        for yy in y0..=y1 {
            for xx in x_start..x_end {
                let p = strip.get_pixel(xx, yy);
                let lum =
                    (p.0[0] as u32 * 299 + p.0[1] as u32 * 587 + p.0[2] as u32 * 114) / 1000;
                if lum < 210 {
                    min_x = min_x.min(xx);
                    max_x = max_x.max(xx);
                }
            }
        }
        if min_x > max_x {
            continue;
        }
        let bw = max_x - min_x + 1;
        // Skip thin full-width horizontal separator rules
        if bh <= 5 && (bw as f32) > (w as f32 * 0.60) {
            continue;
        }
        bands.push(InkBand {
            x0: min_x,
            y0: strip_y + y0,
            w: bw,
            h: bh,
        });
    }

    // Return bottom-to-top order
    bands.reverse();
    bands
}

fn rasterize_text(
    font: &FontVec,
    text: &str,
    px_size: f32,
) -> (Vec<ab_glyph::Glyph>, u32, u32) {
    let scale = PxScale::from(px_size);
    let scaled_font = font.as_scaled(scale);
    let mut pen_x = 0.0f32;
    let mut glyphs = Vec::new();
    for ch in text.chars() {
        let gid = scaled_font.glyph_id(ch);
        let adv = scaled_font.h_advance(gid);
        let g = gid.with_scale_and_position(scale, ab_glyph::point(pen_x, scaled_font.ascent()));
        glyphs.push(g);
        pen_x += adv;
    }
    let w = pen_x.ceil().max(1.0) as u32;
    let h = (scaled_font.ascent() - scaled_font.descent()).ceil().max(1.0) as u32;
    (glyphs, w, h)
}

fn draw_glyphs(
    canvas: &mut RgbImage,
    font: &FontVec,
    glyphs: Vec<ab_glyph::Glyph>,
    origin_x: u32,
    origin_y: u32,
) {
    let cw = canvas.width();
    let ch = canvas.height();
    for g in glyphs {
        if let Some(outlined) = font.outline_glyph(g) {
            let bounds = outlined.px_bounds();
            outlined.draw(|gx, gy, cov| {
                let px = origin_x as i32 + bounds.min.x.floor() as i32 + gx as i32;
                let py = origin_y as i32 + bounds.min.y.floor() as i32 + gy as i32;
                if px >= 0 && py >= 0 && (px as u32) < cw && (py as u32) < ch {
                    let existing = canvas.get_pixel(px as u32, py as u32).0[0] as f32;
                    let val = (existing * (1.0 - cov)).round().clamp(0.0, 255.0) as u8;
                    canvas.put_pixel(px as u32, py as u32, Rgb([val, val, val]));
                }
            });
        }
    }
}

fn build_anchored_canvas(
    band_img: &RgbImage,
    ink_h: f32,
    left_anchor: &str,
    right_anchor: &str,
) -> Option<(DynamicImage, f32, f32)> {
    let font = anchor_font()?;
    let px_size = (ink_h * 1.25).clamp(28.0, 120.0);

    let (left_glyphs, left_w, left_h) = rasterize_text(font, left_anchor, px_size);
    let (right_glyphs, right_w, right_h) = rasterize_text(font, right_anchor, px_size);

    let margin = 40u32;
    let gap = (px_size * 0.40).round().clamp(12.0, 32.0) as u32;
    let canvas_w = margin + left_w + gap + band_img.width() + gap + right_w + margin;
    let canvas_h = margin * 2 + left_h.max(right_h).max(band_img.height());

    let mut canvas = RgbImage::from_pixel(canvas_w, canvas_h, Rgb([255, 255, 255]));

    draw_glyphs(&mut canvas, font, left_glyphs, margin, (canvas_h - left_h) / 2);

    let band_x = margin + left_w + gap;
    let band_y = (canvas_h - band_img.height()) / 2;
    for y in 0..band_img.height() {
        for x in 0..band_img.width() {
            canvas.put_pixel(band_x + x, band_y + y, *band_img.get_pixel(x, y));
        }
    }

    let right_x = band_x + band_img.width() + gap;
    draw_glyphs(
        &mut canvas,
        font,
        right_glyphs,
        right_x,
        (canvas_h - right_h) / 2,
    );

    let left_cutoff = (margin + left_w + gap / 2) as f32 / canvas_w as f32;
    let right_cutoff = (band_x + band_img.width() + gap / 2) as f32 / canvas_w as f32;
    Some((DynamicImage::ImageRgb8(canvas), left_cutoff, right_cutoff))
}

fn extract_middle_text_lines(
    ocr: &PageOcrData,
    left_cutoff: f32,
    right_cutoff: f32,
    left_anchor: &str,
    right_anchor: &str,
) -> Vec<OcrLine> {
    let mut mid_lines = Vec::new();
    for line in &ocr.lines {
        let mid_words: Vec<OcrWord> = line
            .words
            .iter()
            .filter(|w| w.bbox.x < right_cutoff && (w.bbox.x + w.bbox.w) > left_cutoff)
            .cloned()
            .collect();
        if mid_words.is_empty() {
            continue;
        }
        let joined = mid_words
            .iter()
            .map(|w| w.text.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let mut trimmed = joined.trim();
        if let Some(rest) = trimmed.strip_prefix(left_anchor) {
            trimmed = rest.trim();
        }
        if let Some(rest) = trimmed.strip_suffix(right_anchor) {
            trimmed = rest.trim();
        }
        if trimmed.is_empty() {
            continue;
        }
        let min_x = mid_words.iter().map(|w| w.bbox.x).fold(f32::MAX, f32::min);
        let min_y = mid_words.iter().map(|w| w.bbox.y).fold(f32::MAX, f32::min);
        let max_x = mid_words
            .iter()
            .map(|w| w.bbox.x + w.bbox.w)
            .fold(f32::MIN, f32::max);
        let max_y = mid_words
            .iter()
            .map(|w| w.bbox.y + w.bbox.h)
            .fold(f32::MIN, f32::max);
        mid_lines.push(OcrLine {
            text: trimmed.to_string(),
            words: mid_words,
            bbox: NormRect {
                x: min_x,
                y: min_y,
                w: (max_x - min_x).max(0.0),
                h: (max_y - min_y).max(0.0),
            },
        });
    }
    mid_lines
}

fn trim_flanking_dashes(crop: &DynamicImage, band_h: u32) -> Option<DynamicImage> {
    let rgb = crop.to_rgb8();
    let (w, h) = rgb.dimensions();
    if w < 3 || h == 0 {
        return None;
    }
    let min_span = ((band_h as f32) * 0.40).ceil() as u32;
    let mut left_col: Option<u32> = None;
    let mut right_col: Option<u32> = None;

    for x in 0..w {
        let mut min_y = h;
        let mut max_y = 0u32;
        let mut any = false;
        for y in 0..h {
            let p = rgb.get_pixel(x, y);
            let lum = (p.0[0] as u32 * 299 + p.0[1] as u32 * 587 + p.0[2] as u32 * 114) / 1000;
            if lum < 210 {
                min_y = min_y.min(y);
                max_y = max_y.max(y);
                any = true;
            }
        }
        if any && (max_y - min_y + 1) >= min_span {
            if left_col.is_none() {
                left_col = Some(x);
            }
            right_col = Some(x);
        }
    }

    let (x0, x1) = (left_col?, right_col?);
    let cw = x1 - x0 + 1;
    if cw == 0 || cw >= w {
        return None;
    }
    Some(crop.crop_imm(x0, 0, cw, h))
}

fn upscale_and_stretch(crop: &DynamicImage, band_h: u32) -> (RgbImage, u32) {
    let target_ink_h = 48.0f32;
    let scale = (target_ink_h / band_h.max(1) as f32).clamp(1.0, 4.0);
    let up_w = ((crop.width() as f32) * scale).round().max(1.0) as u32;
    let up_h = ((crop.height() as f32) * scale).round().max(1.0) as u32;
    let mut upscaled = crop
        .resize_exact(up_w, up_h, FilterType::CatmullRom)
        .to_rgb8();
    contrast_stretch_rgb(&mut upscaled);
    (upscaled, up_h)
}

fn try_anchored_pair(
    upscaled: &RgbImage,
    ink_h: f32,
    left_anchor: &str,
    right_anchor: &str,
    lang_tag: Option<&str>,
) -> Option<u32> {
    let (canvas, left_cut, right_cut) =
        build_anchored_canvas(upscaled, ink_h, left_anchor, right_anchor)?;
    let canvas_ocr = run_ocr_on_image(&canvas, lang_tag).ok()?;
    let mid_lines =
        extract_middle_text_lines(&canvas_ocr, left_cut, right_cut, left_anchor, right_anchor);
    page_number::extract_page_number_from_lines(&mid_lines, 0.0).map(|(num, _)| num)
}

fn try_detect_band_page_number(
    img: &DynamicImage,
    band: &InkBand,
    lang_tag: Option<&str>,
) -> Option<(u32, NormRect)> {
    let (img_w, img_h) = img.dimensions();
    if band.w < 2 || band.h < 4 {
        return None;
    }

    let band_bbox = NormRect {
        x: band.x0 as f32 / img_w as f32,
        y: band.y0 as f32 / img_h as f32,
        w: band.w as f32 / img_w as f32,
        h: band.h as f32 / img_h as f32,
    };

    let tight_crop = img.crop_imm(band.x0, band.y0, band.w, band.h);
    let (upscaled, up_h) = upscale_and_stretch(&tight_crop, band.h);

    // Pass A: unanchored OCR on upscaled padded band
    let padded_w = (upscaled.width() + 80).max(64);
    let padded_h = (up_h + 60).max(64);
    let mut unanchored = RgbImage::from_pixel(padded_w, padded_h, Rgb([255, 255, 255]));
    for y in 0..up_h {
        for x in 0..upscaled.width() {
            unanchored.put_pixel(40 + x, 30 + y, *upscaled.get_pixel(x, y));
        }
    }
    let unanchored_img = DynamicImage::ImageRgb8(unanchored);
    if let Ok(band_ocr) = run_ocr_on_image(&unanchored_img, lang_tag)
        && let Some((num, _)) = page_number::extract_page_number_from_lines(&band_ocr.lines, 0.0)
    {
        return Some((num, band_bbox));
    }

    // Pass B: dual-anchored OCR ("페이지" + band + "쪽")
    if let Some(num) = try_anchored_pair(&upscaled, up_h as f32, "페이지", "쪽", lang_tag) {
        return Some((num, band_bbox));
    }

    // Pass C: for compact footer tokens, trim flanking thin dashes and test "제" + core + "쪽"
    if band.w < img_w / 4 {
        if let Some(core_crop) = trim_flanking_dashes(&tight_crop, band.h) {
            let (core_up, core_h) = upscale_and_stretch(&core_crop, band.h);
            if let Some(num) = try_anchored_pair(&core_up, core_h as f32, "제", "쪽", lang_tag) {
                return Some((num, band_bbox));
            }
        } else if let Some(num) = try_anchored_pair(&upscaled, up_h as f32, "제", "쪽", lang_tag) {
            return Some((num, band_bbox));
        }
    }

    None
}

/// Runs full-page OCR and detects a bottom page number, falling back to bottom ink-band + anchored OCR if needed.
pub fn analyze_page_ocr(
    img: &DynamicImage,
    lang_tag: Option<&str>,
) -> Result<(PageOcrData, Option<u32>, Option<NormRect>), String> {
    let ocr_data = run_ocr_on_image(img, lang_tag)?;
    if let Some((num, bbox)) = page_number::extract_page_number_from_lines(&ocr_data.lines, 0.84) {
        return Ok((ocr_data, Some(num), Some(bbox)));
    }

    let (w, h) = img.dimensions();
    if w > 32 && h > 64 {
        let strip_y = ((h as f32) * 0.84).floor() as u32;
        let strip_h = h.saturating_sub(strip_y);
        if strip_h >= 16 {
            let bands = find_footer_ink_bands(img, strip_y, strip_h);
            for band in bands.iter().take(2) {
                if let Some((num, bbox)) = try_detect_band_page_number(img, band, lang_tag) {
                    return Ok((ocr_data, Some(num), Some(bbox)));
                }
            }
        }
    }

    Ok((ocr_data, None, None))
}

/// Runs OCR using the selected engine (`PaddleOcr` or `WindowsOcr`).
pub fn run_ocr_with_engine<F>(
    img: &DynamicImage,
    engine: OcrEngineKind,
    lang_tag: Option<&str>,
    on_status: F,
) -> Result<PageOcrData, String>
where
    F: Fn(&str),
{
    match engine {
        OcrEngineKind::PaddleOcr => paddle_ocr::run_paddle_ocr_on_image(img, on_status),
        OcrEngineKind::WindowsOcr => run_ocr_on_image(img, lang_tag),
    }
}

/// Runs full-page OCR and bottom page-number detection using the selected engine.
pub fn analyze_page_with_engine<F>(
    img: &DynamicImage,
    engine: OcrEngineKind,
    lang_tag: Option<&str>,
    on_status: F,
) -> Result<(PageOcrData, Option<u32>, Option<NormRect>), String>
where
    F: Fn(&str),
{
    match engine {
        OcrEngineKind::PaddleOcr => paddle_ocr::analyze_page_paddle(img, on_status),
        OcrEngineKind::WindowsOcr => analyze_page_ocr(img, lang_tag),
    }
}
