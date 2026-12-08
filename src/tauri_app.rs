use crate::folder_tree::FolderTree;
use crate::image_util;
use crate::models::{
    NormRect, OcrEngineKind, OcrLine, OcrStatus, PageItem, PageOcrData, PagePlacement,
    PdfExportSettings, SortMode,
};
use crate::ocr;
use crate::paddle_ocr;
use crate::page_number;
use crate::pdf_export;
use crate::project;
use rayon::prelude::*;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use tauri::http::Response;
use tauri::{AppHandle, Emitter, State};

#[derive(Clone, Serialize)]
pub struct PageItemDto {
    pub path: String,
    pub file_name: String,
    pub file_size: u64,
    pub orig_width: u32,
    pub orig_height: u32,
    pub display_width: u32,
    pub display_height: u32,
    pub detected_page: Option<u32>,
    pub effective_page: Option<u32>,
    pub is_manual: bool,
    pub page_num_bbox: Option<NormRect>,
    pub ocr_data: Option<PageOcrData>,
    pub ocr_status: OcrStatus,
    pub rotation_deg: u16,
    pub fine_angle_deg: f32,
    pub crop_rect: Option<NormRect>,
    pub edit_version: u64,
}

fn strip_ocr_words(data: &PageOcrData) -> PageOcrData {
    PageOcrData {
        full_text: data.full_text.clone(),
        lines: data
            .lines
            .iter()
            .map(|l| OcrLine {
                text: l.text.clone(),
                words: Vec::new(),
                bbox: l.bbox,
            })
            .collect(),
    }
}

impl PageItemDto {
    fn from_item(p: &PageItem) -> Self {
        let (display_width, display_height) = p.effective_dimensions();
        Self {
            path: p.path.display().to_string(),
            file_name: p.file_name.clone(),
            file_size: p.file_size,
            orig_width: p.orig_width,
            orig_height: p.orig_height,
            display_width,
            display_height,
            detected_page: p.detected_page,
            effective_page: p.effective_page(),
            is_manual: p.manual_page.is_some(),
            page_num_bbox: p.page_num_bbox,
            ocr_data: p.ocr_data.as_ref().map(strip_ocr_words),
            ocr_status: p.ocr_status.clone(),
            rotation_deg: p.rotation_deg,
            fine_angle_deg: p.fine_angle_deg,
            crop_rect: p.crop_rect,
            edit_version: p.edit_version,
        }
    }
}

#[derive(Debug, Clone, Copy, Default)]
struct PageTransform {
    rotation_deg: u16,
    fine_angle_deg: f32,
    crop_rect: Option<NormRect>,
    edit_version: u64,
}

impl PageTransform {
    fn from_item(p: &PageItem) -> Self {
        Self {
            rotation_deg: p.rotation_deg,
            fine_angle_deg: p.fine_angle_deg,
            crop_rect: p.crop_rect,
            edit_version: p.edit_version,
        }
    }

    fn is_identity(&self) -> bool {
        self.rotation_deg % 360 == 0
            && self.fine_angle_deg.abs() < 0.001
            && self.crop_rect.is_none()
    }
}

#[derive(Clone, Serialize)]
pub struct DirEntryInfo {
    pub name: String,
    pub path: String,
}

#[derive(Clone, Serialize)]
pub struct InitialStateDto {
    pub current_dir: String,
    pub quick_links: Vec<DirEntryInfo>,
    pub drives: Vec<String>,
    pub ocr_langs: Vec<(String, String)>,
    pub selected_lang: Option<String>,
    pub ocr_engine: OcrEngineKind,
    pub paddle_models_ready: bool,
    pub sort_mode: SortMode,
    pub pages: Vec<PageItemDto>,
    pub restored_count: usize,
    pub new_count: usize,
    pub has_saved_project: bool,
}

#[derive(Clone, Serialize)]
pub struct LoadDirResponse {
    pub current_dir: String,
    pub sort_mode: SortMode,
    pub pages: Vec<PageItemDto>,
    pub restored_count: usize,
    pub new_count: usize,
    pub has_saved_project: bool,
}

#[derive(Serialize)]
struct ReorderPageResponse {
    pages: Vec<PageItemDto>,
    sort_mode: SortMode,
    changed: bool,
}

#[derive(Clone, Serialize)]
struct OcrPageDoneEvent {
    generation: u64,
    path: String,
    detected_page: Option<u32>,
    page_num_bbox: Option<NormRect>,
    ocr_data: Option<PageOcrData>,
    ocr_status: OcrStatus,
    done: usize,
    total: usize,
}

#[derive(Clone, Serialize)]
struct OcrFinishedEvent {
    generation: u64,
    cancelled: bool,
    pages: Vec<PageItemDto>,
}

#[derive(Clone, Serialize)]
struct PdfProgressEvent {
    done: usize,
    total: usize,
    message: String,
}

#[derive(Clone, Serialize)]
struct PdfFinishedEvent {
    output_path: String,
    ok: bool,
    bytes: u64,
    raw_total_bytes: u64,
    error: Option<String>,
}

struct AppState {
    current_dir: Mutex<PathBuf>,
    pages: Mutex<Vec<PageItem>>,
    sort_mode: Mutex<SortMode>,
    generation: AtomicU64,
    ocr_running: AtomicBool,
    ocr_cancel: Mutex<Arc<AtomicBool>>,
    pdf_running: AtomicBool,
    pdf_cancel: Mutex<Arc<AtomicBool>>,
    thumb_cache: Arc<Mutex<HashMap<(PathBuf, u32, u64, bool), Vec<u8>>>>,
    transforms: Arc<Mutex<HashMap<PathBuf, PageTransform>>>,
    initial_restore: Mutex<(usize, usize, bool)>,
    initial_scanned: AtomicBool,
    save_seq: Arc<AtomicU64>,
    save_lock: Arc<Mutex<()>>,
}

