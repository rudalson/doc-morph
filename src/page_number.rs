use crate::models::{NormRect, OcrLine, PageItem, PagePlacement, SortMode};
use regex::Regex;
use std::cmp::Ordering;
use std::path::Path;
use std::sync::OnceLock;

struct Candidate {
    page: u32,
    tier: u8,
    y_center: f32,
    x_dist_center: f32,
    bbox: NormRect,
}

struct Patterns {
    date: Regex,
    phone: Regex,
    dash_wrapped: Regex,
    dash_one_ocr_typo: Regex,
    fraction: Regex,
    labeled: Regex,
    bracketed: Regex,
    bare_digits: Regex,
    trailing_dash_wrapped: Regex,
    trailing_fraction: Regex,
    trailing_labeled: Regex,
    trailing_bracketed: Regex,
}

fn patterns() -> &'static Patterns {
    static PATTERNS: OnceLock<Patterns> = OnceLock::new();
    PATTERNS.get_or_init(|| Patterns {
        date: Regex::new(r"(?x)(?:19|20)\d{2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{1,2}").unwrap(),
        phone: Regex::new(r"0\d{1,2}\s*[-–—]\s*\d{3,4}\s*[-–—]\s*\d{4}").unwrap(),
        dash_wrapped: Regex::new(r"^[-–—~·•_=]+\s*(\d{1,4})\s*[-–—~·•_=]+$").unwrap(),
        dash_one_ocr_typo: Regex::new(r"^[-–—~·•]\s*[Il|]\s*[-–—~·•]$").unwrap(),
        fraction: Regex::new(r"^(\d{1,4})\s*/\s*(\d{1,4})$").unwrap(),
        labeled: Regex::new(r"(?i)^(?:제\s*(\d{1,4})\s*(?:쪽|페이지)|(\d{1,4})\s*(?:쪽|페이지)|(?:page|p\.?)\s*(\d{1,4}))$").unwrap(),
        bracketed: Regex::new(r"^[\[\(<【「]\s*(\d{1,4})\s*[\]\)>】」]$").unwrap(),
        bare_digits: Regex::new(r"^[-–—.\s]*(\d{1,4})[-–—.\s]*$").unwrap(),
        trailing_dash_wrapped: Regex::new(r"[-–—~·•_=]+\s*(\d{1,4})\s*[-–—~·•_=]+$").unwrap(),
        trailing_fraction: Regex::new(r"(?:^|\s)(\d{1,4})\s*/\s*(\d{1,4})$").unwrap(),
        trailing_labeled: Regex::new(r"(?i)(?:제\s*(\d{1,4})\s*(?:쪽|페이지)|(\d{1,4})\s*(?:쪽|페이지)|(?:page|p\.?)\s*(\d{1,4}))$").unwrap(),
        trailing_bracketed: Regex::new(r"[\[\(<【「]\s*(\d{1,4})\s*[\]\)>】」]$").unwrap(),
    })
}

fn is_valid_page_num(n: u32, allow_year_like: bool) -> bool {
    if n == 0 || n > 9999 {
        return false;
    }
    if !allow_year_like && (1900..=2100).contains(&n) {
        return false;
    }
    true
}

