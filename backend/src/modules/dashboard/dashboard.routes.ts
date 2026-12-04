import { Router, Request, Response, NextFunction } from 'express';
import { requireAdmin, requireAuth } from '../../middleware/auth';
import { dashboardService } from './dashboard.service';
import type { ListFilterParams, UnifiedFileStatus } from './fileTimeline.service';

export const dashboardRouter = Router();

dashboardRouter.use(requireAuth);

function parseStatus(val: unknown): 'ALL' | UnifiedFileStatus {
  const s = String(val || 'ALL').toUpperCase();
  if (s === 'ACTIVE' || s === 'EXPIRED' || s === 'DELETED') return s;
  return 'ALL';
}

function parseSortBy(val: unknown): ListFilterParams['sortBy'] {
  const s = String(val || 'date');
  if (['date', 'name', 'size', 'expiry', 'downloads', 'status'].includes(s)) {
    return s as ListFilterParams['sortBy'];
  }
  return 'date';
}

dashboardRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = req.query;
    const data = await dashboardService.getMonthlyDashboard(req.user!, {
      month: typeof q.month === 'string' ? q.month : undefined,
      sent: {
        search: typeof q.sentSearch === 'string' ? q.sentSearch : undefined,
        status: parseStatus(q.sentStatus),
        sortBy: parseSortBy(q.sentSortBy),
        sortDir: q.sentSortDir === 'asc' ? 'asc' : 'desc',
        page: Number(q.sentPage || 1),
        pageSize: Number(q.sentPageSize || 10),
      },
      received: {
        search: typeof q.receivedSearch === 'string' ? q.receivedSearch : undefined,
        status: parseStatus(q.receivedStatus),
        sortBy: parseSortBy(q.receivedSortBy),
        sortDir: q.receivedSortDir === 'asc' ? 'asc' : 'desc',
        page: Number(q.receivedPage || 1),
        pageSize: Number(q.receivedPageSize || 10),
      },
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

dashboardRouter.get(
  '/export',
  requireAdmin,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const month = typeof req.query.month === 'string' ? req.query.month : undefined;
      const { filename, csv } = await dashboardService.exportMonthlyCsv(req.user!.id, month);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(csv);
    } catch (err) {
      next(err);
    }
  },
);
