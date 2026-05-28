/**
 * 文档 store：与后端 `/api/documents` 对接，前端不再持有 mock 数据。
 *
 * 持久化策略（zustand `persist`，key=`lv:document`）：
 *   - 仅持久化 `lastPageByDoc`（每篇文档最近阅读页）和 `currentDocId`
 *     （刷新后若该文档仍在后端列表中则恢复当前选中文档）。
 *   - `docs` 始终从后端 `fetchDocs()` 取真值，避免和后端状态偏离。
 *   - `currentPage` / `totalPages` / `zoom` / `fitMode` 均为运行时 UI 状态。
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as api from '@/lib/api';
import { ApiError } from '@/lib/api';
import type { DocumentMeta } from '@/types';

type FitMode = 'width' | 'page' | 'custom';
/** 主视图模式：PDF 原版渲染 / MinerU markdown 渲染 / markdown 源码（便于复制 LaTeX）。 */
export type ViewMode = 'pdf' | 'markdown' | 'source';

interface DocumentState {
  docs: DocumentMeta[];
  currentDocId: string | null;
  currentPage: number;
  totalPages: number;
  zoom: number;
  fitMode: FitMode;
  viewMode: ViewMode;
  /**
   * 切到 source 视图时希望滚到的源码行号（1-based）。
   * SourceMdView 监听这个字段；按行定位后无需清零，下次再设值即可触发。
   */
  sourceJumpLine: number | null;
  /** 每篇文档最近停留页；用于切换文档时恢复阅读位置。 */
  lastPageByDoc: Record<string, number>;
  isLoading: boolean;
  error: string | null;

  fetchDocs(): Promise<void>;
  uploadDoc(file: File): Promise<DocumentMeta | null>;
  removeDoc(id: string): Promise<void>;
  setCurrentDoc(id: string | null): void;
  setCurrentPage(p: number): void;
  setTotalPages(n: number): void;
  setZoom(z: number): void;
  setFitMode(m: FitMode): void;
  setViewMode(m: ViewMode): void;
  /** 切到 source 视图并请求滚到指定行（1-based）。 */
  jumpToSource(line: number): void;
}

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MiB，与后端 PDFConfig 对齐

function isPdfFile(file: File): boolean {
  return file.type.includes('pdf') || file.name.toLowerCase().endsWith('.pdf');
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(Math.max(n, lo), hi);
}

export const useDocumentStore = create<DocumentState>()(
  persist(
    (set, get) => ({
      docs: [],
      currentDocId: null,
      currentPage: 1,
      totalPages: 0,
      zoom: 1,
      fitMode: 'width',
      viewMode: 'pdf',
      sourceJumpLine: null,
      lastPageByDoc: {},
      isLoading: false,
      error: null,

      async fetchDocs() {
        set({ isLoading: true, error: null });
        try {
          const docs = await api.listDocuments();
          // 若 currentDocId 指向的文档已被后端删除，则清空选中。
          const { currentDocId } = get();
          const stillExists =
            currentDocId !== null && docs.some((d) => d.id === currentDocId);
          set({
            docs,
            currentDocId: stillExists ? currentDocId : null,
            isLoading: false,
          });
        } catch (e) {
          const msg =
            e instanceof ApiError
              ? e.detail || e.message
              : '加载文档列表失败';
          set({ isLoading: false, error: msg });
        }
      },

      async uploadDoc(file) {
        // 前端基础校验：类型 + 大小，错误时不发起请求。
        if (!isPdfFile(file)) {
          set({ error: '仅支持 PDF 文件' });
          return null;
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          set({ error: '文件大小超过 100MB 上限' });
          return null;
        }

        set({ isLoading: true, error: null });
        try {
          const meta = await api.uploadDocument(file);
          set((s) => ({
            docs: [...s.docs, meta],
            isLoading: false,
          }));
          // 上传成功后切换为当前文档，恢复/初始化页码。
          get().setCurrentDoc(meta.id);

          // 若已配置 MinerU token，后台异步触发 markdown 转换；
          // 失败不影响上传结果，只在控制台留痕（用户能在 TopHeader 徽章看到 failed 状态）。
          //
          // 这里通过动态 import 打破循环依赖（settings store → document store 反过来也可能引用）。
          import('@/stores/useSettingsStore').then(({ useSettingsStore }) => {
            const token = useSettingsStore.getState().mineruToken;
            if (token) {
              void api.triggerMarkdown(meta.id, token).catch((err) => {
                console.warn('triggerMarkdown failed', err);
              });
            }
          });

          return meta;
        } catch (e) {
          const msg =
            e instanceof ApiError ? e.detail || e.message : '上传文档失败';
          set({ isLoading: false, error: msg });
          return null;
        }
      },

      async removeDoc(id) {
        set({ error: null });
        try {
          await api.deleteDocument(id);
        } catch (e) {
          const msg =
            e instanceof ApiError ? e.detail || e.message : '删除文档失败';
          set({ error: msg });
          return;
        }
        set((s) => {
          const docs = s.docs.filter((d) => d.id !== id);
          const { [id]: _drop, ...lastPageByDoc } = s.lastPageByDoc;
          const clearCurrent = s.currentDocId === id;
          return {
            docs,
            lastPageByDoc,
            currentDocId: clearCurrent ? null : s.currentDocId,
            currentPage: clearCurrent ? 1 : s.currentPage,
            totalPages: clearCurrent ? 0 : s.totalPages,
          };
        });
      },

      setCurrentDoc(id) {
        if (id === null) {
          set({ currentDocId: null });
          return;
        }
        const { docs, lastPageByDoc } = get();
        const doc = docs.find((d) => d.id === id);
        if (!doc) return; // 未知文档，no-op
        set({
          currentDocId: id,
          currentPage: lastPageByDoc[id] ?? 1,
          totalPages: doc.pages ?? 0,
        });
      },

      setCurrentPage(p) {
        const { totalPages, currentDocId } = get();
        const next =
          totalPages > 0 ? clamp(p, 1, totalPages) : Math.max(1, p);
        set((s) => ({
          currentPage: next,
          lastPageByDoc:
            currentDocId !== null
              ? { ...s.lastPageByDoc, [currentDocId]: next }
              : s.lastPageByDoc,
        }));
      },

      setTotalPages(n) {
        set({ totalPages: n });
      },

      setZoom(z) {
        set({ zoom: clamp(z, 0.25, 4) });
      },

      setFitMode(m) {
        set({ fitMode: m });
      },

      setViewMode(m) {
        set({ viewMode: m });
      },

      jumpToSource(line) {
        set({ viewMode: 'source', sourceJumpLine: line });
      },
    }),
    {
      name: 'lv:document',
      storage: createJSONStorage(() => localStorage),
      // 仅持久化前端偏好；文档列表与运行时 UI 状态都不写入 storage。
      partialize: (s) => ({
        lastPageByDoc: s.lastPageByDoc,
        currentDocId: s.currentDocId,
        viewMode: s.viewMode,
      }),
    },
  ),
);
