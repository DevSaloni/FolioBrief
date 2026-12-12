import type { ObjectStorageAdapter, StorageDownloadResult, StoredObjectMetadata } from './types.ts';
import { normalizeSafeExtension } from './validation.ts';

export class SupabaseStorageAdapter implements ObjectStorageAdapter {
  readonly provider = 'supabase' as const;
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly bucket: string;

  constructor(params: { url: string; serviceRoleKey: string; bucket: string }) {
    this.baseUrl = params.url.replace(/\/+$/, '');
    this.serviceRoleKey = params.serviceRoleKey;
    this.bucket = params.bucket;
  }

  private assertUserScopedKey(userId: string, key: string): string {
    const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, '');
    const normalized = key.replace(/^\/+/, '');
    if (!safeUser || !normalized.startsWith(`users/${safeUser}/`) || normalized.includes('..')) {
      throw new Error('Storage key failed user ownership scope verification.');
    }
    return normalized;
  }

  private encodeObjectPath(key: string): string {
    return key
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceRoleKey}`,
      apikey: this.serviceRoleKey,
      ...extra,
    };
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
    const scopedKey = this.assertUserScopedKey(params.userId, params.key);
    const url = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${this.encodeObjectPath(scopedKey)}`;

    const res = await fetch(url, {
      method: 'PUT',
      headers: this.authHeaders({
        'Content-Type': params.contentType || 'application/octet-stream',
        'x-upsert': 'true',
      }),
      body: new Uint8Array(params.body),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Private object storage upload failed (${res.status}): ${errText || res.statusText}`);
    }

    return {
      provider: 'supabase',
      key: scopedKey,
      sizeBytes: params.body.byteLength,
      contentType: params.contentType,
    };
  }

  async getObject(params: { userId: string; key: string }): Promise<StorageDownloadResult> {
    const scopedKey = this.assertUserScopedKey(params.userId, params.key);
    const url = `${this.baseUrl}/storage/v1/object/authenticated/${encodeURIComponent(this.bucket)}/${this.encodeObjectPath(scopedKey)}`;

    const res = await fetch(url, {
      method: 'GET',
      headers: this.authHeaders(),
    });

    if (res.status === 404) {
      throw new Error('Stored source file no longer exists in private storage.');
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Private object storage download failed (${res.status}): ${errText || res.statusText}`);
    }

    const arrayBuffer = await res.arrayBuffer();
    return {
      buffer: Buffer.from(arrayBuffer),
      contentType: res.headers.get('content-type') || 'application/octet-stream',
    };
  }

  async deleteObject(params: { userId: string; key: string }): Promise<boolean> {
    const scopedKey = this.assertUserScopedKey(params.userId, params.key);
    const url = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}`;

    const res = await fetch(url, {
      method: 'DELETE',
      headers: this.authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: [scopedKey] }),
    });

    if (res.status === 404) {
      return false;
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Private object storage delete failed (${res.status}): ${errText || res.statusText}`);
    }

    return true;
  }

  async createSignedDownloadUrl(params: {
    userId: string;
    key: string;
    filename: string;
    expiresInSeconds?: number;
  }): Promise<string | null> {
    const scopedKey = this.assertUserScopedKey(params.userId, params.key);
    const expiresIn = Math.max(30, Math.min(900, params.expiresInSeconds ?? 120));
    const url = `${this.baseUrl}/storage/v1/object/sign/${encodeURIComponent(this.bucket)}/${this.encodeObjectPath(scopedKey)}`;

    const res = await fetch(url, {
      method: 'POST',
      headers: this.authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ expiresIn }),
    });

    if (!res.ok) {
      return null;
    }

    const payload = (await res.json().catch(() => ({}))) as { signedURL?: string; signedUrl?: string };
    const relative = payload.signedURL ?? payload.signedUrl;
    if (!relative) return null;

    const full = relative.startsWith('http') ? relative : `${this.baseUrl}/storage/v1${relative.startsWith('/') ? '' : '/'}${relative}`;
    const downloadParam = encodeURIComponent(params.filename.replace(/["\r\n]/g, '_'));
    return `${full}${full.includes('?') ? '&' : '?'}download=${downloadParam}`;
  }

  async healthCheck(): Promise<{ ok: boolean; provider: string; detail?: string }> {
    const url = `${this.baseUrl}/storage/v1/bucket/${encodeURIComponent(this.bucket)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: this.authHeaders(),
    });
    if (!res.ok) {
      return {
        ok: false,
        provider: 'supabase',
        detail: `Bucket check returned HTTP ${res.status}`,
      };
    }
    return { ok: true, provider: 'supabase' };
  }
}
