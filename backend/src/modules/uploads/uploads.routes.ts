import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../../middleware/auth';
import { prisma } from '../../config/prisma';
import { quotaService } from '../storage/quota.service';
import { initUploadSchema, uploadsService } from './uploads.service';
import { tusServer } from './uploads.tus';

export const uploadsRouter = Router();

// All upload endpoints require an authenticated HERITAGE staff/admin user
uploadsRouter.use(requireAuth);

// Live storage quota check for the upload UI
uploadsRouter.get('/quota', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const snapshot = await quotaService.getSnapshot();
    res.json({
      ...snapshot,
      maxFileSizeBytes: Number(process.env.MAX_FILE_SIZE_BYTES || 1610612736),
    });
  } catch (err) {
    next(err);
  }
});

// Initialize an upload session (validates recipients, expiry, 1.5 GB limit, and 300 GB quota)
uploadsRouter.post('/init', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = initUploadSchema.parse(req.body);
    const result = await uploadsService.initSession(req.user!.id, input);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// Check session status after tus transfer finishes
uploadsRouter.get('/sessions/:sessionId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const session = await prisma.uploadSession.findFirst({
      where: { id: req.params.sessionId, senderId: req.user!.id },
      select: {
        id: true,
        status: true,
        sanitizedName: true,
        expectedSizeBytes: true,
        recipientEmails: true,
        expiresAt: true,
        createdAt: true,
      },
    });
    if (!session) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Upload session not found' } });
      return;
    }
    res.json({
      ...session,
      expectedSizeBytes: Number(session.expectedSizeBytes),
    });
  } catch (err) {
    next(err);
  }
});

// Abort an abandoned session so reserved quota bytes are released immediately
uploadsRouter.delete('/sessions/:sessionId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await uploadsService.abortSession(req.user!.id, req.params.sessionId);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// Mount tus resumable upload protocol handler (/api/uploads/tus & /api/uploads/tus/:id)
// Restore req.url to req.originalUrl because Express strips the router mount prefix.
const handleTus = (req: Request, res: Response) => {
  req.url = req.originalUrl;
  void tusServer.handle(req, res);
};

uploadsRouter.all('/tus', handleTus);
uploadsRouter.all('/tus/*', handleTus);
