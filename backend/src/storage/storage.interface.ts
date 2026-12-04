import { Readable } from 'stream';

export interface StoredObjectRange {
  stream: Readable;
  contentLength: number;
  totalSize: number;
  start: number;
  end: number;
}

export interface StorageProvider {
  readonly driverName: 'LOCAL' | 'MINIO';

  /**
   * Moves or copies a completed temporary upload file into permanent storage under `storageKey`.
   * Streams directly without loading the file into RAM.
   */
  putFromFilePath(sourceFilePath: string, storageKey: string, contentType: string): Promise<{ sizeBytes: number }>;

  /**
   * Opens a readable stream for the entire object or a specific inclusive byte range [start, end].
   */
  getReadStream(storageKey: string, range?: { start: number; end: number }): Promise<StoredObjectRange>;

  /**
   * Permanently deletes the object from storage. Succeeds cleanly if already absent.
   */
  deleteObject(storageKey: string): Promise<void>;

  /**
   * Returns true if the object exists in storage.
   */
  exists(storageKey: string): Promise<boolean>;
}
