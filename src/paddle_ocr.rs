use crate::image_util;
use crate::models::{NormRect, OcrLine, OcrWord, PageOcrData};
use crate::page_number;
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView};
use oar_ocr::domain::tasks::TextDetectionConfig;
use oar_ocr::oarocr::{OAROCR, OAROCRBuilder};
use std::cmp::Ordering;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

const DET_FILE: &str = "pp-ocrv5_mobile_det.onnx";
const REC_FILE: &str = "korean_pp-ocrv5_mobile_rec.onnx";
const DICT_FILE: &str = "ppocrv5_korean_dict.txt";

const DET_URL: &str =
    "https://github.com/GreatV/oar-ocr/releases/download/v0.3.0/pp-ocrv5_mobile_det.onnx";
const REC_URL: &str =
    "https://github.com/GreatV/oar-ocr/releases/download/v0.3.0/korean_pp-ocrv5_mobile_rec.onnx";
const DICT_URL: &str =
    "https://github.com/GreatV/oar-ocr/releases/download/v0.3.0/ppocrv5_korean_dict.txt";

static ENGINE: OnceLock<Mutex<Option<OAROCR>>> = OnceLock::new();

fn has_all_models(dir: &Path) -> bool {
    [DET_FILE, REC_FILE, DICT_FILE].iter().all(|name| {
        let p = dir.join(name);
        fs::metadata(&p).map(|m| m.len() > 0).unwrap_or(false)
    })
}

/// Returns the directory containing (or used to store) PaddleOCR PP-OCRv5 Korean ONNX models.
pub fn model_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe()
        && let Some(parent) = exe.parent()
    {
        let portable = parent.join("models").join("pp-ocrv5-ko");
        if has_all_models(&portable) {
            return portable;
        }
    }

    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        return PathBuf::from(local_app)
            .join("com.docmorph.app")
            .join("models")
            .join("pp-ocrv5-ko");
    }

    std::env::temp_dir()
        .join("doc-morph-models")
        .join("pp-ocrv5-ko")
}

/// Returns `true` if all required PP-OCRv5 Korean model files are already present on disk.
pub fn models_ready() -> bool {
    has_all_models(&model_dir())
}

fn download_file_atomic(url: &str, dest: &Path) -> Result<(), String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("HTTP 클라이언트 생성 실패: {}", e))?;

    let mut resp = client
        .get(url)
        .send()
        .map_err(|e| format!("모델 다운로드 요청 실패 ({}): {}", url, e))?;

    if !resp.status().is_success() {
        return Err(format!(
            "모델 다운로드 실패 (HTTP {}): {}",
            resp.status(),
            url
        ));
    }

    let part_path = dest.with_extension("part");
    {
        let mut file = fs::File::create(&part_path)
            .map_err(|e| format!("임시 파일 생성 실패 ({}): {}", part_path.display(), e))?;
        resp.copy_to(&mut file)
            .map_err(|e| format!("모델 저장 실패 ({}): {}", part_path.display(), e))?;
        file.flush()
            .map_err(|e| format!("파일 플러시 실패: {}", e))?;
    }

    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&part_path, dest)
        .map_err(|e| format!("모델 파일 이동 실패 ({}): {}", dest.display(), e))?;
    Ok(())
}

/// Ensures the PP-OCRv5 Korean models are present on disk, downloading any missing files.
pub fn ensure_models_downloaded<F>(on_status: F) -> Result<PathBuf, String>
where
    F: Fn(&str),
{
    let dir = model_dir();
    if has_all_models(&dir) {
        return Ok(dir);
    }

    fs::create_dir_all(&dir)
        .map_err(|e| format!("모델 폴더 생성 실패 ({}): {}", dir.display(), e))?;

    let items = [
        (DET_FILE, DET_URL),
        (REC_FILE, REC_URL),
        (DICT_FILE, DICT_URL),
    ];

    for (idx, (file_name, url)) in items.iter().enumerate() {
        let dest = dir.join(file_name);
        if fs::metadata(&dest).map(|m| m.len() > 0).unwrap_or(false) {
            continue;
        }
        on_status(&format!(
            "PaddleOCR 한국어 모델 다운로드 중 ({}/3: {})...",
            idx + 1,
            file_name
        ));
        download_file_atomic(url, &dest)?;
    }

    Ok(dir)
}

fn with_engine<F, R, S>(on_status: &S, f: F) -> Result<R, String>
where
    F: FnOnce(&OAROCR) -> Result<R, String>,
    S: Fn(&str),
{
    let mutex = ENGINE.get_or_init(|| Mutex::new(None));
    let mut guard = mutex
        .lock()
        .map_err(|_| "PaddleOCR 엔진 잠금 오류".to_string())?;

    if guard.is_none() {
        let dir = ensure_models_downloaded(on_status)?;
        on_status("PaddleOCR 모델 로드 중...");
        let det_config = TextDetectionConfig {
            score_threshold: 0.25,
            box_threshold: 0.50,
            unclip_ratio: 1.5,
            max_candidates: 2000,
            limit_side_len: Some(1440),
            ..TextDetectionConfig::default()
        };
        let engine = OAROCRBuilder::new(
            dir.join(DET_FILE),
            dir.join(REC_FILE),
            dir.join(DICT_FILE),
        )
        .text_detection_config(det_config)
        .region_batch_size(16)
        .build()
        .map_err(|e| format!("PaddleOCR 엔진 초기화 실패: {}", e))?;
        *guard = Some(engine);
    }

    let engine = guard.as_ref().expect("engine initialized");
    f(engine)
}

