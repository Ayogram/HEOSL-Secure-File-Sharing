import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { AuditEventType } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { generateSecureToken, sha256Hex } from '../../utils/crypto';
import { BadRequestError, UnauthorizedError } from '../../utils/errors';
import { auditService } from '../audit/audit.service';
import type { AccessTokenPayload } from '../../middleware/auth';

// Pre-computed dummy hash used when a login email does not exist so timing matches real bcrypt verify
const DUMMY_BCRYPT_HASH =
  '$2b$12$C6UzMDM.H6dfI/f/IKcEeO7H5S6d4F9yW1v7B5mT2o5x9V4s1K8yG';

export interface AuthSessionResult {
  user: {
    id: string;
    email: string;
    fullName: string;
    role: string;
  };
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

function signAccessToken(user: { id: string; email: string; role: 'ADMIN' | 'USER' }): string {
  const payload: AccessTokenPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    type: 'access',
  };
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: `${env.JWT_ACCESS_TTL_MINUTES}m`,
  });
}

export const authService = {
  async login(
    email: string,
    password: string,
    meta: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthSessionResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    const hashToCompare = user ? user.passwordHash : DUMMY_BCRYPT_HASH;
    const isPasswordValid = await bcrypt.compare(password, hashToCompare);

    if (!user || !isPasswordValid) {
      throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    if (!user.isActive) {
      throw new UnauthorizedError(
        'Your account has been disabled. Please contact HEOSL IT Support.',
        'ACCOUNT_DISABLED',
      );
    }

    const accessToken = signAccessToken(user);
    const refreshToken = generateSecureToken(48);
    const refreshTokenHash = sha256Hex(refreshToken);
    const refreshExpiresAt = new Date(
      Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    await prisma.$transaction([
      prisma.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: refreshTokenHash,
          expiresAt: refreshExpiresAt,
          ipAddress: meta.ipAddress ?? null,
          userAgent: meta.userAgent?.slice(0, 512) ?? null,
        },
      }),
      prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      }),
    ]);

    await auditService.append({
      eventType: AuditEventType.USER_LOGIN,
      actorUserId: user.id,
      actorEmail: user.email,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    });

    return {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
      },
      accessToken,
      refreshToken,
      refreshExpiresAt,
    };
  },

  async refresh(
    rawRefreshToken: string,
    meta: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthSessionResult> {
    const tokenHash = sha256Hex(rawRefreshToken);
    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!stored || stored.revokedAt || stored.expiresAt <= new Date()) {
      throw new UnauthorizedError('Refresh session has expired. Please sign in again.');
    }

    if (!stored.user.isActive) {
      throw new UnauthorizedError('Account is disabled');
    }

    // Rotate refresh token on every use
    const newRefreshToken = generateSecureToken(48);
    const newRefreshTokenHash = sha256Hex(newRefreshToken);
    const refreshExpiresAt = new Date(
      Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    await prisma.$transaction([
      prisma.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date() },
      }),
      prisma.refreshToken.create({
        data: {
          userId: stored.user.id,
          tokenHash: newRefreshTokenHash,
          expiresAt: refreshExpiresAt,
          ipAddress: meta.ipAddress ?? null,
          userAgent: meta.userAgent?.slice(0, 512) ?? null,
        },
      }),
    ]);

    const accessToken = signAccessToken(stored.user);

    return {
      user: {
        id: stored.user.id,
        email: stored.user.email,
        fullName: stored.user.fullName,
        role: stored.user.role,
      },
      accessToken,
      refreshToken: newRefreshToken,
      refreshExpiresAt,
    };
  },

  async logout(
    rawRefreshToken: string | undefined,
    actor: { id?: string; email?: string; ipAddress?: string; userAgent?: string },
  ): Promise<void> {
    if (rawRefreshToken) {
      const tokenHash = sha256Hex(rawRefreshToken);
      await prisma.refreshToken.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    if (actor.id && actor.email) {
      await auditService.append({
        eventType: AuditEventType.USER_LOGOUT,
        actorUserId: actor.id,
        actorEmail: actor.email,
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
      });
    }
  },

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedError('User not found');
    }

    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) {
      throw new BadRequestError('Current password is incorrect', 'INVALID_CURRENT_PASSWORD');
    }

    const newHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: newHash },
      }),
      // Revoke all existing refresh tokens so compromised sessions are terminated
      prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  },
};
