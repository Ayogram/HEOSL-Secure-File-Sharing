import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../../middleware/auth';
import {
  filterSortPaginate,
  queryUnifiedFiles,
  type ListFilterParams,
  type UnifiedFileStatus,
} from '../dashboard/fileTimeline.service';

export const historyRouter = Router();
historyRouter.use(requireAuth);

historyRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = req.query;
    const tab = q.tab === 'received' ? 'received' : 'sent';

    let start: Date | undefined;
    let end: Date | undefined;

    if (typeof q.from === 'string' && q.from.trim()) {
      const parsed = new Date(q.from);
      if (!Number.isNaN(parsed.getTime())) start = parsed;
    }
    if (typeof q.to === 'string' && q.to.trim()) {
      const parsed = new Date(q.to);
      if (!Number.isNaN(parsed.getTime())) {
        // Make `to` inclusive through end of day if YYYY-MM-DD
        if (/^\d{4}-\d{2}-\d{2}$/.test(q.to.trim())) {
          parsed.setUTCHours(23, 59, 59, 999);
        }
        end = new Date(parsed.getTime() + 1);
      }
    }

    const records = await queryUnifiedFiles({
      currentUserId: req.user!.id,
      scope: tab,
      userEmail: req.user!.email,
      start,
      end,
    });

    const rawStatus = String(q.status || 'ALL').toUpperCase();
    const status: 'ALL' | UnifiedFileStatus =
      rawStatus === 'ACTIVE' || rawStatus === 'EXPIRED' || rawStatus === 'DELETED'
        ? rawStatus
        : 'ALL';

    const rawSortBy = String(q.sortBy || 'date');
    const sortBy: ListFilterParams['sortBy'] = [
      'date',
      'name',
      'size',
      'expiry',
      'downloads',
      'status',
    ].includes(rawSortBy)
      ? (rawSortBy as ListFilterParams['sortBy'])
      : 'date';

    const paginated = filterSortPaginate(records, {
      search: typeof q.search === 'string' ? q.search : undefined,
      status,
      sortBy,
      sortDir: q.sortDir === 'asc' ? 'asc' : 'desc',
      page: Number(q.page || 1),
      pageSize: Number(q.pageSize || 15),
    });

    res.json({
      tab,
      ...paginated,
    });
  } catch (err) {
    next(err);
  }
});
