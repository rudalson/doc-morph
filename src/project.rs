use crate::models::{NormRect, OcrStatus, PageItem, PageOcrData, SortMode};
use crate::page_number::natural_cmp;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const PROJECT_FILE_NAME: &str = ".docmorph.json";
const ALT_PROJECT_NAME: &str = "docmorph.json";
const FALLBACK_BACKUP_NAME: &str = "docmorph-backup.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct SavedPageState {
    pub file_size: u64,
    pub rotation_deg: u16,
    pub fine_angle_deg: f32,
    pub crop_rect: Option<NormRect>,
    pub is_manual: bool,
    pub manual_value: Option<u32>,
    pub detected_page: Option<u32>,
    pub page_num_bbox: Option<NormRect>,
    pub ocr_data: Option<PageOcrData>,
    pub ocr_status: OcrStatus,
}

impl Default for SavedPageState {
    fn default() -> Self {
        Self {
            file_size: 0,
            rotation_deg: 0,
            fine_angle_deg: 0.0,
            crop_rect: None,
            is_manual: false,
            manual_value: None,
            detected_page: None,
            page_num_bbox: None,
            ocr_data: None,
            ocr_status: OcrStatus::Pending,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct SavedProjectFile {
    pub version: u32,
    pub saved_at: String,
    pub current_dir: Option<String>,
    pub sort_mode: Option<SortMode>,
    pub page_order: Vec<String>,
    pub pages: HashMap<String, SavedPageState>,
}

impl Default for SavedProjectFile {
    fn default() -> Self {
        Self {
            version: 1,
            saved_at: String::new(),
            current_dir: None,
            sort_mode: None,
            page_order: Vec::new(),
            pages: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct RestoreSummary {
    pub restored_count: usize,
    pub new_count: usize,
    pub sort_mode: Option<SortMode>,
}

/// Loads `.docmorph.json` (or `docmorph.json` / `docmorph-backup.json` fallback) from `dir`.
pub fn load_project(dir: &Path) -> Option<SavedProjectFile> {
    let candidate = [PROJECT_FILE_NAME, ALT_PROJECT_NAME, FALLBACK_BACKUP_NAME]
        .into_iter()
        .map(|name| dir.join(name))
        .find(|p| p.is_file())?;

    let content = fs::read_to_string(&candidate).ok()?;
    serde_json::from_str::<SavedProjectFile>(&content).ok()
}

/// Saves the workspace's page state, transforms, OCR results, and ordering to `.docmorph.json`.
pub fn save_project(dir: &Path, sort_mode: SortMode, pages: &[PageItem]) -> Result<PathBuf, String> {
    let mut page_order = Vec::with_capacity(pages.len());
    let mut saved_pages = HashMap::with_capacity(pages.len());

    for p in pages {
        page_order.push(p.file_name.clone());
        let status = match &p.ocr_status {
            OcrStatus::Running => OcrStatus::Pending,
            other => other.clone(),
        };
        let state = SavedPageState {
            file_size: p.file_size,
            rotation_deg: p.rotation_deg % 360,
            fine_angle_deg: p.fine_angle_deg,
            crop_rect: p.crop_rect,
            is_manual: p.manual_page.is_some(),
            manual_value: p.manual_page.flatten(),
            detected_page: p.detected_page,
            page_num_bbox: p.page_num_bbox,
            ocr_data: p.ocr_data.clone(),
            ocr_status: status,
        };
        saved_pages.insert(p.file_name.clone(), state);
    }

    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let file_data = SavedProjectFile {
        version: 1,
        saved_at: now_secs.to_string(),
        current_dir: Some(dir.display().to_string()),
        sort_mode: Some(sort_mode),
        page_order,
        pages: saved_pages,
    };

    let json = serde_json::to_string(&file_data)
        .map_err(|e| format!("프로젝트 JSON 직렬화 실패: {}", e))?;

    let target = dir.join(PROJECT_FILE_NAME);
    let tmp = dir.join(format!("{}.tmp", PROJECT_FILE_NAME));
    if fs::write(&tmp, &json).is_ok() {
        if fs::rename(&tmp, &target).is_ok() {
            return Ok(target);
        }
        let _ = fs::remove_file(&tmp);
    }

    fs::write(&target, &json).map_err(|e| format!("프로젝트 저장 실패: {}", e))?;
    Ok(target)
}

/// Applies saved page states onto scanned `PageItem`s and appends any new files cleanly.
pub fn apply_saved_project(items: &mut Vec<PageItem>, saved: &SavedProjectFile) -> RestoreSummary {
    let mut restored_count = 0usize;
    let mut new_count = 0usize;

    let order_rank: HashMap<&str, usize> = saved
        .page_order
        .iter()
        .enumerate()
        .map(|(idx, name)| (name.as_str(), idx))
        .collect();

    for item in items.iter_mut() {
        if let Some(s) = saved.pages.get(&item.file_name) {
            restored_count += 1;
            item.rotation_deg = s.rotation_deg % 360;
            item.fine_angle_deg = s.fine_angle_deg.clamp(-45.0, 45.0);
            item.crop_rect = s.crop_rect;
            item.manual_page = if s.is_manual { Some(s.manual_value) } else { None };
            item.detected_page = s.detected_page;
            item.page_num_bbox = s.page_num_bbox;
            item.ocr_data = s.ocr_data.clone();
            item.ocr_status = match &s.ocr_status {
                OcrStatus::Running => OcrStatus::Pending,
                other => other.clone(),
            };
            item.edit_version =
                if item.rotation_deg != 0 || item.fine_angle_deg.abs() >= 0.001 || item.crop_rect.is_some() {
                    1
                } else {
                    0
                };
        } else {
            new_count += 1;
        }
    }

    items.sort_by(|a, b| {
        match (
            order_rank.get(a.file_name.as_str()),
            order_rank.get(b.file_name.as_str()),
        ) {
            (Some(ra), Some(rb)) => ra.cmp(rb),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => natural_cmp(&a.file_name, &b.file_name),
        }
    });

    RestoreSummary {
        restored_count,
        new_count,
        sort_mode: saved.sort_mode,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::OcrLine;

    fn make_page(name: &str) -> PageItem {
        PageItem {
            path: PathBuf::from(name),
            file_name: name.to_string(),
            file_size: 1234,
            orig_width: 1000,
            orig_height: 1500,
            detected_page: None,
            manual_page: None,
            page_num_bbox: None,
            ocr_data: None,
            ocr_status: OcrStatus::Pending,
            rotation_deg: 0,
            fine_angle_deg: 0.0,
            crop_rect: None,
            edit_version: 0,
        }
    }

    #[test]
    fn save_and_restore_preserves_work_and_merges_new_pages() {
        let dir = std::env::temp_dir().join(format!("doc_morph_proj_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let mut p1 = make_page("01.jpg");
        p1.rotation_deg = 90;
        p1.fine_angle_deg = -2.5;
        p1.crop_rect = Some(NormRect {
            x: 0.1,
            y: 0.1,
            w: 0.8,
            h: 0.8,
        });
        p1.manual_page = Some(Some(7));
        p1.ocr_status = OcrStatus::Done;
        p1.ocr_data = Some(PageOcrData {
            full_text: "페이지 칠".to_string(),
            lines: vec![OcrLine {
                text: "페이지 칠".to_string(),
                words: vec![],
                bbox: NormRect {
                    x: 0.2,
                    y: 0.2,
                    w: 0.3,
                    h: 0.05,
                },
            }],
        });

        let mut p2 = make_page("02.jpg");
        p2.manual_page = Some(None); // explicit unnumbered override
        p2.detected_page = Some(99);
        p2.ocr_status = OcrStatus::Running; // interrupted OCR must restore as Pending

        let mut p3_deleted = make_page("03_deleted.jpg");
        p3_deleted.ocr_status = OcrStatus::Done;

        // Custom user ordering: p2 before p1 before p3
        let pages = vec![p2, p1, p3_deleted];
        let saved_path =
            save_project(&dir, SortMode::PageNumberUnnumberedFirst, &pages).unwrap();
        assert!(saved_path.is_file());

        let loaded = load_project(&dir).unwrap();
        let mut rescanned = vec![make_page("01.jpg"), make_page("02.jpg"), make_page("04_new.jpg")];
        let summary = apply_saved_project(&mut rescanned, &loaded);

        assert_eq!(summary.restored_count, 2);
        assert_eq!(summary.new_count, 1);
        assert_eq!(summary.sort_mode, Some(SortMode::PageNumberUnnumberedFirst));

        let names: Vec<&str> = rescanned.iter().map(|p| p.file_name.as_str()).collect();
        assert_eq!(names, vec!["02.jpg", "01.jpg", "04_new.jpg"]);

        assert_eq!(rescanned[0].manual_page, Some(None));
        assert_eq!(rescanned[0].detected_page, Some(99));
        assert_eq!(rescanned[0].ocr_status, OcrStatus::Pending);

        assert_eq!(rescanned[1].rotation_deg, 90);
        assert!((rescanned[1].fine_angle_deg - (-2.5)).abs() < 0.01);
        assert!(rescanned[1].crop_rect.is_some());
        assert_eq!(rescanned[1].manual_page, Some(Some(7)));
        assert_eq!(rescanned[1].ocr_status, OcrStatus::Done);
        assert_eq!(rescanned[1].edit_version, 1);
        assert_eq!(rescanned[1].ocr_data.as_ref().unwrap().full_text, "페이지 칠");

        assert_eq!(rescanned[2].ocr_status, OcrStatus::Pending);
        assert_eq!(rescanned[2].rotation_deg, 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_phase1_frontend_backup_format() {
        let json = r#"{
          "version": 1,
          "saved_at": "2026-12-08T01:30:00.000Z",
          "current_dir": "C:\\Users\\SSAFY\\Downloads\\말의 공식",
          "sort_mode": "PageNumberKeepUnnumberedPos",
          "page_order": ["a.jpg", "b.jpg"],
          "pages": {
            "a.jpg": {
              "file_size": 440000,
              "rotation_deg": 270,
              "crop_rect": { "x": 0.05, "y": 0.02, "w": 0.6, "h": 0.9 },
              "is_manual": true,
              "manual_value": 12,
              "detected_page": 10,
              "page_num_bbox": null,
              "ocr_data": { "full_text": "테스트", "lines": [] },
              "ocr_status": "Done"
            },
            "b.jpg": {
              "file_size": 300000,
              "rotation_deg": 0,
              "crop_rect": null,
              "is_manual": false,
              "manual_value": null,
              "detected_page": null,
              "page_num_bbox": null,
              "ocr_data": null,
              "ocr_status": "Running"
            }
          }
        }"#;

        let parsed: SavedProjectFile = serde_json::from_str(json).unwrap();
        let mut items = vec![make_page("b.jpg"), make_page("a.jpg"), make_page("c.jpg")];
        let summary = apply_saved_project(&mut items, &parsed);

        assert_eq!(summary.restored_count, 2);
        assert_eq!(summary.new_count, 1);
        assert_eq!(items[0].file_name, "a.jpg");
        assert_eq!(items[0].rotation_deg, 270);
        assert_eq!(items[0].manual_page, Some(Some(12)));
        assert_eq!(items[0].ocr_status, OcrStatus::Done);
        assert_eq!(items[1].file_name, "b.jpg");
        assert_eq!(items[1].ocr_status, OcrStatus::Pending);
        assert_eq!(items[2].file_name, "c.jpg");
        assert_eq!(items[2].ocr_status, OcrStatus::Pending);
    }

    #[test]
    fn loads_docmorph_without_leading_dot() {
        let dir = std::env::temp_dir().join(format!("doc_morph_nodot_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let json = r#"{
          "version": 1,
          "page_order": ["01.jpg"],
          "pages": {
            "01.jpg": {
              "rotation_deg": 90,
              "ocr_status": "Done"
            }
          }
        }"#;
        fs::write(dir.join("docmorph.json"), json).unwrap();

        let loaded = load_project(&dir).expect("should load docmorph.json");
        assert_eq!(loaded.page_order, vec!["01.jpg"]);
        assert_eq!(loaded.pages.get("01.jpg").unwrap().rotation_deg, 90);

        let _ = fs::remove_dir_all(&dir);
    }
}