impl AppState {
    fn new(initial_dir: Option<PathBuf>) -> Self {
        let start_dir = initial_dir
            .filter(|p| p.is_dir())
            .or_else(|| {
                std::env::var("USERPROFILE")
                    .ok()
                    .map(|p| PathBuf::from(p).join("Downloads"))
                    .filter(|p| p.is_dir())
            })
            .or_else(|| std::env::current_dir().ok())
            .unwrap_or_else(|| PathBuf::from("C:\\"));

        Self {
            current_dir: Mutex::new(start_dir),
            pages: Mutex::new(Vec::new()),
            sort_mode: Mutex::new(SortMode::PageNumberKeepUnnumberedPos),
            generation: AtomicU64::new(1),
            ocr_running: AtomicBool::new(false),
            ocr_cancel: Mutex::new(Arc::new(AtomicBool::new(false))),
            pdf_running: AtomicBool::new(false),
            pdf_cancel: Mutex::new(Arc::new(AtomicBool::new(false))),
            thumb_cache: Arc::new(Mutex::new(HashMap::new())),
            transforms: Arc::new(Mutex::new(HashMap::new())),
            initial_restore: Mutex::new((0, 0, false)),
            initial_scanned: AtomicBool::new(false),
            save_seq: Arc::new(AtomicU64::new(0)),
            save_lock: Arc::new(Mutex::new(())),
        }
    }
}

fn scan_jpgs(dir: &Path) -> Vec<PageItem> {
    let mut candidates: Vec<(PathBuf, String, u64)> = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let is_jpg = path
                .extension()
                .and_then(|s| s.to_str())
                .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "jpg" | "jpeg"))
                .unwrap_or(false);
            if !is_jpg {
                continue;
            }
            let file_name = path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            let file_size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            candidates.push((path, file_name, file_size));
        }
    }

    let mut items: Vec<PageItem> = candidates
        .into_par_iter()
        .map(|(path, file_name, file_size)| {
            let (orig_width, orig_height) =
                image_util::read_dimensions_oriented(&path).unwrap_or((0, 0));
            PageItem {
                path,
                file_name,
                file_size,
                orig_width,
                orig_height,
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
        })
        .collect();

    items.sort_by(|a, b| page_number::natural_cmp(&a.file_name, &b.file_name));
    items
}

fn scan_jpgs_with_restore(dir: &Path) -> (Vec<PageItem>, Option<project::RestoreSummary>) {
    let mut items = scan_jpgs(dir);
    if let Some(saved) = project::load_project(dir) {
        let summary = project::apply_saved_project(&mut items, &saved);
        (items, Some(summary))
    } else {
        (items, None)
    }
}

fn populate_transforms_from_pages(
    transforms: &Mutex<HashMap<PathBuf, PageTransform>>,
    pages: &[PageItem],
) {
    if let Ok(mut map) = transforms.lock() {
        map.clear();
        for p in pages {
            let tf = PageTransform::from_item(p);
            if !tf.is_identity() {
                map.insert(p.path.clone(), tf);
            }
        }
    }
}

fn auto_save_state(state: &AppState) {
    let dir = state.current_dir.lock().unwrap().clone();
    let mode = *state.sort_mode.lock().unwrap();
    let pages = state.pages.lock().unwrap().clone();
    if pages.is_empty() && !dir.join(project::PROJECT_FILE_NAME).is_file() {
        return;
    }
    let seq = state.save_seq.fetch_add(1, Ordering::SeqCst) + 1;
    let save_seq = state.save_seq.clone();
    let save_lock = state.save_lock.clone();
    thread::spawn(move || {
        if save_seq.load(Ordering::SeqCst) != seq {
            return;
        }
        let _guard = save_lock.lock().unwrap();
        if save_seq.load(Ordering::SeqCst) != seq {
            return;
        }
        let _ = project::save_project(&dir, mode, &pages);
    });
}

