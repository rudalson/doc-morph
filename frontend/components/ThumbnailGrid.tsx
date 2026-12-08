import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Check, Crop, GripVertical, Image, LayoutGrid, Search, X } from "lucide-react";
import { WorkspaceEmpty } from "./WorkspaceEmpty";
import {
  docImgUrl,
  formatBytes,
  PageItem,
  PagePlacement,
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
  onPickFolder: () => void;
  shortcutsEnabled: boolean;
  onSelect: (path: string) => void;
  onChangeCheckedPaths: (paths: string[]) => void;
  onCropCheckedPages: () => void;
  onClearCropCheckedPages: () => void;
  onOpenLightbox: (path: string) => void;
  onReorder: (sourcePath: string, targetPath: string, placement: PagePlacement) => void;
  onContextMenuPage: (e: React.MouseEvent, page: PageItem) => void;
  onRequestDeletePage: (page: PageItem) => void;
}

interface PageDrag {
  pointerId: number;
  path: string;
  startX: number;
  startY: number;
  active: boolean;
}

interface DropTarget {
  path: string;
  side: PagePlacement;
}

function findDropTarget(viewport: HTMLDivElement, x: number, y: number, source: string): DropTarget | null {
  const card = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-page-path]");
  const path = card?.dataset.pagePath;
  if (!card || !path || path === source || !viewport.contains(card)) return null;

  const bounds = card.getBoundingClientRect();
  return { path, side: x < bounds.left + bounds.width / 2 ? "before" : "after" };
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
  onPickFolder,
  shortcutsEnabled,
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
  const [dragSource, setDragSource] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const dragRef = useRef<PageDrag | null>(null);
  const suppressClickRef = useRef(false);
  const scrollFrameRef = useRef<number | null>(null);
  const lastAnchorPathRef = useRef<string | null>(null);

  const checkedSet = useMemo(() => new Set(checkedPaths), [checkedPaths]);
  const anyCheckedHasCrop = useMemo(
    () => pages.some((p) => checkedSet.has(p.path) && p.crop_rect !== null),
    [pages, checkedSet]
  );

  const stopDragScroll = useCallback(() => {
    if (scrollFrameRef.current !== null) {
      cancelAnimationFrame(scrollFrameRef.current);
      scrollFrameRef.current = null;
    }
  }, []);

  const clearDrag = useCallback(() => {
    stopDragScroll();
    dragRef.current = null;
    setDragSource(null);
    setDropTarget(null);
  }, [stopDragScroll]);

  function updatePageDrag(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const { clientX, clientY, currentTarget: viewport } = event;
    if (!drag.active) {
      if (Math.hypot(clientX - drag.startX, clientY - drag.startY) < 5) return;
      drag.active = true;
      suppressClickRef.current = true;
      setDragSource(drag.path);
    }

    const source = drag.path;
    function updateDropIndicator() {
      const target = findDropTarget(viewport, clientX, clientY, source);
      setDropTarget((current) =>
        current?.path === target?.path && current?.side === target?.side ? current : target
      );
    }

    updateDropIndicator();
    stopDragScroll();
    const bounds = viewport.getBoundingClientRect();
    const edge = Math.min(64, bounds.height / 4);
    if (edge === 0 || clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) return;
    const nearTop = Math.max(0, 1 - (clientY - bounds.top) / edge);
    const nearBottom = Math.max(0, 1 - (bounds.bottom - clientY) / edge);
    const step = Math.round(14 * (nearBottom - nearTop));
    if (step === 0) return;

    function advance() {
      const previous = viewport.scrollTop;
      viewport.scrollTop += step;
      if (viewport.scrollTop === previous) {
        scrollFrameRef.current = null;
        return;
      }
      updateDropIndicator();
      scrollFrameRef.current = requestAnimationFrame(advance);
    }
    scrollFrameRef.current = requestAnimationFrame(advance);
  }

  function cancelPointerDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) clearDrag();
  }

  useEffect(() => stopDragScroll, [stopDragScroll]);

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
    if (!shortcutsEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dragRef.current) {
        suppressClickRef.current = dragRef.current.active;
        clearDrag();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          (target.tagName === "BUTTON" && e.key === "Enter") ||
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
  }, [clearDrag, filteredEntries, pages, selectedPath, shortcutsEnabled, onSelect, onOpenLightbox, onRequestDeletePage]);

  const filterButtons: { key: QuickFilter; label: string; count: number }[] = [
    { key: "all", label: "전체", count: pages.length },
    { key: "recognized", label: "인식됨", count: recognizedCount },
    { key: "duplicate", label: "중복", count: duplicateCount },
    { key: "unnumbered", label: "미인식", count: unnumberedCount },
  ];

  const folderName = currentDir.split(/[\\/]/).filter(Boolean).at(-1) || "작업 공간";
  const canReorder = filteredEntries.length > 1 && !transformBusy;

  return (
    <section className="glass-panel gallery-panel" aria-label="스캔 이미지">
      {/* Address + Search Bar */}
      <div className="gallery-header">
        <div className="gallery-title-row">
          <div className="gallery-heading">
            <span className="gallery-icon"><LayoutGrid size={19} aria-hidden="true" /></span>
            <h1 title={currentDir}>{folderName}</h1>
          </div>
          <span className="gallery-count"><Image size={14} aria-hidden="true" /> JPG {pages.length.toLocaleString("ko-KR")}장</span>
        </div>
        <div className="gallery-controls flex items-center gap-2">
          <button
            type="button"
            onClick={onGoUp}
            title="상위 폴더"
            className="studio-button shrink-0"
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
            aria-label="폴더 경로"
            className="studio-input gallery-path"
          />

          <div className="relative gallery-search shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="파일명 또는 OCR 검색..."
              aria-label="파일명 또는 OCR 검색"
              className="studio-input w-full pl-8 pr-7"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="검색어 지우기"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 pl-2 border-l border-white/10 shrink-0 gallery-size">
            <LayoutGrid className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <input
              type="range"
              min={120}
              max={240}
              value={thumbSize}
              onChange={(e) => onChangeThumbSize(Number(e.target.value))}
              title="썸네일 크기"
              aria-label="썸네일 크기"
              className="studio-range"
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
                  aria-pressed={active}
                  className="gallery-filter"
                >
                  <span>{fb.label}</span>
                  <span>{fb.count}</span>
                </button>
              );
            })}
          </div>
          {pages.length > 0 && <span className="gallery-key-hint text-[11px] text-slate-400">
            끌기: 순서 변경 · Ctrl·Shift+클릭: 다중 선택 · 더블클릭: 크게 보기
          </span>}
        </div>

        {/* Multi-Select Action Bar */}
        {checkedPaths.length > 0 && (
          <div className="selection-bar flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs flex-wrap">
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
                  className="px-2.5 py-1 rounded-md bg-white/8 hover:bg-lime-400/20 disabled:opacity-40 text-lime-200 border border-white/10 text-[11px] font-medium transition cursor-pointer"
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
      <div
        className="gallery-content"
        data-reordering={dragSource !== null || undefined}
        onPointerMove={updatePageDrag}
        onPointerUp={(e) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== e.pointerId) return;
          const moved = drag.active || Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) >= 5;
          if (moved && canReorder) {
            suppressClickRef.current = true;
            const target = findDropTarget(e.currentTarget, e.clientX, e.clientY, drag.path);
            if (target) onReorder(drag.path, target.path, target.side);
          }
          clearDrag();
        }}
        onPointerCancel={cancelPointerDrag}
        onLostPointerCapture={cancelPointerDrag}
      >
        {filteredEntries.length === 0 ? (
          <WorkspaceEmpty
            filtered={pages.length > 0}
            onPickFolder={onPickFolder}
            onResetFilters={() => {
              setQuickFilter("all");
              setSearchQuery("");
            }}
          />
        ) : (
          <div
            className="gallery-grid grid gap-3.5"
            style={{
              gridTemplateColumns: `repeat(auto-fill, minmax(${thumbSize}px, 1fr))`,
            }}
          >
            {filteredEntries.map(({ page, index }, visibleIndex) => {
              const isSelected = selectedPath === page.path;
              const isChecked = checkedSet.has(page.path);
              const eff = resolveEffectivePage(page);
              const isDup = eff !== null && duplicateSet.has(eff);
              const dropSide = dropTarget?.path === page.path ? dropTarget.side : undefined;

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
                badgeClass = "scan-badge";
              } else if (eff !== null && isDup) {
                badgeText = `중복 P.${eff}`;
                badgeClass = "bg-lime-200/90 text-lime-950 font-bold border-lime-100/60";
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
                  onPointerDown={(e) => {
                    if (!e.isPrimary || e.button !== 0) return;
                    suppressClickRef.current = false;
                    if (!canReorder || (e.target instanceof Element && e.target.closest("button"))) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    dragRef.current = {
                      pointerId: e.pointerId,
                      path: page.path,
                      startX: e.clientX,
                      startY: e.clientY,
                      active: false,
                    };
                  }}
                  onClick={(e) => {
                    if (suppressClickRef.current) return;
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
                  onDoubleClick={() => {
                    if (!suppressClickRef.current) onOpenLightbox(page.path);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onSelect(page.path);
                    onContextMenuPage(e, page);
                  }}
                  title={`${page.file_name}\n${page.display_width}×${page.display_height} · ${formatBytes(page.file_size)}${page.rotation_deg !== 0 ? `\n회전: ${page.rotation_deg}°` : ""}${page.crop_rect ? "\n잘림 적용됨" : ""}${eff !== null ? `\n페이지: ${eff}` : ""}`}
                  className="document-card group"
                  data-page-path={page.path}
                  data-reorderable={canReorder || undefined}
                  data-selected={isSelected || undefined}
                  data-checked={isChecked || undefined}
                  data-drag-source={dragSource === page.path || undefined}
                  data-drop-side={dropSide}
                  style={visibleIndex < 12 ? { "--card-delay": `${visibleIndex * 22}ms` } as React.CSSProperties : undefined}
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
                        aria-label={`${page.file_name} 다중 선택`}
                        aria-pressed={isChecked}
                        className={`w-4 h-4 rounded flex items-center justify-center border transition cursor-pointer ${
                          isChecked
                            ? "bg-emerald-500 border-emerald-300 text-white shadow opacity-100"
                            : checkedPaths.length > 0
                              ? "bg-black/40 border-white/30 text-transparent hover:border-white/60 opacity-100"
                              : "bg-black/40 border-white/30 text-transparent hover:border-white/60 opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
                        }`}
                      >
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </button>
                      <span className="document-order text-[11px] font-semibold text-slate-300 bg-white/6 px-1.5 py-0.5 rounded" title="카드를 끌어 다른 카드의 앞이나 뒤에 놓으세요">
                        {canReorder && <GripVertical size={12} aria-hidden="true" />}
                        <span>#{index + 1}</span>
                      </span>
                    </div>
                    <span
                      className={`text-[10.5px] px-2 py-0.5 rounded-full border shadow-sm ${badgeClass}`}
                    >
                      {badgeText}
                    </span>
                  </div>

                  {/* Paper preview frame */}
                  <div className="document-image relative aspect-[3/4] w-full overflow-hidden flex items-center justify-center p-1.5">
                    <img
                      src={docImgUrl(page.path, 320, page.edit_version)}
                      alt={page.file_name}
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      className="max-w-full max-h-full object-contain rounded-sm shadow-md transition-transform duration-200 group-hover:scale-[1.02]"
                    />
                    {page.ocr_status === "Running" && <div className="document-scan-line" aria-hidden="true" />}
                    {(page.rotation_deg !== 0 || Math.abs(page.fine_angle_deg) >= 0.05 || page.crop_rect !== null) && (
                      <div className="absolute bottom-1 right-1 flex items-center gap-1 px-1.5 py-0.5 rounded bg-lime-950/90 border border-lime-400/40 text-[9.5px] font-medium text-lime-200 shadow">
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
    </section>
  );
};
