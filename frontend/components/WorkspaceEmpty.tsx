import { useRef } from "react";
import type { PointerEvent } from "react";
import { ArrowUpRight, FolderOpen, ScanLine, SearchX } from "lucide-react";

interface WorkspaceEmptyProps {
  filtered: boolean;
  onPickFolder: () => void;
  onResetFilters: () => void;
}

export function WorkspaceEmpty({ filtered, onPickFolder, onResetFilters }: WorkspaceEmptyProps) {
  const artworkRef = useRef<HTMLDivElement>(null);

  function tiltArtwork(event: PointerEvent<HTMLDivElement>) {
    const artwork = artworkRef.current;
    if (!artwork || event.pointerType !== "mouse") return;

    const bounds = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    const y = (event.clientY - bounds.top) / bounds.height - 0.5;
    artwork.style.setProperty("--tilt-x", `${y * -14}deg`);
    artwork.style.setProperty("--tilt-y", `${x * 20}deg`);
  }

  function resetTilt() {
    artworkRef.current?.style.removeProperty("--tilt-x");
    artworkRef.current?.style.removeProperty("--tilt-y");
  }

  if (filtered) {
    return (
      <div className="empty-filtered">
        <SearchX aria-hidden="true" size={30} strokeWidth={1.4} />
        <h2>조건에 맞는 이미지가 없습니다</h2>
        <button type="button" className="studio-button" onClick={onResetFilters}>
          필터 초기화
        </button>
      </div>
    );
  }

  return (
    <div className="empty-workspace" onPointerMove={tiltArtwork} onPointerLeave={resetTilt}>
      <div className="glass-art" ref={artworkRef} aria-hidden="true">
        <div className="glass-art-halo" />
        <div className="glass-art-assembly">
          <div className="glass-sheet glass-sheet-back" />
          <div className="glass-sheet glass-sheet-middle" />
          <div className="glass-sheet glass-sheet-front">
            <div className="glass-sheet-window"><ScanLine size={44} strokeWidth={1.25} /></div>
            <div className="glass-sheet-lines"><i /><i /><i /></div>
          </div>
        </div>
      </div>
      <div className="empty-workspace-copy">
        <h2>이 폴더에는 JPG가 없습니다</h2>
        <p>스캔 이미지가 있는 폴더를 열어 작업을 시작하세요.</p>
        <button type="button" className="studio-button empty-open-button" onClick={onPickFolder}>
          <FolderOpen size={16} aria-hidden="true" />
          폴더 열기
          <ArrowUpRight size={14} className="button-arrow" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
