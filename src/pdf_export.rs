use crate::image_util;
use crate::models::{OcrEngineKind, PageItem, PageOcrData, PdfExportSettings};
use crate::ocr;
use flate2::Compression;
use flate2::write::ZlibEncoder;
use pdf_writer::types::{CidFontType, FontFlags, SystemInfo, TextRenderingMode};
use pdf_writer::{Content, Filter, Finish, Name, Pdf, Ref, Str};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use subsetter::GlyphRemapper;
use ttf_parser::Face;

fn compress_zlib(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(data)
        .map_err(|e| format!("Zlib write error: {}", e))?;
    encoder
        .finish()
        .map_err(|e| format!("Zlib finish error: {}", e))
}

fn find_system_ttf() -> Result<Vec<u8>, String> {
    let candidates = [
        r"C:\Windows\Fonts\malgun.ttf",
        r"C:\Windows\Fonts\gulim.ttc",
        r"C:\Windows\Fonts\arial.ttf",
    ];
    for path in candidates {
        if Path::new(path).exists() {
            return fs::read(path).map_err(|e| format!("Failed to read font {}: {}", path, e));
        }
    }
    Err("No suitable TrueType font found in C:\\Windows\\Fonts".to_string())
}

struct EmbeddedFontInfo {
    subset_ttf: Vec<u8>,
    char_to_new_gid: BTreeMap<char, u16>,
    widths_by_new_gid: Vec<(u16, f32)>,
    to_unicode_cmap: Vec<u8>,
    ascent: f32,
    descent: f32,
    cap_height: f32,
    bbox: [f32; 4],
}

fn build_to_unicode_cmap(gid_to_char: &BTreeMap<u16, char>) -> Vec<u8> {
    let mut s = String::new();
    s.push_str("/CIDInit /ProcSet findresource begin\n");
    s.push_str("12 dict begin\n");
    s.push_str("begincmap\n");
    s.push_str("/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n");
    s.push_str("/CMapName /Adobe-Identity-UCS def\n");
    s.push_str("/CMapType 2 def\n");
    s.push_str("1 begincodespacerange\n");
    s.push_str("<0000> <FFFF>\n");
    s.push_str("endcodespacerange\n");

    let entries: Vec<(u16, char)> = gid_to_char.iter().map(|(&g, &c)| (g, c)).collect();
    for chunk in entries.chunks(100) {
        let _ = writeln!(s, "{} beginbfchar", chunk.len());
        for &(gid, ch) in chunk {
            let mut utf16 = [0u16; 2];
            let encoded = ch.encode_utf16(&mut utf16);
            let mut hex = String::new();
            for code_unit in encoded {
                let _ = write!(hex, "{:04X}", code_unit);
            }
            let _ = writeln!(s, "<{:04X}> <{}>", gid, hex);
        }
        s.push_str("endbfchar\n");
    }

    s.push_str("endcmap\n");
    s.push_str("CMapName currentdict /CMap defineresource pop\n");
    s.push_str("end\n");
    s.push_str("end\n");
    s.into_bytes()
}