fn split_words_proportionally(text: &str, line_bbox: NormRect) -> Vec<OcrWord> {
    let tokens: Vec<&str> = text.split_whitespace().collect();
    if tokens.is_empty() {
        return Vec::new();
    }
    if tokens.len() == 1 {
        return vec![OcrWord {
            text: tokens[0].to_string(),
            bbox: line_bbox,
        }];
    }

    let char_counts: Vec<usize> = tokens
        .iter()
        .map(|t| t.chars().count().max(1))
        .collect();
    let total_units: usize = char_counts.iter().sum::<usize>() + tokens.len().saturating_sub(1);
    let unit_w = if total_units > 0 {
        line_bbox.w / total_units as f32
    } else {
        0.0
    };

    let mut words = Vec::with_capacity(tokens.len());
    let mut cursor_units = 0usize;
    for (i, token) in tokens.into_iter().enumerate() {
        let len = char_counts[i];
        let x = (line_bbox.x + cursor_units as f32 * unit_w).clamp(0.0, 1.0);
        let w = (len as f32 * unit_w).clamp(0.0, 1.0 - x);
        words.push(OcrWord {
            text: token.to_string(),
            bbox: NormRect {
                x,
                y: line_bbox.y,
                w,
                h: line_bbox.h,
            },
        });
        cursor_units += len + 1;
    }
    words
}

fn sort_lines_reading_order(lines: &mut [OcrLine]) {
    // First sort vertically, then group into visual rows within 0.015 normalized height
    lines.sort_by(|a, b| {
        a.bbox
            .y_center()
            .partial_cmp(&b.bbox.y_center())
            .unwrap_or(Ordering::Equal)
    });

    let mut row_start = 0usize;
    while row_start < lines.len() {
        let anchor_y = lines[row_start].bbox.y_center();
        let mut row_end = row_start + 1;
        while row_end < lines.len() && (lines[row_end].bbox.y_center() - anchor_y).abs() <= 0.015 {
            row_end += 1;
        }
        lines[row_start..row_end].sort_by(|a, b| {
            a.bbox
                .x
                .partial_cmp(&b.bbox.x)
                .unwrap_or(Ordering::Equal)
        });
        row_start = row_end;
    }
}

/// Runs PaddleOCR PP-OCRv5 Korean recognition on an upright `DynamicImage`.
pub fn run_paddle_ocr_on_image<F>(img: &DynamicImage, on_status: F) -> Result<PageOcrData, String>
where
    F: Fn(&str),
{
    let working = image_util::resize_if_needed(img, 2600);
    let (w, h) = working.dimensions();
    if w == 0 || h == 0 {
        return Err("빈 이미지에는 OCR을 실행할 수 없습니다.".to_string());
    }
    let rgb = working.to_rgb8();

    let results = with_engine(&on_status, |engine| {
        engine
            .predict(vec![rgb])
            .map_err(|e| format!("PaddleOCR 실행 오류: {}", e))
    })?;

    let wf = w as f32;
    let hf = h as f32;
    let mut lines = Vec::new();

    if let Some(page_res) = results.into_iter().next() {
        for region in page_res.text_regions {
            let Some(text) = region.text else {
                continue;
            };
            let trimmed = text.trim();
            if trimmed.is_empty() {
                continue;
            }
            let bb = &region.bounding_box;
            let x = (bb.x_min() / wf).clamp(0.0, 1.0);
            let y = (bb.y_min() / hf).clamp(0.0, 1.0);
            let rw = ((bb.x_max() - bb.x_min()).max(0.0) / wf).clamp(0.0, 1.0 - x);
            let rh = ((bb.y_max() - bb.y_min()).max(0.0) / hf).clamp(0.0, 1.0 - y);
            let line_bbox = NormRect {
                x,
                y,
                w: rw,
                h: rh,
            };
            let words = split_words_proportionally(trimmed, line_bbox);
            lines.push(OcrLine {
                text: trimmed.to_string(),
                words,
                bbox: line_bbox,
            });
        }
    }

    sort_lines_reading_order(&mut lines);
    let full_text = lines
        .iter()
        .map(|l| l.text.as_str())
        .collect::<Vec<_>>()
        .join("\n");

    Ok(PageOcrData { full_text, lines })
}

/// Runs full-page PaddleOCR and extracts bottom page numbers (with bottom-16% strip fallback).
pub fn analyze_page_paddle<F>(
    img: &DynamicImage,
    on_status: F,
) -> Result<(PageOcrData, Option<u32>, Option<NormRect>), String>
where
    F: Fn(&str),
{
    let ocr_data = run_paddle_ocr_on_image(img, &on_status)?;
    if let Some((num, bbox)) = page_number::extract_page_number_from_lines(&ocr_data.lines, 0.84) {
        return Ok((ocr_data, Some(num), Some(bbox)));
    }

    // Fallback: crop bottom 16% strip at native resolution (upscale 2x if short)
    let (w, h) = img.dimensions();
    if w > 32 && h > 64 {
        let strip_y = ((h as f32) * 0.84).floor() as u32;
        let strip_h = h.saturating_sub(strip_y);
        if strip_h >= 16 {
            let crop = img.crop_imm(0, strip_y, w, strip_h);
            let working_strip = if strip_h < 200 {
                crop.resize_exact(w * 2, strip_h * 2, FilterType::CatmullRom)
            } else {
                crop
            };
            if let Ok(strip_ocr) = run_paddle_ocr_on_image(&working_strip, |_| {})
                && let Some((num, strip_bbox)) =
                    page_number::extract_page_number_from_lines(&strip_ocr.lines, 0.0)
            {
                let remapped = NormRect {
                    x: strip_bbox.x,
                    y: 0.84 + strip_bbox.y * 0.16,
                    w: strip_bbox.w,
                    h: strip_bbox.h * 0.16,
                };
                return Ok((ocr_data, Some(num), Some(remapped)));
            }
        }
    }

    Ok((ocr_data, None, None))
}
