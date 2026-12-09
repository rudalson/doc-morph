import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Eye, X } from "lucide-react";
import { docImgUrl, PageItem } from "../types";

export function parsePageRange(
  expr: string,
  total: number
): { indices: number[]; error: string | null } {
  const trimmed = expr.trim();
  if (!trimmed) {
    return { indices: [], error: null };
  }
  const tokens = trimmed.split(/[,\s]+/).filter(Boolean);
  const picked = new Set<number>();
  const invalidMsg = `1~${total} 범위로 입력해 주세요 (예: 2-${total})`;

  for (const tok of tokens) {
    if (/^\d+$/.test(tok)) {
      const n = Number.parseInt(tok, 10);
      if (n < 1 || n > total) {
        return { indices: [], error: invalidMsg };
      }
      picked.add(n - 1);
      continue;
    }
    const rangeMatch = /^(\d*)[-~](\d*)$/.exec(tok);
    if (rangeMatch && (rangeMatch[1] !== "" || rangeMatch[2] !== "")) {
      const start = rangeMatch[1] === "" ? 1 : Number.parseInt(rangeMatch[1], 10);
      const end = rangeMatch[2] === "" ? total : Number.parseInt(rangeMatch[2], 10);
      if (start < 1 || end > total || start > end) {
        return { indices: [], error: invalidMsg };
      }
      for (let i = start; i <= end; i++) {
        picked.add(i - 1);
      }
      continue;
    }
    return { indices: [], error: invalidMsg };
  }

  return {
    indices: Array.from(picked).sort((a, b) => a - b),
    error: null,
  };
}

interface CropTargetPanelProps {
  pages: PageItem[];
  currentIndex: number;
  selectedPaths: Set<string>;
  transformBusy?: boolean;
  cropIncludesAngle: boolean;
  onChangeSelected: (next: Set<string>) => void;
  onInspectPage: (idx: number) => void;
  onApplySelected?: () => void;
  onClearSelected?: () => void;
  onApplyAngle?: () => void;
  onClosePanel: () => void;
}

type TargetViewFilter = "all" | "selected" | "unselected";

