use doc_morph::image_util;
use doc_morph::models::{OcrEngineKind, OcrStatus, PageItem, PdfExportSettings, SortMode};
use doc_morph::ocr;
use doc_morph::page_number;
use doc_morph::pdf_export;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::AtomicBool;

fn generate_test_scanned_jpgs(dir: &Path) {
    fs::create_dir_all(dir).expect("create temp test dir");
    let script = format!(
        r#"
Add-Type -AssemblyName System.Drawing
$dir = '{dir}'

function New-ScanPage([string]$fileName, [string]$title, [string]$body, [string]$orgFooter, [int]$orgY, [string]$pageFooter) {{
    $bmp = New-Object System.Drawing.Bitmap(1240, 1754)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear([System.Drawing.Color]::White)
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAlias

    $titleFont = New-Object System.Drawing.Font('Malgun Gothic', 42, [System.Drawing.FontStyle]::Bold)
    $bodyFont = New-Object System.Drawing.Font('Malgun Gothic', 26, [System.Drawing.FontStyle]::Regular)
    $orgFont = New-Object System.Drawing.Font('Malgun Gothic', 28, [System.Drawing.FontStyle]::Bold)
    $footerFont = New-Object System.Drawing.Font('Malgun Gothic', 22, [System.Drawing.FontStyle]::Regular)
    $brush = [System.Drawing.Brushes]::Black

    $g.DrawString($title, $titleFont, $brush, 120, 180)
    $g.DrawString($body, $bodyFont, $brush, 120, 360)

    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    if ($orgFooter -ne '') {{
        $orgRect = New-Object System.Drawing.RectangleF(0, $orgY, 1240, 70)
        $g.DrawString($orgFooter, $orgFont, $brush, $orgRect, $sf)
    }}
    if ($pageFooter -ne '') {{
        $rect = New-Object System.Drawing.RectangleF(0, 1620, 1240, 80)
        $g.DrawString($pageFooter, $footerFont, $brush, $rect, $sf)
    }}
    $sf.Dispose()

    $titleFont.Dispose()
    $bodyFont.Dispose()
    $orgFont.Dispose()
    $footerFont.Dispose()
    $g.Dispose()

    $outPath = Join-Path $dir $fileName
    $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Jpeg)
    $bmp.Dispose()
}}

New-ScanPage '2026-12-05 15.25.01.jpg' '이주계획 및 신탁등기 안내' '안내문 표지입니다.' '무지개마을4단지 리모델링주택조합' 1580 ''
New-ScanPage '2026-12-05 15.25.02.jpg' '조합원 안내사항' '두 번째 본문 페이지 내용입니다. 서류 제출 기한을 확인하세요.' '무지개마을4단지 리모델링주택조합' 1520 '- 2 -'
New-ScanPage '2026-12-05 15.25.03.jpg' '무지개마을 리모델링' '첫 번째 본문 페이지 내용입니다. 이주기간 안내.' '' 0 '- 1 -'
New-ScanPage '2026-12-05 15.25.04.jpg' '별첨 서류 목록' '페이지 번호가 없는 부록 페이지입니다.' '' 0 ''
"#,
        dir = dir.display().to_string().replace('\'', "''")
    );

    let output = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .expect("run powershell to generate test jpgs");
    assert!(
        output.status.success(),
        "PowerShell test image generator failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
}

