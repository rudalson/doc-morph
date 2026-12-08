export interface NormRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OcrWord {
  text: string;
  bbox: NormRect;
}

export interface OcrLine {
  text: string;
  words: OcrWord[];
  bbox: NormRect;
}

export interface PageOcrData {
  full_text: string;
  lines: OcrLine[];
}

export type OcrStatus =
  | "Pending"
  | "Running"
  | "Done"
  | { Failed: string };

export interface PageItem {
  path: string;
  file_name: string;
  file_size: number;
  orig_width: number;
  orig_height: number;
  display_width: number;
  display_height: number;
  detected_page: number | null;
  effective_page: number | null;
  is_manual: boolean;
  page_num_bbox: NormRect | null;
  ocr_data: PageOcrData | null;
  ocr_status: OcrStatus;
  rotation_deg: number;
  fine_angle_deg: number;
  crop_rect: NormRect | null;
  edit_version: number;
}

export type SortMode =
  | "PageNumberKeepUnnumberedPos"
  | "PageNumberUnnumberedFirst"
  | "PageNumberUnnumberedLast"
  | "FileNameNatural"
  | "ManualOrder";

export const SORT_MODE_OPTIONS: { value: SortMode; label: string }[] = [
  { value: "PageNumberKeepUnnumberedPos", label: "페이지 번호순 (미인식 위치 유지)" },
  { value: "PageNumberUnnumberedFirst", label: "페이지 번호순 (미인식 맨 앞)" },
  { value: "PageNumberUnnumberedLast", label: "페이지 번호순 (미인식 맨 뒤)" },
  { value: "FileNameNatural", label: "파일명순" },
  { value: "ManualOrder", label: "직접 정렬" },
];

export type PagePlacement = "before" | "after";

export interface ReorderPageResponse {
  pages: PageItem[];
  sort_mode: SortMode;
  changed: boolean;
}

export interface PdfExportSettings {
  resize_enabled: boolean;
  max_long_edge: number;
  jpeg_quality: number;
  embed_ocr_text: boolean;
}

export interface DirEntryInfo {
  name: string;
  path: string;
}

export type OcrEngineKind = "PaddleOcr" | "WindowsOcr";

export interface InitialStateDto {
  current_dir: string;
  quick_links: DirEntryInfo[];
  drives: string[];
  ocr_langs: [string, string][];
  selected_lang: string | null;
  ocr_engine: OcrEngineKind;
  paddle_models_ready: boolean;
  sort_mode: SortMode;
  pages: PageItem[];
  restored_count: number;
  new_count: number;
  has_saved_project: boolean;
}

export interface LoadDirResponse {
  current_dir: string;
  sort_mode: SortMode;
  pages: PageItem[];
  restored_count: number;
  new_count: number;
  has_saved_project: boolean;
}

export interface OcrPageDoneEvent {
  generation: number;
  path: string;
  detected_page: number | null;
  page_num_bbox: NormRect | null;
  ocr_data: PageOcrData | null;
  ocr_status: OcrStatus;
  done: number;
  total: number;
}

export interface OcrFinishedEvent {
  generation: number;
  cancelled: boolean;
  pages: PageItem[];
}

export interface PdfProgressEvent {
  done: number;
  total: number;
  message: string;
}

export interface PdfFinishedEvent {
  output_path: string;
  ok: boolean;
  bytes: number;
  raw_total_bytes: number;
  error: string | null;
}

export type QuickFilter = "all" | "recognized" | "duplicate" | "unnumbered";

export function resolveEffectivePage(page: PageItem): number | null {
  return page.effective_page;
}

export function docImgUrl(
  path: string,
  maxEdge: number,
  version = 0,
  raw = false,
): string {
  let url = `http://docimg.localhost/img?path=${encodeURIComponent(path)}&max=${maxEdge}`;
  if (version > 0) {
    url += `&v=${version}`;
  }
  if (raw) {
    url += `&raw=1`;
  }
  return url;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}