export const CropTargetPanel: React.FC<CropTargetPanelProps> = ({
  pages,
  currentIndex,
  selectedPaths,
  transformBusy = false,
  cropIncludesAngle,
  onChangeSelected,
  onInspectPage,
  onApplySelected,
  onClearSelected,
  onApplyAngle,
  onClosePanel,
}) => {
  const [rangeInput, setRangeInput] = useState("");
  const [viewFilter, setViewFilter] = useState<TargetViewFilter>("all");
  const lastClickedIdxRef = useRef<number | null>(currentIndex >= 0 ? currentIndex : null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const el = container.querySelector<HTMLElement>(`[data-crop-thumb="${currentIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, []);

  const parsedRange = useMemo(
    () => parsePageRange(rangeInput, pages.length),
    [rangeInput, pages.length]
  );

  const visibleEntries = useMemo(() => {
    return pages
      .map((page, idx) => ({ page, idx }))
      .filter(({ page }) => {
        const isSel = selectedPaths.has(page.path);
        if (viewFilter === "selected") return isSel;
        if (viewFilter === "unselected") return !isSel;
        return true;
      });
  }, [pages, selectedPaths, viewFilter]);

  const selectedHasCrop = useMemo(
    () => pages.some((p) => selectedPaths.has(p.path) && p.crop_rect !== null),
    [pages, selectedPaths]
  );

  const handleThumbClick = (e: React.MouseEvent, idx: number, path: string) => {
    const next = new Set(selectedPaths);
    const willSelect = !selectedPaths.has(path);

    if (e.shiftKey && lastClickedIdxRef.current !== null) {
      const anchor = lastClickedIdxRef.current;
      const start = Math.min(anchor, idx);
      const end = Math.max(anchor, idx);
      for (const entry of visibleEntries) {
        if (entry.idx >= start && entry.idx <= end) {
          if (willSelect) {
            next.add(entry.page.path);
          } else {
            next.delete(entry.page.path);
          }
        }
      }
    } else {
      if (willSelect) {
        next.add(path);
      } else {
        next.delete(path);
      }
    }

    lastClickedIdxRef.current = idx;
    onChangeSelected(next);
  };

  const applyRangeDelta = (mode: "add" | "remove") => {
    if (parsedRange.error || parsedRange.indices.length === 0) return;
    const next = new Set(selectedPaths);
    for (const idx of parsedRange.indices) {
      const p = pages[idx];
      if (!p) continue;
      if (mode === "add") {
        next.add(p.path);
      } else {
        next.delete(p.path);
      }
    }
    onChangeSelected(next);
  };

  const currentPath = pages[currentIndex]?.path;

  return (
    <aside className="w-80 lg:w-96 shrink-0 border-l border-white/10 bg-[#1b221c] flex flex-col min-h-0 select-none">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-slate-100">적용 대상 선택</span>
          <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[10.5px] font-semibold text-emerald-200 tabular-nums">
            {selectedPaths.size} / {pages.length}장
          </span>
        </div>
        <button
          type="button"
          onClick={onClosePanel}
          title="대상 선택 패널 닫기"
          className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Quick Preset Chips + Range Add/Exclude */}
      <div className="px-3 py-2.5 border-b border-white/8 space-y-2 shrink-0 bg-[#151a16]/70">
        <div className="flex items-center gap-1 flex-wrap">
          <button
            type="button"
            onClick={() => {
              if (currentPath) onChangeSelected(new Set([currentPath]));
            }}
            className="px-2 py-1 rounded bg-white/6 hover:bg-white/14 text-[10.5px] text-slate-200 border border-white/8 transition cursor-pointer"
          >
            현재만
          </button>
          <button
            type="button"
            onClick={() =>
              onChangeSelected(new Set(pages.slice(currentIndex).map((p) => p.path)))
            }
            className="px-2 py-1 rounded bg-white/6 hover:bg-white/14 text-[10.5px] text-slate-200 border border-white/8 transition cursor-pointer"
          >
            현재 이후
          </button>
          <button
            type="button"
            onClick={() => onChangeSelected(new Set(pages.map((p) => p.path)))}
            className="px-2 py-1 rounded bg-white/6 hover:bg-white/14 text-[10.5px] text-slate-200 border border-white/8 transition cursor-pointer"
          >
            전체
          </button>
          <button
            type="button"
            onClick={() =>
              onChangeSelected(
                new Set(pages.filter((_, i) => i % 2 === 0).map((p) => p.path))
              )
            }
            className="px-2 py-1 rounded bg-white/6 hover:bg-white/14 text-[10.5px] text-slate-200 border border-white/8 transition cursor-pointer"
          >
            홀수
          </button>
          <button
            type="button"
            disabled={pages.length < 2}
            onClick={() =>
              onChangeSelected(
                new Set(pages.filter((_, i) => i % 2 === 1).map((p) => p.path))
              )
            }
            className="px-2 py-1 rounded bg-white/6 hover:bg-white/14 disabled:opacity-40 text-[10.5px] text-slate-200 border border-white/8 transition cursor-pointer"
          >
            짝수
          </button>
          <button
            type="button"
            onClick={() => {
              const next = new Set<string>();
              for (const p of pages) {
                if (!selectedPaths.has(p.path)) next.add(p.path);
              }
              onChangeSelected(next);
            }}
            className="px-2 py-1 rounded bg-white/6 hover:bg-white/14 text-[10.5px] text-slate-200 border border-white/8 transition cursor-pointer"
          >
            반전
          </button>
          <button
            type="button"
            onClick={() => onChangeSelected(new Set())}
            className="px-2 py-1 rounded bg-white/6 hover:bg-rose-500/20 text-[10.5px] text-slate-300 hover:text-rose-200 border border-white/8 transition cursor-pointer"
          >
            비우기
          </button>
        </div>

        {/* Range Add / Exclude Input */}
        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={rangeInput}
              onChange={(e) => setRangeInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !parsedRange.error && parsedRange.indices.length > 0) {
                  applyRangeDelta("add");
                }
              }}
              placeholder="예: 2-268, 4-100"
              className="flex-1 min-w-0 px-2 py-1 rounded bg-[#141914] border border-white/15 text-[11px] text-white placeholder:text-slate-500 focus:outline-none focus:border-lime-400"
            />
            <button
              type="button"
              disabled={Boolean(parsedRange.error) || parsedRange.indices.length === 0}
              onClick={() => applyRangeDelta("add")}
              className="px-2 py-1 rounded bg-lime-800/80 hover:bg-lime-700 disabled:opacity-40 text-[10.5px] font-semibold text-white transition cursor-pointer shrink-0"
            >
              +추가
            </button>
            <button
              type="button"
              disabled={Boolean(parsedRange.error) || parsedRange.indices.length === 0}
              onClick={() => applyRangeDelta("remove")}
              className="px-2 py-1 rounded bg-white/8 hover:bg-rose-500/25 disabled:opacity-40 text-[10.5px] font-semibold text-slate-200 border border-white/10 transition cursor-pointer shrink-0"
            >
              -제외
            </button>
          </div>
          {parsedRange.error && (
            <div className="text-[10px] text-rose-300">{parsedRange.error}</div>
          )}
        </div>

        {/* View filter tabs */}
        <div className="grid grid-cols-3 gap-1 bg-[#141914] p-0.5 rounded-lg border border-white/8">
          {(
            [
              ["all", `전체 (${pages.length})`],
              ["selected", `선택됨 (${selectedPaths.size})`],
              ["unselected", `미선택 (${pages.length - selectedPaths.size})`],
            ] as [TargetViewFilter, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setViewFilter(key)}
              className={`py-1 rounded-md text-[10.5px] font-medium transition cursor-pointer ${
                viewFilter === key
                  ? "bg-lime-300 text-lime-950 shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Thumbnail Picker Grid */}
      <div
        ref={listRef}
        className="flex-1 min-h-0 overflow-y-auto p-2.5 grid grid-cols-3 gap-2 content-start"
      >
        {visibleEntries.length === 0 ? (
          <div className="col-span-3 py-10 text-center text-[11px] text-slate-500">
            조건에 맞는 페이지가 없습니다.
          </div>
        ) : (
          visibleEntries.map(({ page: p, idx }) => {
            const isSel = selectedPaths.has(p.path);
            const isCurrent = idx === currentIndex;
            return (
              <div
                key={p.path}
                data-crop-thumb={idx}
                onClick={(e) => handleThumbClick(e, idx, p.path)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onInspectPage(idx);
                }}
                title={`#${idx + 1} ${p.file_name}\n클릭: 선택/해제 · Shift+클릭: 범위 · 더블클릭: 캔버스 미리보기`}
                className={`group relative rounded-lg p-1 cursor-pointer transition border ${
                  isSel
                    ? "bg-emerald-950/40 border-emerald-400/80 ring-1 ring-emerald-400/40"
                    : isCurrent
                      ? "bg-lime-950/30 border-lime-400/50 hover:border-white/30"
                      : "bg-[#252d25] border-white/8 hover:border-white/25"
                }`}
              >
                {/* Image */}
                <div className="relative aspect-[3/4] w-full rounded bg-[#101510] overflow-hidden flex items-center justify-center">
                  <img
                    src={docImgUrl(p.path, 320, p.edit_version)}
                    alt={p.file_name}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="max-w-full max-h-full object-contain"
                  />

                  {/* Top-left #number */}
                  <span className="absolute top-1 left-1 px-1 py-0.2 rounded bg-black/75 text-[9.5px] font-semibold text-slate-200 tabular-nums">
                    #{idx + 1}
                  </span>

                  {/* Top-right Checkmark */}
                  <span
                    className={`absolute top-1 right-1 w-4 h-4 rounded flex items-center justify-center border transition ${
                      isSel
                        ? "bg-emerald-500 border-emerald-300 text-white shadow"
                        : "bg-black/55 border-white/30 text-transparent group-hover:border-white/60"
                    }`}
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>

                  {/* Hover Preview Button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onInspectPage(idx);
                    }}
                    title="이 페이지를 캔버스에 띄워 자르기 위치 확인"
                    className="absolute bottom-1 left-1 opacity-0 group-hover:opacity-100 p-1 rounded bg-black/80 hover:bg-lime-800 text-slate-200 hover:text-white transition cursor-pointer"
                  >
                    <Eye className="w-2.5 h-2.5" />
                  </button>

                  {/* Status chips (bottom-right) */}
                  <div className="absolute bottom-1 right-1 flex items-center gap-0.5 pointer-events-none">
                    {isCurrent && (
                      <span className="px-1 py-0.2 rounded bg-lime-800/90 text-[8.5px] font-semibold text-white">
                        현재
                      </span>
                    )}
                    {p.crop_rect !== null && (
                      <span className="px-1 py-0.2 rounded bg-lime-200/90 text-[8.5px] font-semibold text-lime-950">
                        잘림
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Sticky Footer */}
      <div className="px-3 py-2.5 border-t border-white/10 bg-[#151a16] space-y-2 shrink-0">
        <div className="text-[10px] text-slate-400 text-center">
          클릭: 선택 · Shift+클릭: 범위 · 더블클릭: 캔버스 미리보기
        </div>
        {onApplySelected && (
          <button
            type="button"
            disabled={transformBusy || selectedPaths.size === 0}
            onClick={onApplySelected}
            className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:pointer-events-none text-white text-xs font-semibold shadow-md shadow-emerald-950/50 transition cursor-pointer"
          >
            선택한 {selectedPaths.size}장에 {cropIncludesAngle ? "자르기·각도" : "자르기"} 적용
          </button>
        )}
        {onApplyAngle && (
          <button
            type="button"
            disabled={transformBusy || selectedPaths.size === 0}
            onClick={onApplyAngle}
            className="w-full py-2 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-sky-100 text-xs font-semibold disabled:opacity-40 transition cursor-pointer"
          >
            선택한 {selectedPaths.size}장에 각도만 적용
          </button>
        )}
        {onClearSelected && selectedHasCrop && (
          <button
            type="button"
            disabled={transformBusy}
            onClick={onClearSelected}
            className="w-full py-1.5 rounded-lg bg-white/6 hover:bg-lime-400/20 disabled:opacity-40 text-lime-200 border border-white/10 text-[11px] font-medium transition cursor-pointer"
          >
            선택 자르기 해제
          </button>
        )}
      </div>
    </aside>
  );
};
