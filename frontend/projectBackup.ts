import {
  NormRect,
  OcrStatus,
  PageItem,
  PageOcrData,
  SortMode,
} from "./types";

export interface SavedPageState {
  file_size: number;
  rotation_deg: number;
  fine_angle_deg?: number;
  crop_rect: NormRect | null;
  is_manual: boolean;
  manual_value: number | null;
  detected_page: number | null;
  page_num_bbox: NormRect | null;
  ocr_data: PageOcrData | null;
  ocr_status: OcrStatus;
}

export interface SavedProjectFile {
  version: 1;
  saved_at: string;
  current_dir: string;
  sort_mode: SortMode;
  page_order: string[];
  pages: Record<string, SavedPageState>;
}

export interface SnapshotStats {
  total: number;
  ocrDone: number;
  transformed: number;
  manual: number;
}

export function buildProjectSnapshot(
  currentDir: string,
  sortMode: SortMode,
  pages: PageItem[]
): SavedProjectFile {
  const page_order: string[] = [];
  const savedPages: Record<string, SavedPageState> = {};

  for (const p of pages) {
    page_order.push(p.file_name);
    const status: OcrStatus = p.ocr_status === "Running" ? "Pending" : p.ocr_status;
    savedPages[p.file_name] = {
      file_size: p.file_size,
      rotation_deg: p.rotation_deg,
      fine_angle_deg: p.fine_angle_deg,
      crop_rect: p.crop_rect,
      is_manual: p.is_manual,
      manual_value: p.is_manual ? p.effective_page : null,
      detected_page: p.detected_page,
      page_num_bbox: p.page_num_bbox,
      ocr_data: p.ocr_data,
      ocr_status: status,
    };
  }

  return {
    version: 1,
    saved_at: new Date().toISOString(),
    current_dir: currentDir,
    sort_mode: sortMode,
    page_order,
    pages: savedPages,
  };
}

export function countSnapshotWork(snapshot: SavedProjectFile): SnapshotStats {
  const entries = Object.values(snapshot.pages);
  let ocrDone = 0;
  let transformed = 0;
  let manual = 0;

  for (const s of entries) {
    if (s.ocr_status === "Done" || s.ocr_data !== null) {
      ocrDone += 1;
    }
    if (s.rotation_deg % 360 !== 0 || Math.abs(s.fine_angle_deg ?? 0) >= 0.05 || s.crop_rect !== null) {
      transformed += 1;
    }
    if (s.is_manual) {
      manual += 1;
    }
  }

  return {
    total: snapshot.page_order.length,
    ocrDone,
    transformed,
    manual,
  };
}

const DB_NAME = "docmorph-backup-db";
const DB_VERSION = 1;
const STORE_NAME = "snapshots";

function openBackupDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "current_dir" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
}

export async function saveSnapshotToIndexedDb(snapshot: SavedProjectFile): Promise<void> {
  const db = await openBackupDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(snapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
    });
  } finally {
    db.close();
  }
}

export async function loadSnapshotFromIndexedDb(
  currentDir: string
): Promise<SavedProjectFile | null> {
  const db = await openBackupDb();
  try {
    return await new Promise<SavedProjectFile | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(currentDir);
      req.onsuccess = () => resolve((req.result as SavedProjectFile | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
    });
  } finally {
    db.close();
  }
}

interface SaveFilePickerHandle {
  createWritable: () => Promise<{
    write: (data: string) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

export async function exportSnapshotToFile(
  snapshot: SavedProjectFile
): Promise<"picker" | "download" | "cancelled"> {
  const json = JSON.stringify(snapshot, null, 2);
  const win = window as unknown as {
    showSaveFilePicker?: (opts?: {
      suggestedName?: string;
      types?: { description: string; accept: Record<string, string[]> }[];
    }) => Promise<SaveFilePickerHandle>;
  };

  if (typeof win.showSaveFilePicker === "function") {
    try {
      const handle = await win.showSaveFilePicker({
        suggestedName: ".docmorph.json",
        types: [
          {
            description: "DocMorph 작업 백업 (JSON)",
            accept: { "application/json": [".json"] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(json);
      await writable.close();
      return "picker";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return "cancelled";
      }
      // Fall through to Blob download if showSaveFilePicker is restricted in WebView2
    }
  }

  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "docmorph-backup.json";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "download";
}
