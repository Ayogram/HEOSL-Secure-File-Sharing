import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { pipeline } from 'stream/promises';
import { env } from '../config/env';
import { ForbiddenError, NotFoundError } from '../utils/errors';
import type { StorageProvider, StoredObjectRange } from './storage.interface';

const SAFE_KEY_REGEX = /^[a-zA-Z0-9_-]{8,128}$/;

export class LocalDiskStorageProvider implements StorageProvider {
  public readonly driverName = 'LOCAL' as const;
  private readonly objectsDir: string;
  public readonly tusTempDir: string;

  constructor(basePath = env.STORAGE_LOCAL_PATH) {
    const resolvedBase = path.resolve(basePath);
    this.objectsDir = path.join(resolvedBase, 'objects');
    this.tusTempDir = path.join(resolvedBase, 'tus-staging');
    fs.mkdirSync(this.objectsDir, { recursive: true });
    fs.mkdirSync(this.tusTempDir, { recursive: true });
  }

  private resolveSafePath(storageKey: string): string {
    if (!SAFE_KEY_REGEX.test(storageKey)) {
      throw new ForbiddenError('Invalid storage object key', 'INVALID_STORAGE_KEY');
    }
    const target = path.resolve(this.objectsDir, storageKey);
    if (!target.startsWith(this.objectsDir + path.sep)) {
      throw new ForbiddenError('Path traversal detected', 'PATH_TRAVERSAL');
    }
    return target;
  }

  async putFromFilePath(
    sourceFilePath: string,
    storageKey: string,
  ): Promise<{ sizeBytes: number }> {
    const destPath = this.resolveSafePath(storageKey);

    try {
      // Atomic same-filesystem move when possible (instant for 1.5 GB files)
      await fsp.rename(sourceFilePath, destPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EXDEV') throw err;
      // Cross-device fallback: stream copy then unlink source
      await pipeline(fs.createReadStream(sourceFilePath), fs.createWriteStream(destPath));
      await fsp.unlink(sourceFilePath).catch(() => undefined);
    }

    const stat = await fsp.stat(destPath);
    return { sizeBytes: stat.size };
  }

  async getReadStream(
    storageKey: string,
    range?: { start: number; end: number },
  ): Promise<StoredObjectRange> {
    const filePath = this.resolveSafePath(storageKey);

    let stat: fs.Stats;
    try {
      stat = await fsp.stat(filePath);
    } catch {
      throw new NotFoundError('Physical file not found on storage volume', 'FILE_MISSING_ON_DISK');
    }

    const totalSize = stat.size;
    const start = range ? Math.max(0, range.start) : 0;
    const end = range ? Math.min(totalSize - 1, range.end) : Math.max(0, totalSize - 1);

    const stream =
      totalSize === 0
        ? fs.createReadStream(filePath)
        : fs.createReadStream(filePath, { start, end, highWaterMark: 256 * 1024 });

    return {
      stream,
      contentLength: totalSize === 0 ? 0 : end - start + 1,
      totalSize,
      start,
      end,
    };
  }

  async deleteObject(storageKey: string): Promise<void> {
    const filePath = this.resolveSafePath(storageKey);
    try {
      await fsp.unlink(filePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
  }

  async exists(storageKey: string): Promise<boolean> {
    const filePath = this.resolveSafePath(storageKey);
    try {
      await fsp.access(filePath, fs.constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }
}
