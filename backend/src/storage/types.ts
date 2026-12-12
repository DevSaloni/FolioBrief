export interface StoredObjectMetadata {
  provider: 'supabase' | 'local';
  key: string;
  sizeBytes: number;
  contentType: string;
}

export interface StorageDownloadResult {
  buffer: Buffer;
  contentType: string;
}

export interface ObjectStorageAdapter {
  readonly provider: 'supabase' | 'local';
  buildObjectKey(params: {
    userId: string;
    documentId: string;
    versionId: string;
    versionNumber: number;
    filename: string;
  }): string;
  putObject(params: {
    userId: string;
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<StoredObjectMetadata>;
  getObject(params: { userId: string; key: string }): Promise<StorageDownloadResult>;
  deleteObject(params: { userId: string; key: string }): Promise<boolean>;
  createSignedDownloadUrl(params: {
    userId: string;
    key: string;
    filename: string;
    expiresInSeconds?: number;
  }): Promise<string | null>;
  healthCheck(): Promise<{ ok: boolean; provider: string; detail?: string }>;
}
