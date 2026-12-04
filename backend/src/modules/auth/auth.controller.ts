import { Request, Response, NextFunction } from 'express';
import { env } from '../../config/env';
import { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from '../../middleware/auth';
import { issueCsrfCookie } from '../../middleware/csrf';
import { UnauthorizedError } from '../../utils/errors';
import { changePasswordSchema, loginSchema } from './auth.schema';
import { authService } from './auth.service';

function setAuthCookies(res: Response, accessToken: string, refreshToken: string): void {
  const baseCookie = {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax' as const,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };

  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    ...baseCookie,
    path: '/',
    maxAge: env.JWT_ACCESS_TTL_MINUTES * 60 * 1000,
  });

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...baseCookie,
    path: '/api/auth',
    maxAge: env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

function clearAuthCookies(res: Response): void {
  const baseCookie = {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax' as const,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };

  res.clearCookie(ACCESS_COOKIE_NAME, { ...baseCookie, path: '/' });
  res.clearCookie(REFRESH_COOKIE_NAME, { ...baseCookie, path: '/api/auth' });
}

export const authController = {
  csrf(_req: Request, res: Response): void {
    const csrfToken = issueCsrfCookie(res);
    res.json({ csrfToken });
  },

  async login(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { email, password } = loginSchema.parse(req.body);
      const session = await authService.login(email, password, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      setAuthCookies(res, session.accessToken, session.refreshToken);
      const csrfToken = issueCsrfCookie(res);

      res.json({
        user: session.user,
        csrfToken,
      });
    } catch (err) {
      next(err);
    }
  },

  async refresh(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
      if (!rawRefreshToken || typeof rawRefreshToken !== 'string') {
        throw new UnauthorizedError('Missing refresh token');
      }

      const session = await authService.refresh(rawRefreshToken, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      setAuthCookies(res, session.accessToken, session.refreshToken);
      const csrfToken = issueCsrfCookie(res);

      res.json({
        user: session.user,
        csrfToken,
      });
    } catch (err) {
      clearAuthCookies(res);
      next(err);
    }
  },

  async logout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
      await authService.logout(rawRefreshToken, {
        id: req.user?.id,
        email: req.user?.email,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      clearAuthCookies(res);
      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  },

  me(req: Request, res: Response): void {
    const csrfToken = issueCsrfCookie(res);
    res.json({
      user: req.user,
      csrfToken,
    });
  },

  async changePassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
      await authService.changePassword(req.user!.id, currentPassword, newPassword);
      clearAuthCookies(res);
      res.json({
        success: true,
        message: 'Password updated successfully. Please sign in again.',
      });
    } catch (err) {
      next(err);
    }
  },
};
