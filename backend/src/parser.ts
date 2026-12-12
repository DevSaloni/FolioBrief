import fs from 'node:fs';
import path from 'node:path';
import mammoth from 'mammoth';
import { extractPdfPagesWithGemini } from './gemini.ts';

export interface ParsedChunkInput {
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  chunkType: 'prose' | 'table';
  content: string;
  tokenEstimate: number;
}

export interface ParsedDocumentResult {
  pageCount: number;
  tableCount: number;
  chunks: ParsedChunkInput[];
  sampleText: string;
  usedMultimodalPdfFallback: boolean;
}

interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface VisualLine {
  y: number;
  items: PdfTextItem[];
}

function resolvePdfjsAssetDir(subpath: string): string {
  const candidates = [
    path.resolve(process.cwd(), 'node_modules/pdfjs-dist', subpath),
    path.resolve(process.cwd(), '../node_modules/pdfjs-dist', subpath),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate + path.sep;
    }
  }
  return candidates[0] + path.sep;
}

function groupItemsIntoLines(items: PdfTextItem[]): VisualLine[] {
  const nonEmpty = items.filter((it) => it.str.trim().length > 0);
  if (nonEmpty.length === 0) return [];

  const sorted = [...nonEmpty].sort((a, b) => {
    const dy = b.y - a.y;
    if (Math.abs(dy) > 3.2) return dy;
    return a.x - b.x;
  });

  const lines: VisualLine[] = [];
  for (const item of sorted) {
    const lastLine = lines[lines.length - 1];
    if (lastLine && Math.abs(lastLine.y - item.y) <= Math.max(3.5, item.height * 0.45)) {
      lastLine.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }

  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
  }
  return lines;
}

function splitLineIntoCells(line: VisualLine): Array<{ x: number; text: string }> {
  const cells: Array<{ x: number; text: string }> = [];
  let currentText = '';
  let currentX = 0;
  let prevEnd = 0;

  for (const item of line.items) {
    const text = item.str.replace(/\s+/g, ' ');
    if (!text.trim()) continue;

    if (currentText === '') {
      currentX = item.x;
      currentText = text.trim();
      prevEnd = item.x + Math.max(item.width, text.length * 4);
    } else {
      const gap = item.x - prevEnd;
      const charWidth = item.width > 0 && text.length > 0 ? item.width / text.length : 5;
      const colGapThreshold = Math.max(14, charWidth * 2.8);

      if (gap > colGapThreshold) {
        cells.push({ x: currentX, text: currentText.trim() });
        currentX = item.x;
        currentText = text.trim();
      } else {
        const needsSpace = gap > 1.5 && !currentText.endsWith(' ') && !text.startsWith(' ');
        currentText += (needsSpace ? ' ' : '') + text.trim();
      }
      prevEnd = Math.max(prevEnd, item.x + Math.max(item.width, text.length * 4));
    }
  }

  if (currentText.trim()) {
    cells.push({ x: currentX, text: currentText.trim() });
  }
  return cells;
}

function buildMarkdownTableFromRows(rows: Array<Array<{ x: number; text: string }>>): string {
  const allXs = rows.flatMap((r) => r.map((c) => c.x)).sort((a, b) => a - b);
  const anchors: number[] = [];
  for (const x of allXs) {
    if (anchors.length === 0 || x - anchors[anchors.length - 1] > 28) {
      anchors.push(x);
    }
  }

  const colCount = Math.max(2, anchors.length);
  const grid: string[][] = rows.map((row) => {
    const cols = new Array<string>(colCount).fill('');
    for (const cell of row) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < anchors.length; i++) {
        const dist = Math.abs(cell.x - anchors[i]);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      cols[bestIdx] = cols[bestIdx] ? `${cols[bestIdx]} ${cell.text}` : cell.text;
    }
    return cols.map((v) => v.replace(/\|/g, '\\|').trim());
  });

  const nonEmptyCols: number[] = [];
  for (let c = 0; c < colCount; c++) {
    if (grid.some((r) => r[c].length > 0)) {
      nonEmptyCols.push(c);
    }
  }
  if (nonEmptyCols.length < 2) {
    return rows.map((r) => r.map((c) => c.text).join('  ')).join('\n');
  }

  const trimmed = grid.map((r) => nonEmptyCols.map((c) => r[c] || ''));
  const header = trimmed[0];
  const body = trimmed.slice(1);
  const headerLine = `| ${header.join(' | ')} |`;
  const sepLine = `| ${header.map(() => '---').join(' | ')} |`;
  const bodyLines = body.map((r) => `| ${r.join(' | ')} |`);
  return [headerLine, sepLine, ...bodyLines].join('\n');
}

