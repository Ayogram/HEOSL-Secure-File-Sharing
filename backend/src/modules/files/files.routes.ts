import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../../middleware/auth';
import { filesService } from './files.service';

export const filesRouter = Router();
filesRouter.use(requireAuth);

filesRouter.delete('/:fileId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await filesService.deleteFileBySender(req.params.fileId, {
      id: req.user!.id,
      email: req.user!.email,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});
