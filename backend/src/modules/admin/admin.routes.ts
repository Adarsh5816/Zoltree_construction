import { Router } from 'express';
import { z } from 'zod';
import { SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { prisma, serializeJsonSafe } from '../../infrastructure/prisma.js';
import { AppError, asyncHandler, paramStr } from '../../infrastructure/errors.js';
import { runEncryptedDatabaseBackup } from '../../infrastructure/backup.js';
import { authenticate, requirePlatformAdmin } from '../../middleware/auth.js';

export const adminRouter = Router();
adminRouter.use(authenticate, requirePlatformAdmin);

adminRouter.get(
  '/organizations',
  asyncHandler(async (_req, res) => {
    const organizations = await prisma.organization.findMany({
      include: {
        subscriptions: { orderBy: { createdAt: 'desc' }, take: 1 },
        _count: {
          select: {
            members: true,
            projects: true,
            workers: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json(
      serializeJsonSafe({
        organizations: organizations.map((o) => ({
          id: o.id,
          name: o.name,
          slug: o.slug,
          status: o.status,
          currency: o.currency,
          timezone: o.timezone,
          createdAt: o.createdAt,
          subscription: o.subscriptions[0] ?? null,
          counts: o._count,
        })),
      })
    );
  })
);

const updateSubSchema = z.object({
  planCode: z.nativeEnum(SubscriptionPlan).optional(),
  status: z.nativeEnum(SubscriptionStatus).optional(),
  maxProjects: z.coerce.number().int().positive().optional(),
  maxWorkers: z.coerce.number().int().positive().optional(),
  maxUsers: z.coerce.number().int().positive().optional(),
  orgStatus: z.enum(['ACTIVE', 'SUSPENDED', 'ARCHIVED']).optional(),
});

adminRouter.patch(
  '/organizations/:orgId/subscription',
  asyncHandler(async (req, res) => {
    const body = updateSubSchema.parse(req.body);
    const org = await prisma.organization.findUnique({
      where: { id: paramStr(req.params.orgId) },
      include: { subscriptions: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    if (!org) throw new AppError(404, 'NOT_FOUND', 'Organization not found');

    await prisma.$transaction(async (tx) => {
      if (body.orgStatus) {
        await tx.organization.update({
          where: { id: org.id },
          data: { status: body.orgStatus },
        });
      }
      const sub = org.subscriptions[0];
      if (sub) {
        await tx.subscription.update({
          where: { id: sub.id },
          data: {
            planCode: body.planCode ?? sub.planCode,
            status: body.status ?? sub.status,
            maxProjects: body.maxProjects ?? sub.maxProjects,
            maxWorkers: body.maxWorkers ?? sub.maxWorkers,
            maxUsers: body.maxUsers ?? sub.maxUsers,
          },
        });
      }
    });

    res.json({ ok: true });
  })
);

adminRouter.get(
  '/health',
  asyncHandler(async (_req, res) => {
    const [orgCount, userCount, latestBackup] = await Promise.all([
      prisma.organization.count(),
      prisma.user.count(),
      prisma.backupRecord.findFirst({ orderBy: { createdAt: 'desc' } }),
    ]);
    res.json(
      serializeJsonSafe({
        status: 'OK',
        orgCount,
        userCount,
        latestBackup,
      })
    );
  })
);

adminRouter.get(
  '/backups',
  asyncHandler(async (_req, res) => {
    const backups = await prisma.backupRecord.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    res.json(serializeJsonSafe({ backups }));
  })
);

adminRouter.post(
  '/backups/run',
  asyncHandler(async (_req, res) => {
    const backup = await runEncryptedDatabaseBackup();
    res.status(201).json(serializeJsonSafe({ backup }));
  })
);
