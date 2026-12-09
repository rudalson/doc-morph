import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  Eye,
  FileText,
  Maximize,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Undo2,
  X,
} from "lucide-react";
import {
  docImgUrl,
  formatBytes,
  NormRect,
  PageItem,
  resolveEffectivePage,
} from "../types";
import { CropTargetPanel } from "./CropTargetPanel";

type CropHandle = "move" | "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";

const DEFAULT_CROP: NormRect = { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };
const MIN_CROP_SIZE = 0.03;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rotateNormRect(rect: NormRect, deltaCwDeg: number): NormRect {
  const norm = ((deltaCwDeg % 360) + 360) % 360;
  if (norm === 90) {
    return { x: clamp(1 - rect.y - rect.h, 0, 0.97), y: clamp(rect.x, 0, 0.97), w: rect.h, h: rect.w };
  }
  if (norm === 180) {
    return { x: clamp(1 - rect.x - rect.w, 0, 0.97), y: clamp(1 - rect.y - rect.h, 0, 0.97), w: rect.w, h: rect.h };
  }
  if (norm === 270) {
    return { x: clamp(rect.y, 0, 0.97), y: clamp(1 - rect.x - rect.w, 0, 0.97), w: rect.h, h: rect.w };
  }
  return rect;
}

interface LightboxViewerProps {
  pages: PageItem[];
  currentIndex: number;
  showOcrBoxes: boolean;
  initialCropMode?: boolean;
  initialSelectedPaths?: string[];
  transformBusy?: boolean;
  onToggleOcrBoxes: (v: boolean) => void;
  onSelectIndex: (idx: number) => void;
  onSetManualPage: (path: string, mode: "set" | "reset", value: number | null) => void;
  onRotatePage: (path: string, deltaDeg: number) => void;
  onSetFineAngle: (paths: string[], angleDeg: number) => Promise<void> | void;
  onApplyCrop: (
    paths: string[],
    rect: NormRect | null,
    label: string,
    angleDeg?: number
  ) => Promise<boolean>;
  onResetTransforms: (path: string) => void;
  onClose: () => void;
}