fn match_text_candidate(text: &str, y_center: f32, min_y_center: f32) -> Option<(u32, u8)> {
    let p = patterns();
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    if p.date.is_match(trimmed) || p.phone.is_match(trimmed) {
        return None;
    }

    // Tier 3: explicit decorated or labeled page numbers
    if let Some(cap) = p.dash_wrapped.captures(trimmed)
        && let Ok(n) = cap[1].parse::<u32>()
        && is_valid_page_num(n, true)
    {
        return Some((n, 3));
    }
    if p.dash_one_ocr_typo.is_match(trimmed) {
        return Some((1, 3));
    }
    if let Some(cap) = p.fraction.captures(trimmed)
        && let (Ok(first), Ok(second)) = (cap[1].parse::<u32>(), cap[2].parse::<u32>())
        && first >= 1
        && first <= second
        && second <= 9999
    {
        return Some((first, 3));
    }
    if let Some(cap) = p.labeled.captures(trimmed) {
        let num_str = cap.get(1).or(cap.get(2)).or(cap.get(3)).map(|m| m.as_str());
        if let Some(s) = num_str
            && let Ok(n) = s.parse::<u32>()
            && is_valid_page_num(n, true)
        {
            return Some((n, 3));
        }
    }
    if let Some(cap) = p.bracketed.captures(trimmed)
        && let Ok(n) = cap[1].parse::<u32>()
        && is_valid_page_num(n, true)
    {
        return Some((n, 3));
    }

    // Trailing Tier 3 token on a composite footer line (e.g. "무지개마을   - 3 -")
    if let Some(cap) = p.trailing_dash_wrapped.captures(trimmed)
        && let Ok(n) = cap[1].parse::<u32>()
        && is_valid_page_num(n, true)
    {
        return Some((n, 3));
    }
    if let Some(cap) = p.trailing_fraction.captures(trimmed)
        && let (Ok(first), Ok(second)) = (cap[1].parse::<u32>(), cap[2].parse::<u32>())
        && first >= 1
        && first <= second
        && second <= 9999
    {
        return Some((first, 3));
    }
    if let Some(cap) = p.trailing_labeled.captures(trimmed) {
        let num_str = cap.get(1).or(cap.get(2)).or(cap.get(3)).map(|m| m.as_str());
        if let Some(s) = num_str
            && let Ok(n) = s.parse::<u32>()
            && is_valid_page_num(n, true)
        {
            return Some((n, 3));
        }
    }
    if let Some(cap) = p.trailing_bracketed.captures(trimmed)
        && let Ok(n) = cap[1].parse::<u32>()
        && is_valid_page_num(n, true)
    {
        return Some((n, 3));
    }

    // Tier 2: bare standalone number in the bottom-most region
    if (min_y_center == 0.0 || y_center >= 0.87)
        && let Some(cap) = p.bare_digits.captures(trimmed)
        && let Ok(n) = cap[1].parse::<u32>()
        && is_valid_page_num(n, false)
    {
        return Some((n, 2));
    }

    None
}

/// Extracts the most likely footer page number from OCR lines whose vertical center is `>= min_y_center`.
pub fn extract_page_number_from_lines(lines: &[OcrLine], min_y_center: f32) -> Option<(u32, NormRect)> {
    let mut best: Option<Candidate> = None;

    for line in lines {
        let yc = line.bbox.y_center();
        if yc < min_y_center {
            continue;
        }
        // Ignore overly tall multi-line or giant decorative regions
        if line.bbox.h > 0.12 && min_y_center > 0.0 {
            continue;
        }

        if let Some((page, tier)) = match_text_candidate(&line.text, yc, min_y_center) {
            let cand = Candidate {
                page,
                tier,
                y_center: yc,
                x_dist_center: (line.bbox.x_center() - 0.5).abs(),
                bbox: line.bbox,
            };
            let replace = match &best {
                None => true,
                Some(b) => {
                    cand.tier > b.tier
                        || (cand.tier == b.tier && cand.y_center > b.y_center + 0.005)
                        || (cand.tier == b.tier
                            && (cand.y_center - b.y_center).abs() <= 0.005
                            && cand.x_dist_center < b.x_dist_center)
                }
            };
            if replace {
                best = Some(cand);
            }
        }
    }

    best.map(|c| (c.page, c.bbox))
}

/// Case-insensitive natural string comparison (numeric runs compared numerically).
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut ia = a.chars().peekable();
    let mut ib = b.chars().peekable();

    loop {
        match (ia.peek(), ib.peek()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(&ca), Some(&cb)) => {
                if ca.is_ascii_digit() && cb.is_ascii_digit() {
                    let mut na = String::new();
                    while let Some(&c) = ia.peek()
                        && c.is_ascii_digit()
                    {
                        na.push(c);
                        ia.next();
                    }
                    let mut nb = String::new();
                    while let Some(&c) = ib.peek()
                        && c.is_ascii_digit()
                    {
                        nb.push(c);
                        ib.next();
                    }
                    let va = na.trim_start_matches('0');
                    let vb = nb.trim_start_matches('0');
                    let ord = va
                        .len()
                        .cmp(&vb.len())
                        .then_with(|| va.cmp(vb))
                        .then_with(|| na.len().cmp(&nb.len()));
                    if ord != Ordering::Equal {
                        return ord;
                    }
                } else {
                    let la = ca.to_lowercase();
                    let lb = cb.to_lowercase();
                    let ord = la.cmp(lb);
                    ia.next();
                    ib.next();
                    if ord != Ordering::Equal {
                        return ord;
                    }
                }
            }
        }
    }
}

