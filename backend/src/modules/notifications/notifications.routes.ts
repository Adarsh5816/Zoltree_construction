import { Router } from 'express';
import { prisma, serializeJsonSafe } from '../../infrastructure/prisma.js';
import { asyncHandler, paramStr } from '../../infrastructure/errors.js';
import { authenticate, requireOrg } from '../../middleware/auth.js';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate, requireOrg);

notificationsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const notifications = await prisma.notification.findMany({
      where: {
        organizationId: req.ctx!.organizationId!,
        OR: [{ userId: null }, { userId: req.ctx!.userId }],
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const unreadCount = notifications.filter((n) => !n.readAt).length;
    res.json(serializeJsonSafe({ notifications, unreadCount }));
  })
);

notificationsRouter.post(
  '/:id/read',
  asyncHandler(async (req, res) => {
    await prisma.notification.updateMany({
      where: { id: paramStr(req.params.id), organizationId: req.ctx!.organizationId! },
      data: { readAt: new Date(), status: 'READ' },
    });
    res.json({ ok: true });
  })
);
