import React, { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronRight,
  Folder,
  FolderOpen,
  HardDrive,
  RefreshCw,
  PanelsTopLeft,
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
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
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
          data-selected={isSel || undefined}
          className="folder-row group"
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
            aria-label={`${label} ${isExp ? "접기" : "펼치기"}`}
            aria-expanded={isExp}
            onClick={(e) => {
              e.stopPropagation();
              toggleExpand(path);
            }}
            className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-white shrink-0"
          >
            <ChevronRight className="folder-chevron w-3.5 h-3.5" aria-hidden="true" />
          </button>

          {isDrive ? (
            <HardDrive className="folder-glyph w-3.5 h-3.5 shrink-0" />
          ) : isSel || isExp ? (
            <FolderOpen className="folder-glyph w-3.5 h-3.5 shrink-0" />
          ) : (
            <Folder className="folder-glyph w-3.5 h-3.5 shrink-0" />
          )}

          <span className="truncate">{label}</span>
        </div>

        {isExp && children && children.length > 0 && (
          <div className="folder-branch">
            {children.map((child) => renderNode(child.path, child.name, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="panel-heading">
        <h2><PanelsTopLeft size={15} aria-hidden="true" /> 폴더 탐색기</h2>
        <button
          type="button"
          onClick={() => void refreshTree()}
          title="폴더 트리 새로고침"
          aria-label="폴더 트리 새로고침"
          className="studio-button studio-icon-button refresh-button"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin text-lime-300" : ""}`} />
        </button>
      </div>

      {/* Quick Links */}
      {quickLinks.length > 0 && (
        <div className="folder-quick-links">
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
                aria-pressed={active}
                className="studio-button"
              >
                <Folder className="w-3.5 h-3.5" aria-hidden="true" />
                {q.name}
              </button>
            );
          })}
        </div>
      )}

      {/* Tree */}
      <div ref={treeScrollRef} className="folder-list">
        {drives.map((d) => renderNode(d, d, 0, true))}
      </div>
    </div>
  );
};
