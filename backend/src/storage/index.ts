import { resolveBackendConfig } from '../config.ts';
import { LocalDiskStorageAdapter } from './local.ts';
import { SupabaseStorageAdapter } from './supabase.ts';
import type { ObjectStorageAdapter } from './types.ts';

let storageInstance: ObjectStorageAdapter | null = null;

export function getStorage(): ObjectStorageAdapter {
  if (storageInstance) return storageInstance;
  const config = resolveBackendConfig();

  if (config.supabaseUrl && config.supabaseServiceRoleKey && config.supabaseStorageBucket) {
    storageInstance = new SupabaseStorageAdapter({
      url: config.supabaseUrl,
      serviceRoleKey: config.supabaseServiceRoleKey,
      bucket: config.supabaseStorageBucket,
    });
  } else {
    storageInstance = new LocalDiskStorageAdapter(config.localUploadsDir);
  }

  return storageInstance;
}

export function resetStorageForTest(): void {
  storageInstance = null;
}

export type { ObjectStorageAdapter, StorageDownloadResult, StoredObjectMetadata } from './types.ts';
export {
  ALLOWED_UPLOAD_EXTENSIONS,
  normalizeSafeExtension,
  sanitizeUploadFilename,
  validateUploadedFileBeforeStorage,
} from './validation.ts';