fn dto_list(pages: &[PageItem]) -> Vec<PageItemDto> {
    pages.iter().map(PageItemDto::from_item).collect()
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            )
        {
            out.push(((hi << 4) | lo) as u8);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn handle_docimg_request(
    cache: &Mutex<HashMap<(PathBuf, u32, u64, bool), Vec<u8>>>,
    transforms: &Mutex<HashMap<PathBuf, PageTransform>>,
    uri_query: Option<&str>,
) -> Response<Vec<u8>> {
    let err_resp = |status: u16, msg: &str, ctx: &str| -> Response<Vec<u8>> {
        #[cfg(debug_assertions)]
        eprintln!("[docimg] {} -> {}: {}", ctx, status, msg);
        let _ = ctx;
        Response::builder()
            .status(status)
            .header("Content-Type", "text/plain; charset=utf-8")
            .header("Access-Control-Allow-Origin", "*")
            .body(msg.as_bytes().to_vec())
            .unwrap()
    };

    let Some(query) = uri_query else {
        return err_resp(400, "Missing query", "<none>");
    };

    let mut raw_path: Option<String> = None;
    let mut max_edge: u32 = 1400;
    let mut skip_crop = false;
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            match k {
                "path" => raw_path = Some(percent_decode(v)),
                "max" => {
                    if let Ok(n) = v.parse::<u32>() {
                        max_edge = n.clamp(64, 4096);
                    }
                }
                "raw" => {
                    skip_crop = v == "1" || v.eq_ignore_ascii_case("true");
                }
                _ => {}
            }
        }
    }

    let Some(path_str) = raw_path else {
        return err_resp(400, "Missing path", query);
    };
    let path = PathBuf::from(&path_str);
    let is_jpg = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "jpg" | "jpeg"))
        .unwrap_or(false);
    if !is_jpg || !path.is_file() {
        return err_resp(404, "Not found", &path_str);
    }

    let tf = transforms
        .lock()
        .ok()
        .and_then(|g| g.get(&path).copied())
        .unwrap_or_default();
    let effective_crop = if skip_crop { None } else { tf.crop_rect };
    let has_transform =
        tf.rotation_deg % 360 != 0 || tf.fine_angle_deg.abs() >= 0.001 || effective_crop.is_some();

    // Fast-path for unedited preview/lightbox: stream original JPEG directly to WebView2 (<1ms)
    if !has_transform
        && max_edge >= 1200
        && let Ok(meta) = fs::metadata(&path)
        && meta.len() <= 15 * 1024 * 1024
        && let Ok(raw_bytes) = fs::read(&path)
    {
        return Response::builder()
            .status(200)
            .header("Content-Type", "image/jpeg")
            .header("Access-Control-Allow-Origin", "*")
            .header("Cache-Control", "public, max-age=3600")
            .body(raw_bytes)
            .unwrap();
    }

    let cache_key = (path.clone(), max_edge, tf.edit_version, skip_crop);
    if max_edge <= 400
        && let Ok(guard) = cache.lock()
        && let Some(bytes) = guard.get(&cache_key)
    {
        return Response::builder()
            .status(200)
            .header("Content-Type", "image/jpeg")
            .header("Access-Control-Allow-Origin", "*")
            .header("Cache-Control", "public, max-age=3600")
            .body(bytes.clone())
            .unwrap();
    }

    let resized = if max_edge <= 400 {
        let Ok(img) = image_util::load_page_image_thumb(
            &path,
            tf.rotation_deg,
            tf.fine_angle_deg,
            effective_crop,
            max_edge,
        ) else {
            return err_resp(500, "Image decode failed", &path_str);
        };
        img
    } else {
        let Ok(img) =
            image_util::load_page_image(&path, tf.rotation_deg, tf.fine_angle_deg, effective_crop)
        else {
            return err_resp(500, "Image decode failed", &path_str);
        };
        image_util::resize_fast(&img, max_edge)
    };
    let quality = if max_edge <= 400 { 80 } else { 88 };
    let Ok(jpeg) = image_util::encode_jpeg_rgb(&resized, quality) else {
        return err_resp(500, "Image encode failed", &path_str);
    };

    if max_edge <= 400
        && let Ok(mut guard) = cache.lock()
    {
        guard.insert(cache_key, jpeg.clone());
    }

    Response::builder()
        .status(200)
        .header("Content-Type", "image/jpeg")
        .header("Access-Control-Allow-Origin", "*")
        .header("Cache-Control", "public, max-age=3600")
        .body(jpeg)
        .unwrap()
}

#[tauri::command]
async fn get_initial_state(state: State<'_, AppState>) -> Result<InitialStateDto, String> {
    let needs_scan = !state.initial_scanned.swap(true, Ordering::SeqCst);
    let scan_dir = state.current_dir.lock().unwrap().clone();
    let scan_target = scan_dir.clone();

    let ocr_info = tauri::async_runtime::spawn_blocking(|| {
        (ocr::available_languages(), paddle_ocr::models_ready())
    });
    let (quick_links, drives, scan_res) = tauri::async_runtime::spawn_blocking(move || {
        let tree = FolderTree::new();
        let quick_links: Vec<DirEntryInfo> = tree
            .quick_links
            .into_iter()
            .map(|(name, path)| DirEntryInfo {
                name,
                path: path.display().to_string(),
            })
            .collect();
        let drives: Vec<String> = tree
            .drives
            .into_iter()
            .map(|p| p.display().to_string())
            .collect();
        let scan_res = if needs_scan {
            Some(scan_jpgs_with_restore(&scan_target))
        } else {
            None
        };
        (quick_links, drives, scan_res)
    })
    .await
    .map_err(|e| format!("초기 상태 로드 실패: {}", e))?;
    let (ocr_langs, paddle_models_ready) = ocr_info
        .await
        .map_err(|e| format!("OCR 엔진 정보 로드 실패: {}", e))?;

    if let Some((items, summary)) = scan_res
        && *state.current_dir.lock().unwrap() == scan_dir
    {
        let sort_mode = summary
            .and_then(|s| s.sort_mode)
            .unwrap_or(SortMode::PageNumberKeepUnnumberedPos);
        let restore_info = match summary {
            Some(s) => (s.restored_count, s.new_count, true),
            None => (0, items.len(), false),
        };
        populate_transforms_from_pages(&state.transforms, &items);
        *state.sort_mode.lock().unwrap() = sort_mode;
        *state.pages.lock().unwrap() = items;
        *state.initial_restore.lock().unwrap() = restore_info;
    }

    let selected_lang = ocr_langs
        .iter()
        .find(|(tag, _)| tag.starts_with("ko"))
        .or_else(|| ocr_langs.first())
        .map(|(tag, _)| tag.clone());

    let current_dir = state.current_dir.lock().unwrap().display().to_string();
    let sort_mode = *state.sort_mode.lock().unwrap();
    let pages = dto_list(&state.pages.lock().unwrap());
    let (restored_count, new_count, has_saved_project) = *state.initial_restore.lock().unwrap();

    Ok(InitialStateDto {
        current_dir,
        quick_links,
        drives,
        ocr_langs,
        selected_lang,
        ocr_engine: OcrEngineKind::PaddleOcr,
        paddle_models_ready,
        sort_mode,
        pages,
        restored_count,
        new_count,
        has_saved_project,
    })
}