function reconstructPageMarkdown(items: PdfTextItem[]): { markdown: string; tableCount: number } {
  const lines = groupItemsIntoLines(items);
  if (lines.length === 0) return { markdown: '', tableCount: 0 };

  const lineCells = lines.map((line) => splitLineIntoCells(line));
  const outputBlocks: string[] = [];
  let tableCount = 0;
  let i = 0;

  while (i < lineCells.length) {
    if (lineCells[i].length >= 2) {
      let j = i;
      while (j < lineCells.length && lineCells[j].length >= 2) {
        j++;
      }
      if (j - i >= 2) {
        const tableRows = lineCells.slice(i, j);
        outputBlocks.push(buildMarkdownTableFromRows(tableRows));
        tableCount++;
        i = j;
        continue;
      }
    }

    const proseText = lineCells[i].map((c) => c.text).join(' ').trim();
    if (proseText) {
      outputBlocks.push(proseText);
    }
    i++;
  }

  return { markdown: outputBlocks.join('\n\n'), tableCount };
}

async function parsePdfBuffer(
  buffer: Buffer,
  filename: string
): Promise<{ pages: Array<{ pageNumber: number; text: string; tableCount: number }>; usedFallback: boolean }> {
  if (!buffer.subarray(0, 1024).includes('%PDF-')) {
    throw new Error(
      `Could not parse "${filename}": the PDF appears corrupted, password-protected, or unreadable.`
    );
  }
  const pages: Array<{ pageNumber: number; text: string; tableCount: number }> = [];
  let totalChars = 0;
  let pdfjsFailed = false;

  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const cMapUrl = resolvePdfjsAssetDir('cmaps');
    const standardFontDataUrl = resolvePdfjsAssetDir('standard_fonts');

    const uint8 = new Uint8Array(buffer);
    const loadingTask = pdfjs.getDocument({
      data: uint8,
      useSystemFonts: true,
      disableFontFace: true,
      cMapUrl,
      cMapPacked: true,
      standardFontDataUrl,
      verbosity: 0,
    });
    const pdfDoc = await loadingTask.promise;
    const numPages = pdfDoc.numPages;

    for (let p = 1; p <= numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const content = await page.getTextContent();
      const rawItems: PdfTextItem[] = [];

      for (const item of content.items) {
        if ('str' in item && typeof item.str === 'string') {
          const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
          rawItems.push({
            str: item.str,
            x: Number(transform[4] ?? 0),
            y: Number(transform[5] ?? 0),
            width: Number(item.width ?? 0),
            height: Number(item.height ?? 10),
          });
        }
      }

      const { markdown, tableCount } = reconstructPageMarkdown(rawItems);
      totalChars += markdown.replace(/\s+/g, '').length;
      pages.push({ pageNumber: p, text: markdown, tableCount });
    }
  } catch (err) {
    pdfjsFailed = true;
    console.warn('pdfjs-dist failed, attempting Gemini PDF fallback:', err instanceof Error ? err.message : err);
  }

  const avgCharsPerPage = pages.length > 0 ? totalChars / pages.length : 0;
  if ((pdfjsFailed || avgCharsPerPage < 40) && buffer.byteLength <= 18 * 1024 * 1024) {
    try {
      const geminiPages = await extractPdfPagesWithGemini(buffer, filename);
      if (geminiPages.length > 0 && geminiPages.some((p) => p.text.trim().length > 20)) {
        return { pages: geminiPages, usedFallback: true };
      }
    } catch (err) {
      if (pdfjsFailed) {
        throw new Error(
          `Could not parse "${filename}": the PDF appears corrupted, password-protected, or unreadable.`
        );
      }
      console.warn('Gemini PDF fallback skipped due to error:', err instanceof Error ? err.message : err);
    }
  }

  if (pdfjsFailed) {
    throw new Error(
      `Could not parse "${filename}": the PDF appears corrupted, password-protected, or unreadable.`
    );
  }

  return { pages, usedFallback: false };
}

function parseCsvToMarkdownTable(rawText: string, delimiter: string): { markdown: string; tableCount: number } {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < rawText.length; i++) {
    const ch = rawText[i];
    const next = rawText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentField.trim());
        if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
        currentRow = [];
        currentField = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField.trim());
        if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
  }

  if (rows.length === 0) return { markdown: '', tableCount: 0 };

  const colCount = Math.max(...rows.map((r) => r.length));
  const normalizeRow = (r: string[]) =>
    Array.from({ length: colCount }, (_, idx) => (r[idx] ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim());

  const header = normalizeRow(rows[0]);
  const sep = header.map(() => '---');
  const body = rows.slice(1).map(normalizeRow);

  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...body.map((r) => `| ${r.join(' | ')} |`),
  ];

  return { markdown: lines.join('\n'), tableCount: 1 };
}

