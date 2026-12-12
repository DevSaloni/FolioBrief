import path from 'node:path';

export const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.csv',
  '.tsv',
  '.md',
  '.markdown',
  '.txt',
  '.json',
  '.html',
  '.htm',
  '.xml',
  '.log',
]);

export function sanitizeUploadFilename(filename: string): string {
  const base = path.basename(filename).replace(/[\r\n\0]/g, '').trim();
  return base || 'document.bin';
}

export function normalizeSafeExtension(filename: string): string {
  const ext = path.extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 12);
  return ext || '.bin';
}

export function validateUploadedFileBeforeStorage(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  maxBytes: number;
}): { ext: string; normalizedMimeType: string } {
  const { buffer, filename, mimeType, maxBytes } = params;
  const safeName = sanitizeUploadFilename(filename);
  const ext = path.extname(safeName).toLowerCase();

  if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported file type "${ext || 'unknown'}". Supported: PDF, DOCX, CSV, TSV, MD, TXT, JSON, HTML.`
    );
  }

  if (!buffer || buffer.byteLength === 0) {
    throw new Error(`"${safeName}" is empty (0 bytes) and cannot be indexed.`);
  }

  if (buffer.byteLength > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`"${safeName}" exceeds the maximum allowed size of ${limitMb} MB.`);
  }

  if (ext === '.pdf') {
    const headerSlice = buffer.subarray(0, 1024);
    if (!headerSlice.includes('%PDF-')) {
      throw new Error(
        `Invalid PDF signature in "${safeName}": file bytes do not begin with a valid %PDF- header.`
      );
    }
    return { ext, normalizedMimeType: 'application/pdf' };
  }

  if (ext === '.docx') {
    const isZipHeader =
      buffer.byteLength >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07) &&
      (buffer[3] === 0x04 || buffer[3] === 0x06 || buffer[3] === 0x08);
    if (!isZipHeader) {
      throw new Error(
        `Invalid DOCX signature in "${safeName}": expected an Office Open XML ZIP container.`
      );
    }
    return {
      ext,
      normalizedMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  // Text-based formats must not contain null bytes / binary executable headers
  const sample = buffer.subarray(0, Math.min(buffer.byteLength, 8192));
  if (sample.includes(0x00)) {
    throw new Error(
      `Invalid text content in "${safeName}": binary null bytes are not allowed for ${ext} files.`
    );
  }

  const normalizedMimeType =
    ext === '.csv'
      ? 'text/csv'
      : ext === '.tsv'
      ? 'text/tab-separated-values'
      : ext === '.md' || ext === '.markdown'
      ? 'text/markdown'
      : ext === '.json'
      ? 'application/json'
      : ext === '.html' || ext === '.htm'
      ? 'text/html'
      : ext === '.xml'
      ? 'application/xml'
      : mimeType && mimeType !== 'application/octet-stream'
      ? mimeType
      : 'text/plain';

  return { ext, normalizedMimeType };
}