/// Sorts pages in-place according to the selected `SortMode`.
pub fn sort_pages(items: &mut [PageItem], mode: SortMode) {
    match mode {
        SortMode::ManualOrder => {}
        SortMode::FileNameNatural => items.sort_by(|a, b| natural_cmp(&a.file_name, &b.file_name)),
        SortMode::PageNumberKeepUnnumberedPos => {
            // Establish the filename-order slots before moving numbered pages.
            items.sort_by(|a, b| natural_cmp(&a.file_name, &b.file_name));
            let numbered_slots: Vec<usize> = items
                .iter()
                .enumerate()
                .filter_map(|(idx, item)| item.effective_page().map(|_| idx))
                .collect();

            let mut numbered_items: Vec<PageItem> = numbered_slots
                .iter()
                .map(|&idx| items[idx].clone())
                .collect();

            numbered_items.sort_by(|a, b| {
                a.effective_page()
                    .unwrap()
                    .cmp(&b.effective_page().unwrap())
                    .then_with(|| natural_cmp(&a.file_name, &b.file_name))
            });

            for (slot, item) in numbered_slots.into_iter().zip(numbered_items) {
                items[slot] = item;
            }
        }
        SortMode::PageNumberUnnumberedFirst => {
            items.sort_by(|a, b| match (a.effective_page(), b.effective_page()) {
                (None, None) => natural_cmp(&a.file_name, &b.file_name),
                (None, Some(_)) => Ordering::Less,
                (Some(_), None) => Ordering::Greater,
                (Some(pa), Some(pb)) => pa
                    .cmp(&pb)
                    .then_with(|| natural_cmp(&a.file_name, &b.file_name)),
            });
        }
        SortMode::PageNumberUnnumberedLast => {
            items.sort_by(|a, b| match (a.effective_page(), b.effective_page()) {
                (None, None) => natural_cmp(&a.file_name, &b.file_name),
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(pa), Some(pb)) => pa
                    .cmp(&pb)
                    .then_with(|| natural_cmp(&a.file_name, &b.file_name)),
            });
        }
    }
}