fn run_pipeline_for_engine(engine: OcrEngineKind) {
    let temp_dir = std::env::temp_dir().join(format!(
        "doc_morph_e2e_{:?}_{}",
        engine,
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&temp_dir);
    generate_test_scanned_jpgs(&temp_dir);

    let names = [
        "2026-12-05 15.25.01.jpg",
        "2026-12-05 15.25.02.jpg",
        "2026-12-05 15.25.03.jpg",
        "2026-12-05 15.25.04.jpg",
    ];

    let mut pages = Vec::new();
    let mut raw_total_bytes = 0u64;
    for name in names {
        let p: PathBuf = temp_dir.join(name);
        let meta = fs::metadata(&p).unwrap();
        raw_total_bytes += meta.len();
        let img = image_util::load_image_oriented(&p).unwrap();
        let (ocr_data, detected_page, page_num_bbox) =
            ocr::analyze_page_with_engine(&img, engine, Some("ko"), |_| {}).unwrap();
        pages.push(PageItem {
            path: p,
            file_name: name.to_string(),
            file_size: meta.len(),
            orig_width: img.width(),
            orig_height: img.height(),
            detected_page,
            manual_page: None,
            page_num_bbox,
            ocr_data: Some(ocr_data),
            ocr_status: OcrStatus::Done,
            rotation_deg: 0,
            fine_angle_deg: 0.0,
            crop_rect: None,
            edit_version: 0,
        });
    }

    let detected: Vec<Option<u32>> = pages.iter().map(|p| p.detected_page).collect();
    let debug_lines: Vec<Vec<(String, f32, f32)>> = pages
        .iter()
        .map(|p| {
            p.ocr_data
                .as_ref()
                .map(|o| {
                    o.lines
                        .iter()
                        .map(|l| (l.text.clone(), l.bbox.y, l.bbox.h))
                        .collect()
                })
                .unwrap_or_default()
        })
        .collect();
    assert_eq!(
        detected,
        vec![None, Some(2), Some(1), None],
        "[{:?}] Expected detected pages [None, Some(2), Some(1), None], got {:?}, lines: {:?}",
        engine,
        detected,
        debug_lines
    );

    page_number::sort_pages(&mut pages, SortMode::PageNumberKeepUnnumberedPos);
    let sorted_names: Vec<&str> = pages.iter().map(|p| p.file_name.as_str()).collect();
    assert_eq!(
        sorted_names,
        vec![
            "2026-12-05 15.25.01.jpg",
            "2026-12-05 15.25.03.jpg",
            "2026-12-05 15.25.02.jpg",
            "2026-12-05 15.25.04.jpg",
        ]
    );

    let pdf_path = temp_dir.join("output.pdf");
    let cancel = AtomicBool::new(false);
    let settings = PdfExportSettings {
        resize_enabled: true,
        max_long_edge: 1200,
        jpeg_quality: 75,
        embed_ocr_text: true,
    };

    let pdf_size =
        pdf_export::export_pdf(&pages, &pdf_path, &settings, engine, Some("ko"), &cancel, |_, _, _| {})
            .expect("export pdf");
    assert!(pdf_path.exists());
    assert!(pdf_size > 0);
    assert!(raw_total_bytes > 0);

    let extracted = pdf_extract::extract_text(&pdf_path).expect("extract text from pdf");
    assert!(
        extracted.contains("이주계획") || extracted.contains("신탁등기"),
        "[{:?}] Extracted PDF text missing Korean cover text: {}",
        engine,
        extracted
    );
    assert!(
        extracted.contains("조합원"),
        "[{:?}] Extracted PDF text missing '조합원': {}",
        engine,
        extracted
    );
    assert!(
        extracted.contains("무지개마을"),
        "[{:?}] Extracted PDF text missing '무지개마을': {}",
        engine,
        extracted
    );
    if engine == OcrEngineKind::PaddleOcr {
        assert!(
            extracted.contains("별첨"),
            "[PaddleOcr] Expected accurate recognition of '별첨' (not '별점'): {}",
            extracted
        );
    }

    let _ = fs::remove_dir_all(&temp_dir);
}

#[test]
fn end_to_end_paddle_ocr_sort_and_searchable_pdf() {
    run_pipeline_for_engine(OcrEngineKind::PaddleOcr);
}

#[test]
fn end_to_end_windows_ocr_sort_and_searchable_pdf() {
    run_pipeline_for_engine(OcrEngineKind::WindowsOcr);
}