fn prepare_embedded_font(font_bytes: &[u8], ocr_pages: &[Option<PageOcrData>]) -> Result<EmbeddedFontInfo, String> {
    let face = Face::parse(font_bytes, 0)
        .map_err(|e| format!("Failed to parse TrueType font: {:?}", e))?;
    let units_per_em = face.units_per_em() as f32;
    let scale = 1000.0 / units_per_em;

    let mut unique_chars = BTreeSet::new();
    unique_chars.insert(' ');
    for page_ocr in ocr_pages.iter().flatten() {
        for line in &page_ocr.lines {
            for word in &line.words {
                for ch in word.text.chars() {
                    unique_chars.insert(ch);
                }
            }
        }
    }

    let mut remapper = GlyphRemapper::new();
    remapper.remap(0); // Always preserve .notdef GID 0

    let mut char_to_old_gid = BTreeMap::new();
    for ch in unique_chars {
        if let Some(gid) = face.glyph_index(ch) {
            remapper.remap(gid.0);
            char_to_old_gid.insert(ch, gid.0);
        }
    }

    let subset_ttf = subsetter::subset(font_bytes, 0, &remapper)
        .map_err(|e| format!("Font subsetting failed: {:?}", e))?;

    let mut char_to_new_gid = BTreeMap::new();
    let mut gid_to_char = BTreeMap::new();
    let mut new_gid_to_old_gid = BTreeMap::new();

    for (ch, old_gid) in char_to_old_gid {
        if let Some(new_gid) = remapper.get(old_gid) {
            char_to_new_gid.insert(ch, new_gid);
            gid_to_char.entry(new_gid).or_insert(ch);
            new_gid_to_old_gid.insert(new_gid, old_gid);
        }
    }

    let mut widths_by_new_gid = Vec::with_capacity(new_gid_to_old_gid.len() + 1);
    let zero_adv = face
        .glyph_hor_advance(ttf_parser::GlyphId(0))
        .unwrap_or(500) as f32
        * scale;
    widths_by_new_gid.push((0u16, zero_adv));

    for (new_gid, old_gid) in new_gid_to_old_gid {
        if new_gid == 0 {
            continue;
        }
        let adv = face
            .glyph_hor_advance(ttf_parser::GlyphId(old_gid))
            .unwrap_or(500) as f32
            * scale;
        widths_by_new_gid.push((new_gid, adv));
    }

    let to_unicode_cmap = build_to_unicode_cmap(&gid_to_char);
    let global_bbox = face.global_bounding_box();

    Ok(EmbeddedFontInfo {
        subset_ttf,
        char_to_new_gid,
        widths_by_new_gid,
        to_unicode_cmap,
        ascent: face.ascender() as f32 * scale,
        descent: face.descender() as f32 * scale,
        cap_height: face.capital_height().unwrap_or(face.ascender()) as f32 * scale,
        bbox: [
            global_bbox.x_min as f32 * scale,
            global_bbox.y_min as f32 * scale,
            global_bbox.x_max as f32 * scale,
            global_bbox.y_max as f32 * scale,
        ],
    })
}

fn encode_utf16_be_gids(gids: &[u16]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(gids.len() * 2);
    for &gid in gids {
        bytes.extend_from_slice(&gid.to_be_bytes());
    }
    bytes
}

