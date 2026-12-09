import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { TopToolbar } from "./components/TopToolbar";
import { FolderTreePanel } from "./components/FolderTreePanel";
import { PreviewPanel } from "./components/PreviewPanel";
import { ThumbnailGrid } from "./components/ThumbnailGrid";
import { StatusBar } from "./components/StatusBar";
import { PageContextMenu, DeleteConfirmModal } from "./components/PageContextMenu";
import {
  buildProjectSnapshot,
  countSnapshotWork,
  saveSnapshotToIndexedDb,
} from "./projectBackup";
import {
  DirEntryInfo,
  formatBytes,
  InitialStateDto,
  LoadDirResponse,
  NormRect,
  OcrEngineKind,
  OcrFinishedEvent,
  OcrPageDoneEvent,
  PageItem,
  PagePlacement,
  PdfExportSettings,
  PdfFinishedEvent,
  PdfProgressEvent,
  ReorderPageResponse,
  resolveEffectivePage,
  SortMode,
} from "./types";

const LightboxViewer = lazy(() =>
  import("./components/LightboxViewer").then(({ LightboxViewer }) => ({ default: LightboxViewer }))
);

function formatRestoreStatus(
  dir: string,
  total: number,
  restoredCount: number,
  newCount: number,
  hasSaved: boolean
): string {
  if (hasSaved && newCount > 0) {
    return `${dir} — JPG ${total}장 (이전 작업 ${restoredCount}장 복원 · 새 파일 ${newCount}장 추가됨)`;
  }
  if (hasSaved) {
    return `${dir} — JPG ${total}장 (이전 작업 ${restoredCount}장 자동 복원됨)`;
  }
  return `${dir} — JPG ${total}장 불러옴`;
}

