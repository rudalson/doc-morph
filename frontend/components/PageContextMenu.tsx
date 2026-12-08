import React, { useEffect } from "react";
import {
  AlertTriangle,
  Crop,
  FolderOpen,
  Maximize2,
  RotateCcw,
  RotateCw,
  Trash2,
  Undo2,
} from "lucide-react";
import { formatBytes, PageItem } from "../types";

interface PageContextMenuProps {
  x: number;
  y: number;
  page: PageItem;
  onOpenLightbox: () => void;
  onOpenCrop: () => void;
  onRotatePage: (deltaDeg: number) => void;
  onResetTransforms: () => void;
  onRevealInExplorer: () => void;
  onRequestDelete: () => void;
  onClose: () => void;
}

export const PageContextMenu: React.FC<PageContextMenuProps> = ({
  x,
  y,
  page,
  onOpenLightbox,
  onOpenCrop,
  onRotatePage,
  onResetTransforms,
  onRevealInExplorer,
  onRequestDelete,
  onClose,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onMouseDown = () => onClose();
    const onScroll = () => onClose();
    const onBlur = () => onClose();

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [onClose]);

  const hasTransforms =
    page.rotation_deg !== 0 ||
    Math.abs(page.fine_angle_deg) >= 0.05 ||
    page.crop_rect !== null;
  const fineLabel =
    Math.abs(page.fine_angle_deg) >= 0.05
      ? ` · ${page.fine_angle_deg > 0 ? "+" : ""}${page.fine_angle_deg.toFixed(1)}°`
      : "";
  const left = Math.max(8, Math.min(x, window.innerWidth - 236));
  const top = Math.max(8, Math.min(y, window.innerHeight - (hasTransforms ? 305 : 270)));

  return (
    <div
      style={{ left: `${left}px`, top: `${top}px` }}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 w-56 rounded-xl bg-[#181d29]/96 backdrop-blur-md border border-white/12 shadow-2xl shadow-black/70 py-1.5 text-xs select-none"
    >
      <div className="px-3 py-1.5 border-b border-white/8 mb-1">
        <div className="text-[11px] font-semibold text-slate-200 truncate">
          {page.file_name}
        </div>
        <div className="text-[10px] text-slate-400">
          {page.display_width}×{page.display_height} · {formatBytes(page.file_size)}
          {page.rotation_deg !== 0 ? ` · ${page.rotation_deg}°` : ""}
          {fineLabel}
          {page.crop_rect ? " · 잘림" : ""}
        </div>
      </div>

      <button
        type="button"
        onClick={() => {
          onClose();
          onOpenLightbox();
        }}
        className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-slate-200 hover:bg-white/8 hover:text-white transition cursor-pointer"
      >
        <Maximize2 className="w-3.5 h-3.5 text-sky-400" />
        크게 보기
      </button>

      <button
        type="button"
        onClick={() => {
          onClose();
          onRotatePage(-90);
        }}
        className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-slate-200 hover:bg-white/8 hover:text-white transition cursor-pointer"
      >
        <RotateCcw className="w-3.5 h-3.5 text-orange-400" />
        왼쪽 90° 회전
      </button>

      <button
        type="button"
        onClick={() => {
          onClose();
          onRotatePage(90);
        }}
        className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-slate-200 hover:bg-white/8 hover:text-white transition cursor-pointer"
      >
        <RotateCw className="w-3.5 h-3.5 text-orange-400" />
        오른쪽 90° 회전
      </button>

      <button
        type="button"
        onClick={() => {
          onClose();
          onOpenCrop();
        }}
        className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-slate-200 hover:bg-white/8 hover:text-white transition cursor-pointer"
      >
        <Crop className="w-3.5 h-3.5 text-emerald-400" />
        영역 자르기...
      </button>

      {hasTransforms && (
        <button
          type="button"
          onClick={() => {
            onClose();
            onResetTransforms();
          }}
          className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-amber-200 hover:bg-amber-500/15 hover:text-amber-100 transition cursor-pointer"
        >
          <Undo2 className="w-3.5 h-3.5 text-amber-400" />
          회전·자르기 초기화
        </button>
      )}

      <div className="my-1 border-t border-white/8" />

      <button
        type="button"
        onClick={() => {
          onClose();
          onRevealInExplorer();
        }}
        className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-slate-200 hover:bg-white/8 hover:text-white transition cursor-pointer"
      >
        <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
        탐색기에서 위치 열기
      </button>

      <div className="my-1 border-t border-white/8" />

      <button
        type="button"
        onClick={() => {
          onClose();
          onRequestDelete();
        }}
        className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-rose-300 hover:bg-rose-500/20 hover:text-rose-200 transition cursor-pointer font-medium"
      >
        <Trash2 className="w-3.5 h-3.5 text-rose-400" />
        파일 삭제 (휴지통)
      </button>
    </div>
  );
};

interface DeleteConfirmModalProps {
  page: PageItem;
  deleting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const DeleteConfirmModal: React.FC<DeleteConfirmModalProps> = ({
  page,
  deleting,
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deleting) {
        e.preventDefault();
        onCancel();
      } else if (e.key === "Enter" && !deleting) {
        e.preventDefault();
        onConfirm();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleting, onConfirm, onCancel]);

  return (
    <div
      onMouseDown={() => {
        if (!deleting) onCancel();
      }}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4 select-none"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-[#161b26] border border-white/12 shadow-2xl shadow-black/80 p-5 space-y-4"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-400/30 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5 text-rose-400" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-white">파일 삭제</h3>
            <p className="text-xs text-slate-300 mt-1">
              선택한 파일을 Windows 휴지통으로 이동하시겠습니까?
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-[#0d111a] border border-white/8 px-3.5 py-2.5 space-y-0.5">
          <div className="text-xs font-medium text-slate-100 truncate">{page.file_name}</div>
          <div className="text-[11px] text-slate-400">
            {page.orig_width} × {page.orig_height} · {formatBytes(page.file_size)}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="px-3.5 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 disabled:opacity-40 text-slate-200 text-xs font-medium border border-white/10 transition cursor-pointer"
          >
            취소 (Esc)
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold shadow-lg shadow-rose-600/25 transition cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {deleting ? "삭제 중..." : "휴지통으로 삭제"}
          </button>
        </div>
      </div>
    </div>
  );
};
