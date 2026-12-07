import { Router } from 'express';
import { z } from 'zod';
import { DEFAULT_WORKER_CATEGORIES } from '@zoltree/shared';
import { prisma, serializeJsonSafe } from '../../infrastructure/prisma.js';
import {
  generateRandomCode,
  generateRefreshToken,
  hashPassword,
  sha256Hex,
  signAccessToken,
  verifyPassword,
} from '../../infrastructure/crypto.js';
import { AppError, asyncHandler } from '../../infrastructure/errors.js';
import { recordAuditLog, auditFromContext } from '../../infrastructure/audit.js';
import { authenticate, buildRequestContext, requireOrg } from '../../middleware/auth.js';
import { env } from '../../config/env.js';

export const authRouter = Router();

const registerCompanySchema = z.object({
  companyName: z.string().min(2).max(120),
  ownerName: z.string().min(2).max(100),
  email: z.string().email(),
  phone: z.string().min(7).max(20).optional(),
  password: z.string().min(8).max(128),
  currency: z.string().min(3).max(5).default('INR'),
  timezone: z.string().default('Asia/Kolkata'),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  organizationId: z.string().optional(),
});

function setAuthCookies(res: import('express').Response, accessToken: string, refreshToken: string): void {
  const isProd = env.NODE_ENV === 'production';
  res.cookie('zoltree_access_token', accessToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    maxAge: 15 * 60 * 1000,
    path: '/',
  });
  res.cookie('zoltree_refresh_token', refreshToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/api/v1/auth',
  });
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 40);
  return `${base || 'org'}-${generateRandomCode(4).toLowerCase()}`;
}

authRouter.post(
  '/register-company',
  asyncHandler(async (req, res) => {
    const body = registerCompanySchema.parse(req.body);
    const existing = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
    if (existing) {
      throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
    }

    const passwordHash = await hashPassword(body.password);
    const refreshRaw = generateRefreshToken();
    const refreshHash = sha256Hex(refreshRaw);

    const result = await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: body.companyName.trim(),
          slug: slugify(body.companyName),
          currency: body.currency.toUpperCase(),
          timezone: body.timezone,
          email: body.email.toLowerCase(),
          phone: body.phone ?? null,
        },
      });

      const user = await tx.user.create({
        data: {
          email: body.email.toLowerCase(),
          fullName: body.ownerName.trim(),
          phone: body.phone ?? null,
          passwordHash,
        },
      });

      await tx.organizationMember.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          role: 'OWNER',
          scopeAllProjects: true,
        },
      });

      await tx.subscription.create({
        data: {
          organizationId: org.id,
          planCode: 'TRIAL',
          status: 'TRIALING',
          maxProjects: 15,
          maxWorkers: 500,
          maxUsers: 50,
          trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
        },
      });

      await tx.workerCategory.createMany({
        data: DEFAULT_WORKER_CATEGORIES.map((name) => ({
          organizationId: org.id,
          name,
          isDefault: true,
        })),
      });

      const session = await tx.userSession.create({
        data: {
          userId: user.id,
          organizationId: org.id,
          refreshTokenHash: refreshHash,
          userAgent: req.headers['user-agent'] ?? null,
          ipAddress: req.ip ?? null,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      });

      await recordAuditLog(
        {
          organizationId: org.id,
          actorUserId: user.id,
          actorRole: 'OWNER',
          action: 'COMPANY_REGISTERED',
          entityType: 'Organization',
          entityId: org.id,
          ipAddress: req.ip ?? null,
        },
        tx
      );

      return { org, user, session };
    });

    const accessToken = signAccessToken({
      sub: result.user.id,
      orgId: result.org.id,
      isPlatformAdmin: false,
      sessionId: result.session.id,
    });

    setAuthCookies(res, accessToken, refreshRaw);
    const ctx = await buildRequestContext({
      userId: result.user.id,
      organizationId: result.org.id,
      channel: 'WEB',
      ipAddress: req.ip ?? null,
    });

    res.status(201).json(
      serializeJsonSafe({
        user: {
          id: result.user.id,
          email: result.user.email,
          fullName: result.user.fullName,
          isPlatformAdmin: false,
        },
        organization: result.org,
        context: ctx,
        accessToken,
      })
    );
  })
);

authRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    const body = loginSchema.parse(req.body);
    const user = await prisma.user.findUnique({
      where: { email: body.email.toLowerCase() },
      include: {
        memberships: {
          where: { isActive: true },
          include: { organization: true },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const valid = await verifyPassword(body.password, user.passwordHash);
    if (!valid) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    let chosenOrgId: string | null = null;
    if (body.organizationId) {
      const m = user.memberships.find((mem) => mem.organizationId === body.organizationId);
      if (!m) {
        throw new AppError(403, 'ORG_ACCESS_DENIED', 'Not a member of the requested organization');
      }
      chosenOrgId = m.organizationId;
    } else if (user.memberships.length > 0) {
      chosenOrgId = user.memberships[0].organizationId;
    }

    if (!chosenOrgId && !user.isPlatformAdmin) {
      throw new AppError(403, 'NO_ACTIVE_ORG', 'No active organization membership found');
    }

    const refreshRaw = generateRefreshToken();
    const session = await prisma.userSession.create({
      data: {
        userId: user.id,
        organizationId: chosenOrgId,
        refreshTokenHash: sha256Hex(refreshRaw),
        userAgent: req.headers['user-agent'] ?? null,
        ipAddress: req.ip ?? null,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const accessToken = signAccessToken({
      sub: user.id,
      orgId: chosenOrgId,
      isPlatformAdmin: user.isPlatformAdmin,
      sessionId: session.id,
    });

    setAuthCookies(res, accessToken, refreshRaw);
    const ctx = await buildRequestContext({
      userId: user.id,
      organizationId: chosenOrgId,
      channel: 'WEB',
      ipAddress: req.ip ?? null,
    });

    const org = chosenOrgId
      ? user.memberships.find((m) => m.organizationId === chosenOrgId)?.organization ?? null
      : null;

    res.json(
      serializeJsonSafe({
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          isPlatformAdmin: user.isPlatformAdmin,
        },
        organization: org,
        memberships: user.memberships.map((m) => ({
          organizationId: m.organizationId,
          organizationName: m.organization.name,
          role: m.role,
        })),
        context: ctx,
        accessToken,
      })
    );
  })
);

authRouter.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const raw = req.cookies?.zoltree_refresh_token as string | undefined;
    if (!raw) {
      throw new AppError(401, 'NO_REFRESH_TOKEN', 'Refresh token missing');
    }

    const hash = sha256Hex(raw);
    const existing = await prisma.userSession.findUnique({
      where: { refreshTokenHash: hash },
      include: { user: true },
    });

    if (!existing || existing.revokedAt || existing.expiresAt < new Date() || !existing.user.isActive) {
      throw new AppError(401, 'INVALID_REFRESH', 'Session expired or revoked');
    }

    const nextRefresh = generateRefreshToken();
    await prisma.$transaction(async (tx) => {
      await tx.userSession.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      });
      await tx.userSession.create({
        data: {
          userId: existing.userId,
          organizationId: existing.organizationId,
          refreshTokenHash: sha256Hex(nextRefresh),
          userAgent: req.headers['user-agent'] ?? null,
          ipAddress: req.ip ?? null,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      });
    });

    const accessToken = signAccessToken({
      sub: existing.userId,
      orgId: existing.organizationId,
      isPlatformAdmin: existing.user.isPlatformAdmin,
      sessionId: existing.id,
    });
    setAuthCookies(res, accessToken, nextRefresh);
    res.json({ accessToken });
  })
);

authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const raw = req.cookies?.zoltree_refresh_token as string | undefined;
    if (raw) {
      await prisma.userSession.updateMany({
        where: { refreshTokenHash: sha256Hex(raw), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    res.clearCookie('zoltree_access_token', { path: '/' });
    res.clearCookie('zoltree_refresh_token', { path: '/api/v1/auth' });
    res.json({ ok: true });
  })
);

authRouter.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const ctx = req.ctx!;
    const [organization, memberships, telegramLinks] = await Promise.all([
      ctx.organizationId
        ? prisma.organization.findUnique({ where: { id: ctx.organizationId } })
        : null,
      prisma.organizationMember.findMany({
        where: { userId: ctx.userId, isActive: true },
        include: { organization: { select: { id: true, name: true, slug: true } } },
      }),
      ctx.organizationId
        ? prisma.telegramAccount.findMany({
            where: { organizationId: ctx.organizationId, userId: ctx.userId, isActive: true },
            select: { id: true, telegramUsername: true, firstName: true, linkedAt: true },
          })
        : [],
    ]);

    res.json(
      serializeJsonSafe({
        context: ctx,
        organization: organization
          ? {
              ...organization,
              bankAccountNoEnc: undefined,
              hasBankAccount: Boolean(organization.bankAccountNoEnc),
            }
          : null,
        memberships,
        telegramLinks,
      })
    );
  })
);

authRouter.post(
  '/telegram-pairing-code',
  authenticate,
  requireOrg,
  asyncHandler(async (req, res) => {
    const ctx = req.ctx!;
    const code = generateRandomCode(8);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await prisma.telegramPairingCode.create({
      data: {
        organizationId: ctx.organizationId!,
        userId: ctx.userId,
        codeHash: sha256Hex(code),
        expiresAt,
      },
    });

    await recordAuditLog(
      auditFromContext(ctx, 'TELEGRAM_PAIRING_CODE_CREATED', 'TelegramPairingCode', ctx.userId)
    );

    res.status(201).json({ code, expiresAt: expiresAt.toISOString() });
  })
);