pub fn move_page_relative(
    items: &mut [PageItem],
    source: &Path,
    target: &Path,
    placement: PagePlacement,
) -> Result<bool, String> {
    let find_index = |path: &Path| items.iter().position(|item| item.path == path);
    let from = find_index(source).ok_or("이동할 페이지를 현재 폴더에서 찾을 수 없습니다.")?;
    let target =
        find_index(target).ok_or("놓을 위치의 페이지를 현재 폴더에서 찾을 수 없습니다.")?;
    let insertion_slot = target + usize::from(matches!(placement, PagePlacement::After));
    let to = insertion_slot - usize::from(from < insertion_slot);

    match from.cmp(&to) {
        Ordering::Less => items[from..=to].rotate_left(1),
        Ordering::Greater => items[to..=from].rotate_right(1),
        Ordering::Equal => return Ok(false),
    }

    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::OcrStatus;
    use std::path::PathBuf;

    fn make_line(text: &str, x: f32, y: f32, w: f32, h: f32) -> OcrLine {
        OcrLine {
            text: text.to_string(),
            words: vec![],
            bbox: NormRect { x, y, w, h },
        }
    }

    fn make_item(name: &str, page: Option<u32>) -> PageItem {
        PageItem {
            path: PathBuf::from(name),
            file_name: name.to_string(),
            file_size: 100,
            orig_width: 2480,
            orig_height: 3507,
            detected_page: page,
            manual_page: None,
            page_num_bbox: None,
            ocr_data: None,
            ocr_status: OcrStatus::Done,
            rotation_deg: 0,
            fine_angle_deg: 0.0,
            crop_rect: None,
            edit_version: 0,
        }
    }

    #[test]
    fn extracts_dash_wrapped_and_labeled_page_numbers() {
        let lines = vec![
            make_line("2026-12-05", 0.1, 0.90, 0.2, 0.02),
            make_line("- 3 -", 0.45, 0.94, 0.1, 0.02),
        ];
        let res = extract_page_number_from_lines(&lines, 0.84).unwrap();
        assert_eq!(res.0, 3);

        let lines2 = vec![make_line("12 / 47", 0.45, 0.92, 0.1, 0.02)];
        assert_eq!(extract_page_number_from_lines(&lines2, 0.84).unwrap().0, 12);

        let lines3 = vec![make_line("Page 7", 0.45, 0.92, 0.1, 0.02)];
        assert_eq!(extract_page_number_from_lines(&lines3, 0.84).unwrap().0, 7);

        let lines4 = vec![make_line("제 15 쪽", 0.45, 0.92, 0.1, 0.02)];
        assert_eq!(extract_page_number_from_lines(&lines4, 0.84).unwrap().0, 15);
    }

    #[test]
    fn rejects_phone_dates_and_years() {
        let lines = vec![
            make_line("02-1234-5678", 0.4, 0.93, 0.2, 0.02),
            make_line("2026.12.05", 0.4, 0.95, 0.2, 0.02),
            make_line("2026", 0.48, 0.96, 0.05, 0.02),
        ];
        assert!(extract_page_number_from_lines(&lines, 0.84).is_none());
    }

    #[test]
    fn keeps_unnumbered_positions_when_sorting() {
        let mut items = vec![
            make_item("01_cover.jpg", None),
            make_item("02_body.jpg", Some(3)),
            make_item("03_body.jpg", Some(1)),
            make_item("04_insert.jpg", None),
            make_item("05_body.jpg", Some(2)),
            make_item("06_back.jpg", None),
        ];
        sort_pages(&mut items, SortMode::PageNumberKeepUnnumberedPos);
        let names: Vec<&str> = items.iter().map(|i| i.file_name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "01_cover.jpg",
                "03_body.jpg",
                "05_body.jpg",
                "04_insert.jpg",
                "02_body.jpg",
                "06_back.jpg",
            ]
        );
    }

    #[test]
    fn unnumbered_first_and_last_sort_modes() {
        let mut items = vec![
            make_item("a.jpg", Some(2)),
            make_item("b.jpg", None),
            make_item("c.jpg", Some(1)),
        ];
        sort_pages(&mut items, SortMode::PageNumberUnnumberedFirst);
        assert_eq!(
            items.iter().map(|i| i.file_name.as_str()).collect::<Vec<_>>(),
            vec!["b.jpg", "c.jpg", "a.jpg"]
        );

        sort_pages(&mut items, SortMode::PageNumberUnnumberedLast);
        assert_eq!(
            items.iter().map(|i| i.file_name.as_str()).collect::<Vec<_>>(),
            vec!["c.jpg", "a.jpg", "b.jpg"]
        );
    }

    #[test]
    fn natural_cmp_orders_numbers_properly() {
        let mut names = vec!["scan_10.jpg", "scan_2.jpg", "scan_1.jpg"];
        names.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(names, vec!["scan_1.jpg", "scan_2.jpg", "scan_10.jpg"]);
    }

    #[test]
    fn moves_pages_before_and_after_targets_and_preserves_manual_order() {
        let mut items = [
            make_item("a.jpg", Some(1)),
            make_item("b.jpg", None),
            make_item("c.jpg", Some(3)),
            make_item("d.jpg", Some(4)),
        ];
        let a = Path::new("a.jpg");
        let b = Path::new("b.jpg");
        let d = Path::new("d.jpg");

        assert!(move_page_relative(&mut items, b, d, PagePlacement::After).unwrap());
        assert_eq!(items[3].path.as_path(), b);
        assert!(move_page_relative(&mut items, d, a, PagePlacement::Before).unwrap());
        assert!(!move_page_relative(&mut items, a, d, PagePlacement::After).unwrap());
        assert!(
            move_page_relative(
                &mut items,
                b,
                Path::new("missing.jpg"),
                PagePlacement::Before
            )
            .is_err()
        );

        items[3].detected_page = Some(2);
        sort_pages(&mut items, SortMode::ManualOrder);
        assert_eq!(
            items.map(|item| item.file_name),
            ["d.jpg", "a.jpg", "c.jpg", "b.jpg"]
        );
    }
}
