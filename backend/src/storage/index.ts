import path from 'path';
import fs from 'fs';
import { env } from '../config/env';
import { LocalDiskStorageProvider } from './local.storage';
import { MinioStorageProvider } from './minio.storage';
import type { StorageProvider } from './storage.interface';

let providerInstance: StorageProvider | null = null;

export function getStorageProvider(): StorageProvider {
  if (!providerInstance) {
    providerInstance =
      env.STORAGE_DRIVER === 'minio'
        ? new MinioStorageProvider()
        : new LocalDiskStorageProvider();
  }
  return providerInstance;
}

export function getTusStagingDir(): string {
  const dir = path.join(path.resolve(env.STORAGE_LOCAL_PATH), 'tus-staging');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export type { StorageProvider, StoredObjectRange } from './storage.interface';