/// Exports `pages` into a size-optimized, OCR-searchable PDF at `output_path` and returns the output file size in bytes.
pub fn export_pdf<F>(
    pages: &[PageItem],
    output_path: &Path,
    settings: &PdfExportSettings,
    engine: OcrEngineKind,
    lang_tag: Option<&str>,
    cancel: &AtomicBool,
    on_progress: F,
) -> Result<u64, String>
where
    F: Fn(usize, usize, &str),
{
    if pages.is_empty() {
        return Err("내보낼 이미지가 없습니다.".to_string());
    }

    let total = pages.len();
    let mut prepared_images: Vec<(Vec<u8>, u32, u32)> = Vec::with_capacity(total);
    let mut resolved_ocr: Vec<Option<PageOcrData>> = Vec::with_capacity(total);

    for (idx, page) in pages.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err("사용자에 의해 취소되었습니다.".to_string());
        }
        on_progress(idx, total, &format!("이미지 및 OCR 처리 중: {}", page.file_name));

        let img = image_util::load_page_image(
            &page.path,
            page.rotation_deg,
            page.fine_angle_deg,
            page.crop_rect,
        )?;

        let ocr_data = if settings.embed_ocr_text {
            if let Some(existing) = &page.ocr_data {
                Some(existing.clone())
            } else {
                Some(ocr::run_ocr_with_engine(&img, engine, lang_tag, |_| {})?)
            }
        } else {
            None
        };

        let resized = if settings.resize_enabled {
            image_util::resize_if_needed(&img, settings.max_long_edge)
        } else {
            img
        };
        let w = resized.width();
        let h = resized.height();
        let jpeg_bytes = image_util::encode_jpeg_rgb(&resized, settings.jpeg_quality)?;

        prepared_images.push((jpeg_bytes, w, h));
        resolved_ocr.push(ocr_data);
    }

    if cancel.load(Ordering::Relaxed) {
        return Err("사용자에 의해 취소되었습니다.".to_string());
    }
    on_progress(total, total, "PDF 문서 조립 중...");

    let mut pdf = Pdf::new();
    let mut next_id = 1i32;
    let mut alloc_ref = || {
        let r = Ref::new(next_id);
        next_id += 1;
        r
    };

    let catalog_id = alloc_ref();
    let page_tree_id = alloc_ref();

    let has_any_ocr_words = settings.embed_ocr_text
        && resolved_ocr
            .iter()
            .flatten()
            .any(|o| o.lines.iter().any(|l| !l.words.is_empty()));

    let mut font_info_opt: Option<EmbeddedFontInfo> = None;
    let mut type0_font_id = None;

    if has_any_ocr_words {
        let font_bytes = find_system_ttf()?;
        let info = prepare_embedded_font(&font_bytes, &resolved_ocr)?;

        let t0_id = alloc_ref();
        let cid_id = alloc_ref();
        let desc_id = alloc_ref();
        let font_file_id = alloc_ref();
        let cmap_id = alloc_ref();

        let uncompressed_len = info.subset_ttf.len();
        let compressed_font = compress_zlib(&info.subset_ttf)?;
        let mut font_stream = pdf.stream(font_file_id, &compressed_font);
        font_stream.filter(Filter::FlateDecode);
        font_stream.pair(Name(b"Length1"), uncompressed_len as i32);
        font_stream.finish();

        let compressed_cmap = compress_zlib(&info.to_unicode_cmap)?;
        let mut cmap_stream = pdf.stream(cmap_id, &compressed_cmap);
        cmap_stream.filter(Filter::FlateDecode);
        cmap_stream.finish();

        let mut desc = pdf.font_descriptor(desc_id);
        desc.name(Name(b"DocMorphOCR"));
        desc.flags(FontFlags::SYMBOLIC);
        desc.bbox(pdf_writer::Rect::new(
            info.bbox[0],
            info.bbox[1],
            info.bbox[2],
            info.bbox[3],
        ));
        desc.italic_angle(0.0);
        desc.ascent(info.ascent);
        desc.descent(info.descent);
        desc.cap_height(info.cap_height);
        desc.stem_v(80.0);
        desc.font_file2(font_file_id);
        desc.finish();

        let mut cid = pdf.cid_font(cid_id);
        cid.subtype(CidFontType::Type2);
        cid.base_font(Name(b"DocMorphOCR"));
        cid.system_info(SystemInfo {
            registry: Str(b"Adobe"),
            ordering: Str(b"Identity"),
            supplement: 0,
        });
        cid.font_descriptor(desc_id);
        cid.default_width(500.0);
        cid.cid_to_gid_map_predefined(Name(b"Identity"));
        let mut widths = cid.widths();
        for &(gid, width) in &info.widths_by_new_gid {
            widths.consecutive(gid, [width]);
        }
        widths.finish();
        cid.finish();

        let mut type0 = pdf.type0_font(t0_id);
        type0.base_font(Name(b"DocMorphOCR"));
        type0.encoding_predefined(Name(b"Identity-H"));
        type0.descendant_font(cid_id);
        type0.to_unicode(cmap_id);
        type0.finish();

        type0_font_id = Some(t0_id);
        font_info_opt = Some(info);
    }

    let mut page_ids = Vec::with_capacity(total);
    let width_lookup: BTreeMap<u16, f32> = font_info_opt
        .as_ref()
        .map(|f| f.widths_by_new_gid.iter().copied().collect())
        .unwrap_or_default();

    for idx in 0..total {
        let (ref jpeg_bytes, img_w, img_h) = prepared_images[idx];
        let page_id = alloc_ref();
        let content_id = alloc_ref();
        let image_id = alloc_ref();
        page_ids.push(page_id);

        // Preserve original aspect ratio using A4 short/long reference (595.28 pt)
        let (page_w, page_h) = if img_h >= img_w {
            let pw = 595.28f32;
            let ph = pw * (img_h as f32 / img_w as f32);
            (pw, ph)
        } else {
            let ph = 595.28f32;
            let pw = ph * (img_w as f32 / img_h as f32);
            (pw, ph)
        };

        let mut img_xobj = pdf.image_xobject(image_id, jpeg_bytes);
        img_xobj.filter(Filter::DctDecode);
        img_xobj.width(img_w as i32);
        img_xobj.height(img_h as i32);
        img_xobj.color_space().device_rgb();
        img_xobj.bits_per_component(8);
        img_xobj.finish();

        let mut content = Content::new();
        // Draw page image covering full media box
        content.save_state();
        content.transform([page_w, 0.0, 0.0, page_h, 0.0, 0.0]);
        content.x_object(Name(b"Im0"));
        content.restore_state();

        if let (Some(font_info), Some(ocr_data)) = (&font_info_opt, &resolved_ocr[idx]) {
            let space_gid = font_info.char_to_new_gid.get(&' ').copied();
            content.begin_text();
            content.set_text_rendering_mode(TextRenderingMode::Invisible);

            for line in &ocr_data.lines {
                let word_count = line.words.len();
                for (w_idx, word) in line.words.iter().enumerate() {
                    let mut gids: Vec<u16> = word
                        .text
                        .chars()
                        .filter_map(|c| font_info.char_to_new_gid.get(&c).copied())
                        .collect();
                    if gids.is_empty() {
                        continue;
                    }
                    if w_idx + 1 < word_count
                        && let Some(sp) = space_gid
                    {
                        gids.push(sp);
                    }

                    let font_size = (word.bbox.h * page_h).clamp(4.0, 200.0);
                    let natural_units: f32 = gids
                        .iter()
                        .map(|g| width_lookup.get(g).copied().unwrap_or(500.0))
                        .sum();
                    let natural_pts = (natural_units / 1000.0) * font_size;
                    let target_w = (word.bbox.w * page_w).max(1.0);
                    let h_scale = if natural_pts > 0.01 {
                        ((target_w / natural_pts) * 100.0).clamp(10.0, 500.0)
                    } else {
                        100.0
                    };

                    let pdf_x = word.bbox.x * page_w;
                    let pdf_y = page_h - (word.bbox.y + word.bbox.h) * page_h + 0.15 * font_size;

                    content.set_font(Name(b"F0"), font_size);
                    content.set_horizontal_scaling(h_scale);
                    content.set_text_matrix([1.0, 0.0, 0.0, 1.0, pdf_x, pdf_y]);
                    let encoded = encode_utf16_be_gids(&gids);
                    content.show(Str(&encoded));
                }
            }

            content.end_text();
        }

        let content_bytes = compress_zlib(&content.finish())?;
        let mut content_stream = pdf.stream(content_id, &content_bytes);
        content_stream.filter(Filter::FlateDecode);
        content_stream.finish();

        let mut page = pdf.page(page_id);
        page.parent(page_tree_id);
        page.media_box(pdf_writer::Rect::new(0.0, 0.0, page_w, page_h));
        page.contents(content_id);
        let mut resources = page.resources();
        resources.x_objects().pair(Name(b"Im0"), image_id);
        if let Some(t0_id) = type0_font_id {
            resources.fonts().pair(Name(b"F0"), t0_id);
        }
        resources.finish();
        page.finish();
    }

    let mut catalog = pdf.catalog(catalog_id);
    catalog.pages(page_tree_id);
    catalog.finish();

    let mut pages_tree = pdf.pages(page_tree_id);
    pages_tree.count(page_ids.len() as i32);
    pages_tree.kids(page_ids);
    pages_tree.finish();

    let final_bytes = pdf.finish();
    fs::write(output_path, &final_bytes)
        .map_err(|e| format!("PDF 저장 실패 ({}): {}", output_path.display(), e))?;
    Ok(final_bytes.len() as u64)
}
