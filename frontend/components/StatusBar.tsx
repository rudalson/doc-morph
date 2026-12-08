import React from "react";
import { CheckCircle2, ExternalLink, FolderOpen, X } from "lucide-react";
import {
  formatBytes,
  OcrEngineKind,
  PageItem,
  PdfFinishedEvent,
  resolveEffectivePage,
} from "../types";

interface StatusBarProps {
  selectedPage: PageItem | null;
  selectedIndex: number;
  totalPages: number;
  ocrEngine: OcrEngineKind;
  onChangeEngine: (engine: OcrEngineKind) => void;
  ocrLangs: [string, string][];
  selectedLang: string | null;
  onChangeLang: (tag: string) => void;
  statusMessage: string;
  lastPdf: PdfFinishedEvent | null;
  onDismissPdfToast: () => void;
  onOpenPdf: (path: string) => void;
  onRevealPdf: (path: string) => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  selectedPage,
  selectedIndex,
  totalPages,
  ocrEngine,
  onChangeEngine,
  ocrLangs,
  selectedLang,
  onChangeLang,
  statusMessage,
  lastPdf,
  onDismissPdfToast,
  onOpenPdf,
  onRevealPdf,
}) => {
  const eff = selectedPage ? resolveEffectivePage(selectedPage) : null;
  const activeLangDisplay =
    ocrLangs.find(([tag]) => tag === selectedLang)?.[1] ?? selectedLang ?? "없음";

  const savedPct =
    lastPdf && lastPdf.ok && lastPdf.raw_total_bytes > 0
      ? Math.round((1 - lastPdf.bytes / lastPdf.raw_total_bytes) * 100)
      : null;

  return (
    <>
      {lastPdf && lastPdf.ok && (
        <div className="fixed bottom-10 right-4 z-40 max-w-md rounded-xl bg-[#161c29]/95 backdrop-blur-md border border-emerald-400/35 shadow-2xl shadow-black/60 p-3.5 flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">PDF 생성 완료</span>
              <button
                type="button"
                onClick={onDismissPdfToast}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="text-[11px] text-slate-300 truncate">{lastPdf.output_path}</div>
            <div className="text-[11px] text-emerald-300 font-medium">
              {formatBytes(lastPdf.bytes)} (원본 총 {formatBytes(lastPdf.raw_total_bytes)}
              {savedPct !== null && savedPct > 0 ? ` · ${savedPct}% 절감` : ""})
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onOpenPdf(lastPdf.output_path)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 text-[11px] font-medium border border-emerald-400/30 cursor-pointer"
              >
                <ExternalLink className="w-3 h-3" />
                PDF 열기
              </button>
              <button
                type="button"
                onClick={() => onRevealPdf(lastPdf.output_path)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/8 hover:bg-white/15 text-slate-200 text-[11px] font-medium border border-white/10 cursor-pointer"
              >
                <FolderOpen className="w-3 h-3" />
                폴더에서 보기
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="h-7 shrink-0 border-t border-white/8 bg-[#10141e] px-3.5 flex items-center justify-between gap-3 text-[11px] text-slate-400 select-none">
        <div className="flex items-center gap-3 min-w-0">
          {selectedPage ? (
            <span className="text-slate-300 shrink-0">
              {selectedPage.orig_width} × {selectedPage.orig_height} (
              {((selectedPage.orig_width * selectedPage.orig_height) / 1_000_000).toFixed(2)} MP) ·{" "}
              {formatBytes(selectedPage.file_size)} · 페이지:{" "}
              <strong className="text-white">{eff !== null ? eff : "없음"}</strong> ·{" "}
              {selectedIndex + 1} / {totalPages}
            </span>
          ) : (
            <span>선택된 이미지 없음</span>
          )}
          <span className="text-slate-600">|</span>
          <span className="truncate text-slate-400">{statusMessage}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-slate-500">엔진:</span>
          <select
            value={ocrEngine}
            onChange={(e) => onChangeEngine(e.target.value as OcrEngineKind)}
            className="bg-white/5 text-slate-200 text-[11px] rounded px-1.5 py-0.5 border border-white/10 focus:outline-none cursor-pointer"
          >
            <option value="PaddleOcr" className="bg-[#171b26] text-slate-100">
              PaddleOCR v5 (고정밀)
            </option>
            <option value="WindowsOcr" className="bg-[#171b26] text-slate-100">
              Windows OCR (기본)
            </option>
          </select>

          {ocrEngine === "WindowsOcr" &&
            (ocrLangs.length > 1 ? (
              <select
                value={selectedLang ?? ""}
                onChange={(e) => onChangeLang(e.target.value)}
                className="bg-white/5 text-slate-200 text-[11px] rounded px-1.5 py-0.5 border border-white/10 focus:outline-none cursor-pointer"
              >
                {ocrLangs.map(([tag, name]) => (
                  <option key={tag} value={tag} className="bg-[#171b26] text-slate-100">
                    {name} ({tag})
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-slate-500">({activeLangDisplay})</span>
            ))}
        </div>
      </footer>
    </>
  );
};
