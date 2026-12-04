import express from 'express';
import cookieParser from 'cookie-parser';
import { env } from './config/env';
import { logger } from './config/logger';
import { corsMiddleware, helmetMiddleware, requestIdMiddleware } from './middleware/security';
import { csrfProtection } from './middleware/csrf';
import { generalApiLimiter } from './middleware/rateLimit';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { healthRouter } from './modules/health/health.routes';
import { authRouter } from './modules/auth/auth.routes';
import { uploadsRouter } from './modules/uploads/uploads.routes';
import { shareRouter } from './modules/share/share.routes';
import { filesRouter } from './modules/files/files.routes';
import { dashboardRouter } from './modules/dashboard/dashboard.routes';
import { historyRouter } from './modules/history/history.routes';
import { adminRouter } from './modules/admin/admin.routes';

export function createApp() {
  const app = express();

  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(requestIdMiddleware);
  app.use(helmetMiddleware);
  app.use(corsMiddleware);
  app.use(cookieParser());

  // Parse JSON/urlencoded for normal REST endpoints; leave /api/uploads/tus raw for binary streaming
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/uploads/tus')) {
      return next();
    }
    return express.json({ limit: '1mb' })(req, res, next);
  });

  app.use((req, res, next) => {
    if (req.path.startsWith('/api/uploads/tus')) {
      return next();
    }
    return express.urlencoded({ extended: false, limit: '1mb' })(req, res, next);
  });

  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.path === '/api/health') return;
      logger.http(`${req.method} ${req.originalUrl}`, {
        statusCode: res.statusCode,
        durationMs: Date.now() - start,
        requestId: req.requestId,
        ip: req.ip,
      });
    });
    next();
  });

  app.use('/api/health', healthRouter);

  // Skip general rate limit on high-frequency tus PATCH chunks (auth + quota enforced per session)
  app.use('/api', (req, res, next) => {
    if (req.path.startsWith('/uploads/tus')) {
      return next();
    }
    return generalApiLimiter(req, res, next);
  });

  app.use(csrfProtection);

  app.use('/api/auth', authRouter);
  app.use('/api/uploads', uploadsRouter);
  app.use('/api/share', shareRouter);
  app.use('/api/files', filesRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/history', historyRouter);
  app.use('/api/admin', adminRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