#[tauri::command]
async fn list_subdirectories(dir: String) -> Vec<DirEntryInfo> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(&dir);
        let mut dirs = Vec::new();
        if let Ok(entries) = fs::read_dir(&path) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir()
                    && let Some(name) = p.file_name().and_then(|s| s.to_str())
                {
                    dirs.push(DirEntryInfo {
                        name: name.to_string(),
                        path: p.display().to_string(),
                    });
                }
            }
        }
        dirs.sort_by(|a, b| page_number::natural_cmp(&a.name, &b.name));
        dirs
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
async fn load_directory(state: State<'_, AppState>, dir: String) -> Result<LoadDirResponse, String> {
    let path = PathBuf::from(dir.trim());
    if !path.is_dir() {
        return Err(format!("유효하지 않은 폴더입니다: {}", path.display()));
    }

    state
        .ocr_cancel
        .lock()
        .unwrap()
        .store(true, Ordering::Relaxed);
    state.ocr_running.store(false, Ordering::Relaxed);
    state.generation.fetch_add(1, Ordering::Relaxed);

    if let Ok(mut cache) = state.thumb_cache.lock() {
        cache.clear();
    }
    if let Ok(mut transforms) = state.transforms.lock() {
        transforms.clear();
    }

    let scan_path = path.clone();
    let (items, summary) =
        tauri::async_runtime::spawn_blocking(move || scan_jpgs_with_restore(&scan_path))
            .await
            .map_err(|e| format!("폴더 스캔 실패: {}", e))?;
    let dtos = dto_list(&items);
    let sort_mode = summary
        .and_then(|s| s.sort_mode)
        .unwrap_or(SortMode::PageNumberKeepUnnumberedPos);
    let (restored_count, new_count, has_saved_project) = match summary {
        Some(s) => (s.restored_count, s.new_count, true),
        None => (0, items.len(), false),
    };

    state.initial_scanned.store(true, Ordering::SeqCst);
    populate_transforms_from_pages(&state.transforms, &items);
    *state.current_dir.lock().unwrap() = path.clone();
    *state.sort_mode.lock().unwrap() = sort_mode;
    *state.pages.lock().unwrap() = items;
    *state.initial_restore.lock().unwrap() = (restored_count, new_count, has_saved_project);

    Ok(LoadDirResponse {
        current_dir: path.display().to_string(),
        sort_mode,
        pages: dtos,
        restored_count,
        new_count,
        has_saved_project,
    })
}

#[tauri::command]
async fn pick_folder(initial_dir: Option<String>) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
        if let Some(dir) = initial_dir {
            let p = PathBuf::from(dir);
            if p.is_dir() {
                dialog = dialog.set_directory(p);
            }
        }
        dialog.pick_folder().map(|p| p.display().to_string())
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
async fn pick_save_pdf(initial_dir: Option<String>, default_name: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_file_name(&default_name)
            .add_filter("PDF 문서", &["pdf"]);
        if let Some(dir) = initial_dir {
            let p = PathBuf::from(dir);
            if p.is_dir() {
                dialog = dialog.set_directory(p);
            }
        }
        dialog.save_file().map(|p| p.display().to_string())
    })
    .await
    .ok()
    .flatten()
}

fn record_and_emit_ocr_page(
    app: &AppHandle,
    app_state: &AppState,
    generation: u64,
    path: &PathBuf,
    res: Result<(PageOcrData, Option<u32>, Option<NormRect>), String>,
    done: usize,
    total: usize,
) {
    if app_state.generation.load(Ordering::Relaxed) != generation {
        return;
    }

    let (detected_page, page_num_bbox, ocr_data, ocr_status) = match res {
        Ok((data, det, bbox)) => (det, bbox, Some(data), OcrStatus::Done),
        Err(e) => (None, None, None, OcrStatus::Failed(e)),
    };

    if let Ok(mut pages) = app_state.pages.lock()
        && let Some(item) = pages.iter_mut().find(|p| &p.path == path)
    {
        item.detected_page = detected_page;
        item.page_num_bbox = page_num_bbox;
        item.ocr_data = ocr_data.clone();
        item.ocr_status = ocr_status.clone();
    }

    if done.is_multiple_of(10) {
        auto_save_state(app_state);
    }

    let _ = app.emit(
        "ocr-page-done",
        OcrPageDoneEvent {
            generation,
            path: path.display().to_string(),
            detected_page,
            page_num_bbox,
            ocr_data: ocr_data.as_ref().map(strip_ocr_words),
            ocr_status,
            done,
            total,
        },
    );
}

