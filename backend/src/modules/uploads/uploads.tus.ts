import path from 'path';
import type { IncomingMessage } from 'http';
import { Server as TusServer, type Upload } from '@tus/server';
import { FileStore } from '@tus/file-store';
import { UploadSessionStatus } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { getTusStagingDir } from '../../storage';
import { uploadsService } from './uploads.service';
import type { Request as ExpressRequest } from 'express';

const tusStagingDir = getTusStagingDir();

/**
 * Configures the resumable tus 1.0 upload server streaming directly to local staging disk.
 * Never loads files into RAM; supports pause/resume & automatic retries up to 1.5 GiB.
 */
export const tusServer = new TusServer({
  path: '/api/uploads/tus',
  datastore: new FileStore({ directory: tusStagingDir }),
  maxSize: env.MAX_FILE_SIZE_BYTES,
  respectForwardedHeaders: true,
  async onUploadCreate(req: IncomingMessage, upload: Upload) {
    const expressReq = req as unknown as ExpressRequest;
    const user = expressReq.user;
    if (!user) {
      throw { status_code: 401, body: 'Authentication required for upload' };
    }

    const sessionId = upload.metadata?.sessionId;
    if (!sessionId) {
      throw { status_code: 400, body: 'Missing upload sessionId metadata' };
    }

    const session = await prisma.uploadSession.findUnique({ where: { id: sessionId } });
    if (!session || session.senderId !== user.id || session.status !== UploadSessionStatus.UPLOADING) {
      throw { status_code: 403, body: 'Invalid or expired upload session' };
    }

    if (upload.size && upload.size > env.MAX_FILE_SIZE_BYTES) {
      throw { status_code: 413, body: 'File exceeds the 1.5 GB maximum upload limit' };
    }

    await prisma.uploadSession.update({
      where: { id: session.id },
      data: { tusId: upload.id },
    });

    return { metadata: upload.metadata };
  },
  async onUploadFinish(req: IncomingMessage, upload: Upload) {
    const expressReq = req as unknown as ExpressRequest;
    const sessionId = upload.metadata?.sessionId;
    if (!sessionId) {
      logger.error('Completed tus upload missing sessionId metadata', { tusId: upload.id });
      return {};
    }

    const tusFilePath = path.join(tusStagingDir, upload.id);
    try {
      await uploadsService.finalizeTusUpload(sessionId, tusFilePath, {
        ipAddress: expressReq.ip,
        userAgent: expressReq.get?.('user-agent'),
      });
    } catch (err) {
      logger.error('Failed to finalize tus upload', {
        sessionId,
        tusId: upload.id,
        error: err instanceof Error ? err.message : err,
      });
      throw { status_code: 500, body: 'Failed to finalize uploaded file' };
    }

    return {};
  },
});
