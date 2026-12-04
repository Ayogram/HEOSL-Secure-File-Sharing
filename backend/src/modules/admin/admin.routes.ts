import { Router, Request, Response, NextFunction } from 'express';
import { requireAdmin, requireAuth } from '../../middleware/auth';
import {
  adminService,
  createUserSchema,
  resetPasswordSchema,
  updateUserSchema,
} from './admin.service';

export const adminRouter = Router();

// Every admin route strictly requires authenticated ADMIN role
adminRouter.use(requireAuth, requireAdmin);

// User Management
adminRouter.get('/users', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const users = await adminService.listUsers();
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/users', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = createUserSchema.parse(req.body);
    const user = await adminService.createUser(input, {
      id: req.user!.id,
      email: req.user!.email,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.status(201).json({ user });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/users/:userId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = updateUserSchema.parse(req.body);
    const user = await adminService.updateUser(req.params.userId, input, {
      id: req.user!.id,
      email: req.user!.email,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

adminRouter.post(
  '/users/:userId/reset-password',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { newPassword } = resetPasswordSchema.parse(req.body);
      const result = await adminService.resetUserPassword(req.params.userId, newPassword, {
        id: req.user!.id,
        email: req.user!.email,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

// Storage Meter & Manual Expiry Sweep
adminRouter.get('/storage', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const storage = await adminService.getStorageDetails();
    res.json(storage);
  } catch (err) {
    next(err);
  }
});

adminRouter.post(
  '/storage/purge-expired',
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await adminService.runManualExpiryPurge();
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

// Permanent Read-Only Audit Logs (NO PUT / PATCH / DELETE endpoints exist)
adminRouter.get('/audit-logs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = req.query;
    const data = await adminService.listAuditLogs({
      search: typeof q.search === 'string' ? q.search : undefined,
      eventType: typeof q.eventType === 'string' ? q.eventType : undefined,
      from: typeof q.from === 'string' ? q.from : undefined,
      to: typeof q.to === 'string' ? q.to : undefined,
      page: Number(q.page || 1),
      pageSize: Number(q.pageSize || 25),
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/audit-logs/export', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = req.query;
    const { filename, csv } = await adminService.exportAuditLogsCsv({
      search: typeof q.search === 'string' ? q.search : undefined,
      eventType: typeof q.eventType === 'string' ? q.eventType : undefined,
      from: typeof q.from === 'string' ? q.from : undefined,
      to: typeof q.to === 'string' ? q.to : undefined,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  } catch (err) {
    next(err);
  }
});