#[tauri::command]
fn start_ocr(
    app: AppHandle,
    state: State<'_, AppState>,
    engine: OcrEngineKind,
    lang_tag: Option<String>,
    only_pending: Option<bool>,
) -> Result<usize, String> {
    if state.ocr_running.load(Ordering::Relaxed) {
        return Err("OCR 분석이 이미 실행 중입니다.".to_string());
    }

    let incremental = only_pending.unwrap_or(false);
    let targets: Vec<(PathBuf, u16, f32, Option<NormRect>)> = {
        let mut pages = state.pages.lock().unwrap();
        if pages.is_empty() {
            return Err("분석할 이미지가 없습니다.".to_string());
        }
        let mut selected = Vec::new();
        for p in pages.iter_mut() {
            if !incremental || p.ocr_status != OcrStatus::Done {
                p.ocr_status = OcrStatus::Running;
                selected.push((p.path.clone(), p.rotation_deg, p.fine_angle_deg, p.crop_rect));
            }
        }
        if selected.is_empty() {
            return Err("분석 대기 중인 페이지가 없습니다.".to_string());
        }
        selected
    };

    let generation = state.generation.load(Ordering::Relaxed);
    let cancel = Arc::new(AtomicBool::new(false));
    *state.ocr_cancel.lock().unwrap() = cancel.clone();
    state.ocr_running.store(true, Ordering::Relaxed);

    let total = targets.len();
    let done_counter = Arc::new(AtomicUsize::new(0));
    let state_ptr = state.inner() as *const AppState as usize;

    thread::spawn(move || {
        // SAFETY: `AppState` is managed by Tauri for the entire lifetime of the application.
        let app_state = unsafe { &*(state_ptr as *const AppState) };

        match engine {
            OcrEngineKind::PaddleOcr => {
                for (path, rotation_deg, fine_angle_deg, crop_rect) in &targets {
                    if cancel.load(Ordering::Relaxed)
                        || app_state.generation.load(Ordering::Relaxed) != generation
                    {
                        break;
                    }
                    let res = image_util::load_page_image(
                        path,
                        *rotation_deg,
                        *fine_angle_deg,
                        *crop_rect,
                    )
                    .and_then(|img| {
                        ocr::analyze_page_with_engine(
                            &img,
                            OcrEngineKind::PaddleOcr,
                            lang_tag.as_deref(),
                            |msg| {
                                let _ = app.emit("ocr-status", msg.to_string());
                            },
                        )
                    });
                    if app_state.generation.load(Ordering::Relaxed) != generation {
                        return;
                    }
                    let done = done_counter.fetch_add(1, Ordering::Relaxed) + 1;
                    record_and_emit_ocr_page(&app, app_state, generation, path, res, done, total);
                }
            }
            OcrEngineKind::WindowsOcr => {
                let pool = rayon::ThreadPoolBuilder::new().num_threads(4).build().ok();
                let process_one =
                    |(path, rotation_deg, fine_angle_deg, crop_rect): &(PathBuf, u16, f32, Option<NormRect>)| {
                    if cancel.load(Ordering::Relaxed)
                        || app_state.generation.load(Ordering::Relaxed) != generation
                    {
                        return;
                    }
                    ocr::init_thread_winrt();
                    let res = image_util::load_page_image(
                        path,
                        *rotation_deg,
                        *fine_angle_deg,
                        *crop_rect,
                    )
                    .and_then(|img| {
                        ocr::analyze_page_with_engine(
                            &img,
                            OcrEngineKind::WindowsOcr,
                            lang_tag.as_deref(),
                            |_| {},
                        )
                    });
                    if app_state.generation.load(Ordering::Relaxed) != generation {
                        return;
                    }
                    let done = done_counter.fetch_add(1, Ordering::Relaxed) + 1;
                    record_and_emit_ocr_page(&app, app_state, generation, path, res, done, total);
                };

                if let Some(p) = pool {
                    p.install(|| targets.par_iter().for_each(process_one));
                } else {
                    targets.par_iter().for_each(process_one);
                }
            }
        }

        if app_state.generation.load(Ordering::Relaxed) != generation {
            return;
        }

        let cancelled = cancel.load(Ordering::Relaxed);
        app_state.ocr_running.store(false, Ordering::Relaxed);

        let sort_mode = *app_state.sort_mode.lock().unwrap();
        let final_dtos = {
            let mut pages = app_state.pages.lock().unwrap();
            for p in pages.iter_mut() {
                if p.ocr_status == OcrStatus::Running {
                    p.ocr_status = OcrStatus::Pending;
                }
            }
            if !cancelled {
                page_number::sort_pages(&mut pages, sort_mode);
            }
            dto_list(&pages)
        };

        auto_save_state(app_state);

        let _ = app.emit(
            "ocr-finished",
            OcrFinishedEvent {
                generation,
                cancelled,
                pages: final_dtos,
            },
        );
    });

    Ok(total)
}

#[tauri::command]
fn cancel_ocr(state: State<'_, AppState>) {
    state
        .ocr_cancel
        .lock()
        .unwrap()
        .store(true, Ordering::Relaxed);
}

#[tauri::command]
fn set_sort_mode(state: State<'_, AppState>, mode: SortMode) -> Vec<PageItemDto> {
    *state.sort_mode.lock().unwrap() = mode;
    let dtos = {
        let mut pages = state.pages.lock().unwrap();
        page_number::sort_pages(&mut pages, mode);
        dto_list(&pages)
    };
    auto_save_state(&state);
    dtos
}

#[tauri::command]
fn set_manual_page(
    state: State<'_, AppState>,
    path: String,
    mode: String,
    value: Option<u32>,
) -> Vec<PageItemDto> {
    let target = PathBuf::from(path);
    let sort_mode = *state.sort_mode.lock().unwrap();
    let dtos = {
        let mut pages = state.pages.lock().unwrap();
        if let Some(item) = pages.iter_mut().find(|p| p.path == target) {
            if mode == "reset" {
                item.manual_page = None;
            } else {
                item.manual_page = Some(value.filter(|&n| n > 0));
            }
        }
        page_number::sort_pages(&mut pages, sort_mode);
        dto_list(&pages)
    };
    auto_save_state(&state);
    dtos
}