function htmlTableToMarkdown(html: string): { markdown: string; tableCount: number } {
  let tableCount = 0;

  const decodeEntities = (s: string) =>
    s
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'");

  const stripTags = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

  let processed = html.replace(/<table[^>]*>([\s\S]*?)<\/table>/gi, (_full, tableInner: string) => {
    const rowMatches = Array.from(tableInner.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi));
    const parsedRows = rowMatches.map((m) => {
      const cells = Array.from(m[1].matchAll(/<(?:th|td)[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)).map((c) =>
        stripTags(c[1]).replace(/\|/g, '\\|')
      );
      return cells;
    }).filter((r) => r.length > 0);

    if (parsedRows.length === 0) return '';
    tableCount++;
    const colCount = Math.max(...parsedRows.map((r) => r.length));
    const pad = (r: string[]) => Array.from({ length: colCount }, (_, idx) => r[idx] ?? '');
    const header = pad(parsedRows[0]);
    const sep = header.map(() => '---');
    const body = parsedRows.slice(1).map(pad);

    return `\n\n| ${header.join(' | ')} |\n| ${sep.join(' | ')} |\n${body.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n\n`;
  });

  processed = processed
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_, t) => `\n\n# ${stripTags(t)}\n\n`)
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_, t) => `\n\n## ${stripTags(t)}\n\n`)
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_, t) => `\n\n### ${stripTags(t)}\n\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, t) => `\n- ${stripTags(t)}`)
    .replace(/<\/(p|div|section)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n');

  const plain = decodeEntities(processed.replace(/<[^>]+>/g, ''))
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { markdown: plain, tableCount };
}

function isMarkdownTableBlock(block: string): boolean {
  const lines = block.trim().split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return false;
  return lines[0].startsWith('|') && lines[1].startsWith('|') && /[-:]{2,}/.test(lines[1]);
}

function splitMarkdownTableWithHeaders(tableBlock: string, maxChars = 1450): string[] {
  const lines = tableBlock.trim().split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length <= 3 || tableBlock.length <= maxChars) {
    return [tableBlock.trim()];
  }

  const headerLine = lines[0];
  const sepLine = lines[1];
  const prefix = `${headerLine}\n${sepLine}`;
  const dataRows = lines.slice(2);

  const chunks: string[] = [];
  let currentRows: string[] = [];
  let currentLen = prefix.length;

  for (const row of dataRows) {
    if (currentRows.length > 0 && currentLen + row.length + 1 > maxChars) {
      chunks.push(`${prefix}\n${currentRows.join('\n')}`);
      currentRows = [row];
      currentLen = prefix.length + row.length + 1;
    } else {
      currentRows.push(row);
      currentLen += row.length + 1;
    }
  }

  if (currentRows.length > 0) {
    chunks.push(`${prefix}\n${currentRows.join('\n')}`);
  }

  return chunks;
}

function splitProseWithOverlap(text: string, maxChars = 1100, overlapChars = 180): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const chunks: string[] = [];
  let start = 0;

  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxChars);
    if (end < clean.length) {
      const slice = clean.slice(start, end);
      const lastPara = slice.lastIndexOf('\n\n');
      const lastSentence = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('? '), slice.lastIndexOf('! '));
      const lastSpace = slice.lastIndexOf(' ');
      if (lastPara > maxChars * 0.5) {
        end = start + lastPara;
      } else if (lastSentence > maxChars * 0.5) {
        end = start + lastSentence + 1;
      } else if (lastSpace > maxChars * 0.5) {
        end = start + lastSpace;
      }
    }

    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    const nextStart = Math.max(start + 1, end - overlapChars);
    start = nextStart <= start ? end : nextStart;
  }

  return chunks;
}

function detectHeading(block: string): string | null {
  const firstLine = block.trim().split('\n')[0]?.trim() ?? '';
  if (/^#{1,4}\s+/.test(firstLine)) {
    return firstLine.replace(/^#{1,4}\s+/, '').slice(0, 100);
  }
  if (
    firstLine.length >= 4 &&
    firstLine.length <= 80 &&
    !firstLine.startsWith('|') &&
    !firstLine.endsWith('.') &&
    (/^(section|article|chapter|appendix|part)\s+[0-9ivx]+/i.test(firstLine) ||
      /^[0-9]+(\.[0-9]+)*\.?\s+[A-Z]/.test(firstLine))
  ) {
    return firstLine;
  }
  return null;
}

function chunkPages(pages: Array<{ pageNumber: number; text: string }>): ParsedChunkInput[] {
  const chunks: ParsedChunkInput[] = [];
  let currentSection: string | null = null;
  let chunkIndex = 0;

  for (const page of pages) {
    const blocks = page.text
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);

    let proseBuffer = '';

    const flushProse = () => {
      if (!proseBuffer.trim()) return;
      const parts = splitProseWithOverlap(proseBuffer);
      for (const part of parts) {
        chunks.push({
          chunkIndex: chunkIndex++,
          pageStart: page.pageNumber,
          pageEnd: page.pageNumber,
          sectionTitle: currentSection,
          chunkType: 'prose',
          content: part,
          tokenEstimate: Math.max(1, Math.ceil(part.length / 4)),
        });
      }
      proseBuffer = '';
    };

    for (const block of blocks) {
      const heading = detectHeading(block);
      if (heading && block.split('\n').length <= 2) {
        flushProse();
        currentSection = heading;
        proseBuffer = block;
        continue;
      }

      if (isMarkdownTableBlock(block)) {
        flushProse();
        const tableParts = splitMarkdownTableWithHeaders(block);
        for (const tp of tableParts) {
          chunks.push({
            chunkIndex: chunkIndex++,
            pageStart: page.pageNumber,
            pageEnd: page.pageNumber,
            sectionTitle: currentSection,
            chunkType: 'table',
            content: tp,
            tokenEstimate: Math.max(1, Math.ceil(tp.length / 4)),
          });
        }
      } else {
        proseBuffer = proseBuffer ? `${proseBuffer}\n\n${block}` : block;
        if (proseBuffer.length >= 950) {
          flushProse();
        }
      }
    }

    flushProse();
  }

  return chunks;
}

export async function parseUploadedDocument(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<ParsedDocumentResult> {
  if (!buffer || buffer.byteLength === 0) {
    throw new Error(`"${filename}" is empty (0 bytes) and cannot be indexed.`);
  }

  const ext = path.extname(filename).toLowerCase();
  let pages: Array<{ pageNumber: number; text: string; tableCount: number }> = [];
  let usedMultimodalPdfFallback = false;

  if (ext === '.pdf' || mimeType === 'application/pdf') {
    const res = await parsePdfBuffer(buffer, filename);
    pages = res.pages;
    usedMultimodalPdfFallback = res.usedFallback;
  } else if (
    ext === '.docx' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    try {
      const htmlRes = await mammoth.convertToHtml({ buffer });
      const { markdown, tableCount } = htmlTableToMarkdown(htmlRes.value);
      pages = [{ pageNumber: 1, text: markdown, tableCount }];
    } catch {
      throw new Error(`Could not parse "${filename}": the DOCX file appears corrupted or invalid.`);
    }
  } else if (ext === '.csv' || ext === '.tsv') {
    const text = buffer.toString('utf8');
    const { markdown, tableCount } = parseCsvToMarkdownTable(text, ext === '.tsv' ? '\t' : ',');
    pages = [{ pageNumber: 1, text: markdown, tableCount }];
  } else if (ext === '.json') {
    const text = buffer.toString('utf8');
    let formatted = text;
    try {
      formatted = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // keep raw
    }
    pages = [{ pageNumber: 1, text: formatted, tableCount: 0 }];
  } else if (ext === '.html' || ext === '.htm') {
    const text = buffer.toString('utf8');
    const { markdown, tableCount } = htmlTableToMarkdown(text);
    pages = [{ pageNumber: 1, text: markdown, tableCount }];
  } else {
    const text = buffer.toString('utf8');
    const tableBlocks = (text.match(/\n\|[^\n]+\|\n\|[\s:-]+\|/g) ?? []).length;
    pages = [{ pageNumber: 1, text, tableCount: tableBlocks }];
  }

  const totalTables = pages.reduce((acc, p) => acc + (p.tableCount || 0), 0);
  const chunks = chunkPages(pages);

  if (chunks.length === 0) {
    throw new Error('Could not extract readable text from this file. If it is a password-protected or empty file, please upload an unlocked copy.');
  }

  const sampleIndices = Array.from(
    new Set([0, 1, Math.floor(chunks.length / 2), Math.max(0, chunks.length - 1)])
  ).filter((idx) => idx >= 0 && idx < chunks.length);
  const sampleText = sampleIndices
    .map((idx) => `[Page ${chunks[idx].pageStart}]\n${chunks[idx].content}`)
    .join('\n\n---\n\n');

  return {
    pageCount: Math.max(1, pages.length),
    tableCount: totalTables,
    chunks,
    sampleText,
    usedMultimodalPdfFallback,
  };
}