export const LightboxViewer: React.FC<LightboxViewerProps> = ({
  pages,
  currentIndex,
  showOcrBoxes,
  initialCropMode = false,
  initialSelectedPaths,
  transformBusy: backgroundBusy = false,
  onToggleOcrBoxes,
  onSelectIndex,
  onSetManualPage,
  onRotatePage,
  onSetFineAngle,
  onApplyCrop,
  onResetTransforms,
  onClose,
}) => {
  const page = pages[currentIndex] ?? null;
  const containerRef = useRef<HTMLDivElement>(null);

  const [fitMode, setFitMode] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const [imgNatSize, setImgNatSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [showTextDrawer, setShowTextDrawer] = useState(false);
  const [copied, setCopied] = useState(false);

  const [cropMode, setCropMode] = useState(initialCropMode);
  const [angleMode, setAngleMode] = useState(false);
  const [draftAngle, setDraftAngle] = useState<number>(page?.fine_angle_deg ?? 0);
  const [includeAngleInCrop, setIncludeAngleInCrop] = useState(true);
  const [applyingEdits, setApplyingEdits] = useState(false);
  const transformBusy = backgroundBusy || applyingEdits;
  const [showTargetPanel, setShowTargetPanel] = useState(true);
  const [cropTargetPaths, setCropTargetPaths] = useState<Set<string>>(() =>
    initialSelectedPaths && initialSelectedPaths.length > 0
      ? new Set(initialSelectedPaths)
      : page
        ? new Set([page.path])
        : new Set()
  );
  const [draftCrop, setDraftCrop] = useState<NormRect>(
    page?.crop_rect ? { ...page.crop_rect } : DEFAULT_CROP
  );
  const cropDragRef = useRef<{
    handle: CropHandle;
    startX: number;
    startY: number;
    startRect: NormRect;
    stageW: number;
    stageH: number;
  } | null>(null);

  const [pageInput, setPageInput] = useState("");

  useEffect(() => {
    if (!page) return;
    const eff = resolveEffectivePage(page);
    setPageInput(eff !== null ? String(eff) : "");
  }, [page?.path, page?.effective_page, page?.detected_page]);

  useEffect(() => {
    setFitMode(true);
    setPan({ x: 0, y: 0 });
  }, [page?.path]);

  useEffect(() => {
    if (page) {
      setDraftAngle(page.fine_angle_deg);
    }
  }, [page?.path, page?.fine_angle_deg]);

  useEffect(() => {
    const valid = new Set(pages.map((p) => p.path));
    setCropTargetPaths((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const p of prev) {
        if (valid.has(p)) {
          next.add(p);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [pages]);

  useEffect(() => {
    if (initialCropMode && page) {
      setCropMode(true);
      setShowTargetPanel(true);
      setCropTargetPaths(
        initialSelectedPaths && initialSelectedPaths.length > 0
          ? new Set(initialSelectedPaths)
          : new Set([page.path])
      );
      setFitMode(true);
      setPan({ x: 0, y: 0 });
      setDraftCrop(page.crop_rect ? { ...page.crop_rect } : DEFAULT_CROP);
    }
  }, [initialCropMode, initialSelectedPaths]);

  const enterCropMode = () => {
    if (!page) return;
    setCropMode(true);
    setShowTargetPanel(true);
    if (!angleMode) setCropTargetPaths(new Set([page.path]));
    setFitMode(true);
    setPan({ x: 0, y: 0 });
    setDraftCrop(page.crop_rect ? { ...page.crop_rect } : DEFAULT_CROP);
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setBoxSize({
          w: entry.contentRect.width,
          h: entry.contentRect.height,
        });
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const fitScale =
    imgNatSize.w > 0 && imgNatSize.h > 0 && boxSize.w > 0 && boxSize.h > 0
      ? Math.max(
          0.05,
          Math.min((boxSize.w - 32) / imgNatSize.w, (boxSize.h - 32) / imgNatSize.h)
        )
      : 1;

  const effectiveScale = fitMode ? fitScale : zoom;
  const displayPct = Math.round(effectiveScale * 100);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if (e.key === "Escape") {
        e.preventDefault();
        if (angleMode) {
          setDraftAngle(page?.fine_angle_deg ?? 0);
          setAngleMode(false);
        } else if (cropMode) {
          setCropMode(false);
        } else {
          onClose();
        }
        return;
      }
      if (inInput) return;

      if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        if (currentIndex > 0) onSelectIndex(currentIndex - 1);
      } else if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        if (currentIndex + 1 < pages.length) onSelectIndex(currentIndex + 1);
      } else if (e.key === "f" || e.key === "F" || e.key === "0") {
        e.preventDefault();
        setFitMode(true);
        setPan({ x: 0, y: 0 });
      } else if (e.key === "1") {
        e.preventDefault();
        setFitMode(false);
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setFitMode(false);
        setZoom((z) => Math.min(6, (fitMode ? fitScale : z) * 1.2));
      } else if (e.key === "-") {
        e.preventDefault();
        setFitMode(false);
        setZoom((z) => Math.max(0.15, (fitMode ? fitScale : z) / 1.2));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [angleMode, cropMode, page?.fine_angle_deg, currentIndex, pages.length, fitMode, fitScale, onSelectIndex, onClose]);

  if (!page) return null;

  const highResUrl = docImgUrl(page.path, 2800, page.edit_version, cropMode);
  const effPage = resolveEffectivePage(page);
  const rotW = page.rotation_deg % 180 === 90 ? page.orig_height : page.orig_width;
  const rotH = page.rotation_deg % 180 === 90 ? page.orig_width : page.orig_height;
  const cropPxW = Math.max(1, Math.round(draftCrop.w * rotW));
  const cropPxH = Math.max(1, Math.round(draftCrop.h * rotH));
  const hasFineAngle = Math.abs(page.fine_angle_deg) >= 0.05;
  const hasTransforms = page.rotation_deg !== 0 || hasFineAngle || page.crop_rect !== null;
  const editAngle = angleMode ? draftAngle : page.fine_angle_deg;
  const previewAngleDelta = editAngle - page.fine_angle_deg;
  const canIncludeAngle = Math.abs(editAngle) >= 0.05 || Math.abs(previewAngleDelta) >= 0.05;
  const cropAngle = canIncludeAngle && includeAngleInCrop ? editAngle : undefined;
  const orderedTargetPaths = pages
    .filter((p) => cropTargetPaths.has(p.path))
    .map((p) => p.path);
  const selectedTargetLabel = orderedTargetPaths.length === pages.length
    ? `전체 페이지 (${orderedTargetPaths.length}장)`
    : `선택 ${orderedTargetPaths.length}장`;
  const targetPanelVisible = (cropMode || angleMode) && showTargetPanel;
  const textDrawerVisible = showTextDrawer && !cropMode && !targetPanelVisible;

  const applyToTargetPaths = async (
    targetPaths: string[],
    rect: NormRect | null,
    label: string
  ) => {
    if (transformBusy || targetPaths.length === 0) return;
    setApplyingEdits(true);
    try {
      const applied = await onApplyCrop(targetPaths, rect, label, rect ? cropAngle : undefined);
      if (applied) setCropMode(false);
    } finally {
      setApplyingEdits(false);
    }
  };

  const applyAngleToPaths = async (targetPaths: string[]) => {
    if (transformBusy || targetPaths.length === 0) return;
    setApplyingEdits(true);
    try {
      await onSetFineAngle(targetPaths, editAngle);
    } finally {
      setApplyingEdits(false);
    }
  };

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

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const base = fitMode ? fitScale : zoom;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setFitMode(false);
    setZoom(Math.max(0.15, Math.min(6, base * factor)));
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || cropMode) return;
    setDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragging) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    if (fitMode && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) {
      setFitMode(false);
      setZoom(fitScale);
    }
    setPan({
      x: dragStartRef.current.panX + dx,
      y: dragStartRef.current.panY + dy,
    });
  };

  const stopDragging = () => setDragging(false);

  const drawW = imgNatSize.w > 0 ? imgNatSize.w * effectiveScale : 0;
  const drawH = imgNatSize.h > 0 ? imgNatSize.h * effectiveScale : 0;

  const startCropDrag = (e: React.MouseEvent, handle: CropHandle) => {
    if (e.button !== 0 || drawW <= 0 || drawH <= 0) return;
    e.preventDefault();
    e.stopPropagation();
    cropDragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...draftCrop },
      stageW: drawW,
      stageH: drawH,
    };

    const onWinMove = (ev: MouseEvent) => {
      const ctx = cropDragRef.current;
      if (!ctx) return;
      const dx = (ev.clientX - ctx.startX) / ctx.stageW;
      const dy = (ev.clientY - ctx.startY) / ctx.stageH;
      const s = ctx.startRect;
      let left = s.x;
      let top = s.y;
      let right = s.x + s.w;
      let bottom = s.y + s.h;

      if (ctx.handle === "move") {
        const nx = clamp(s.x + dx, 0, 1 - s.w);
        const ny = clamp(s.y + dy, 0, 1 - s.h);
        setDraftCrop({ x: nx, y: ny, w: s.w, h: s.h });
        return;
      }
      if (ctx.handle.includes("w")) {
        left = clamp(s.x + dx, 0, right - MIN_CROP_SIZE);
      }
      if (ctx.handle.includes("e")) {
        right = clamp(s.x + s.w + dx, left + MIN_CROP_SIZE, 1);
      }
      if (ctx.handle.includes("n")) {
        top = clamp(s.y + dy, 0, bottom - MIN_CROP_SIZE);
      }
      if (ctx.handle.includes("s")) {
        bottom = clamp(s.y + s.h + dy, top + MIN_CROP_SIZE, 1);
      }
      setDraftCrop({
        x: left,
        y: top,
        w: right - left,
        h: bottom - top,
      });
    };

    const onWinUp = () => {
      cropDragRef.current = null;
      window.removeEventListener("mousemove", onWinMove);
      window.removeEventListener("mouseup", onWinUp);
    };

    window.addEventListener("mousemove", onWinMove);
    window.addEventListener("mouseup", onWinUp);
  };

  const handleRotateInLightbox = (deltaDeg: number) => {
    if (transformBusy) return;
    if (cropMode) {
      setDraftCrop((prev) => rotateNormRect(prev, deltaDeg));
    }
    onRotatePage(page.path, deltaDeg);
  };

  return (
    <div className="viewer-overlay image-viewer fixed inset-0 z-50 flex flex-col overflow-hidden select-none">
      {/* Top Floating Bar */}
      <div className="viewer-toolbar h-14 shrink-0 px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-white text-xs font-medium border border-white/12 transition cursor-pointer shrink-0 whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>
              목록으로 <span className="hidden xl:inline">(Esc)</span>
            </span>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={currentIndex <= 0}
              onClick={() => onSelectIndex(currentIndex - 1)}
              className="p-1.5 rounded-lg bg-white/6 hover:bg-white/14 disabled:opacity-30 disabled:pointer-events-none text-slate-200 border border-white/10 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={currentIndex + 1 >= pages.length}
              onClick={() => onSelectIndex(currentIndex + 1)}
              className="p-1.5 rounded-lg bg-white/6 hover:bg-white/14 disabled:opacity-30 disabled:pointer-events-none text-slate-200 border border-white/10 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-semibold text-lime-300 shrink-0">
              #{currentIndex + 1} / {pages.length}
            </span>
            <span className="text-xs text-slate-200 font-medium truncate">
              {page.file_name}
            </span>
            {effPage !== null ? (
              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 shrink-0">
                P.{effPage}
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full text-[10.5px] bg-slate-700/70 text-slate-300 border border-white/10 shrink-0">
                미인식
              </span>
            )}
          </div>
        </div>

        {/* Rotate + Crop + Zoom + Overlay + Quick Page Edit */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center bg-white/5 rounded-lg p-0.5 border border-white/10">
            <button
              type="button"
              disabled={transformBusy}
              onClick={() => handleRotateInLightbox(-90)}
              title="왼쪽 90° 회전"
              className="p-1.5 rounded-md text-slate-200 hover:bg-white/12 hover:text-white disabled:opacity-40 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={transformBusy}
              onClick={() => handleRotateInLightbox(90)}
              title="오른쪽 90° 회전"
              className="p-1.5 rounded-md text-slate-200 hover:bg-white/12 hover:text-white disabled:opacity-40 transition cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={transformBusy}
              onClick={() => {
                if (angleMode) {
                  setDraftAngle(page.fine_angle_deg);
                  setAngleMode(false);
                } else {
                  setAngleMode(true);
                  setShowTargetPanel(true);
                }
              }}
              title="스캔 기울기 미세 각도 보정 (-15° ~ +15°)"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                angleMode
                  ? "bg-sky-500 text-white shadow-sm"
                  : hasFineAngle
                    ? "bg-sky-500/20 text-sky-200 hover:bg-sky-500/30"
                    : "text-slate-200 hover:bg-white/12 hover:text-white"
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {hasFineAngle
                ? `${page.fine_angle_deg > 0 ? "+" : ""}${page.fine_angle_deg.toFixed(1)}°`
                : "각도"}
            </button>
            <button
              type="button"
              disabled={transformBusy}
              onClick={() => (cropMode ? setCropMode(false) : enterCropMode())}
              title="영역 자르기 모드"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                cropMode
                  ? "bg-emerald-500 text-white shadow-sm"
                  : "text-slate-200 hover:bg-white/12 hover:text-white"
              }`}
            >
              <Crop className="w-3.5 h-3.5" />
              자르기
            </button>
            {hasTransforms && (
              <button
                type="button"
                disabled={transformBusy}
                onClick={() => {
                  onResetTransforms(page.path);
                  setCropMode(false);
                  setAngleMode(false);
                }}
                title="회전·각도·자르기 초기화"
                className="p-1.5 rounded-md text-lime-200 hover:bg-lime-400/20 disabled:opacity-40 transition cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center bg-white/5 rounded-lg p-0.5 border border-white/10">
            <button
              type="button"
              onClick={() => {
                setFitMode(true);
                setPan({ x: 0, y: 0 });
              }}
              className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer ${
                fitMode ? "bg-lime-300 text-lime-950" : "text-slate-300 hover:text-white"
              }`}
            >
              맞춤
            </button>
            <button
              type="button"
              onClick={() => {
                setFitMode(false);
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer ${
                !fitMode && Math.abs(zoom - 1) < 0.02
                  ? "bg-lime-300 text-lime-950"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              100%
            </button>
            <button
              type="button"
              onClick={() => {
                setFitMode(false);
                setZoom(Math.max(0.15, (fitMode ? fitScale : zoom) / 1.25));
              }}
              className="p-1 text-slate-300 hover:text-white cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="w-11 text-center text-[11px] font-semibold text-slate-200">
              {displayPct}%
            </span>
            <button
              type="button"
              onClick={() => {
                setFitMode(false);
                setZoom(Math.min(6, (fitMode ? fitScale : zoom) * 1.25));
              }}
              className="p-1 text-slate-300 hover:text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => onToggleOcrBoxes(!showOcrBoxes)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
              showOcrBoxes
                ? "bg-sky-500/20 border-sky-400/40 text-sky-200"
                : "bg-white/5 border-white/10 text-slate-300 hover:text-white"
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            OCR 박스
          </button>

          <button
            type="button"
            onClick={() => {
              if (angleMode && !cropMode) setShowTargetPanel(false);
              setShowTextDrawer(!textDrawerVisible);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
              textDrawerVisible
                ? "bg-lime-500/25 border-lime-400/40 text-lime-200"
                : "bg-white/5 border-white/10 text-slate-300 hover:text-white"
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            OCR 텍스트
          </button>

          <div className="flex items-center gap-1 pl-2 border-l border-white/10">
            <span className="text-[11px] text-slate-400">번호:</span>
            <input
              type="text"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitPageNumber();
              }}
              placeholder="없음"
              className="w-12 px-1.5 py-1 rounded bg-[#141914] border border-white/15 text-xs text-white text-center focus:outline-none focus:border-lime-400"
            />
            <button
              type="button"
              onClick={commitPageNumber}
              className="px-2 py-1 rounded bg-lime-500/25 hover:bg-lime-500/40 text-lime-200 text-[11px] font-medium cursor-pointer"
            >
              적용
            </button>
            <button
              type="button"
              onClick={() => onSetManualPage(page.path, "reset", null)}
              title="자동 인식값으로 복원"
              className="p-1 rounded bg-white/5 hover:bg-white/12 text-slate-300 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Crop Mode Sub-Toolbar */}
      {(cropMode || angleMode) && (
        <div className="h-11 shrink-0 px-3 border-b border-emerald-500/30 bg-emerald-950/45 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs min-w-0">
            {cropMode ? (
              <>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 font-semibold shrink-0">
                  <Crop className="w-3 h-3" />
                  자르기
                </span>
                <strong className="text-white tabular-nums shrink-0">
                  {cropPxW} × {cropPxH} px
                </strong>
                {canIncludeAngle && (
                  <label className="inline-flex items-center gap-1.5 text-sky-200 whitespace-nowrap cursor-pointer">
                    <input
                      type="checkbox"
                      className="accent-sky-400"
                      checked={includeAngleInCrop}
                      disabled={transformBusy}
                      onChange={(e) => setIncludeAngleInCrop(e.target.checked)}
                    />
                    각도 보정 포함 ({editAngle.toFixed(1)}°)
                  </label>
                )}
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-sky-200 font-medium">
                <SlidersHorizontal className="w-3.5 h-3.5" />
                각도 보정 {editAngle.toFixed(1)}°
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowTargetPanel((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition cursor-pointer whitespace-nowrap ${
                showTargetPanel
                  ? "bg-lime-500/30 border-lime-400/50 text-lime-100"
                  : "bg-white/8 hover:bg-white/14 border-white/12 text-slate-200"
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              대상 썸네일 ({cropTargetPaths.size}장)
            </button>

            {cropMode && (
              <>
                <button
                  type="button"
                  disabled={transformBusy}
                  onClick={() =>
                    void applyToTargetPaths([page.path], draftCrop, `#${currentIndex + 1} 현재 페이지`)
                  }
                  className="px-2.5 py-1 rounded-md bg-white/8 hover:bg-white/15 border border-white/12 text-slate-100 text-xs font-medium transition cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  현재만 적용
                </button>
                <button
                  type="button"
                  disabled={transformBusy || orderedTargetPaths.length === 0}
                  onClick={() => void applyToTargetPaths(orderedTargetPaths, draftCrop, selectedTargetLabel)}
                  className="px-3 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  선택 {orderedTargetPaths.length}장 {cropAngle === undefined ? "적용" : "자르기·각도 적용"}
                </button>
                <button
                  type="button"
                  onClick={() => setCropMode(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/6 hover:bg-white/14 text-slate-300 text-xs transition cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  취소
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Center Stage + Optional Text Drawer */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <div
          ref={containerRef}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={stopDragging}
          onMouseLeave={stopDragging}
          onDoubleClick={() => {
            if (!cropMode) onClose();
          }}
          className={`flex-1 relative overflow-hidden flex items-center justify-center ${
            cropMode ? "cursor-default" : dragging ? "cursor-grabbing" : "cursor-grab"
          }`}
        >
          {/* Floating prev / next buttons */}
          {currentIndex > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectIndex(currentIndex - 1);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              className="absolute left-4 top-1/2 -translate-y-1/2 z-20 p-2.5 rounded-full bg-black/50 hover:bg-black/80 text-white/80 hover:text-white border border-white/15 backdrop-blur-sm transition cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          {currentIndex + 1 < pages.length && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectIndex(currentIndex + 1);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              className="absolute right-4 top-1/2 -translate-y-1/2 z-20 p-2.5 rounded-full bg-black/50 hover:bg-black/80 text-white/80 hover:text-white border border-white/15 backdrop-blur-sm transition cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}

          {/* Positioned Image + OCR overlay */}
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px)`,
              width: drawW > 0 ? `${drawW}px` : undefined,
              height: drawH > 0 ? `${drawH}px` : undefined,
            }}
            className="relative shrink-0 shadow-2xl shadow-black/80"
          >
            <img
              src={highResUrl}
              alt={page.file_name}
              draggable={false}
              onLoad={(e) => {
                const im = e.currentTarget;
                setImgNatSize({ w: im.naturalWidth, h: im.naturalHeight });
              }}
              style={{
                width: drawW > 0 ? `${drawW}px` : "auto",
                height: drawH > 0 ? `${drawH}px` : "auto",
                transform:
                  Math.abs(previewAngleDelta) >= 0.01
                    ? `rotate(${previewAngleDelta}deg)`
                    : undefined,
                transition: Math.abs(previewAngleDelta) < 0.01 ? "transform 120ms ease" : undefined,
              }}
              className="block rounded-sm"
            />

            {/* Straightening Alignment Grid Overlay */}
            {angleMode && drawW > 0 && drawH > 0 && (
              <svg
                viewBox="0 0 1 1"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                {[0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875].map((pos) => (
                  <React.Fragment key={pos}>
                    <line
                      x1={0}
                      y1={pos}
                      x2={1}
                      y2={pos}
                      stroke={pos === 0.5 ? "rgba(56, 189, 248, 0.72)" : "rgba(56, 189, 248, 0.32)"}
                      strokeWidth={pos === 0.5 ? 0.0022 : 0.0011}
                      strokeDasharray={pos === 0.5 ? undefined : "0.012 0.012"}
                    />
                    <line
                      x1={pos}
                      y1={0}
                      x2={pos}
                      y2={1}
                      stroke={pos === 0.5 ? "rgba(56, 189, 248, 0.72)" : "rgba(56, 189, 248, 0.32)"}
                      strokeWidth={pos === 0.5 ? 0.0022 : 0.0011}
                      strokeDasharray={pos === 0.5 ? undefined : "0.012 0.012"}
                    />
                  </React.Fragment>
                ))}
              </svg>
            )}

            {showOcrBoxes && !cropMode && drawW > 0 && (page.ocr_data || page.page_num_bbox) && (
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
                    strokeWidth={0.0018}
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
                    strokeWidth={0.004}
                    rx={0.003}
                  />
                )}
              </svg>
            )}

            {/* Interactive Crop Overlay */}
            {cropMode && drawW > 0 && drawH > 0 && (
              <div className="absolute inset-0 select-none">
                {/* 4 dimmed backdrop regions around crop box */}
                <div
                  className="absolute left-0 top-0 right-0 bg-black/62 pointer-events-none"
                  style={{ height: `${draftCrop.y * 100}%` }}
                />
                <div
                  className="absolute left-0 bottom-0 right-0 bg-black/62 pointer-events-none"
                  style={{ height: `${Math.max(0, 1 - draftCrop.y - draftCrop.h) * 100}%` }}
                />
                <div
                  className="absolute left-0 bg-black/62 pointer-events-none"
                  style={{
                    top: `${draftCrop.y * 100}%`,
                    height: `${draftCrop.h * 100}%`,
                    width: `${draftCrop.x * 100}%`,
                  }}
                />
                <div
                  className="absolute right-0 bg-black/62 pointer-events-none"
                  style={{
                    top: `${draftCrop.y * 100}%`,
                    height: `${draftCrop.h * 100}%`,
                    width: `${Math.max(0, 1 - draftCrop.x - draftCrop.w) * 100}%`,
                  }}
                />

                {/* Active crop rectangle + 8 handles */}
                <div
                  onMouseDown={(e) => startCropDrag(e, "move")}
                  style={{
                    left: `${draftCrop.x * 100}%`,
                    top: `${draftCrop.y * 100}%`,
                    width: `${draftCrop.w * 100}%`,
                    height: `${draftCrop.h * 100}%`,
                  }}
                  className="absolute border-2 border-emerald-400 shadow-[0_0_0_1px_rgba(0,0,0,0.6)] cursor-move"
                >
                  {/* Rule of thirds guides */}
                  <div className="absolute inset-y-0 left-1/3 w-px bg-white/25 pointer-events-none" />
                  <div className="absolute inset-y-0 left-2/3 w-px bg-white/25 pointer-events-none" />
                  <div className="absolute inset-x-0 top-1/3 h-px bg-white/25 pointer-events-none" />
                  <div className="absolute inset-x-0 top-2/3 h-px bg-white/25 pointer-events-none" />

                  {/* Live dimension tag */}
                  <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-emerald-200 pointer-events-none">
                    {cropPxW} × {cropPxH}
                  </div>

                  {/* Corner & Edge handles */}
                  {(
                    [
                      ["nw", "-top-1.5 -left-1.5 cursor-nwse-resize"],
                      ["n", "-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize"],
                      ["ne", "-top-1.5 -right-1.5 cursor-nesw-resize"],
                      ["e", "top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize"],
                      ["se", "-bottom-1.5 -right-1.5 cursor-nwse-resize"],
                      ["s", "-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize"],
                      ["sw", "-bottom-1.5 -left-1.5 cursor-nesw-resize"],
                      ["w", "top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize"],
                    ] as [CropHandle, string][]
                  ).map(([h, posClass]) => (
                    <div
                      key={h}
                      onMouseDown={(e) => startCropDrag(e, h)}
                      className={`absolute w-3 h-3 rounded-sm bg-white border border-emerald-600 shadow ${posClass}`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
          {/* Floating Fine Angle Control Bar */}
          {angleMode && (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-2 rounded-2xl bg-[#252e26]/96 backdrop-blur-md border border-sky-400/35 shadow-2xl shadow-black/80 text-xs max-w-[95%]"
            >
              <span className="text-[11px] font-semibold text-sky-300 shrink-0 hidden sm:inline">
                각도 보정
              </span>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setDraftAngle((a) => Math.max(-15, Math.round((a - 1) * 10) / 10))
                  }
                  className="px-1.5 py-1 rounded bg-white/6 hover:bg-white/14 text-[11px] text-slate-200 border border-white/10 cursor-pointer"
                >
                  -1°
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDraftAngle((a) => Math.max(-15, Math.round((a - 0.1) * 10) / 10))
                  }
                  className="px-1.5 py-1 rounded bg-white/6 hover:bg-white/14 text-[11px] text-slate-200 border border-white/10 cursor-pointer"
                >
                  -0.1°
                </button>
              </div>

              <input
                type="range"
                min={-15}
                max={15}
                step={0.1}
                value={draftAngle}
                onChange={(e) => setDraftAngle(Number.parseFloat(e.target.value))}
                className="w-36 sm:w-56 accent-sky-400 cursor-pointer"
              />

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setDraftAngle((a) => Math.min(15, Math.round((a + 0.1) * 10) / 10))
                  }
                  className="px-1.5 py-1 rounded bg-white/6 hover:bg-white/14 text-[11px] text-slate-200 border border-white/10 cursor-pointer"
                >
                  +0.1°
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDraftAngle((a) => Math.min(15, Math.round((a + 1) * 10) / 10))
                  }
                  className="px-1.5 py-1 rounded bg-white/6 hover:bg-white/14 text-[11px] text-slate-200 border border-white/10 cursor-pointer"
                >
                  +1°
                </button>
              </div>

              <span className="w-12 text-center font-semibold text-white tabular-nums shrink-0">
                {draftAngle > 0 ? "+" : ""}
                {draftAngle.toFixed(1)}°
              </span>

              <button
                type="button"
                onClick={() => setDraftAngle(0)}
                title="0°로 맞추기"
                className="px-2 py-1 rounded bg-white/6 hover:bg-white/14 text-[11px] text-slate-300 border border-white/10 cursor-pointer shrink-0"
              >
                0°
              </button>

              <button
                type="button"
                disabled={transformBusy}
                onClick={() => void applyAngleToPaths([page.path])}
                className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold transition cursor-pointer shrink-0"
              >
                현재 각도 적용
              </button>

              <button
                type="button"
                onClick={() => {
                  setDraftAngle(page.fine_angle_deg);
                  setAngleMode(false);
                }}
                title="각도 조절 닫기"
                className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Right target thumbnail picker or OCR text drawer */}
        {targetPanelVisible && (
          <CropTargetPanel
            pages={pages}
            currentIndex={currentIndex}
            selectedPaths={cropTargetPaths}
            transformBusy={transformBusy}
            cropIncludesAngle={cropAngle !== undefined}
            onChangeSelected={setCropTargetPaths}
            onInspectPage={(idx) => onSelectIndex(idx)}
            onApplySelected={cropMode
              ? () => void applyToTargetPaths(orderedTargetPaths, draftCrop, selectedTargetLabel)
              : undefined}
            onClearSelected={cropMode
              ? () => void applyToTargetPaths(orderedTargetPaths, null, selectedTargetLabel)
              : undefined}
            onApplyAngle={angleMode ? () => void applyAngleToPaths(orderedTargetPaths) : undefined}
            onClosePanel={() => setShowTargetPanel(false)}
          />
        )}

        {textDrawerVisible && (
          <aside className="w-80 shrink-0 border-l border-white/10 bg-[#1b221c] flex flex-col">
            <div className="px-3.5 py-2.5 border-b border-white/8 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">추출된 OCR 텍스트</span>
              {page.ocr_data?.full_text && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(page.ocr_data?.full_text ?? "");
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/6 hover:bg-white/12 text-[11px] text-slate-200 cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      복사됨
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      복사
                    </>
                  )}
                </button>
              )}
            </div>
            <textarea
              readOnly
              value={
                page.ocr_data?.full_text ||
                "아직 OCR 분석이 실행되지 않았습니다."
              }
              className="flex-1 w-full resize-none bg-transparent p-3.5 text-xs text-slate-200 leading-relaxed focus:outline-none select-text"
            />
          </aside>
        )}
      </div>

      {/* Bottom Bar */}
      <div className="h-8 shrink-0 px-4 border-t border-white/10 bg-[#1b221c] flex items-center justify-between text-[11px] text-slate-400">
        <div className="flex items-center gap-3">
          <span>
            {page.display_width} × {page.display_height} (
            {((page.display_width * page.display_height) / 1_000_000).toFixed(2)} MP)
            {hasTransforms && ` · 원본 ${page.orig_width}×${page.orig_height}`}
          </span>
          {page.rotation_deg !== 0 && (
            <>
              <span>·</span>
              <span className="text-lime-300 font-medium">{page.rotation_deg}° 회전</span>
            </>
          )}
          {hasFineAngle && (
            <>
              <span>·</span>
              <span className="text-sky-300 font-medium">
                {page.fine_angle_deg > 0 ? "+" : ""}
                {page.fine_angle_deg.toFixed(1)}° 보정
              </span>
            </>
          )}
          {page.crop_rect && (
            <>
              <span>·</span>
              <span className="text-emerald-300 font-medium">잘림 적용됨</span>
            </>
          )}
          <span>·</span>
          <span>{formatBytes(page.file_size)}</span>
          <span>·</span>
          <span className="inline-flex items-center gap-1 text-slate-300">
            <Maximize className="w-3 h-3" />
            {displayPct}%
          </span>
        </div>
        <div className="hidden sm:block text-slate-500">
          더블클릭 / Esc: 목록으로 · 휠: 확대/축소 · 드래그: 이동 · ←/→: 이전/다음 · 0/F: 맞춤 · 1: 100%
        </div>
      </div>
    </div>
  );
};
