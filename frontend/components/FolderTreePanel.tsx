import React, { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Star,
} from "lucide-react";
import { DirEntryInfo } from "../types";

interface FolderTreePanelProps {
  currentDir: string;
  quickLinks: DirEntryInfo[];
  drives: string[];
  refreshToken?: number;
  onSelectDir: (path: string) => void;
}

function getAncestors(target: string): string[] {
  const out: string[] = [];
  const normalized = target.replace(/\/+$/, "");
  const parts = normalized.split("\\").filter(Boolean);
  if (parts.length === 0) return out;
  let acc = parts[0] + "\\";
  out.push(acc);
  for (let i = 1; i < parts.length; i++) {
    acc = acc.endsWith("\\") ? `${acc}${parts[i]}` : `${acc}\\${parts[i]}`;
    out.push(acc);
  }
  return out;
}

function normalizePathKey(p: string): string {
  if (/^[A-Za-z]:\\?$/.test(p)) {
    return `${p[0].toUpperCase()}:\\`;
  }
  return p.replace(/[\\/]+$/, "").toLowerCase();
}

export const FolderTreePanel: React.FC<FolderTreePanelProps> = ({
  currentDir,
  quickLinks,
  drives,
  refreshToken = 0,
  onSelectDir,
}) => {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [childrenCache, setChildrenCache] = useState<Record<string, DirEntryInfo[]>>({});
  const [pendingFocus, setPendingFocus] = useState<{ key: string; nonce: number } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadingKeysRef = useRef<Set<string>>(new Set());
  const expandedPathsRef = useRef<Map<string, string>>(new Map());
  const treeScrollRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const ensureChildrenLoaded = useCallback(async (dirPath: string, force = false) => {
    const key = normalizePathKey(dirPath);
    if (!force && loadingKeysRef.current.has(key)) return;
    loadingKeysRef.current.add(key);
    try {
      const dirs = await invoke<DirEntryInfo[]>("list_subdirectories", { dir: dirPath });
      setChildrenCache((prev) => ({ ...prev, [key]: dirs }));
    } catch {
      setChildrenCache((prev) => ({ ...prev, [key]: [] }));
    } finally {
      loadingKeysRef.current.delete(key);
    }
  }, []);

  const focusAndExpandPath = useCallback(
    (targetPath: string, forceRefresh = false) => {
      if (!targetPath) return;
      const ancestors = getAncestors(targetPath);
      setExpanded((prev) => {
        const next = new Set(prev);
        for (const a of ancestors) {
          const k = normalizePathKey(a);
          next.add(k);
          expandedPathsRef.current.set(k, a);
        }
        return next;
      });
      for (const a of ancestors) {
        const k = normalizePathKey(a);
        if (forceRefresh || !childrenCache[k]) {
          void ensureChildrenLoaded(a, forceRefresh);
        }
      }
      setPendingFocus({ key: normalizePathKey(targetPath), nonce: Date.now() });
    },
    [childrenCache, ensureChildrenLoaded]
  );

  const refreshTree = useCallback(async () => {
    setRefreshing(true);
    try {
      const targets = new Map<string, string>(expandedPathsRef.current);
      if (currentDir) {
        for (const a of getAncestors(currentDir)) {
          targets.set(normalizePathKey(a), a);
        }
      }
      for (const d of drives) {
        const k = normalizePathKey(d);
        if (expanded.has(k)) {
          targets.set(k, d);
        }
      }

      const entries = await Promise.all(
        Array.from(targets.entries()).map(async ([key, rawPath]) => {
          try {
            const dirs = await invoke<DirEntryInfo[]>("list_subdirectories", { dir: rawPath });
            return [key, dirs] as const;
          } catch {
            return [key, [] as DirEntryInfo[]] as const;
          }
        })
      );

      const freshCache: Record<string, DirEntryInfo[]> = {};
      for (const [key, dirs] of entries) {
        freshCache[key] = dirs;
      }
      setChildrenCache(freshCache);
    } finally {
      setRefreshing(false);
    }
  }, [currentDir, drives, expanded]);

  useEffect(() => {
    if (!currentDir) return;
    focusAndExpandPath(currentDir);
  }, [currentDir]);

  useEffect(() => {
    if (refreshToken > 0) {
      void refreshTree();
    }
  }, [refreshToken]);

  useEffect(() => {
    if (!pendingFocus) return;
    const container = treeScrollRef.current;
    const el = nodeRefs.current.get(pendingFocus.key);
    if (!container || !el) return;

    const rafId = requestAnimationFrame(() => {
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const targetTop = container.scrollTop + (eRect.top - cRect.top) - 12;
      container.scrollTo({
        top: Math.max(0, targetTop),
        behavior: "smooth",
      });
      setPendingFocus(null);
    });
    return () => cancelAnimationFrame(rafId);
  }, [pendingFocus, childrenCache, expanded]);

  const toggleExpand = (path: string) => {
    const key = normalizePathKey(path);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
        expandedPathsRef.current.delete(key);
      } else {
        next.add(key);
        expandedPathsRef.current.set(key, path);
        void ensureChildrenLoaded(path, true);
      }
      return next;
    });
  };

  const currentKey = normalizePathKey(currentDir);

  const renderNode = (path: string, label: string, depth: number, isDrive = false) => {
    const key = normalizePathKey(path);
    const isExp = expanded.has(key);
    const isSel = key === currentKey;
    const children = childrenCache[key];

    return (
      <div key={key}>
        <div
          ref={(el) => {
            if (el) {
              nodeRefs.current.set(key, el);
            } else {
              nodeRefs.current.delete(key);
            }
          }}
          style={{ paddingLeft: `${depth * 14 + 6}px` }}
          className={`group flex items-center gap-1 pr-2 py-1 rounded-md text-xs transition cursor-pointer select-none ${
            isSel
              ? "bg-orange-500/25 text-orange-100 font-semibold border border-orange-400/30 ring-1 ring-orange-400/50"
              : "text-slate-300 hover:bg-white/6 hover:text-white border border-transparent"
          }`}
          onClick={() => {
            onSelectDir(path);
            if (!isExp) {
              toggleExpand(path);
            } else {
              void ensureChildrenLoaded(path, true);
            }
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleExpand(path);
            }}
            className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-white shrink-0"
          >
            {isExp ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>

          {isDrive ? (
            <HardDrive className={`w-3.5 h-3.5 shrink-0 ${isSel ? "text-orange-300" : "text-slate-400"}`} />
          ) : isSel || isExp ? (
            <FolderOpen className={`w-3.5 h-3.5 shrink-0 ${isSel ? "text-orange-300" : "text-amber-300/80"}`} />
          ) : (
            <Folder className="w-3.5 h-3.5 shrink-0 text-amber-300/75" />
          )}

          <span className="truncate">{label}</span>
        </div>

        {isExp && children && children.length > 0 && (
          <div>
            {children.map((child) => renderNode(child.path, child.name, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-3 py-2 border-b border-white/8 flex items-center justify-between shrink-0">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          폴더 탐색기
        </span>
        <button
          type="button"
          onClick={() => void refreshTree()}
          title="폴더 트리 새로고침"
          className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin text-orange-300" : ""}`} />
        </button>
      </div>

      {/* Quick Links */}
      {quickLinks.length > 0 && (
        <div className="px-2.5 py-2 border-b border-white/6 flex flex-wrap gap-1.5 shrink-0">
          {quickLinks.map((q) => {
            const active = normalizePathKey(q.path) === currentKey;
            return (
              <button
                key={q.path}
                type="button"
                onClick={() => {
                  onSelectDir(q.path);
                  focusAndExpandPath(q.path, true);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition cursor-pointer ${
                  active
                    ? "bg-orange-500/25 border-orange-400/40 text-orange-200"
                    : "bg-white/4 hover:bg-white/10 border-white/8 text-slate-300"
                }`}
              >
                <Star className="w-3 h-3 text-amber-400" />
                {q.name}
              </button>
            );
          })}
        </div>
      )}

      {/* Tree */}
      <div ref={treeScrollRef} className="flex-1 overflow-y-auto px-1.5 py-1.5 space-y-0.5">
        {drives.map((d) => renderNode(d, d, 0, true))}
      </div>
    </div>
  );
};
