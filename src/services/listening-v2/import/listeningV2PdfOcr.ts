import type { PdfTextLayerInspection } from '../../file-extractor/file.extractor';
import {
  requestListeningV2PdfPageOcr,
  type ListeningV2ImportExtractDeps,
  type ListeningV2ImportWorkerErrorCode,
} from './listeningV2ImportWorkerClient';

export const MAX_SCANNED_PDF_OCR_PAGES = 20;
export const TARGET_OCR_BASE64_MAX_CHARS = 210_000;
export const OCR_RENDER_INITIAL_SCALE = 1.5;
export const OCR_RENDER_MAX_WIDTH = 1_400;

export interface ListeningV2PdfOcrProgress {
  readonly currentPage: number;
  readonly totalPages: number;
  readonly ocrPageIndex: number;
  readonly totalOcrPages: number;
}

export interface RenderedPdfOcrImage {
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly imageBase64: string;
}

export interface ListeningV2PdfOcrDeps extends ListeningV2ImportExtractDeps {
  readonly renderPageToImage?: (
    file: File,
    pageNumber: number,
    signal?: AbortSignal,
  ) => Promise<RenderedPdfOcrImage>;
  readonly requestPageOcr?: typeof requestListeningV2PdfPageOcr;
}

export type ListeningV2PdfOcrResult =
  | {
      readonly ok: true;
      readonly text: string;
      readonly ocrPageCount: number;
    }
  | {
      readonly ok: false;
      readonly code: ListeningV2ImportWorkerErrorCode | 'too_many_scanned_pages' | 'pdf_render_failed';
      readonly error: string;
    };

const FATAL_OCR_HALT_CODES = new Set<ListeningV2ImportWorkerErrorCode>([
  'ai_quota_exhausted',
  'rate_limited',
  'teacher_required',
  'restore_in_progress',
  'aborted',
  'worker_unconfigured',
]);

