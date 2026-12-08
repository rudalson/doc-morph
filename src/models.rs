use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Normalized bounding box with coordinates in `0.0..=1.0`, top-left origin.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct NormRect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl NormRect {
    pub fn y_center(&self) -> f32 {
        self.y + self.h * 0.5
    }

    pub fn x_center(&self) -> f32 {
        self.x + self.w * 0.5
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OcrWord {
    pub text: String,
    pub bbox: NormRect,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OcrLine {
    pub text: String,
    pub words: Vec<OcrWord>,
    pub bbox: NormRect,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageOcrData {
    pub full_text: String,
    pub lines: Vec<OcrLine>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub enum OcrEngineKind {
    #[default]
    PaddleOcr,
    WindowsOcr,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum OcrStatus {
    Pending,
    Running,
    Done,
    Failed(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageItem {
    pub path: PathBuf,
    pub file_name: String,
    pub file_size: u64,
    pub orig_width: u32,
    pub orig_height: u32,
    pub detected_page: Option<u32>,
    /// `None` = use `detected_page`; `Some(val)` = manual override (which may itself be `None` for unnumbered).
    pub manual_page: Option<Option<u32>>,
    pub page_num_bbox: Option<NormRect>,
    pub ocr_data: Option<PageOcrData>,
    pub ocr_status: OcrStatus,
    /// Non-destructive clockwise rotation in degrees (0, 90, 180, 270).
    pub rotation_deg: u16,
    /// Non-destructive fine clockwise rotation in degrees (-45.0..=45.0), applied after `rotation_deg`.
    pub fine_angle_deg: f32,
    /// Optional non-destructive crop in normalized [0, 1] coordinates after rotation.
    pub crop_rect: Option<NormRect>,
    /// Monotonic edit counter for cache busting across UI thumbnails/previews.
    pub edit_version: u64,
}

impl PageItem {
    pub fn effective_page(&self) -> Option<u32> {
        self.manual_page.unwrap_or(self.detected_page)
    }

    /// Returns dimensions after applying `rotation_deg` (before cropping).
    pub fn rotated_dimensions(&self) -> (u32, u32) {
        if self.rotation_deg % 180 == 90 {
            (self.orig_height, self.orig_width)
        } else {
            (self.orig_width, self.orig_height)
        }
    }

    /// Returns final display/export dimensions after rotation and optional crop.
    pub fn effective_dimensions(&self) -> (u32, u32) {
        let (rw, rh) = self.rotated_dimensions();
        match self.crop_rect {
            Some(c) if rw > 0 && rh > 0 => {
                let cw = ((rw as f32 * c.w.clamp(0.01, 1.0)).round() as u32)
                    .max(1)
                    .min(rw);
                let ch = ((rh as f32 * c.h.clamp(0.01, 1.0)).round() as u32)
                    .max(1)
                    .min(rh);
                (cw, ch)
            }
            _ => (rw, rh),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SortMode {
    /// Unnumbered pages remain in their natural filename-order slot positions while numbered pages are sorted into numbered slots.
    PageNumberKeepUnnumberedPos,
    /// Unnumbered pages first in natural filename order, then numbered pages sorted by page number.
    PageNumberUnnumberedFirst,
    /// Numbered pages sorted by page number, then unnumbered pages in natural filename order.
    PageNumberUnnumberedLast,
    /// Pure natural filename order.
    FileNameNatural,
    /// Preserve the order chosen by the user.
    ManualOrder,
}

impl SortMode {
    #[allow(dead_code)]
    pub fn label(self) -> &'static str {
        match self {
            SortMode::PageNumberKeepUnnumberedPos => "페이지 번호순 (미인식 위치 유지)",
            SortMode::PageNumberUnnumberedFirst => "페이지 번호순 (미인식 맨 앞)",
            SortMode::PageNumberUnnumberedLast => "페이지 번호순 (미인식 맨 뒤)",
            SortMode::FileNameNatural => "파일명순",
            SortMode::ManualOrder => "직접 정렬",
        }
    }

    #[allow(dead_code)]
    pub const ALL: [SortMode; 5] = [
        SortMode::PageNumberKeepUnnumberedPos,
        SortMode::PageNumberUnnumberedFirst,
        SortMode::PageNumberUnnumberedLast,
        SortMode::FileNameNatural,
        SortMode::ManualOrder,
    ];
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PagePlacement {
    Before,
    After,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfExportSettings {
    pub resize_enabled: bool,
    pub max_long_edge: u32,
    pub jpeg_quality: u8,
    pub embed_ocr_text: bool,
}

impl Default for PdfExportSettings {
    fn default() -> Self {
        Self {
            resize_enabled: true,
            max_long_edge: 1600,
            jpeg_quality: 75,
            embed_ocr_text: true,
        }
    }
}
