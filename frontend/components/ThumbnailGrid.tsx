import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Check, Crop, Search, Sliders, X } from "lucide-react";
import {
  docImgUrl,
  formatBytes,
  PageItem,
  QuickFilter,
  resolveEffectivePage,
} from "../types";

interface ThumbnailGridProps {
  currentDir: string;
  pages: PageItem[];
  selectedPath: string | null;
  checkedPaths: string[];
  transformBusy?: boolean;
  thumbSize: number;
  onChangeThumbSize: (v: number) => void;
  onNavigateDir: (path: string) => void;
  onGoUp: () => void;
  onSelect: (path: string) => void;
  onChangeCheckedPaths: (paths: string[]) => void;
  onCropCheckedPages: () => void;
  onClearCropCheckedPages: () => void;
  onOpenLightbox: (path: string) => void;
  onReorder: (fromIdx: number, toIdx: number) => void;
  onContextMenuPage: (e: React.MouseEvent, page: PageItem) => void;
  onRequestDeletePage: (page: PageItem) => void;
}

export const ThumbnailGrid: React.FC<ThumbnailGridProps> = ({
  currentDir,
  pages,
  selectedPath,
  checkedPaths,
  transformBusy = false,
  thumbSize,
  onChangeThumbSize,
  onNavigateDir,
  onGoUp,
  onSelect,
  onChangeCheckedPaths,
  onCropCheckedPages,
  onClearCropCheckedPages,
  onOpenLightbox,
  onReorder,
  onContextMenuPage,
  onRequestDeletePage,
}) => {
  const [pathInput, setPathInput] = useState(currentDir);
  const [searchQuery, setSearchQuery] = useState("");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const lastAnchorPathRef = useRef<string | null>(null);

  const checkedSet = useMemo(() => new Set(checkedPaths), [checkedPaths]);
  const anyCheckedHasCrop = useMemo(
    () => pages.some((p) => checkedSet.has(p.path) && p.crop_rect !== null),
    [pages, checkedSet]
  );

  useEffect(() => {
    setPathInput(currentDir);
  }, [currentDir]);

  const { duplicateSet, recognizedCount, unnumberedCount, duplicateCount } = useMemo(() => {
    const seen = new Set<number>();
    const dups = new Set<number>();
    let recognized = 0;
    for (const p of pages) {
      const n = resolveEffectivePage(p);
      if (n !== null) {
        recognized += 1;
        if (seen.has(n)) {
          dups.add(n);
        } else {
          seen.add(n);
        }
      }
    }
    const dupPages = pages.filter((p) => {
      const n = resolveEffectivePage(p);
      return n !== null && dups.has(n);
    }).length;
    return {
      duplicateSet: dups,
      recognizedCount: recognized,
      unnumberedCount: pages.length - recognized,
      duplicateCount: dupPages,
    };
  }, [pages]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return pages
      .map((page, index) => ({ page, index }))
      .filter(({ page }) => {
        const eff = resolveEffectivePage(page);
        if (quickFilter === "recognized" && eff === null) return false;
        if (quickFilter === "unnumbered" && eff !== null) return false;
        if (quickFilter === "duplicate" && (eff === null || !duplicateSet.has(eff))) {
          return false;
        }
        if (!q) return true;
        if (page.file_name.toLowerCase().includes(q)) return true;
        if (page.ocr_data?.full_text.toLowerCase().includes(q)) return true;
        return false;
      });
  }, [pages, quickFilter, searchQuery, duplicateSet]);

  // Arrow-key navigation and Enter to open lightbox when no text field is focused
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (filteredEntries.length === 0) return;

      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const curPos = filteredEntries.findIndex((x) => x.page.path === selectedPath);
        const delta = e.key === "ArrowRight" ? 1 : -1;
        const nextPos =
          curPos === -1
            ? 0
            : Math.max(0, Math.min(filteredEntries.length - 1, curPos + delta));
        onSelect(filteredEntries[nextPos].page.path);
      } else if (e.key === "Enter" && selectedPath) {
        e.preventDefault();
        onOpenLightbox(selectedPath);
      } else if (e.key === "Delete" && selectedPath) {
        const targetPage = pages.find((p) => p.path === selectedPath);
        if (targetPage) {
          e.preventDefault();
          onRequestDeletePage(targetPage);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filteredEntries, pages, selectedPath, onSelect, onOpenLightbox, onRequestDeletePage]);

  const filterButtons: { key: QuickFilter; label: string; count: number }[] = [
    { key: "all", label: "전체", count: pages.length },
    { key: "recognized", label: "인식됨", count: recognizedCount },
    { key: "duplicate", label: "중복", count: duplicateCount },
    { key: "unnumbered", label: "미인식", count: unnumberedCount },
  ];

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#0d1017]">
      {/* Address + Search Bar */}
      <div className="px-3.5 py-2.5 border-b border-white/8 bg-[#11151f] space-y-2 shrink-0">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onGoUp}
            title="상위 폴더"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 text-slate-200 text-xs font-medium border border-white/10 transition cursor-pointer shrink-0"
          >
            <ArrowUp className="w-3.5 h-3.5" />
            상위
          </button>

          <input
            type="text"
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                onNavigateDir(pathInput.trim());
              }
            }}
            className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#090c12] border border-white/10 text-xs text-slate-100 focus:outline-none focus:border-orange-400 transition"
          />

          <div className="relative w-52 shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="파일명 또는 OCR 검색..."
              className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#090c12] border border-white/10 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-orange-400 transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 pl-2 border-l border-white/10 shrink-0">
            <Sliders className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="range"
              min={120}
              max={240}
              value={thumbSize}
              onChange={(e) => onChangeThumbSize(Number(e.target.value))}
              title="썸네일 크기"
              className="w-24 accent-orange-500 cursor-pointer"
            />
          </div>
        </div>

        {/* Filter pills + hint */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {filterButtons.map((fb) => {
              const active = quickFilter === fb.key;
              return (
                <button
                  key={fb.key}
                  type="button"
                  onClick={() => setQuickFilter(fb.key)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition cursor-pointer ${
                    active
                      ? "bg-orange-500/25 border-orange-400/50 text-orange-100"
                      : "bg-white/4 hover:bg-white/8 border-white/8 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <span>{fb.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                      active ? "bg-orange-400/30 text-white" : "bg-white/8 text-slate-400"
                    }`}
                  >
                    {fb.count}
                  </span>
                </button>
              );
            })}
          </div>
          <span className="text-[11px] text-slate-500 hidden md:inline">
            체크박스 / Ctrl·Shift+클릭: 다중 선택 · 더블클릭: 크게 보기
          </span>
        </div>

        {/* Multi-Select Action Bar */}
        {checkedPaths.length > 0 && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-950/35 border border-emerald-400/35 text-xs flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 font-semibold text-[11px] tabular-nums">
                {checkedPaths.length}장 선택됨
              </span>
              <button
                type="button"
                onClick={() => onChangeCheckedPaths(filteredEntries.map((e) => e.page.path))}
                className="px-2 py-0.5 rounded bg-white/8 hover:bg-white/15 text-[11px] text-slate-200 transition cursor-pointer"
              >
                전체 선택
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeCheckedPaths(pages.filter((_, i) => i % 2 === 0).map((p) => p.path))
                }
                className="px-2 py-0.5 rounded bg-white/8 hover:bg-white/15 text-[11px] text-slate-200 transition cursor-pointer"
              >
                홀수
              </button>
              <button
                type="button"
                disabled={pages.length < 2}
                onClick={() =>
                  onChangeCheckedPaths(pages.filter((_, i) => i % 2 === 1).map((p) => p.path))
                }
                className="px-2 py-0.5 rounded bg-white/8 hover:bg-white/15 disabled:opacity-40 text-[11px] text-slate-200 transition cursor-pointer"
              >
                짝수
              </button>
              <button
                type="button"
                onClick={() => onChangeCheckedPaths([])}
                className="px-2 py-0.5 rounded bg-white/6 hover:bg-white/14 text-[11px] text-slate-400 hover:text-slate-200 transition cursor-pointer"
              >
                선택 해제
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {anyCheckedHasCrop && (
                <button
                  type="button"
                  disabled={transformBusy}
                  onClick={onClearCropCheckedPages}
                  className="px-2.5 py-1 rounded-md bg-white/8 hover:bg-amber-500/20 disabled:opacity-40 text-amber-200 border border-white/10 text-[11px] font-medium transition cursor-pointer"
                >
                  자르기 해제
                </button>
              )}
              <button
                type="button"
                disabled={transformBusy}
                onClick={onCropCheckedPages}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-[11px] font-semibold transition cursor-pointer"
              >
                <Crop className="w-3.5 h-3.5" />
                선택 페이지 자르기...
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Grid */}
      <div className="flex-1 overflow-y-auto p-4">
        {filteredEntries.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-slate-500 text-sm gap-2">
            <div>표시할 JPG 이미지가 없습니다.</div>
            {pages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setQuickFilter("all");
                  setSearchQuery("");
                }}
                className="text-xs text-orange-400 hover:text-orange-300 underline cursor-pointer"
              >
                필터 초기화
              </button>
            )}
          </div>
        ) : (
          <div
            className="grid gap-3.5"
            style={{
              gridTemplateColumns: `repeat(auto-fill, minmax(${thumbSize}px, 1fr))`,
            }}
          >
            {filteredEntries.map(({ page, index }) => {
              const isSelected = selectedPath === page.path;
              const isChecked = checkedSet.has(page.path);
              const eff = resolveEffectivePage(page);
              const isDup = eff !== null && duplicateSet.has(eff);
              const isDragTarget = dragOverIndex === index && dragIndex !== index;

              const toggleCheck = (targetPath: string, withShift: boolean) => {
                const next = new Set(checkedSet);
                const willCheck = !next.has(targetPath);
                if (withShift) {
                  const anchor = lastAnchorPathRef.current ?? selectedPath;
                  const anchorPos = anchor
                    ? filteredEntries.findIndex((e) => e.page.path === anchor)
                    : -1;
                  const targetPos = filteredEntries.findIndex(
                    (e) => e.page.path === targetPath
                  );
                  if (anchorPos >= 0 && targetPos >= 0) {
                    const start = Math.min(anchorPos, targetPos);
                    const end = Math.max(anchorPos, targetPos);
                    for (let i = start; i <= end; i++) {
                      const p = filteredEntries[i].page.path;
                      if (willCheck) next.add(p);
                      else next.delete(p);
                    }
                  } else if (willCheck) {
                    next.add(targetPath);
                  } else {
                    next.delete(targetPath);
                  }
                } else if (willCheck) {
                  next.add(targetPath);
                } else {
                  next.delete(targetPath);
                }
                lastAnchorPathRef.current = targetPath;
                onChangeCheckedPaths(
                  pages.filter((p) => next.has(p.path)).map((p) => p.path)
                );
              };

              let badgeText = "대기";
              let badgeClass = "bg-slate-700/90 text-slate-200 border-slate-600/60";
              if (page.ocr_status === "Running") {
                badgeText = "분석중";
                badgeClass = "bg-sky-500/90 text-white border-sky-300/50 animate-pulse";
              } else if (eff !== null && isDup) {
                badgeText = `중복 P.${eff}`;
                badgeClass = "bg-amber-500/90 text-slate-950 font-bold border-amber-300/60";
              } else if (eff !== null) {
                badgeText = `P.${eff}`;
                badgeClass = "bg-emerald-500/90 text-white font-semibold border-emerald-300/50";
              } else if (page.ocr_status === "Done") {
                badgeText = "미인식";
                badgeClass = "bg-slate-600/85 text-slate-200 border-slate-500/50";
              } else if (typeof page.ocr_status === "object" && "Failed" in page.ocr_status) {
                badgeText = "오류";
                badgeClass = "bg-rose-600/90 text-white border-rose-400/50";
              }

              return (
                <div
                  key={page.path}
                  draggable
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverIndex !== index) setDragOverIndex(index);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIndex !== null && dragIndex !== index) {
                      onReorder(dragIndex, index);
                    }
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onClick={(e) => {
                    if (e.ctrlKey || e.metaKey) {
                      toggleCheck(page.path, false);
                      onSelect(page.path);
                    } else if (e.shiftKey) {
                      toggleCheck(page.path, true);
                      onSelect(page.path);
                    } else {
                      lastAnchorPathRef.current = page.path;
                      onSelect(page.path);
                    }
                  }}
                  onDoubleClick={() => onOpenLightbox(page.path)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onSelect(page.path);
                    onContextMenuPage(e, page);
                  }}
                  title={`${page.file_name}\n${page.display_width}×${page.display_height} · ${formatBytes(page.file_size)}${page.rotation_deg !== 0 ? `\n회전: ${page.rotation_deg}°` : ""}${page.crop_rect ? "\n잘림 적용됨" : ""}${eff !== null ? `\n페이지: ${eff}` : ""}`}
                  className={`group relative rounded-xl p-2 flex flex-col transition-all duration-150 cursor-pointer select-none ${
                    isChecked && isSelected
                      ? "bg-[#17282b] ring-2 ring-emerald-400 shadow-lg shadow-emerald-500/20"
                      : isChecked
                        ? "bg-emerald-950/25 ring-2 ring-emerald-400/75 hover:bg-emerald-950/35"
                        : isSelected
                          ? "bg-[#261c15] ring-2 ring-orange-400 shadow-lg shadow-orange-500/20"
                          : "bg-[#151923] hover:bg-[#1b202e] ring-1 ring-white/8 hover:ring-white/20"
                  } ${isDragTarget ? "ring-2 ring-sky-400 scale-[1.02]" : ""}`}
                >
                  {/* Top row: checkbox + order + badge */}
                  <div className="flex items-center justify-between gap-1 mb-1.5 px-0.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCheck(page.path, e.shiftKey);
                        }}
                        title="다중 선택 (Shift+클릭으로 범위 선택)"
                        className={`w-4 h-4 rounded flex items-center justify-center border transition cursor-pointer ${
                          isChecked
                            ? "bg-emerald-500 border-emerald-300 text-white shadow opacity-100"
                            : checkedPaths.length > 0
                              ? "bg-black/40 border-white/30 text-transparent hover:border-white/60 opacity-100"
                              : "bg-black/40 border-white/30 text-transparent hover:border-white/60 opacity-0 group-hover:opacity-100"
                        }`}
                      >
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </button>
                      <span className="text-[11px] font-semibold text-slate-300 bg-white/6 px-1.5 py-0.5 rounded">
                        #{index + 1}
                      </span>
                    </div>
                    <span
                      className={`text-[10.5px] px-2 py-0.5 rounded-full border shadow-sm ${badgeClass}`}
                    >
                      {badgeText}
                    </span>
                  </div>

                  {/* Paper preview frame */}
                  <div className="relative aspect-[3/4] w-full rounded-lg bg-[#0b0d13] border border-white/6 overflow-hidden flex items-center justify-center p-1.5">
                    <img
                      src={docImgUrl(page.path, 320, page.edit_version)}
                      alt={page.file_name}
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      className="max-w-full max-h-full object-contain rounded-sm shadow-md transition-transform duration-200 group-hover:scale-[1.02]"
                    />
                    {(page.rotation_deg !== 0 || Math.abs(page.fine_angle_deg) >= 0.05 || page.crop_rect !== null) && (
                      <div className="absolute bottom-1 right-1 flex items-center gap-1 px-1.5 py-0.5 rounded bg-orange-950/90 border border-orange-400/40 text-[9.5px] font-medium text-orange-200 shadow">
                        {page.rotation_deg !== 0 && <span>{page.rotation_deg}°</span>}
                        {Math.abs(page.fine_angle_deg) >= 0.05 && (
                          <span className="text-sky-300">
                            {page.fine_angle_deg > 0 ? "+" : ""}
                            {page.fine_angle_deg.toFixed(1)}°
                          </span>
                        )}
                        {page.crop_rect !== null && <span>잘림</span>}
                      </div>
                    )}
                  </div>

                  {/* Metadata */}
                  <div className="mt-2 px-0.5 space-y-0.5">
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span>
                        {page.display_width}×{page.display_height}
                      </span>
                      <span>{formatBytes(page.file_size)}</span>
                    </div>
                    <div className="text-[11.5px] font-medium text-slate-100 truncate">
                      {page.file_name}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
