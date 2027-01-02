import React, { useEffect, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { literatureApi } from './literature-api';
import { pdfEngineClient, type PdfDocumentSession } from '../pdf';
import './paper-pdf-preview.css';

GlobalWorkerOptions.workerSrc = workerUrl;

interface PaperPdfPreviewProps {
  paperId: string;
  revision: string;
  onOpenReader: () => void;
}

export const PaperPdfPreview: React.FC<PaperPdfPreviewProps> = ({
  paperId,
  revision,
  onOpenReader,
}) => {
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [nativeSession, setNativeSession] = useState<PdfDocumentSession | null>(
    null,
  );
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [width, setWidth] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [rendered, setRendered] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    let openedSession: PdfDocumentSession | null = null;
    setNativeSession(null);
    setPdf(null);
    setStatus('loading');
    setRendered(false);
    setError('');

    const loadPdf = async () => {
      try {
        const opened = await literatureApi.openPdf(paperId);
        if (cancelled) return;

        // Primary path: Rust native PDF engine (zero pdf.js worker overhead for 1st-page preview)
        const session = await pdfEngineClient.openSession(opened.path);
        if (cancelled) {
          void session?.dispose(false);
          return;
        }
        if (session) {
          openedSession = session;
          setNativeSession(session);
          setStatus('ready');
          return;
        }

        // Fallback path: pdf.js
        loadingTask = getDocument({ url: convertFileSrc(opened.path) });
        const loadedPdf = await loadingTask.promise;
        if (cancelled) return;
        setPdf(loadedPdf);
        setStatus('ready');
      } catch (cause) {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setStatus('error');
      }
    };

    void loadPdf();
    return () => {
      cancelled = true;
      if (openedSession) void openedSession.dispose(false);
      if (loadingTask) void loadingTask.destroy();
    };
  }, [paperId, revision]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const updateWidth = () => setWidth(frame.clientWidth);
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if ((!nativeSession && !pdf) || !canvas || width <= 0) return;

    let cancelled = false;
    let renderTask: RenderTask | null = null;
    const abortController = new AbortController();
    setRendered(false);

    const renderFirstPage = async () => {
      try {
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);
        if (nativeSession && !nativeSession.isDisposed()) {
          const metric = nativeSession.getPageMetrics(1);
          const natW = metric?.width ?? 612;
          const natH = metric?.height ?? 792;
          const scale = Math.min(1, Math.max(0.1, (width - 24) / natW));
          const cssW = Math.max(1, natW * scale);
          const cssH = Math.max(1, natH * scale);
          const targetWidth = Math.ceil(cssW * outputScale);
          const renderedBitmap = await nativeSession.renderPageBitmap({
            pageNumber: 1,
            targetWidth,
            format: 'png',
            backgroundHex: 'ffffff',
            priority: 'high',
            signal: abortController.signal,
          });
          if (cancelled) {
            renderedBitmap.bitmap.close();
            return;
          }
          canvas.width = renderedBitmap.width;
          canvas.height = renderedBitmap.height;
          canvas.style.width = `${cssW}px`;
          canvas.style.height = `${cssH}px`;
          const context = canvas.getContext('2d');
          if (!context) {
            renderedBitmap.bitmap.close();
            throw new Error('无法创建 PDF 页面画布。');
          }
          context.drawImage(renderedBitmap.bitmap, 0, 0);
          renderedBitmap.bitmap.close();
          if (!cancelled) setRendered(true);
          return;
        }

        if (!pdf) return;
        const page = await pdf.getPage(1);
        const naturalViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(
          1,
          Math.max(0.1, (width - 24) / naturalViewport.width),
        );
        const viewport = page.getViewport({ scale });
        if (cancelled) return;

        canvas.width = Math.ceil(viewport.width * outputScale);
        canvas.height = Math.ceil(viewport.height * outputScale);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('无法创建 PDF 页面画布。');

        renderTask = page.render({
          canvas,
          viewport,
          transform:
            outputScale === 1
              ? undefined
              : [outputScale, 0, 0, outputScale, 0, 0],
        });
        await renderTask.promise;
        if (!cancelled) setRendered(true);
      } catch (cause) {
        if (cancelled) return;
        if (cause instanceof DOMException && cause.name === 'AbortError')
          return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setStatus('error');
      }
    };

    void renderFirstPage();
    return () => {
      cancelled = true;
      abortController.abort();
      renderTask?.cancel();
    };
  }, [nativeSession, pdf, width]);

  return (
    <section className="lit-pdf-preview" aria-label="论文 PDF 首页预览">
      <div className="lit-pdf-preview-heading">
        <strong>PDF 第 1 页</strong>
        <span>点击页面打开完整阅读器</span>
      </div>
      {status === 'error' ? (
        <div className="lit-pdf-preview-status" role="status" title={error}>
          首页预览暂时无法显示
        </div>
      ) : (
        <div className="lit-pdf-preview-frame" ref={frameRef}>
          <button
            type="button"
            className="lit-pdf-preview-page"
            onClick={onOpenReader}
            aria-label="在完整阅读器中打开 PDF"
            disabled={!rendered}
          >
            <canvas ref={canvasRef} aria-hidden="true" />
          </button>
          {!rendered && (
            <div className="lit-pdf-preview-status" role="status">
              {status === 'loading' ? '正在加载 PDF…' : '正在绘制首页…'}
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default PaperPdfPreview;
