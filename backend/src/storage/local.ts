import fs from 'node:fs';
import path from 'node:path';
import type { ObjectStorageAdapter, StorageDownloadResult, StoredObjectMetadata } from './types.ts';
import { normalizeSafeExtension } from './validation.ts';

export class LocalDiskStorageAdapter implements ObjectStorageAdapter {
  readonly provider = 'local' as const;
  private readonly uploadsRoot: string;

  constructor(uploadsRoot: string) {
    this.uploadsRoot = path.resolve(uploadsRoot);
    fs.mkdirSync(this.uploadsRoot, { recursive: true });
  }

  private getUserRoot(userId: string): string {
    const safeUserId = userId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeUserId) {
      throw new Error('Invalid user identifier for storage path');
    }
    const resolved = path.resolve(this.uploadsRoot, safeUserId);
    if (!resolved.startsWith(this.uploadsRoot + path.sep)) {
      throw new Error('Invalid user upload directory');
    }
    fs.mkdirSync(resolved, { recursive: true });
    return resolved;
  }

  private resolveKeyPath(userId: string, key: string): string {
    const userDir = this.getUserRoot(userId);
    // Support both legacy absolute file_path values and relative user-scoped keys
    const candidate = path.isAbsolute(key)
      ? path.resolve(key)
      : key.startsWith(`users/${userId}/`)
      ? path.resolve(userDir, key.slice(`users/${userId}/`.length))
      : path.resolve(userDir, key);

    if (!candidate.startsWith(userDir + path.sep)) {
      throw new Error('Storage path traversal rejected');
    }
    return candidate;
  }

  buildObjectKey(params: {
    userId: string;
    documentId: string;
    versionId: string;
    versionNumber: number;
    filename: string;
  }): string {
    const ext = normalizeSafeExtension(params.filename);
    const safeUser = params.userId.replace(/[^a-zA-Z0-9_-]/g, '');
    const safeDoc = params.documentId.replace(/[^a-zA-Z0-9_-]/g, '');
    const safeVer = params.versionId.replace(/[^a-zA-Z0-9_-]/g, '');
    return `users/${safeUser}/documents/${safeDoc}/v${params.versionNumber}/${safeVer}${ext}`;
  }

  async putObject(params: {
    userId: string;
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<StoredObjectMetadata> {
    const targetPath = this.resolveKeyPath(params.userId, params.key);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, params.body);
    return {
      provider: 'local',
      key: params.key,
      sizeBytes: params.body.byteLength,
      contentType: params.contentType,
    };
  }

  async getObject(params: { userId: string; key: string }): Promise<StorageDownloadResult> {
    const targetPath = this.resolveKeyPath(params.userId, params.key);
    if (!fs.existsSync(targetPath)) {
      throw new Error('Stored source file no longer exists.');
    }
    return {
      buffer: fs.readFileSync(targetPath),
      contentType: 'application/octet-stream',
    };
  }

  async deleteObject(params: { userId: string; key: string }): Promise<boolean> {
    const targetPath = this.resolveKeyPath(params.userId, params.key);
    if (!fs.existsSync(targetPath)) {
      return false;
    }
    fs.unlinkSync(targetPath);
    return true;
  }

  async createSignedDownloadUrl(): Promise<null> {
    return null;
  }

  async healthCheck(): Promise<{ ok: boolean; provider: string; detail?: string }> {
    fs.mkdirSync(this.uploadsRoot, { recursive: true });
    return { ok: true, provider: 'local' };
  }
}
