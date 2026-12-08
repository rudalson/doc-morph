import React, { useEffect, useRef, useState } from "react";
import {
  FileText,
  FolderOpen,
  RefreshCw,
  Save,
  ScanText,
  SlidersHorizontal,
  Square,
  Check,
} from "lucide-react";
import {
  PdfExportSettings,
  SORT_MODE_OPTIONS,
  SortMode,
} from "../types";

const brandIconUrl = new URL("../../icons/icon.svg", import.meta.url).href;

interface TopToolbarProps {
  hasPages: boolean;
  ocrRunning: boolean;
  ocrDone: number;
  ocrTotal: number;
  doneOcrCount: number;
  pendingOcrCount: number;
  pdfRunning: boolean;
  pdfDone: number;
  pdfTotal: number;
  pdfMessage: string;
  sortMode: SortMode;
  settings: PdfExportSettings;
  backupLabel: string | null;
  onPickFolder: () => void;
  onRefresh: () => void;
  onBackupWorkspace: () => void;
  onStartOcr: (onlyPending: boolean) => void;
  onCancelOcr: () => void;
  onChangeSortMode: (mode: SortMode) => void;
  onChangeSettings: (next: PdfExportSettings) => void;
  onExportPdf: () => void;
  onCancelPdf: () => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  hasPages,
  ocrRunning,
  ocrDone,
  ocrTotal,
  doneOcrCount,
  pendingOcrCount,
  pdfRunning,
  pdfDone,
  pdfTotal,
  pdfMessage,
  sortMode,
  settings,
  backupLabel,
  onPickFolder,
  onRefresh,
  onBackupWorkspace,
  onStartOcr,
  onCancelOcr,
  onChangeSortMode,
  onChangeSettings,
  onExportPdf,
  onCancelPdf,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!settingsOpen) return;
    const handleDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSettingsOpen(false);
    };
    window.addEventListener("mousedown", handleDown);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleDown);
      window.removeEventListener("keydown", handleKey);
    };
  }, [settingsOpen]);

  const ocrPct = ocrTotal > 0 ? Math.round((ocrDone / ocrTotal) * 100) : 0;
  const pdfPct = pdfTotal > 0 ? Math.round((pdfDone / pdfTotal) * 100) : 0;

  return (
    <header className="glass-panel studio-toolbar">
      {/* Brand + Folder actions */}
      <div className="toolbar-group">
        <div className="studio-brand">
          <img className="brand-icon" src={brandIconUrl} width={36} height={36} alt="" />
          <div className="brand-copy">
            <strong>DocMorph</strong>
            <span>JPG → 검색 가능한 PDF</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onPickFolder}
          className="studio-button folder-open-button"
        >
          <FolderOpen size={15} aria-hidden="true" />
          폴더 열기
        </button>

        <button
          type="button"
          onClick={onRefresh}
          title="새로고침"
          aria-label="새로고침"
          className="studio-button studio-icon-button refresh-button"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          disabled={!hasPages}
          onClick={onBackupWorkspace}
          title="현재 폴더의 .docmorph.json에 OCR·회전·자르기·정렬 작업을 즉시 저장합니다 (Ctrl+S)"
          aria-label={backupLabel ?? "작업 저장"}
          className="studio-button save-button"
        >
          <Save size={15} aria-hidden="true" />
          <span>{backupLabel ?? "작업 저장"}</span>
        </button>
      </div>

      {/* Center workflow: OCR & Sort */}
      <div className="toolbar-group toolbar-workflow">
        {ocrRunning ? (
          <div className="workflow-progress">
            <div className="w-28">
              <div className="flex items-center justify-between text-[10px] text-lime-200 mb-1 font-medium">
                <span>OCR 분석 중</span>
                <span>{ocrDone}/{ocrTotal}</span>
              </div>
              <div className="progress-track" role="progressbar" aria-label="OCR 분석 진행률" aria-valuenow={ocrPct}>
                <div className="progress-fill" style={{ transform: `scaleX(${ocrPct / 100})` }} />
              </div>
            </div>
            <button
              type="button"
              onClick={onCancelOcr}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 text-[11px] font-medium transition cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              중지
            </button>
          </div>
        ) : doneOcrCount > 0 && pendingOcrCount > 0 ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!hasPages || pdfRunning}
              onClick={() => onStartOcr(true)}
              title="기존 OCR 결과가 있는 페이지는 유지하고 아직 분석되지 않은 새/수정 페이지만 OCR합니다"
              className="studio-button scan-button"
            >
              <ScanText className="w-3.5 h-3.5 text-lime-300" />
              미분석 {pendingOcrCount}장 OCR{sortMode === "ManualOrder" ? "" : " & 정렬"}
            </button>
            <button
              type="button"
              disabled={!hasPages || pdfRunning}
              onClick={() => onStartOcr(false)}
              title="모든 페이지를 처음부터 다시 OCR 분석합니다"
              className="studio-button repeat-scan-button"
            >
              전체 재분석
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={!hasPages || pdfRunning}
            onClick={() => onStartOcr(false)}
            className="studio-button scan-button"
          >
            <ScanText className="w-3.5 h-3.5 text-lime-300" />
            {doneOcrCount > 0 ? "전체 다시 OCR" : sortMode === "ManualOrder" ? "OCR 분석" : "OCR 분석 & 정렬"}
          </button>
        )}

        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-slate-400 hidden lg:inline">정렬</span>
          <select
            value={sortMode}
            onChange={(e) => onChangeSortMode(e.target.value as SortMode)}
            aria-label="페이지 정렬 방식"
            className="studio-input sort-select"
          >
            {SORT_MODE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Right actions: PDF Settings Popover + Export CTA */}
      <div className="toolbar-group relative" ref={popoverRef}>
        <button
          type="button"
          onClick={() => setSettingsOpen((v) => !v)}
          className="studio-button settings-button"
          aria-expanded={settingsOpen}
          aria-controls={settingsOpen ? "pdf-settings" : undefined}
          aria-label="PDF 설정"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-slate-300" />
          <span className="font-medium">
            {settings.resize_enabled ? `${settings.max_long_edge}px` : "원본"} · Q{settings.jpeg_quality}
            {settings.embed_ocr_text ? " · OCR" : ""}
          </span>
        </button>

        {settingsOpen && (
          <div id="pdf-settings" className="studio-popover settings-popover absolute right-0 top-11 w-80 p-4 z-50 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">PDF 압축 및 OCR 설정</span>
            </div>

            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <div className="text-xs font-medium text-slate-200">이미지 리사이즈</div>
                <div className="text-[11px] text-slate-400">큰 스캔 이미지를 축소해 용량 절감</div>
              </div>
              <input
                type="checkbox"
                checked={settings.resize_enabled}
                onChange={(e) =>
                  onChangeSettings({ ...settings, resize_enabled: e.target.checked })
                }
                className="w-4 h-4 accent-lime-500 rounded cursor-pointer"
              />
            </label>

            {settings.resize_enabled && (
              <div>
                <div className="text-[11px] text-slate-300 mb-1.5 font-medium">긴 변 최대 해상도</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[1200, 1600, 2000, 2400].map((edge) => {
                    const active = settings.max_long_edge === edge;
                    return (
                      <button
                        key={edge}
                        type="button"
                        onClick={() =>
                          onChangeSettings({ ...settings, max_long_edge: edge })
                        }
                        className={`py-1.5 rounded-md text-xs font-medium border transition cursor-pointer ${
                          active
                            ? "bg-lime-300 border-lime-300 text-lime-950"
                            : "bg-white/5 hover:bg-white/10 border-white/10 text-slate-300"
                        }`}
                      >
                        {edge}px
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="text-slate-300 font-medium">JPEG 압축 품질</span>
                <span className="text-lime-300 font-semibold">{settings.jpeg_quality}</span>
              </div>
              <input
                type="range"
                min={40}
                max={95}
                value={settings.jpeg_quality}
                onChange={(e) =>
                  onChangeSettings({ ...settings, jpeg_quality: Number(e.target.value) })
                }
                className="w-full accent-lime-500 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-slate-500 mt-0.5">
                <span>작은 용량 (40)</span>
                <span>고화질 (95)</span>
              </div>
            </div>

            <label className="flex items-center justify-between pt-2 border-t border-white/8 cursor-pointer">
              <div>
                <div className="text-xs font-medium text-slate-200">OCR 텍스트 레이어 포함</div>
                <div className="text-[11px] text-slate-400">PDF 본문 검색·복사 가능</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="OCR 텍스트 레이어 포함"
                aria-checked={settings.embed_ocr_text}
                onClick={() =>
                  onChangeSettings({ ...settings, embed_ocr_text: !settings.embed_ocr_text })
                }
                className={`w-5 h-5 rounded flex items-center justify-center border transition cursor-pointer ${
                  settings.embed_ocr_text
                    ? "bg-emerald-500 border-emerald-400 text-white"
                    : "bg-white/5 border-white/15 text-transparent"
                }`}
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            </label>
          </div>
        )}

        {pdfRunning ? (
          <div className="workflow-progress">
            <div className="w-32">
              <div className="flex items-center justify-between text-[10px] text-lime-200 mb-1 truncate">
                <span className="truncate">{pdfMessage || "PDF 생성 중"}</span>
                <span className="ml-1 shrink-0">{pdfPct}%</span>
              </div>
              <div className="progress-track" role="progressbar" aria-label="PDF 생성 진행률" aria-valuenow={pdfPct}>
                <div className="progress-fill" style={{ transform: `scaleX(${pdfPct / 100})` }} />
              </div>
            </div>
            <button
              type="button"
              onClick={onCancelPdf}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 text-[11px] font-medium transition cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              중지
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={!hasPages || ocrRunning}
            onClick={onExportPdf}
            className="studio-button studio-primary export-button"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF 만들기
          </button>
        )}
      </div>
    </header>
  );
};