#[tauri::command]
fn reorder_page(
    state: State<'_, AppState>,
    source_path: String,
    target_path: String,
    placement: PagePlacement,
) -> Result<ReorderPageResponse, String> {
    if state.ocr_running.load(Ordering::Relaxed) || state.pdf_running.load(Ordering::Relaxed) {
        return Err("OCR 분석 또는 PDF 생성이 끝나면 페이지를 이동할 수 있습니다.".to_string());
    }

    let response = {
        let mut sort_mode = state.sort_mode.lock().unwrap();
        let mut pages = state.pages.lock().unwrap();
        let changed = page_number::move_page_relative(
            &mut pages,
            Path::new(&source_path),
            Path::new(&target_path),
            placement,
        )?;
        if changed {
            *sort_mode = SortMode::ManualOrder;
        }
        ReorderPageResponse {
            pages: dto_list(&pages),
            sort_mode: *sort_mode,
            changed,
        }
    };
    if response.changed {
        auto_save_state(&state);
    }
    Ok(response)
}

fn ensure_idle_for_transform(state: &AppState) -> Result<(), String> {
    if state.ocr_running.load(Ordering::Relaxed) || state.pdf_running.load(Ordering::Relaxed) {
        return Err("OCR 분석 또는 PDF 생성 중에는 이미지를 변형할 수 없습니다.".to_string());
    }
    Ok(())
}

fn normalize_crop_rect(rect: NormRect) -> Option<NormRect> {
    let x = rect.x.clamp(0.0, 0.99);
    let y = rect.y.clamp(0.0, 0.99);
    let w = rect.w.clamp(0.01, 1.0 - x);
    let h = rect.h.clamp(0.01, 1.0 - y);
    if x <= 0.005 && y <= 0.005 && w >= 0.995 && h >= 0.995 {
        None
    } else {
        Some(NormRect { x, y, w, h })
    }
}

fn rotate_norm_rect(rect: NormRect, delta_cw_deg: i32) -> NormRect {
    match delta_cw_deg.rem_euclid(360) {
        90 => NormRect {
            x: (1.0 - rect.y - rect.h).clamp(0.0, 0.99),
            y: rect.x.clamp(0.0, 0.99),
            w: rect.h,
            h: rect.w,
        },
        180 => NormRect {
            x: (1.0 - rect.x - rect.w).clamp(0.0, 0.99),
            y: (1.0 - rect.y - rect.h).clamp(0.0, 0.99),
            w: rect.w,
            h: rect.h,
        },
        270 => NormRect {
            x: rect.y.clamp(0.0, 0.99),
            y: (1.0 - rect.x - rect.w).clamp(0.0, 0.99),
            w: rect.h,
            h: rect.w,
        },
        _ => rect,
    }
}

fn mark_page_transformed(item: &mut PageItem) {
    item.edit_version = item.edit_version.saturating_add(1);
    item.ocr_data = None;
    item.detected_page = None;
    item.page_num_bbox = None;
    item.ocr_status = OcrStatus::Pending;
}

fn sync_transforms_and_invalidate(state: &AppState, modified: &[(PathBuf, PageTransform)]) {
    if modified.is_empty() {
        return;
    }
    let modified_set: HashSet<&PathBuf> = modified.iter().map(|(p, _)| p).collect();
    if let Ok(mut map) = state.transforms.lock() {
        for (path, tf) in modified {
            if tf.is_identity() {
                map.remove(path);
            } else {
                map.insert(path.clone(), *tf);
            }
        }
    }
    if let Ok(mut cache) = state.thumb_cache.lock() {
        cache.retain(|(p, _, _, _), _| !modified_set.contains(p));
    }
}

#[tauri::command]
fn rotate_page(
    state: State<'_, AppState>,
    path: String,
    delta_deg: i32,
) -> Result<Vec<PageItemDto>, String> {
    ensure_idle_for_transform(&state)?;
    if delta_deg % 90 != 0 {
        return Err("회전 각도는 90도 단위여야 합니다.".to_string());
    }
    let target = PathBuf::from(&path);
    let mut modified = Vec::new();
    let dtos = {
        let mut pages = state.pages.lock().unwrap();
        let item = pages
            .iter_mut()
            .find(|p| p.path == target)
            .ok_or_else(|| "현재 폴더 목록에 없는 파일입니다.".to_string())?;
        if delta_deg.rem_euclid(360) != 0 {
            item.rotation_deg = ((item.rotation_deg as i32 + delta_deg).rem_euclid(360)) as u16;
            if let Some(c) = item.crop_rect {
                item.crop_rect = normalize_crop_rect(rotate_norm_rect(c, delta_deg));
            }
            mark_page_transformed(item);
            modified.push((item.path.clone(), PageTransform::from_item(item)));
        }
        dto_list(&pages)
    };
    sync_transforms_and_invalidate(&state, &modified);
    if !modified.is_empty() {
        auto_save_state(&state);
    }
    Ok(dtos)
}

#[tauri::command]
fn set_fine_angle(
    state: State<'_, AppState>,
    paths: Vec<String>,
    angle_deg: f32,
) -> Result<Vec<PageItemDto>, String> {
    ensure_idle_for_transform(&state)?;
    if !angle_deg.is_finite() {
        return Err("유효하지 않은 각도입니다.".to_string());
    }
    let clamped = angle_deg.clamp(-45.0, 45.0);
    let rounded = (clamped * 10.0).round() / 10.0;
    let normalized = if rounded.abs() < 0.05 { 0.0 } else { rounded };

    let target_set: HashSet<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    if target_set.is_empty() {
        return Err("적용할 페이지가 없습니다.".to_string());
    }

    let mut modified = Vec::new();
    let dtos = {
        let mut pages = state.pages.lock().unwrap();
        for item in pages.iter_mut() {
            if target_set.contains(&item.path) {
                if (item.fine_angle_deg - normalized).abs() < 0.001 {
                    continue;
                }
                item.fine_angle_deg = normalized;
                mark_page_transformed(item);
                modified.push((item.path.clone(), PageTransform::from_item(item)));
            }
        }
        dto_list(&pages)
    };
    sync_transforms_and_invalidate(&state, &modified);
    if !modified.is_empty() {
        auto_save_state(&state);
    }
    Ok(dtos)
}

