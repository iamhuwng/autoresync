import type { Result } from '../../types/result.types';
import { convertDocxHtmlToStructuredText } from './docxTableHtml';

/**
 * File extraction service
 * Extracts text from TXT, DOCX, PDF, and MD files
 * 
 * @version 2.0.0 - Added markdown support and file corruption detection
 * @date 2026-02-05
 * @see PRD-0020 Phase 2
 */

/**
 * Validate extracted content and return result
 * Detects file corruption (empty content after extraction)
 */
function validateAndReturn(result: Result<string>, fileName: string): Result<string> {
  // If extraction failed, return as-is
  if (!result.success) {
    return result;
  }

  // Check for empty content (file corruption detection)
  if (!result.data || result.data.trim().length === 0) {
    return {
      success: false,
      error: `The file "${fileName}" appears to be empty or corrupted. No text content could be extracted. Please check the file and try again.`,
    };
  }

  return result;
}

/**
 * Extract text from a TXT file
 */
async function extractTxt(file: File): Promise<Result<string>> {
  try {
    const text = await file.text();
    return { success: true, data: text };
  } catch (error) {
    return {
      success: false,
      error: `Failed to read TXT file: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}

/**
 * Extract text from a Markdown file (treat as plain text)
 * @description Markdown files are read as-is since they're already text-based.
 * Markdown formatting is preserved for potential parsing by downstream services.
 */
async function extractMd(file: File): Promise<Result<string>> {
  try {
    const text = await file.text();

    // Check for empty content (file corruption detection)
    if (!text || text.trim().length === 0) {
      return {
        success: false,
        error: 'The markdown file appears to be empty or corrupted. Please check the file and try again.',
      };
    }

    return { success: true, data: text };
  } catch (error) {
    return {
      success: false,
      error: `Failed to read markdown file: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}

export interface ExtractTextOptions {
  /** Opt-in DOCX table preservation (`convertToHtml` -> Markdown pipe tables + plain text). */
  readonly preserveTables?: boolean;
  readonly preserveInlineFormatting?: boolean;
}

/**
 * Extract text from a DOCX file using mammoth
 */
async function extractDocx(file: File, options?: ExtractTextOptions): Promise<Result<string>> {
  try {
    // Dynamic import to avoid bundling if not used
    const mammoth = await import('mammoth');

    // Convert file to array buffer
    const arrayBuffer = await file.arrayBuffer();

    if (options?.preserveTables && typeof mammoth.convertToHtml === 'function') {
      const htmlResult = options.preserveInlineFormatting
        ? await mammoth.convertToHtml({ arrayBuffer }, { styleMap: ['u => u'] })
        : await mammoth.convertToHtml({ arrayBuffer });
      const structured = htmlResult.value ? convertDocxHtmlToStructuredText(htmlResult.value, options) : '';
      if (structured) {
        return { success: true, data: structured };
      }
      return {
        success: false,
        error: 'No text content found in DOCX file',
      };
    }

    // Default behavior unchanged for all other callers
    const result = await mammoth.extractRawText({ arrayBuffer });

    if (result.value) {
      return { success: true, data: result.value };
    }

    return {
      success: false,
      error: 'No text content found in DOCX file',
    };
  } catch (error) {
    // Check if mammoth is not installed
    if (error instanceof Error && error.message.includes('Cannot find module')) {
      return {
        success: false,
        error: 'DOCX support requires the "mammoth" package. Please install it: npm install mammoth',
      };
    }

    return {
      success: false,
      error: `Failed to extract DOCX: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}

const SCANNED_PDF_MIN_TEXT_CHARS_WITH_IMAGE = 60;

export interface PdfPageTextLayerInspection {
  readonly pageNumber: number;
  readonly text: string;
  readonly nonWhitespaceCharCount: number;
  readonly hasImageContent: boolean;
  readonly needsOcr: boolean;
}

export interface PdfTextLayerInspection {
  readonly pageCount: number;
  readonly pages: readonly PdfPageTextLayerInspection[];
}

function buildStructuredPdfPageText(items: any[]): string {
  if (items.length === 0) return '';

  // Build structured text using Y-coordinate analysis
  const lines: string[] = [];
  let currentLine = '';
  let lastY: number | null = null;
  let lastItemEndX = 0;
  let lastFontSize = 0;

  for (const item of items) {
    if (!item.str && !item.hasEOL) continue;

    // Extract position from transform matrix [scaleX, skewX, skewY, scaleY, x, y]
    const y = item.transform ? item.transform[5] : null;
    const x = item.transform ? item.transform[4] : 0;
    const fontSize = item.transform ? Math.abs(item.transform[3]) : 12;
    const itemWidth = item.width || 0;

    if (lastY === null) {
      // First item
      currentLine = item.str || '';
      lastY = y;
      lastItemEndX = x + itemWidth;
      lastFontSize = fontSize;
      continue;
    }

    if (y === null) {
      // No position data, just append
      currentLine += item.str || '';
      continue;
    }

    // Calculate Y distance (PDF Y increases upward, so same-line items have ~same Y)
    const yDiff = Math.abs(y - lastY);
    // Use font size as reference for line height detection
    const lineHeight = Math.max(fontSize, lastFontSize, 10);

    if (yDiff < lineHeight * 0.3) {
      // Same line - check if we need a space between items
      const gap = x - lastItemEndX;
      if (gap > fontSize * 0.3 && currentLine.length > 0 && !currentLine.endsWith(' ')) {
        currentLine += ' ';
      }
      currentLine += item.str || '';
    } else if (yDiff < lineHeight * 1.8) {
      // New line (small gap) - within same paragraph
      if (currentLine.trim()) {
        lines.push(currentLine.trim());
      }
      currentLine = item.str || '';
    } else {
      // New paragraph (large gap) - add empty line separator
      if (currentLine.trim()) {
        lines.push(currentLine.trim());
      }
      lines.push(''); // Empty line = paragraph break
      currentLine = item.str || '';
    }

    lastY = y;
    lastItemEndX = x + itemWidth;
    lastFontSize = fontSize;
  }

  // Don't forget the last line
  if (currentLine.trim()) {
    lines.push(currentLine.trim());
  }

  return lines.join('\n');
}

/**
 * Inspects every page of a PDF file for selectable text layers and embedded images,
 * flagging image-only / scanned pages that require AI OCR.
 */
export async function inspectPdfTextLayers(file: File): Promise<Result<PdfTextLayerInspection>> {
  if (!file) {
    return { success: false, error: 'No file provided' };
  }
  const maxSize = getMaxFileSize();
  if (file.size > maxSize) {
    return {
      success: false,
      error: `File size (${(file.size / 1024 / 1024).toFixed(2)}MB) exceeds maximum allowed size (10MB)`,
    };
  }
  try {
    const [pdfjsLib, workerModule] = await Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]);
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;

    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const ops = (pdfjsLib as { OPS?: Record<string, number> }).OPS;
    const imageOpCodes = new Set<number>(
      [ops?.paintImageXObject, ops?.paintInlineImageXObject, ops?.paintImageMaskXObject].filter(
        (code): code is number => typeof code === 'number',
      ),
    );

    try {
      const pages: PdfPageTextLayerInspection[] = [];
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const text = buildStructuredPdfPageText(textContent.items as any[]);
        const nonWhitespaceCharCount = text.replace(/\s+/g, '').length;

        let hasImageContent = false;
        if (typeof page.getOperatorList === 'function' && imageOpCodes.size > 0) {
          try {
            const operatorList = await page.getOperatorList();
            if (Array.isArray(operatorList?.fnArray)) {
              hasImageContent = operatorList.fnArray.some((op: number) => imageOpCodes.has(op));
            }
          } catch {
            hasImageContent = false;
          }
        }

        const needsOcr =
          nonWhitespaceCharCount === 0
          || (nonWhitespaceCharCount < SCANNED_PDF_MIN_TEXT_CHARS_WITH_IMAGE && hasImageContent);
        pages.push({ pageNumber, text, nonWhitespaceCharCount, hasImageContent, needsOcr });
      }
      if (pages.length === 0) {
        return { success: false, error: 'No pages found in PDF file' };
      }
      return { success: true, data: { pageCount: pages.length, pages } };
    } finally {
      const destroyable = pdf as { destroy?: () => Promise<void> };
      if (typeof destroyable.destroy === 'function') {
        await destroyable.destroy().catch(() => undefined);
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('Cannot find module')) {
      return {
        success: false,
        error: 'PDF support requires the "pdfjs-dist" package. Please install it: npm install pdfjs-dist',
      };
    }
    return {
      success: false,
      error: `Failed to extract PDF: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}

/**
 * Extract text from a PDF file using pdf.js
 * 
 * IMPORTANT: Uses Y-coordinate analysis to detect line breaks and paragraph breaks.
 * PDF text items have transform data [scaleX, skewX, skewY, scaleY, x, y].
 * - Same Y (within threshold): items on the same line → join with space
 * - Small Y gap: new line within same paragraph → join with newline
 * - Large Y gap: new paragraph → join with double newline
 * 
 * This preserves the original document structure including:
 * - Paragraph breaks
 * - Paragraph labels (A, B, C, i, ii, Section X, etc.)
 * - Line breaks within paragraphs
 */
async function extractPdf(file: File): Promise<Result<string>> {
  try {
    // Dynamic import to avoid bundling if not used; load Vite-bundled PDF.js v5 .mjs worker
    const [pdfjsLib, workerModule] = await Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]);

    // Set bundled .mjs worker URL (PDF.js 5.x does not ship pdf.worker.min.js)
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;

    // Convert file to array buffer
    const arrayBuffer = await file.arrayBuffer();

    // Load PDF document
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

    // Extract text from all pages with structure preservation
    const textPromises: Promise<string>[] = [];

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      textPromises.push(
        pdf.getPage(pageNum).then(async (page) => {
          const textContent = await page.getTextContent();
          return buildStructuredPdfPageText(textContent.items as any[]);
        })
      );
    }

    const pageTexts = await Promise.all(textPromises);
    const fullText = pageTexts.join('\n\n');

    if (fullText.trim()) {
      return { success: true, data: fullText };
    }

    return {
      success: false,
      error: 'No text content found in PDF file',
    };
  } catch (error) {
    // Check if pdfjs-dist is not installed
    if (error instanceof Error && error.message.includes('Cannot find module')) {
      return {
        success: false,
        error: 'PDF support requires the "pdfjs-dist" package. Please install it: npm install pdfjs-dist',
      };
    }

    return {
      success: false,
      error: `Failed to extract PDF: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}

/**
 * Extract text from any supported file type
 */
export async function extractTextFromFile(
  file: File,
  options?: ExtractTextOptions,
): Promise<Result<string>> {
  // Validate file exists
  if (!file) {
    return {
      success: false,
      error: 'No file provided',
    };
  }

  // Check file size (max 10MB)
  const maxSize = 10 * 1024 * 1024; // 10MB in bytes
  if (file.size > maxSize) {
    return {
      success: false,
      error: `File size (${(file.size / 1024 / 1024).toFixed(2)}MB) exceeds maximum allowed size (10MB)`,
    };
  }

  // Get file extension
  const fileName = file.name.toLowerCase();
  const extension = fileName.split('.').pop();

  // Route to appropriate extractor
  switch (extension) {
    case 'txt':
      return validateAndReturn(await extractTxt(file), file.name);

    case 'md':
    case 'markdown':
      return validateAndReturn(await extractMd(file), file.name);

    case 'docx':
      return validateAndReturn(await extractDocx(file, options), file.name);

    case 'pdf':
      return validateAndReturn(await extractPdf(file), file.name);

    case 'doc':
      return {
        success: false,
        error: 'Legacy .doc files are not supported. Please convert to .docx format using Microsoft Word or Google Docs, then try again.',
      };

    case 'rtf':
      return {
        success: false,
        error: 'RTF files are not yet supported. Please save as .docx or .txt format and try again.',
      };

    case 'odt':
      return {
        success: false,
        error: 'OpenDocument files (.odt) are not yet supported. Please save as .docx or .txt format and try again.',
      };

    default:
      return {
        success: false,
        error: `Unsupported file type: .${extension}. Supported formats: TXT, DOCX, PDF, MD. Please convert your file to one of these formats.`,
      };
  }
}

/**
 * Get supported file extensions
 */
export function getSupportedExtensions(): string[] {
  return ['txt', 'docx', 'pdf', 'md', 'markdown'];
}

/**
 * Get accept attribute for file input
 */
export function getFileInputAccept(): string {
  return '.txt,.docx,.pdf,.md,.markdown';
}

/**
 * Validate file type before upload
 */
export function isFileTypeSupported(file: File): boolean {
  const extension = file.name.toLowerCase().split('.').pop();
  return getSupportedExtensions().includes(extension || '');
}

/**
 * Get maximum file size in bytes (10MB)
 */
export function getMaxFileSize(): number {
  return 10 * 1024 * 1024; // 10MB
}