export default function App() {
  const [initializing, setInitializing] = useState(true);
  const initialStateRequest = useRef<Promise<InitialStateDto> | null>(null);
  const [currentDir, setCurrentDir] = useState("");
  const [quickLinks, setQuickLinks] = useState<DirEntryInfo[]>([]);
  const [drives, setDrives] = useState<string[]>([]);
  const [ocrLangs, setOcrLangs] = useState<[string, string][]>([]);
  const [selectedLang, setSelectedLang] = useState<string | null>(null);
  const [ocrEngine, setOcrEngine] = useState<OcrEngineKind>("PaddleOcr");
  const [sortMode, setSortMode] = useState<SortMode>("PageNumberKeepUnnumberedPos");

  const [pages, setPages] = useState<PageItem[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [thumbSize, setThumbSize] = useState(160);
  const [showOcrBoxes, setShowOcrBoxes] = useState(true);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxStartCrop, setLightboxStartCrop] = useState(false);
  const [lightboxInitialTargets, setLightboxInitialTargets] = useState<string[] | undefined>(
    undefined
  );
  const [checkedPaths, setCheckedPaths] = useState<string[]>([]);
  const [treeRefreshToken, setTreeRefreshToken] = useState(0);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    page: PageItem;
  } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PageItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [settings, setSettings] = useState<PdfExportSettings>({
    resize_enabled: true,
    max_long_edge: 1600,
    jpeg_quality: 75,
    embed_ocr_text: true,
  });

  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrDone, setOcrDone] = useState(0);
  const [ocrTotal, setOcrTotal] = useState(0);

  const [pdfRunning, setPdfRunning] = useState(false);
  const [pdfDone, setPdfDone] = useState(0);
  const [pdfTotal, setPdfTotal] = useState(0);
  const [pdfMessage, setPdfMessage] = useState("");
  const [lastPdf, setLastPdf] = useState<PdfFinishedEvent | null>(null);

  const [statusMessage, setStatusMessage] = useState(
    "폴더를 선택하고 'OCR 분석 & 정렬' 또는 'PDF 만들기'를 실행하세요."
  );
  const [backupLabel, setBackupLabel] = useState<string | null>(null);

  // Resizable panes
  const [sidebarWidth, setSidebarWidth] = useState(322);
  const [treeHeightPct, setTreeHeightPct] = useState(46);
  const sidebarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    const request = (initialStateRequest.current ??= invoke<InitialStateDto>("get_initial_state"));
    void (async () => {
      try {
        const init = await request;
        if (!active) return;
        setCurrentDir(init.current_dir);
        setQuickLinks(init.quick_links);
        setDrives(init.drives);
        setOcrLangs(init.ocr_langs);
        setSelectedLang(init.selected_lang);
        setOcrEngine(init.ocr_engine ?? "PaddleOcr");
        setSortMode(init.sort_mode);
        setPages(init.pages);
        setSelectedPath(init.pages[0]?.path ?? null);
        setBackupLabel(init.has_saved_project ? "자동 저장됨" : null);
        setStatusMessage(
          formatRestoreStatus(
            init.current_dir,
            init.pages.length,
            init.restored_count,
            init.new_count,
            init.has_saved_project
          )
        );
      } catch (err) {
        if (active) setStatusMessage(`초기화 오류: ${String(err)}`);
      } finally {
        if (active) setInitializing(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsubs: Promise<() => void>[] = [];

    unsubs.push(
      listen<string>("ocr-status", (event) => {
        setStatusMessage(event.payload);
      })
    );

    unsubs.push(
      listen<OcrPageDoneEvent>("ocr-page-done", (event) => {
        const p = event.payload;
        setOcrDone(p.done);
        setOcrTotal(p.total);
        setStatusMessage(`OCR 분석 중 (${p.done} / ${p.total})...`);
        setPages((prev) =>
          prev.map((item) =>
            item.path === p.path
              ? {
                  ...item,
                  detected_page: p.detected_page,
                  effective_page: item.is_manual ? item.effective_page : p.detected_page,
                  page_num_bbox: p.page_num_bbox,
                  ocr_data: p.ocr_data,
                  ocr_status: p.ocr_status,
                }
              : item
          )
        );
      })
    );

    unsubs.push(
      listen<OcrFinishedEvent>("ocr-finished", (event) => {
        const payload = event.payload;
        setOcrRunning(false);
        setPages(payload.pages);
        if (payload.cancelled) {
          setStatusMessage("OCR 분석이 중지되었습니다.");
        } else {
          const detected = payload.pages.filter((x) => resolveEffectivePage(x) !== null).length;
          const missing = payload.pages.length - detected;
          setStatusMessage(
            `OCR 완료 (${payload.pages.length}장) — 페이지 번호 인식: ${detected}장, 미인식: ${missing}장`
          );
        }
      })
    );

    unsubs.push(
      listen<PdfProgressEvent>("pdf-progress", (event) => {
        setPdfDone(event.payload.done);
        setPdfTotal(event.payload.total);
        setPdfMessage(event.payload.message);
      })
    );

    unsubs.push(
      listen<PdfFinishedEvent>("pdf-finished", (event) => {
        const res = event.payload;
        setPdfRunning(false);
        if (res.ok) {
          setLastPdf(res);
          setStatusMessage(
            `PDF 생성 완료: ${res.output_path} (${formatBytes(res.bytes)} / 원본 총 ${formatBytes(res.raw_total_bytes)})`
          );
        } else {
          setStatusMessage(`PDF 생성 실패: ${res.error ?? "알 수 없는 오류"}`);
        }
      })
    );

    return () => {
      for (const u of unsubs) {
        void u.then((fn) => fn());
      }
    };
  }, []);

  const loadDirectory = useCallback(async (dir: string) => {
    if (!dir) return;
    try {
      const res = await invoke<LoadDirResponse>("load_directory", { dir });
      setCurrentDir(res.current_dir);
      setSortMode(res.sort_mode);
      setPages(res.pages);
      setSelectedPath(res.pages[0]?.path ?? null);
      setCheckedPaths([]);
      setLightboxInitialTargets(undefined);
      setLightboxOpen(false);
      setContextMenu(null);
      setPendingDelete(null);
      setOcrRunning(false);
      setLastPdf(null);
      setBackupLabel(res.has_saved_project ? "자동 저장됨" : null);
      setStatusMessage(
        formatRestoreStatus(
          res.current_dir,
          res.pages.length,
          res.restored_count,
          res.new_count,
          res.has_saved_project
        )
      );
    } catch (err) {
      setStatusMessage(String(err));
    }
  }, []);

  const handlePickFolder = async () => {
    const picked = await invoke<string | null>("pick_folder", {
      initialDir: currentDir || null,
    });
    if (picked) {
      await loadDirectory(picked);
    }
  };

  const handleGoUp = () => {
    if (!currentDir) return;
    const trimmed = currentDir.replace(/\\+$/, "");
    const idx = trimmed.lastIndexOf("\\");
    if (idx <= 0) return;
    let parent = trimmed.slice(0, idx);
    if (/^[A-Za-z]:$/.test(parent)) {
      parent += "\\";
    }
    void loadDirectory(parent);
  };

  const handleStartOcr = async (onlyPending: boolean) => {
    if (pages.length === 0 || ocrRunning) return;
    const targetCount = onlyPending
      ? pages.filter((p) => p.ocr_status !== "Done").length
      : pages.length;
    if (targetCount === 0) {
      setStatusMessage("모든 페이지가 이미 분석되었습니다.");
      return;
    }

    setOcrRunning(true);
    setOcrDone(0);
    setOcrTotal(targetCount);
    setPages((prev) =>
      prev.map((p) =>
        !onlyPending || p.ocr_status !== "Done"
          ? { ...p, ocr_status: "Running" }
          : p
      )
    );
    setStatusMessage(`OCR 분석 중 (0 / ${targetCount})...`);
    try {
      const queued = await invoke<number>("start_ocr", {
        engine: ocrEngine,
        langTag: selectedLang,
        onlyPending,
      });
      setOcrTotal(queued);
    } catch (err) {
      setOcrRunning(false);
      setStatusMessage(`OCR 시작 실패: ${String(err)}`);
    }
  };

  const handleCancelOcr = async () => {
    await invoke("cancel_ocr");
  };

  const handleChangeSortMode = async (mode: SortMode) => {
    setSortMode(mode);
    const sorted = await invoke<PageItem[]>("set_sort_mode", { mode });
    setPages(sorted);
  };

  const handleSetManualPage = async (
    path: string,
    mode: "set" | "reset",
    value: number | null
  ) => {
    const updated = await invoke<PageItem[]>("set_manual_page", {
      path,
      mode,
      value,
    });
    setPages(updated);
  };

  const handleReorder = async (sourcePath: string, targetPath: string, placement: PagePlacement) => {
    try {
      const updated = await invoke<ReorderPageResponse>("reorder_page", {
        sourcePath,
        targetPath,
        placement,
      });
      setPages(updated.pages);
      setSortMode(updated.sort_mode);
      if (updated.changed) {
        setSelectedPath(sourcePath);
        setStatusMessage("페이지 순서를 변경했습니다.");
      }
    } catch (err) {
      setStatusMessage(String(err));
    }
  };

  const handleRotatePage = async (path: string, deltaDeg: number) => {
    try {
      const updated = await invoke<PageItem[]>("rotate_page", {
        path,
        deltaDeg,
      });
      setPages(updated);
    } catch (err) {
      setStatusMessage(String(err));
    }
  };

  const handleSetFineAngle = async (paths: string[], angleDeg: number) => {
    if (paths.length === 0) return;
    try {
      const updated = await invoke<PageItem[]>("set_fine_angle", {
        paths,
        angleDeg,
      });
      setPages(updated);
      const rounded = Math.round(angleDeg * 10) / 10;
      if (Math.abs(rounded) < 0.05) {
        setStatusMessage(`미세 각도 보정이 초기화되었습니다. (${paths.length}장)`);
      } else {
        setStatusMessage(
          `각도 보정 적용됨: ${rounded > 0 ? "+" : ""}${rounded.toFixed(1)}° · ${paths.length}장 (OCR 재분석 권장)`
        );
      }
    } catch (err) {
      setStatusMessage(String(err));
    }
  };

  const handleApplyCrop = async (
    paths: string[],
    cropRect: NormRect | null,
    label?: string,
    angleDeg?: number
  ) => {
    if (paths.length === 0) return false;
    try {
      const updated = await invoke<PageItem[]>("set_crop_rect", {
        paths,
        cropRect,
        angleDeg: angleDeg ?? null,
      });
      setPages(updated);
      const desc = label ?? (paths.length === 1 ? "현재 페이지" : `${paths.length}장`);
      if (cropRect) {
        const edits = angleDeg === undefined ? "자르기 영역" : `자르기·각도 ${angleDeg.toFixed(1)}°`;
        setStatusMessage(`${edits} 적용됨: ${desc} (OCR 재분석 권장)`);
      } else {
        setStatusMessage(`자르기 해제됨: ${desc}`);
      }
      return true;
    } catch (err) {
      setStatusMessage(String(err));
      return false;
    }
  };

  const handleResetTransforms = async (path: string) => {
    try {
      const updated = await invoke<PageItem[]>("reset_page_transforms", {
        path,
      });
      setPages(updated);
      setStatusMessage("회전 및 자르기가 초기화되었습니다.");
    } catch (err) {
      setStatusMessage(String(err));
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete || deleting) return;
    const target = pendingDelete;
    const oldIdx = pages.findIndex((p) => p.path === target.path);
    setDeleting(true);
    try {
      const updated = await invoke<PageItem[]>("delete_page_file", {
        path: target.path,
      });
      setPages(updated);
      setCheckedPaths((prev) => prev.filter((p) => p !== target.path));
      if (selectedPath === target.path) {
        if (updated.length === 0) {
          setSelectedPath(null);
          setLightboxOpen(false);
        } else {
          const nextIdx = Math.max(0, Math.min(oldIdx, updated.length - 1));
          setSelectedPath(updated[nextIdx].path);
        }
      }
      setPendingDelete(null);
      setStatusMessage(`휴지통으로 이동됨: ${target.file_name}`);
    } catch (err) {
      setPendingDelete(null);
      setStatusMessage(String(err));
    } finally {
      setDeleting(false);
    }
  };

  const handleExportPdf = async () => {
    if (pages.length === 0 || pdfRunning || ocrRunning) return;
    const folderName =
      currentDir.replace(/\\+$/, "").split("\\").pop() || "output";
    const defaultName = `${folderName}.pdf`;
    const outPath = await invoke<string | null>("pick_save_pdf", {
      initialDir: currentDir || null,
      defaultName,
    });
    if (!outPath) return;

    setPdfRunning(true);
    setPdfDone(0);
    setPdfTotal(pages.length);
    setPdfMessage("PDF 생성 준비 중...");
    setLastPdf(null);
    try {
      await invoke("start_pdf_export", {
        outputPath: outPath,
        settings,
        engine: ocrEngine,
        langTag: selectedLang,
      });
    } catch (err) {
      setPdfRunning(false);
      setStatusMessage(`PDF 내보내기 실패: ${String(err)}`);
    }
  };

  const handleCancelPdf = async () => {
    await invoke("cancel_pdf_export");
  };

  const handleBackupWorkspace = useCallback(async () => {
    if (pages.length === 0) {
      setStatusMessage("저장할 작업 내역이 없습니다.");
      return;
    }

    try {
      const savedPath = await invoke<string>("save_project_state");
      const snapshot = buildProjectSnapshot(currentDir, sortMode, pages);
      const counts = countSnapshotWork(snapshot);
      void saveSnapshotToIndexedDb(snapshot).catch(() => {});
      setBackupLabel("저장됨");
      setStatusMessage(
        `작업 저장 완료 (${savedPath}) — 총 ${counts.total}장 · OCR ${counts.ocrDone}장 · 회전/자르기 ${counts.transformed}장 · 수동번호 ${counts.manual}장`
      );
    } catch (err) {
      setStatusMessage(`작업 저장 실패: ${String(err)}`);
    }
  }, [currentDir, sortMode, pages]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleBackupWorkspace();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleBackupWorkspace]);

  const doneOcrCount = useMemo(
    () => pages.filter((p) => p.ocr_status === "Done").length,
    [pages]
  );
  const pendingOcrCount = pages.length - doneOcrCount;

  const selectedIndex = useMemo(() => {
    if (!selectedPath) return -1;
    return pages.findIndex((p) => p.path === selectedPath);
  }, [pages, selectedPath]);

  const selectedPage = selectedIndex >= 0 ? pages[selectedIndex] : null;

  // Horizontal sidebar resize
  const startSidebarResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: MouseEvent) => {
      setSidebarWidth(Math.max(250, Math.min(540, startW + (ev.clientX - startX))));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Vertical split resize between Folder Tree and Preview
  const startVerticalResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const el = sidebarRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientY - rect.top) / rect.height) * 100;
      setTreeHeightPct(Math.max(20, Math.min(72, pct)));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  if (initializing) return null;

  return (
    <div className="doc-workspace">
      <TopToolbar
        hasPages={pages.length > 0}
        ocrRunning={ocrRunning}
        ocrDone={ocrDone}
        ocrTotal={ocrTotal}
        doneOcrCount={doneOcrCount}
        pendingOcrCount={pendingOcrCount}
        pdfRunning={pdfRunning}
        pdfDone={pdfDone}
        pdfTotal={pdfTotal}
        pdfMessage={pdfMessage}
        sortMode={sortMode}
        settings={settings}
        backupLabel={backupLabel}
        onPickFolder={() => void handlePickFolder()}
        onRefresh={() => {
          void loadDirectory(currentDir);
          setTreeRefreshToken((t) => t + 1);
        }}
        onBackupWorkspace={() => void handleBackupWorkspace()}
        onStartOcr={(onlyPending) => void handleStartOcr(onlyPending)}
        onCancelOcr={() => void handleCancelOcr()}
        onChangeSortMode={(m) => void handleChangeSortMode(m)}
        onChangeSettings={setSettings}
        onExportPdf={() => void handleExportPdf()}
        onCancelPdf={() => void handleCancelPdf()}
      />

      {/* Main 3-Pane Workspace */}
      <div className="workspace-layout">
        {/* Left Sidebar: Folder Tree + Preview */}
        <aside
          ref={sidebarRef}
          style={{ width: `${sidebarWidth}px` }}
          className="workspace-sidebar"
        >
          <div style={{ height: `${treeHeightPct}%` }} className="glass-panel folder-panel">
            <FolderTreePanel
              currentDir={currentDir}
              quickLinks={quickLinks}
              drives={drives}
              refreshToken={treeRefreshToken}
              onSelectDir={(d) => void loadDirectory(d)}
            />
          </div>

          <div
            onMouseDown={startVerticalResize}
            className="workspace-divider workspace-divider-row"
          />

          <div className="glass-panel preview-panel">
            <PreviewPanel
              page={selectedPage}
              pageIndex={selectedIndex}
              totalPages={pages.length}
              showOcrBoxes={showOcrBoxes}
              transformBusy={ocrRunning || pdfRunning}
              onToggleOcrBoxes={setShowOcrBoxes}
              onOpenLightbox={() => {
                if (selectedPage) {
                  setLightboxInitialTargets(undefined);
                  setLightboxStartCrop(false);
                  setLightboxOpen(true);
                }
              }}
              onOpenCrop={() => {
                if (selectedPage) {
                  setLightboxInitialTargets([selectedPage.path]);
                  setLightboxStartCrop(true);
                  setLightboxOpen(true);
                }
              }}
              onRotatePage={(path, delta) => void handleRotatePage(path, delta)}
              onResetTransforms={(path) => void handleResetTransforms(path)}
              onSetManualPage={(path, mode, val) => void handleSetManualPage(path, mode, val)}
              onReorder={(from, to) => {
                const source = pages[from];
                const target = pages[to];
                if (source && target) {
                  void handleReorder(source.path, target.path, from < to ? "after" : "before");
                }
              }}
              onContextMenuPage={(e, page) =>
                setContextMenu({ x: e.clientX, y: e.clientY, page })
              }
            />
          </div>
        </aside>

        {/* Horizontal Resize Handle */}
        <div
          onMouseDown={startSidebarResize}
          className="workspace-divider workspace-divider-column"
        />

        {/* Central Thumbnail Grid */}
        <ThumbnailGrid
          currentDir={currentDir}
          pages={pages}
          selectedPath={selectedPath}
          checkedPaths={checkedPaths}
          transformBusy={ocrRunning || pdfRunning}
          thumbSize={thumbSize}
          onChangeThumbSize={setThumbSize}
          onNavigateDir={(d) => void loadDirectory(d)}
          onGoUp={handleGoUp}
          onPickFolder={() => void handlePickFolder()}
          shortcutsEnabled={!lightboxOpen && !contextMenu && !pendingDelete}
          onSelect={(p) => setSelectedPath(p)}
          onChangeCheckedPaths={setCheckedPaths}
          onCropCheckedPages={() => {
            if (checkedPaths.length === 0) return;
            if (!selectedPath || !checkedPaths.includes(selectedPath)) {
              setSelectedPath(checkedPaths[0]);
            }
            setLightboxInitialTargets(checkedPaths);
            setLightboxStartCrop(true);
            setLightboxOpen(true);
          }}
          onClearCropCheckedPages={() =>
            void handleApplyCrop(checkedPaths, null, `선택 ${checkedPaths.length}장`)
          }
          onOpenLightbox={(p) => {
            setSelectedPath(p);
            setLightboxInitialTargets(undefined);
            setLightboxStartCrop(false);
            setLightboxOpen(true);
          }}
          onReorder={(source, target, placement) => void handleReorder(source, target, placement)}
          onContextMenuPage={(e, page) =>
            setContextMenu({ x: e.clientX, y: e.clientY, page })
          }
          onRequestDeletePage={(page) => {
            if (!pendingDelete) setPendingDelete(page);
          }}
        />
      </div>

      <StatusBar
        selectedPage={selectedPage}
        selectedIndex={selectedIndex}
        totalPages={pages.length}
        ocrEngine={ocrEngine}
        onChangeEngine={setOcrEngine}
        ocrLangs={ocrLangs}
        selectedLang={selectedLang}
        onChangeLang={setSelectedLang}
        statusMessage={statusMessage}
        lastPdf={lastPdf}
        onDismissPdfToast={() => setLastPdf(null)}
        onOpenPdf={(p) => void invoke("open_file_in_os", { path: p })}
        onRevealPdf={(p) => void invoke("reveal_in_explorer", { path: p })}
      />

      {lightboxOpen && selectedIndex >= 0 && (
        <Suspense
          fallback={
            <div role="status" className="viewer-overlay fixed inset-0 z-50 grid place-items-center bg-[#0b0c0d]/96 text-sm text-slate-300">
              이미지 뷰어를 여는 중…
            </div>
          }
        >
          <LightboxViewer
            pages={pages}
            currentIndex={selectedIndex}
            showOcrBoxes={showOcrBoxes}
            initialCropMode={lightboxStartCrop}
            initialSelectedPaths={lightboxInitialTargets}
            transformBusy={ocrRunning || pdfRunning}
            onToggleOcrBoxes={setShowOcrBoxes}
            onSelectIndex={(i) => {
              if (pages[i]) setSelectedPath(pages[i].path);
            }}
            onSetManualPage={(path, mode, val) => void handleSetManualPage(path, mode, val)}
            onRotatePage={(path, delta) => void handleRotatePage(path, delta)}
            onSetFineAngle={(paths, deg) => handleSetFineAngle(paths, deg)}
            onApplyCrop={handleApplyCrop}
            onResetTransforms={(path) => void handleResetTransforms(path)}
            onClose={() => {
              setLightboxStartCrop(false);
              setLightboxInitialTargets(undefined);
              setLightboxOpen(false);
            }}
          />
        </Suspense>
      )}

      {contextMenu && (
        <PageContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          page={contextMenu.page}
          onOpenLightbox={() => {
            setSelectedPath(contextMenu.page.path);
            setLightboxInitialTargets(undefined);
            setLightboxStartCrop(false);
            setLightboxOpen(true);
          }}
          onOpenCrop={() => {
            setSelectedPath(contextMenu.page.path);
            setLightboxInitialTargets([contextMenu.page.path]);
            setLightboxStartCrop(true);
            setLightboxOpen(true);
          }}
          onRotatePage={(delta) => void handleRotatePage(contextMenu.page.path, delta)}
          onResetTransforms={() => void handleResetTransforms(contextMenu.page.path)}
          onRevealInExplorer={() =>
            void invoke("reveal_in_explorer", { path: contextMenu.page.path })
          }
          onRequestDelete={() => setPendingDelete(contextMenu.page)}
          onClose={() => setContextMenu(null)}
        />
      )}

      {pendingDelete && (
        <DeleteConfirmModal
          page={pendingDelete}
          deleting={deleting}
          onConfirm={() => void handleConfirmDelete()}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}