#[tauri::command]
fn set_crop_rect(
    state: State<'_, AppState>,
    paths: Vec<String>,
    crop_rect: Option<NormRect>,
) -> Result<Vec<PageItemDto>, String> {
    ensure_idle_for_transform(&state)?;
    let target_set: HashSet<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    if target_set.is_empty() {
        return Err("적용할 페이지가 없습니다.".to_string());
    }
    let normalized = crop_rect.and_then(normalize_crop_rect);
    let mut modified = Vec::new();
    let dtos = {
        let mut pages = state.pages.lock().unwrap();
        for item in pages.iter_mut() {
            if target_set.contains(&item.path) {
                if item.crop_rect == normalized {
                    continue;
                }
                item.crop_rect = normalized;
                mark_page_transformed(item);
                modified.push((item.path.clone(), PageTransform::from_item(item)));
            }
        }
        dto_list(&pages)
    };
    sync_transforms_and_invalidate(&state, &modified);
    if !modified.is_empty() {
        auto_save_state(&state);
    }
    Ok(dtos)
}

#[tauri::command]
fn reset_page_transforms(
    state: State<'_, AppState>,
    path: String,
) -> Result<Vec<PageItemDto>, String> {
    ensure_idle_for_transform(&state)?;
    let target = PathBuf::from(&path);
    let mut modified = Vec::new();
    let dtos = {
        let mut pages = state.pages.lock().unwrap();
        let item = pages
            .iter_mut()
            .find(|p| p.path == target)
            .ok_or_else(|| "현재 폴더 목록에 없는 파일입니다.".to_string())?;
        if item.rotation_deg != 0 || item.fine_angle_deg.abs() >= 0.001 || item.crop_rect.is_some() {
            item.rotation_deg = 0;
            item.fine_angle_deg = 0.0;
            item.crop_rect = None;
            mark_page_transformed(item);
            modified.push((item.path.clone(), PageTransform::from_item(item)));
        }
        dto_list(&pages)
    };
    sync_transforms_and_invalidate(&state, &modified);
    if !modified.is_empty() {
        auto_save_state(&state);
    }
    Ok(dtos)
}

#[tauri::command]
fn save_project_state(state: State<'_, AppState>) -> Result<String, String> {
    let dir = state.current_dir.lock().unwrap().clone();
    let mode = *state.sort_mode.lock().unwrap();
    let pages = state.pages.lock().unwrap().clone();
    let saved_path = project::save_project(&dir, mode, &pages)?;
    Ok(saved_path.display().to_string())
}

#[tauri::command]
fn start_pdf_export(
    app: AppHandle,
    state: State<'_, AppState>,
    output_path: String,
    settings: PdfExportSettings,
    engine: OcrEngineKind,
    lang_tag: Option<String>,
) -> Result<(), String> {
    if state.pdf_running.load(Ordering::Relaxed) {
        return Err("PDF 내보내기가 이미 진행 중입니다.".to_string());
    }
    let pages = state.pages.lock().unwrap().clone();
    if pages.is_empty() {
        return Err("내보낼 이미지가 없습니다.".to_string());
    }

    let raw_total_bytes: u64 = pages.iter().map(|p| p.file_size).sum();
    let cancel = Arc::new(AtomicBool::new(false));
    *state.pdf_cancel.lock().unwrap() = cancel.clone();
    state.pdf_running.store(true, Ordering::Relaxed);

    let state_ptr = state.inner() as *const AppState as usize;
    let out_buf = PathBuf::from(&output_path);

    thread::spawn(move || {
        // SAFETY: `AppState` is managed by Tauri for the entire lifetime of the application.
        let app_state = unsafe { &*(state_ptr as *const AppState) };
        ocr::init_thread_winrt();

        let res = pdf_export::export_pdf(
            &pages,
            &out_buf,
            &settings,
            engine,
            lang_tag.as_deref(),
            &cancel,
            |done, total, message| {
                let _ = app.emit(
                    "pdf-progress",
                    PdfProgressEvent {
                        done,
                        total,
                        message: message.to_string(),
                    },
                );
            },
        );

        app_state.pdf_running.store(false, Ordering::Relaxed);

        let evt = match res {
            Ok(bytes) => PdfFinishedEvent {
                output_path,
                ok: true,
                bytes,
                raw_total_bytes,
                error: None,
            },
            Err(err) => PdfFinishedEvent {
                output_path,
                ok: false,
                bytes: 0,
                raw_total_bytes,
                error: Some(err),
            },
        };
        let _ = app.emit("pdf-finished", evt);
    });

    Ok(())
}

#[tauri::command]
fn cancel_pdf_export(state: State<'_, AppState>) {
    state
        .pdf_cancel
        .lock()
        .unwrap()
        .store(true, Ordering::Relaxed);
}

#[tauri::command]
fn open_file_in_os(path: String) {
    let _ = Command::new("cmd")
        .args(["/C", "start", "", &path])
        .spawn();
}

#[tauri::command]
fn reveal_in_explorer(path: String) {
    let _ = Command::new("explorer")
        .arg(format!("/select,{}", path))
        .spawn();
}

