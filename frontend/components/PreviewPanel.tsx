import React, { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Crop,
  Eye,
  Maximize2,
  RotateCcw,
  RotateCw,
  Undo2,
} from "lucide-react";
import { docImgUrl, PageItem, resolveEffectivePage } from "../types";

interface PreviewPanelProps {
  page: PageItem | null;
  pageIndex: number;
  totalPages: number;
  showOcrBoxes: boolean;
  transformBusy?: boolean;
  onToggleOcrBoxes: (val: boolean) => void;
  onOpenLightbox: () => void;
  onOpenCrop: () => void;
  onRotatePage: (path: string, deltaDeg: number) => void;
  onResetTransforms: (path: string) => void;
  onSetManualPage: (path: string, mode: "set" | "reset", value: number | null) => void;
  onReorder: (fromIdx: number, toIdx: number) => void;
  onContextMenuPage: (e: React.MouseEvent, page: PageItem) => void;
}

export const PreviewPanel: React.FC<PreviewPanelProps> = ({
  page,
  pageIndex,
  totalPages,
  showOcrBoxes,
  transformBusy = false,
  onToggleOcrBoxes,
  onOpenLightbox,
  onOpenCrop,
  onRotatePage,
  onResetTransforms,
  onSetManualPage,
  onReorder,
  onContextMenuPage,
}) => {
  const [tab, setTab] = useState<"image" | "text">("image");
  const [pageInput, setPageInput] = useState("");
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [errorSrc, setErrorSrc] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const previewUrl = page ? docImgUrl(page.path, 1400, page.edit_version) : "";

  useEffect(() => {
    setErrorSrc(null);
    if (
      previewUrl &&
      imgRef.current &&
      imgRef.current.complete &&
      imgRef.current.naturalWidth > 0
    ) {
      setLoadedSrc(previewUrl);
    }
  }, [previewUrl, tab]);

  useEffect(() => {
    if (!page) {
      setPageInput("");
      return;
    }
    const eff = resolveEffectivePage(page);
    setPageInput(eff !== null ? String(eff) : "");
  }, [page?.path, page?.effective_page, page?.detected_page]);

  if (!page) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-slate-500 p-4">
        이미지를 선택하면 미리보기가 표시됩니다.
      </div>
    );
  }

  const commitPageNumber = () => {
    const trimmed = pageInput.trim();
    if (!trimmed) {
      onSetManualPage(page.path, "set", null);
      return;
    }
    const num = Number.parseInt(trimmed, 10);
    if (!Number.isNaN(num) && num > 0) {
      onSetManualPage(page.path, "set", num);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Header bar */}
      <div className="px-3 py-2 border-b border-white/8 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center bg-white/5 rounded-lg p-0.5 border border-white/8">
          <button
            type="button"
            onClick={() => setTab("image")}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer ${
              tab === "image"
                ? "bg-orange-500 text-white shadow-sm"
                : "text-slate-400 hover:text-white"
            }`}
          >
            이미지
          </button>
          <button
            type="button"
            onClick={() => setTab("text")}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer ${
              tab === "text"
                ? "bg-orange-500 text-white shadow-sm"
                : "text-slate-400 hover:text-white"
            }`}
          >
            OCR 텍스트
          </button>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          {tab === "image" && (
            <>
              <div className="flex items-center bg-white/5 rounded-md border border-white/10 p-0.5">
                <button
                  type="button"
                  disabled={transformBusy}
                  onClick={() => onRotatePage(page.path, -90)}
                  title="왼쪽 90° 회전"
                  className="p-1 rounded text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-40 transition cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={transformBusy}
                  onClick={() => onRotatePage(page.path, 90)}
                  title="오른쪽 90° 회전"
                  className="p-1 rounded text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-40 transition cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={transformBusy}
                  onClick={onOpenCrop}
                  title="이미지 자르기"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium text-slate-200 hover:bg-orange-500/30 hover:text-white disabled:opacity-40 transition cursor-pointer"
                >
                  <Crop className="w-3 h-3 text-orange-300" />
                  자르기
                </button>
                {(page.rotation_deg !== 0 || Math.abs(page.fine_angle_deg) >= 0.05 || page.crop_rect !== null) && (
                  <button
                    type="button"
                    disabled={transformBusy}
                    onClick={() => onResetTransforms(page.path)}
                    title="회전·자르기 초기화"
                    className="p-1 rounded text-amber-300 hover:bg-amber-500/20 disabled:opacity-40 transition cursor-pointer"
                  >
                    <Undo2 className="w-3 h-3" />
                  </button>
                )}
              </div>

              <label className="inline-flex items-center gap-1 text-[11px] text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showOcrBoxes}
                  onChange={(e) => onToggleOcrBoxes(e.target.checked)}
                  className="w-3.5 h-3.5 accent-orange-500 rounded cursor-pointer"
                />
                <Eye className="w-3 h-3 text-sky-400" />
                OCR
              </label>
            </>
          )}
          <button
            type="button"
            onClick={onOpenLightbox}
            title="크게 보기 (더블클릭)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/6 hover:bg-white/14 text-slate-200 text-[11px] font-medium border border-white/10 transition cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
            크게
          </button>
        </div>
      </div>

      {/* Main preview content */}
      <div className="flex-1 min-h-0 p-2.5 bg-[#090b10]/70 overflow-hidden flex items-center justify-center">
        {tab === "image" ? (
          <div
            onDoubleClick={onOpenLightbox}
            onContextMenu={(e) => {
              e.preventDefault();
              onContextMenuPage(e, page);
            }}
            title="더블클릭하여 크게 보기 · 우클릭 메뉴"
            className="relative max-w-full max-h-full flex items-center justify-center cursor-zoom-in group"
          >
            <img
              ref={imgRef}
              src={previewUrl}
              alt={page.file_name}
              onLoad={() => {
                setErrorSrc(null);
                setLoadedSrc(previewUrl);
              }}
              onError={() => setErrorSrc(previewUrl)}
              className="max-w-full max-h-full object-contain rounded shadow-xl shadow-black/60 select-none"
              style={{ maxHeight: "100%", maxWidth: "100%" }}
              draggable={false}
            />
            {errorSrc === previewUrl ? (
              <div className="absolute inset-0 flex items-center justify-center bg-black/60 rounded text-[11px] text-rose-300 px-3 text-center">
                이미지를 불러올 수 없습니다
              </div>
            ) : loadedSrc !== previewUrl ? (
              <div className="absolute inset-0 flex items-center justify-center bg-black/40 rounded text-[11px] text-slate-300">
                불러오는 중...
              </div>
            ) : null}

            {/* SVG OCR + Page number box overlay */}
            {showOcrBoxes && (page.ocr_data || page.page_num_bbox) && (
              <svg
                viewBox="0 0 1 1"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                {page.ocr_data?.lines.map((line, i) => (
                  <rect
                    key={i}
                    x={line.bbox.x}
                    y={line.bbox.y}
                    width={line.bbox.w}
                    height={line.bbox.h}
                    fill="none"
                    stroke="rgba(56, 189, 248, 0.55)"
                    strokeWidth={0.0022}
                  />
                ))}
                {page.page_num_bbox && (
                  <rect
                    x={page.page_num_bbox.x}
                    y={page.page_num_bbox.y}
                    width={page.page_num_bbox.w}
                    height={page.page_num_bbox.h}
                    fill="rgba(16, 185, 129, 0.22)"
                    stroke="rgb(52, 211, 153)"
                    strokeWidth={0.005}
                    rx={0.004}
                  />
                )}
              </svg>
            )}
          </div>
        ) : (
          <textarea
            readOnly
            value={
              page.ocr_data?.full_text ||
              "아직 OCR 분석이 실행되지 않았습니다. 상단 'OCR 분석 & 정렬'을 눌러주세요."
            }
            className="w-full h-full resize-none rounded-lg bg-[#121621] border border-white/10 p-2.5 text-xs text-slate-200 leading-relaxed focus:outline-none"
          />
        )}
      </div>

      {/* Footer editor */}
      <div className="px-3 py-2.5 border-t border-white/8 bg-[#131722] space-y-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-slate-400 shrink-0">페이지 번호</span>
          <input
            type="text"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                commitPageNumber();
              }
            }}
            placeholder="없음"
            className="w-16 px-2 py-1 rounded-md bg-[#0b0e15] border border-white/12 text-xs text-white text-center focus:outline-none focus:border-orange-400"
          />
          <button
            type="button"
            onClick={commitPageNumber}
            className="px-2.5 py-1 rounded-md bg-orange-500/25 hover:bg-orange-500/40 text-orange-200 text-[11px] font-medium border border-orange-400/30 transition cursor-pointer"
          >
            적용
          </button>
          <button
            type="button"
            onClick={() => onSetManualPage(page.path, "reset", null)}
            title="자동 OCR 결과로 복원"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/5 hover:bg-white/12 text-slate-300 text-[11px] border border-white/10 transition cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            복원
          </button>
        </div>

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={pageIndex <= 0}
              onClick={() => onReorder(pageIndex, pageIndex - 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/12 disabled:opacity-35 disabled:pointer-events-none text-slate-200 text-[11px] border border-white/10 transition cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              앞으로
            </button>
            <button
              type="button"
              disabled={pageIndex < 0 || pageIndex >= totalPages - 1}
              onClick={() => onReorder(pageIndex, pageIndex + 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/12 disabled:opacity-35 disabled:pointer-events-none text-slate-200 text-[11px] border border-white/10 transition cursor-pointer"
            >
              뒤로
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <span className="text-[11px] text-slate-400 font-medium">
            순번 {pageIndex + 1} / {totalPages}
          </span>
        </div>
      </div>
    </div>
  );
};