function stripDataUrlBase64(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

async function renderPdfPageToBoundedJpeg(
  pdf: { getPage: (pageNumber: number) => Promise<any> },
  pageNumber: number,
  signal?: AbortSignal,
): Promise<RenderedPdfOcrImage> {
  if (signal?.aborted) {
    throw new DOMException('PDF OCR cancelled.', 'AbortError');
  }
  if (typeof document === 'undefined') {
    throw new Error('Canvas rendering is unavailable in this environment.');
  }

  const page = await pdf.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const initialScale = Math.min(
    OCR_RENDER_INITIAL_SCALE,
    baseViewport.width > 0 ? OCR_RENDER_MAX_WIDTH / baseViewport.width : OCR_RENDER_INITIAL_SCALE,
  );

  const scalePassAttempts = [
    { scale: initialScale, qualities: [0.82, 0.68, 0.54, 0.42] },
    { scale: initialScale * 0.72, qualities: [0.68, 0.52, 0.38] },
    { scale: initialScale * 0.5, qualities: [0.55, 0.4] },
  ];

  const canvas = document.createElement('canvas');
  try {
    for (const attempt of scalePassAttempts) {
      if (signal?.aborted) {
        throw new DOMException('PDF OCR cancelled.', 'AbortError');
      }
      const viewport = page.getViewport({ scale: Math.max(0.4, attempt.scale) });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const context = canvas.getContext('2d');
      if (!context) {
        throw new Error('Could not initialize 2D canvas context for scanned PDF rendering.');
      }
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);

      const renderTask = page.render({ canvasContext: context, viewport });
      await renderTask.promise;

      for (const quality of attempt.qualities) {
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        const imageBase64 = stripDataUrlBase64(dataUrl);
        if (imageBase64.length > 0 && imageBase64.length <= TARGET_OCR_BASE64_MAX_CHARS) {
          return { mimeType: 'image/jpeg', imageBase64 };
        }
      }
    }
    throw new Error(`Scanned page ${pageNumber} is too dense to fit within the OCR payload limit.`);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Client-driven sequential page-by-page AI OCR for scanned PDF pages (Rule 13).
 * Merges transcribed pages with any existing text-layer pages in original page order.
 */
export async function ocrScannedPdfPages(
  file: File,
  inspection: PdfTextLayerInspection,
  options?: {
    readonly signal?: AbortSignal;
    readonly onProgress?: (progress: ListeningV2PdfOcrProgress) => void;
    readonly deps?: ListeningV2PdfOcrDeps;
  },
): Promise<ListeningV2PdfOcrResult> {
  const signal = options?.signal ?? options?.deps?.signal;
  const ocrPages = inspection.pages.filter((page) => page.needsOcr);
  if (ocrPages.length === 0) {
    const text = inspection.pages.map((p) => p.text.trim()).filter(Boolean).join('\n\n');
    return { ok: true, text, ocrPageCount: 0 };
  }

  if (ocrPages.length > MAX_SCANNED_PDF_OCR_PAGES) {
    return {
      ok: false,
      code: 'too_many_scanned_pages',
      error: `This scanned PDF has ${ocrPages.length} image pages, exceeding the ${MAX_SCANNED_PDF_OCR_PAGES}-page in-app AI OCR limit. Split the PDF or use External AI instead.`,
    };
  }

  if (signal?.aborted) {
    return { ok: false, code: 'aborted', error: 'PDF OCR cancelled.' };
  }

  const requestPageOcr = options?.deps?.requestPageOcr ?? requestListeningV2PdfPageOcr;
  const customRender = options?.deps?.renderPageToImage;
  let loadedPdf: { getPage: (pageNumber: number) => Promise<any>; destroy?: () => Promise<void> } | null = null;

  try {
    if (!customRender) {
      const [pdfjsLib, workerModule] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
      const arrayBuffer = await file.arrayBuffer();
      loadedPdf = (await pdfjsLib.getDocument({ data: arrayBuffer }).promise) as {
        getPage: (pageNumber: number) => Promise<any>;
        destroy?: () => Promise<void>;
      };
    }

    const ocrTextByPage = new Map<number, string>();

    for (let idx = 0; idx < ocrPages.length; idx += 1) {
      const page = ocrPages[idx]!;
      if (signal?.aborted) {
        return { ok: false, code: 'aborted', error: 'PDF OCR cancelled.' };
      }

      options?.onProgress?.({
        currentPage: page.pageNumber,
        totalPages: inspection.pageCount,
        ocrPageIndex: idx + 1,
        totalOcrPages: ocrPages.length,
      });

      let rendered: RenderedPdfOcrImage;
      try {
        rendered = customRender
          ? await customRender(file, page.pageNumber, signal)
          : await renderPdfPageToBoundedJpeg(loadedPdf!, page.pageNumber, signal);
      } catch (err) {
        if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return { ok: false, code: 'aborted', error: 'PDF OCR cancelled.' };
        }
        return {
          ok: false,
          code: 'pdf_render_failed',
          error: err instanceof Error ? err.message : `Failed to render scanned PDF page ${page.pageNumber}.`,
        };
      }

      if (signal?.aborted) {
        return { ok: false, code: 'aborted', error: 'PDF OCR cancelled.' };
      }

      const ocrResult = await requestPageOcr(
        {
          pageNumber: page.pageNumber,
          totalPages: inspection.pageCount,
          mimeType: rendered.mimeType,
          imageBase64: rendered.imageBase64,
        },
        { ...options?.deps, signal },
      );

      if (!ocrResult.ok) {
        if (FATAL_OCR_HALT_CODES.has(ocrResult.code)) {
          return { ok: false, code: ocrResult.code, error: ocrResult.message };
        }
        return {
          ok: false,
          code: ocrResult.code,
          error: `AI OCR failed on page ${page.pageNumber} of ${inspection.pageCount}: ${ocrResult.message}`,
        };
      }

      ocrTextByPage.set(page.pageNumber, ocrResult.text.trim());
    }

    const mergedPages = inspection.pages
      .map((page) => (page.needsOcr ? ocrTextByPage.get(page.pageNumber) ?? '' : page.text.trim()))
      .filter(Boolean);

    const mergedText = mergedPages.join('\n\n').trim();
    if (!mergedText) {
      return {
        ok: false,
        code: 'ai_incomplete',
        error: 'No readable text could be extracted from this scanned PDF. Use External AI instead.',
      };
    }

    return {
      ok: true,
      text: mergedText,
      ocrPageCount: ocrPages.length,
    };
  } finally {
    if (loadedPdf && typeof loadedPdf.destroy === 'function') {
      await loadedPdf.destroy().catch(() => undefined);
    }
  }
}