#[tauri::command]
fn delete_page_file(state: State<'_, AppState>, path: String) -> Result<Vec<PageItemDto>, String> {
    if state.ocr_running.load(Ordering::Relaxed) || state.pdf_running.load(Ordering::Relaxed) {
        return Err("OCR 분석 또는 PDF 생성 중에는 파일을 삭제할 수 없습니다.".to_string());
    }
    let target = PathBuf::from(&path);
    {
        let pages = state.pages.lock().unwrap();
        if !pages.iter().any(|p| p.path == target) {
            return Err("현재 폴더 목록에 없는 파일입니다.".to_string());
        }
    }

    trash::delete(&target).map_err(|e| format!("파일 삭제 실패: {}", e))?;

    if let Ok(mut cache) = state.thumb_cache.lock() {
        cache.retain(|(p, _, _, _), _| p != &target);
    }
    if let Ok(mut transforms) = state.transforms.lock() {
        transforms.remove(&target);
    }

    let dtos = {
        let mut pages = state.pages.lock().unwrap();
        pages.retain(|p| p.path != target);
        dto_list(&pages)
    };
    auto_save_state(&state);
    Ok(dtos)
}

fn is_preview_query(query: Option<&str>) -> bool {
    let Some(q) = query else { return true };
    for pair in q.split('&') {
        if let Some((k, v)) = pair.split_once('=')
            && k == "max"
            && let Ok(n) = v.parse::<u32>()
        {
            return n > 400;
        }
    }
    true
}

pub fn run(initial_dir: Option<PathBuf>) {
    let state = AppState::new(initial_dir);
    let thumb_cache = state.thumb_cache.clone();
    let transforms = state.transforms.clone();
    let thumb_pool = Arc::new(
        rayon::ThreadPoolBuilder::new()
            .num_threads(6)
            .build()
            .expect("failed to build docimg thumb pool"),
    );
    let preview_pool = Arc::new(
        rayon::ThreadPoolBuilder::new()
            .num_threads(2)
            .build()
            .expect("failed to build docimg preview pool"),
    );

    tauri::Builder::default()
        .manage(state)
        .register_asynchronous_uri_scheme_protocol("docimg", move |_ctx, request, responder| {
            let cache = thumb_cache.clone();
            let tf = transforms.clone();
            let query = request.uri().query().map(str::to_string);
            let pool = if is_preview_query(query.as_deref()) {
                preview_pool.clone()
            } else {
                thumb_pool.clone()
            };
            pool.spawn(move || {
                let resp = handle_docimg_request(&cache, &tf, query.as_deref());
                responder.respond(resp);
            });
        })
        .invoke_handler(tauri::generate_handler![
            get_initial_state,
            list_subdirectories,
            load_directory,
            pick_folder,
            pick_save_pdf,
            start_ocr,
            cancel_ocr,
            set_sort_mode,
            set_manual_page,
            reorder_page,
            rotate_page,
            set_fine_angle,
            set_crop_rect,
            reset_page_transforms,
            save_project_state,
            start_pdf_export,
            cancel_pdf_export,
            open_file_in_os,
            reveal_in_explorer,
            delete_page_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running DocMorph Tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, RgbImage};

    #[test]
    fn docimg_handles_korean_folder_and_spaces() {
        let base = std::env::temp_dir().join(format!("doc_morph_kr_{}", std::process::id()));
        let dir = base.join("이주안내");
        fs::create_dir_all(&dir).unwrap();
        let img_path = dir.join("2026-12-05 15.25.27.jpg");

        let rgb = RgbImage::from_pixel(64, 96, image::Rgb([240, 240, 240]));
        let dyn_img = DynamicImage::ImageRgb8(rgb);
        let jpg_bytes = image_util::encode_jpeg_rgb(&dyn_img, 80).unwrap();
        fs::write(&img_path, &jpg_bytes).unwrap();

        let encoded: String = img_path
            .display()
            .to_string()
            .bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    (b as char).to_string()
                }
                _ => format!("%{:02X}", b),
            })
            .collect();

        let cache = Mutex::new(HashMap::new());
        let transforms = Mutex::new(HashMap::new());
        let resp_thumb =
            handle_docimg_request(&cache, &transforms, Some(&format!("path={}&max=320", encoded)));
        assert_eq!(resp_thumb.status().as_u16(), 200);
        assert!(!resp_thumb.body().is_empty());

        let resp_prev = handle_docimg_request(
            &cache,
            &transforms,
            Some(&format!("path={}&max=1400", encoded)),
        );
        assert_eq!(resp_prev.status().as_u16(), 200);
        assert_eq!(resp_prev.body(), &jpg_bytes);

        // Transformed path skips raw passthrough and serves rotated+cropped dimensions
        transforms.lock().unwrap().insert(
            img_path.clone(),
            PageTransform {
                rotation_deg: 90,
                fine_angle_deg: 0.0,
                crop_rect: Some(NormRect {
                    x: 0.0,
                    y: 0.0,
                    w: 0.5,
                    h: 0.5,
                }),
                edit_version: 1,
            },
        );
        let resp_tf = handle_docimg_request(
            &cache,
            &transforms,
            Some(&format!("path={}&max=1400&v=1", encoded)),
        );
        assert_eq!(resp_tf.status().as_u16(), 200);
        let decoded = image::load_from_memory(resp_tf.body()).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (48, 32));

        let resp_raw_rot = handle_docimg_request(
            &cache,
            &transforms,
            Some(&format!("path={}&max=1400&raw=1&v=1", encoded)),
        );
        assert_eq!(resp_raw_rot.status().as_u16(), 200);
        let decoded_raw = image::load_from_memory(resp_raw_rot.body()).unwrap();
        assert_eq!((decoded_raw.width(), decoded_raw.height()), (96, 64));

        let _ = fs::remove_dir_all(&base);
    }
}
