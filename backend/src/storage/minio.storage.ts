import fs from 'fs';
import fsp from 'fs/promises';
import { Readable } from 'stream';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { env } from '../config/env';
import { NotFoundError } from '../utils/errors';
import type { StorageProvider, StoredObjectRange } from './storage.interface';

/**
 * Optional self-hosted MinIO storage provider (S3-compatible protocol pointed at local MinIO).
 * Zero dependency on AWS or any paid cloud service.
 */
export class MinioStorageProvider implements StorageProvider {
  public readonly driverName = 'MINIO' as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor() {
    this.bucket = env.MINIO_BUCKET;
    this.client = new S3Client({
      endpoint: env.MINIO_ENDPOINT,
      region: env.MINIO_REGION,
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.MINIO_ACCESS_KEY,
        secretAccessKey: env.MINIO_SECRET_KEY,
      },
    });
  }

  async putFromFilePath(
    sourceFilePath: string,
    storageKey: string,
    contentType: string,
  ): Promise<{ sizeBytes: number }> {
    const stat = await fsp.stat(sourceFilePath);
    const stream = fs.createReadStream(sourceFilePath);

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: storageKey,
        Body: stream,
        ContentLength: stat.size,
        ContentType: contentType || 'application/octet-stream',
      }),
    );

    await fsp.unlink(sourceFilePath).catch(() => undefined);
    return { sizeBytes: stat.size };
  }

  async getReadStream(
    storageKey: string,
    range?: { start: number; end: number },
  ): Promise<StoredObjectRange> {
    let totalSize = 0;
    try {
      const head = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: storageKey }),
      );
      totalSize = head.ContentLength ?? 0;
    } catch {
      throw new NotFoundError('Physical file not found in MinIO storage');
    }

    const start = range ? Math.max(0, range.start) : 0;
    const end = range ? Math.min(totalSize - 1, range.end) : Math.max(0, totalSize - 1);

    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: storageKey,
        ...(totalSize > 0 ? { Range: `bytes=${start}-${end}` } : {}),
      }),
    );

    const stream = res.Body as Readable;
    return {
      stream,
      contentLength: totalSize === 0 ? 0 : end - start + 1,
      totalSize,
      start,
      end,
    };
  }

  async deleteObject(storageKey: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: storageKey,
      }),
    );
  }

  async exists(storageKey: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: storageKey }),
      );
      return true;
    } catch {
      return false;
    }
  }
}
